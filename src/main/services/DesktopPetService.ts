/**
 * DesktopPetService - 桌面宠物（科研Claw 悬浮窗升级版）
 *
 * 皮肤采用 OpenAI Codex 桌宠开放格式：pet.json + spritesheet.webp（1536×1872，
 * 8列×9行、每帧 192×208，9 行分别为 idle/run-right/run-left/waving/jumping/
 * failed/waiting/running/review）。因此 petdex.dev 等社区皮肤可直接安装使用。
 *
 * 应用不自带宠物皮肤。皮肤来源（合并去重，slug 优先级 用户导入 > ~/.codex/pets）：
 * - 用户导入：<userData>/pets/<slug>/（设置页"导入皮肤"拷贝到这里，也可以手动放进去）
 * - Codex 生态：~/.codex/pets/<slug>/（npx petdex install xxx 装完即用）
 * 没有皮肤、或配置里的皮肤已不存在时，显示经典悬浮球（classic）。
 *
 * 活动状态：由 OpenCodeConversationService 的会话事件税入（recordConversationEvent），
 * 聚合为 idle/running/review/waiting/failed/jumping 推送给悬浮窗。
 */
import { loggerService } from '@logger'
import { IpcChannel } from '@shared/IpcChannel'
import { app, dialog } from 'electron'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { pathToFileURL } from 'url'

import { windowService } from './WindowService'

const logger = loggerService.withContext('DesktopPetService')

export type DesktopPetActivityState = 'idle' | 'running' | 'review' | 'waiting' | 'failed' | 'jumping'

/** 气泡字幕语义类型：文案由渲染层按用户语言翻译（todo 为模型生成的内容直接透传） */
export type DesktopPetCaptionKind =
  | 'task-started'
  | 'tool'
  | 'todo'
  | 'composing'
  | 'awaiting-approval'
  | 'awaiting-question'
  | 'done'
  | 'error'

export type DesktopPetCaption = { kind: DesktopPetCaptionKind; text?: string }

export type DesktopPetActivity = {
  state: DesktopPetActivityState
  /** 气泡字幕（宠物"说话"），null 表示不更新当前字幕 */
  caption: DesktopPetCaption | null
}

export type DesktopPetConfig = {
  /** 皮肤 slug；'classic' 表示经典悬浮球 */
  skin: string
  /** 宠物渲染宽度（px），高度按 192:208 帧比例换算 */
  size: number
}

export type DesktopPetSkin = {
  slug: string
  displayName: string
  description?: string
  /** file:// URL；内置皮肤由渲染层用打包资产解析，此处为空 */
  spritesheetUrl?: string
  /** pet.json 可选 animations 规格（Codex 支持 per-animation fps），透传给渲染层 */
  animations?: Record<string, { fps?: number }>
  source: 'builtin' | 'user' | 'codex' | 'classic'
}

/** Codex 桌宠规范帧尺寸 */
export const DESKTOP_PET_FRAME_WIDTH = 192
export const DESKTOP_PET_FRAME_HEIGHT = 208
const CLASSIC_BUBBLE_SIZE = 74
const DEFAULT_PET_SIZE = 128
const MIN_PET_SIZE = 96
const MAX_PET_SIZE = 288
/** 顶部气泡字幕区高度（窗口比宠物本体高出的部分） */
export const DESKTOP_PET_CAPTION_ZONE_HEIGHT = 64
/** 气泡字幕所需的最小窗口宽度 */
const DESKTOP_PET_MIN_WINDOW_WIDTH = 216
const TOOL_CAPTION_THROTTLE_MS = 2_500
const JUMPING_HOLD_MS = 4_000
// 参考 Codex TUI（ambient.rs）的通知驻留语义：完成(Review=Ready)/出错(Failed=Blocked)
// 状态会保持较长时间，直到新任务开始、用户点开宠物确认或超时
const REVIEW_REST_MS = 30 * 60_000
const FAILED_REST_MS = 5 * 60_000

/** 没有可用的宠物皮肤时显示的形态：经典悬浮球 */
const FALLBACK_SKIN = 'classic'

/** 应用自带的形态：只有经典悬浮球（宠物皮肤都由用户安装） */
const BUILTIN_SKINS: DesktopPetSkin[] = [
  { slug: FALLBACK_SKIN, displayName: '经典悬浮球', description: '原版科研Claw 悬浮球', source: 'classic' }
]

type TrackedRequest = {
  phase: 'active' | 'waiting'
  lastKind: 'tool' | 'text'
}

class DesktopPetService {
  private config: DesktopPetConfig | null = null
  private requests = new Map<string, TrackedRequest>()
  private transient: { state: 'jumping'; until: number } | null = null
  private transientTimer: NodeJS.Timeout | null = null
  /** 完成(review=Ready)/出错(failed=Blocked) 的驻留状态：新任务/用户确认/超时后解除 */
  private resting: { state: 'review' | 'failed'; until: number } | null = null
  private lastBroadcastState: DesktopPetActivityState = 'idle'
  private pendingCaption: DesktopPetCaption | null = null
  private lastToolCaptionAt = 0
  private composingCaptionShownFor = new Set<string>()

  private get configPath() {
    return path.join(app.getPath('userData'), 'desktop-pet.json')
  }

  private get userPetsDir() {
    return path.join(app.getPath('userData'), 'pets')
  }

  private get codexPetsDir() {
    return path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'pets')
  }

  getConfig(): DesktopPetConfig {
    if (this.config) {
      return this.config
    }
    let loaded: Partial<DesktopPetConfig> = {}
    try {
      loaded = JSON.parse(fs.readFileSync(this.configPath, 'utf8')) as Partial<DesktopPetConfig>
    } catch {
      // 首次使用无配置文件
    }
    const size = Number(loaded.size)
    let skin = typeof loaded.skin === 'string' && loaded.skin.trim() ? loaded.skin.trim() : FALLBACK_SKIN
    // 配置里的皮肤已不存在（已移除的内置 boxcat、更早的 wangcai，或被删掉的导入皮肤）时回退到经典悬浮球
    if (!this.listSkins().some((candidate) => candidate.slug === skin)) {
      skin = FALLBACK_SKIN
    }
    this.config = {
      skin,
      size: Number.isFinite(size) ? Math.min(Math.max(Math.round(size), MIN_PET_SIZE), MAX_PET_SIZE) : DEFAULT_PET_SIZE
    }
    return this.config
  }

  setConfig(patch: Partial<DesktopPetConfig>): DesktopPetConfig {
    const current = this.getConfig()
    const next: DesktopPetConfig = {
      skin: typeof patch.skin === 'string' && patch.skin.trim() ? patch.skin.trim() : current.skin,
      size:
        typeof patch.size === 'number' && Number.isFinite(patch.size)
          ? Math.min(Math.max(Math.round(patch.size), MIN_PET_SIZE), MAX_PET_SIZE)
          : current.size
    }
    this.config = next
    try {
      fs.writeFileSync(this.configPath, JSON.stringify(next, null, 2), 'utf8')
    } catch (error) {
      logger.warn('Failed to persist desktop pet config', error as Error)
    }
    this.applyWindowSize()
    this.broadcast(IpcChannel.DesktopPet_ConfigChanged, next)
    return next
  }

  /** 悬浮窗尺寸：经典球固定 74；宠物按帧比例换算 */
  getWindowSize(): { width: number; height: number } {
    const config = this.getConfig()
    if (config.skin === 'classic') {
      return { width: CLASSIC_BUBBLE_SIZE, height: CLASSIC_BUBBLE_SIZE }
    }
    return {
      width: Math.max(config.size, DESKTOP_PET_MIN_WINDOW_WIDTH),
      height:
        Math.round((config.size * DESKTOP_PET_FRAME_HEIGHT) / DESKTOP_PET_FRAME_WIDTH) + DESKTOP_PET_CAPTION_ZONE_HEIGHT
    }
  }

  private applyWindowSize() {
    const { width, height } = this.getWindowSize()
    windowService.applyResearchClawBubbleWindowSize(width, height)
  }

  private readSkinDir(baseDir: string, source: 'user' | 'codex'): DesktopPetSkin[] {
    let entries: fs.Dirent[] = []
    try {
      entries = fs.readdirSync(baseDir, { withFileTypes: true })
    } catch {
      return []
    }

    const skins: DesktopPetSkin[] = []
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const dir = path.join(baseDir, entry.name)
      try {
        const manifestPath = path.join(dir, 'pet.json')
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>
        const spriteName =
          typeof manifest.spritesheetPath === 'string' && manifest.spritesheetPath.trim()
            ? manifest.spritesheetPath.trim()
            : 'spritesheet.webp'
        const spritePath = path.resolve(dir, spriteName)
        if (!fs.existsSync(spritePath)) continue
        const slug =
          (typeof manifest.id === 'string' && manifest.id.trim()) ||
          (typeof manifest.slug === 'string' && (manifest.slug as string).trim()) ||
          entry.name
        const animations =
          manifest.animations && typeof manifest.animations === 'object' && !Array.isArray(manifest.animations)
            ? (manifest.animations as Record<string, { fps?: number }>)
            : undefined
        skins.push({
          slug,
          displayName:
            (typeof manifest.displayName === 'string' && manifest.displayName.trim()) ||
            (typeof manifest.name === 'string' && (manifest.name as string).trim()) ||
            slug,
          description: typeof manifest.description === 'string' ? manifest.description : undefined,
          spritesheetUrl: pathToFileURL(spritePath).href,
          ...(animations ? { animations } : {}),
          source
        })
      } catch {
        // 非法皮肤目录跳过
      }
    }
    return skins
  }

  listSkins(): DesktopPetSkin[] {
    const merged = new Map<string, DesktopPetSkin>()
    for (const skin of BUILTIN_SKINS) {
      merged.set(skin.slug, skin)
    }
    for (const skin of this.readSkinDir(this.codexPetsDir, 'codex')) {
      merged.set(skin.slug, skin)
    }
    for (const skin of this.readSkinDir(this.userPetsDir, 'user')) {
      merged.set(skin.slug, skin)
    }
    return Array.from(merged.values())
  }

  /** 导入 Codex 格式皮肤：选择含 pet.json + spritesheet 的文件夹，拷贝到 userData/pets/<slug> */
  async importSkin(): Promise<DesktopPetSkin | null> {
    const mainWindow = windowService.getMainWindow()
    const result = await dialog.showOpenDialog(mainWindow ?? undefined!, {
      title: '选择桌宠皮肤文件夹（需包含 pet.json 与 spritesheet）',
      properties: ['openDirectory']
    })
    const sourceDir = result.filePaths?.[0]
    if (result.canceled || !sourceDir) {
      return null
    }

    const manifestPath = path.join(sourceDir, 'pet.json')
    if (!fs.existsSync(manifestPath)) {
      throw new Error('所选文件夹里没有 pet.json（需要 Codex 桌宠格式：pet.json + spritesheet.webp）')
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>
    const spriteName =
      typeof manifest.spritesheetPath === 'string' && manifest.spritesheetPath.trim()
        ? manifest.spritesheetPath.trim()
        : 'spritesheet.webp'
    const spriteSource = path.resolve(sourceDir, spriteName)
    if (!fs.existsSync(spriteSource)) {
      throw new Error(`所选文件夹里缺少贴图文件：${spriteName}`)
    }

    const slugSource =
      (typeof manifest.id === 'string' && manifest.id.trim()) ||
      (typeof manifest.slug === 'string' && (manifest.slug as string).trim()) ||
      path.basename(sourceDir)
    const slug = slugSource.replace(/[^a-zA-Z0-9_-]+/g, '-').toLowerCase() || `pet-${Date.now()}`

    const targetDir = path.join(this.userPetsDir, slug)
    fs.mkdirSync(targetDir, { recursive: true })
    fs.copyFileSync(manifestPath, path.join(targetDir, 'pet.json'))
    fs.copyFileSync(spriteSource, path.join(targetDir, path.basename(spriteSource)))

    const imported = this.readSkinDir(this.userPetsDir, 'user').find((skin) => skin.slug === slug) || null
    logger.info('Imported desktop pet skin', { slug, sourceDir })
    return imported
  }

  openUserPetsDir() {
    fs.mkdirSync(this.userPetsDir, { recursive: true })
    return this.userPetsDir
  }

  // ===== OpenCode 活动聚合 =====

  /** 由 OpenCodeConversationService.sendEvent 汇入所有会话事件 */
  recordConversationEvent(payload: { requestId: string; type: string; chunk?: unknown }) {
    const requestId = payload.requestId
    if (!requestId) {
      return
    }

    const event = payload as {
      requestId: string
      type: string
      chunk?: { type?: unknown; toolName?: unknown; title?: unknown }
      todos?: Array<{ status?: unknown; activeForm?: unknown; content?: unknown }>
    }

    switch (event.type) {
      case 'started':
        this.requests.set(requestId, { phase: 'active', lastKind: 'tool' })
        this.resting = null
        this.pendingCaption = { kind: 'task-started' }
        break
      case 'permission': {
        const tracked = this.requests.get(requestId) || { phase: 'active' as const, lastKind: 'tool' as const }
        this.requests.set(requestId, { ...tracked, phase: 'waiting' })
        this.pendingCaption = { kind: 'awaiting-approval' }
        break
      }
      case 'question': {
        const tracked = this.requests.get(requestId) || { phase: 'active' as const, lastKind: 'tool' as const }
        this.requests.set(requestId, { ...tracked, phase: 'waiting' })
        this.pendingCaption = { kind: 'awaiting-question' }
        break
      }
      case 'text-delta': {
        this.requests.set(requestId, { phase: 'active', lastKind: 'text' })
        if (!this.composingCaptionShownFor.has(requestId)) {
          this.composingCaptionShownFor.add(requestId)
          this.pendingCaption = { kind: 'composing' }
        }
        break
      }
      case 'todo': {
        this.requests.set(requestId, { phase: 'active', lastKind: 'tool' })
        const inProgress = (event.todos || []).find((todo) => String(todo?.status || '') === 'in_progress')
        const label = String(inProgress?.activeForm || inProgress?.content || '').trim()
        if (label) {
          this.pendingCaption = { kind: 'todo', text: label.length > 42 ? `${label.slice(0, 42)}…` : label }
        }
        break
      }
      case 'chunk': {
        const chunkType = String(event.chunk?.type || '')
        const lastKind = chunkType.startsWith('text') || chunkType.startsWith('reasoning') ? 'text' : 'tool'
        this.requests.set(requestId, { phase: 'active', lastKind })
        const toolName = String(event.chunk?.toolName || '').trim()
        if (toolName && Date.now() - this.lastToolCaptionAt > TOOL_CAPTION_THROTTLE_MS) {
          this.lastToolCaptionAt = Date.now()
          this.pendingCaption = { kind: 'tool', text: toolName }
        }
        break
      }
      case 'complete':
        this.composingCaptionShownFor.delete(requestId)
        if (this.requests.delete(requestId)) {
          // Codex 语义：完成后短暂庆祝，然后进入 review（Ready）驻留，直到新任务/用户确认
          this.setTransient('jumping', JUMPING_HOLD_MS)
          this.resting = { state: 'review', until: Date.now() + REVIEW_REST_MS }
          this.pendingCaption = { kind: 'done' }
        }
        break
      case 'cancelled':
        this.composingCaptionShownFor.delete(requestId)
        this.requests.delete(requestId)
        break
      case 'error':
        this.composingCaptionShownFor.delete(requestId)
        this.requests.delete(requestId)
        this.resting = { state: 'failed', until: Date.now() + FAILED_REST_MS }
        this.pendingCaption = { kind: 'error' }
        break
      default:
        return
    }

    this.broadcastActivityIfChanged()
  }

  private setTransient(state: 'jumping', holdMs: number) {
    this.transient = { state, until: Date.now() + holdMs }
    if (this.transientTimer) {
      clearTimeout(this.transientTimer)
    }
    this.transientTimer = setTimeout(() => {
      this.transient = null
      this.transientTimer = null
      this.broadcastActivityIfChanged()
    }, holdMs)
  }

  computeActivityState(): DesktopPetActivityState {
    let hasWaiting = false
    let hasActive = false
    for (const tracked of this.requests.values()) {
      if (tracked.phase === 'waiting') {
        hasWaiting = true
      } else {
        hasActive = true
      }
    }
    // Codex 语义：waiting > 干活中(running) > 完成庆祝(jumping) > 驻留(review=Ready / failed=Blocked) > idle
    if (hasWaiting) return 'waiting'
    if (hasActive) return 'running'
    if (this.transient && this.transient.until > Date.now()) return this.transient.state
    if (this.resting && this.resting.until > Date.now()) return this.resting.state
    return 'idle'
  }

  /** 用户点开宠物/小窗后确认：解除完成(Ready)/出错(Blocked)驻留态 */
  ackActivity() {
    if (this.resting || this.transient) {
      this.resting = null
      this.transient = null
      this.broadcastActivityIfChanged()
    }
  }

  private broadcastActivityIfChanged() {
    const state = this.computeActivityState()
    const caption = this.pendingCaption
    if (state === this.lastBroadcastState && caption === null) {
      return
    }
    this.lastBroadcastState = state
    this.pendingCaption = null
    this.broadcast(IpcChannel.DesktopPet_ActivityChanged, { state, caption } satisfies DesktopPetActivity)
  }

  getActivityState(): DesktopPetActivity {
    return { state: this.computeActivityState(), caption: null }
  }

  private broadcast(channel: string, payload: unknown) {
    const bubbleWindow = windowService.getResearchClawBubbleWindow()
    if (bubbleWindow && !bubbleWindow.isDestroyed()) {
      bubbleWindow.webContents.send(channel, payload)
    }
  }
}

export const desktopPetService = new DesktopPetService()
export default desktopPetService
