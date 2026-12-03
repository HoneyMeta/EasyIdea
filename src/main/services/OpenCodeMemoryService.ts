import { loggerService } from '@logger'
import {
  normalizeOpenCodeMemoryGlobalConfig,
  normalizeOpenCodeMemoryProjectConfig,
  normalizeOpenCodeMemoryProjectConversationConfig,
  OPENCODE_MEMORY_CONFIG_FILENAME,
  OPENCODE_MEMORY_ENV_CONFIG_DIR,
  OPENCODE_MEMORY_ENV_CONFIG_FILE,
  OPENCODE_MEMORY_ENV_DATA_DIR,
  OPENCODE_MEMORY_LEGACY_USER_DATA_DIRNAME,
  OPENCODE_MEMORY_PACKAGE_NAME,
  OPENCODE_MEMORY_PACKAGE_VERSION,
  OPENCODE_MEMORY_USER_DATA_DIRNAME,
  type OpenCodeMemoryConversationConfig,
  type OpenCodeMemoryGlobalConfig,
  type OpenCodeMemoryHealth,
  type OpenCodeMemoryListRequest,
  type OpenCodeMemoryMutationRequest,
  type OpenCodeMemoryPaginatedResponse,
  type OpenCodeMemoryProjectConfig,
  type OpenCodeMemoryRecord,
  type OpenCodeMemoryResult,
  type OpenCodeMemoryScope,
  type OpenCodeMemoryStats
} from '@shared/openCodeMemory'
import { app } from 'electron'
import fs from 'fs'
import path from 'path'

import { OPENCODE_INPROC_ORIGIN } from './opencode/host/protocol'
import { memoryProjectConfigPath, normalizeMemoryProjectPath } from './opencode/memoryPaths'

/*
 * EasyIdea memory on the OpenCode V2 engine.
 *
 * opencode-mem runs inside the OpenCode host process (src/main/services/opencode/host/memory.ts) and owns the
 * memory store there; its Turso databases are single-owner on Windows, so this service never opens them. It
 * writes the settings the plugin reads (one global file, one file per project folder, see memoryPaths.ts) and
 * forwards the memory manager's calls to the host (`POST /easyidea/memory`).
 */

const logger = loggerService.withContext('OpenCodeMemoryService')
const OPENCODE_MEMORY_LOG_FILE_ENV = 'OPENCODE_MEM_LOG_FILE'
const OPENCODE_MEMORY_LOG_DIRNAME = 'opencode-session-debug'
/** opencode-mem learns the user profile every N captured prompts; this effectively turns learning off. */
const PROFILE_LEARNING_OFF_INTERVAL = 1_000_000
const PROFILE_LEARNING_INTERVAL = 10
const MEMORY_INJECTION_LIMIT = 3

type ApiHandlersModule = {
  handleAddMemory(input: {
    content: string
    containerTag: string
    displayName?: string
    gitRepoUrl?: string
    projectName?: string
    projectPath?: string
    tags?: string[]
    type?: string
    userEmail?: string
    userName?: string
  }): Promise<OpenCodeMemoryHandlerResult<{ id: string }>>
  handleBulkDelete(ids: string[], cascade?: boolean): Promise<OpenCodeMemoryHandlerResult>
  handleDeleteMemory(id: string, cascade?: boolean): Promise<OpenCodeMemoryHandlerResult>
  handleGetUserProfile(userId?: string): Promise<OpenCodeMemoryHandlerResult>
  handleListMemories(
    tag?: string,
    page?: number,
    pageSize?: number,
    includePrompts?: boolean
  ): Promise<OpenCodeMemoryHandlerResult<OpenCodeMemoryPaginatedResponse>>
  handlePinMemory(id: string): Promise<OpenCodeMemoryHandlerResult>
  handleSearch(
    query: string,
    tag?: string,
    page?: number,
    pageSize?: number
  ): Promise<OpenCodeMemoryHandlerResult<OpenCodeMemoryPaginatedResponse>>
  handleStats(): Promise<OpenCodeMemoryHandlerResult<OpenCodeMemoryStats>>
  handleUnpinMemory(id: string): Promise<OpenCodeMemoryHandlerResult>
  handleUpdateMemory(
    id: string,
    input: { content?: string; tags?: string[]; type?: string }
  ): Promise<OpenCodeMemoryHandlerResult>
}

type OpenCodeMemoryHandlerResult<T = unknown> = {
  success: boolean
  data?: T
  detail?: unknown
  error?: string
}

type MemoryClientApi = {
  deleteMemory(memoryId: string): Promise<OpenCodeMemoryHandlerResult>
  updateMemory(
    memoryId: string,
    data: { content?: string; tags?: string[]; type?: string }
  ): Promise<OpenCodeMemoryHandlerResult>
}

type OpenCodeMemoryTagInfo = {
  tag: string
  displayName?: string
  gitRepoUrl?: string
  projectName?: string
  projectPath?: string
  userEmail?: string
  userName?: string
}

/** What the host reports for `op: "status"` (host/memory.ts EasyIdeaMemoryRuntime.status). */
type OpenCodeMemoryEngineStatus = {
  configured?: boolean
  loaded?: boolean
  version?: string
  loadError?: string
  embedding?: { ready: boolean; error?: string }
}

export type OpenCodeMemoryPrepareInput = {
  cwd: string
  modelId: string
  memory?: OpenCodeMemoryConversationConfig
  opencodeModelId?: string
  opencodeProviderId?: string
}

export type OpenCodeMemoryPreparedConfig = {
  autoCaptureModelId?: string
  autoCaptureProviderId?: string
  cleanup: () => void
  configPath?: string
  enabled: boolean
  globalConfig: OpenCodeMemoryGlobalConfig
  /** Identifies the memory plugin build in logs/fingerprints; set when memory is on. */
  pluginSpec?: string
  projectConfig: OpenCodeMemoryProjectConfig
  storagePath: string
}

type OpenCodeMemoryRuntimeEnv = Record<string, string>

function safeErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function serializeErrorDetail(error: unknown, seen = new WeakSet<object>()): unknown {
  if (!error || typeof error !== 'object') {
    return error
  }
  if (seen.has(error)) {
    return '[Circular]'
  }
  seen.add(error)

  if (error instanceof Error) {
    const errorRecord = error as Error & {
      address?: unknown
      cause?: unknown
      code?: unknown
      detail?: unknown
      errno?: unknown
      port?: unknown
      syscall?: unknown
    }
    return {
      name: error.name,
      message: error.message,
      stack: error.stack,
      ...(errorRecord.code === undefined ? {} : { code: errorRecord.code }),
      ...(errorRecord.errno === undefined ? {} : { errno: errorRecord.errno }),
      ...(errorRecord.syscall === undefined ? {} : { syscall: errorRecord.syscall }),
      ...(errorRecord.address === undefined ? {} : { address: errorRecord.address }),
      ...(errorRecord.port === undefined ? {} : { port: errorRecord.port }),
      ...(errorRecord.detail === undefined ? {} : { detail: serializeErrorDetail(errorRecord.detail, seen) }),
      ...(errorRecord.cause === undefined ? {} : { cause: serializeErrorDetail(errorRecord.cause, seen) })
    }
  }

  if (Array.isArray(error)) {
    return error.map((item) => serializeErrorDetail(item, seen))
  }

  return Object.fromEntries(
    Object.entries(error as Record<string, unknown>).map(([key, value]) => [key, serializeErrorDetail(value, seen)])
  )
}

function ensureDirSync(dir: string) {
  fs.mkdirSync(dir, { recursive: true })
}

function readJsonFile<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) {
      return fallback
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
    return parsed as T
  } catch (error) {
    logger.warn('Failed to read OpenCode memory JSON file', { error: safeErrorMessage(error), filePath })
    return fallback
  }
}

function writeJsonFile(filePath: string, value: unknown) {
  ensureDirSync(path.dirname(filePath))
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2), 'utf8')
}

function normalizePage(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 1
}

function normalizePageSize(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.min(Math.floor(value), 200) : 20
}

const OPENCODE_MEMORY_INTERNAL_PAGE_SIZE = 10_000

function asSuccess<T>(data: T): OpenCodeMemoryResult<T> {
  return { success: true, data }
}

function asError<T = never>(code: string, message: string, detail?: unknown): OpenCodeMemoryResult<T> {
  return { success: false, error: { code, message, ...(detail === undefined ? {} : { detail }) } }
}

function throwHandlerError(result: { detail?: unknown; error?: string }, fallbackMessage: string): never {
  const error = new Error(result.error || fallbackMessage) as Error & { detail?: unknown }
  if (result.detail !== undefined) {
    error.detail = result.detail
  }
  throw error
}

function projectPathsEqual(left?: string, right?: string) {
  const normalizedLeft = normalizeMemoryProjectPath(left)
  const normalizedRight = normalizeMemoryProjectPath(right)
  if (!normalizedLeft || !normalizedRight) {
    return false
  }
  return process.platform === 'win32'
    ? normalizedLeft.toLowerCase() === normalizedRight.toLowerCase()
    : normalizedLeft === normalizedRight
}

const EMBEDDING_DTYPE_MARKER = '.easyidea-embedding-dtype'

/**
 * New memory stores use the 8-bit embedding model (~140 MB first download instead of ~550 MB).
 * A store that already has vectors keeps the full-precision default, and the choice is remembered
 * next to the store so it never changes under existing vectors.
 */
function resolveEmbeddingDtype(storagePath: string): string | undefined {
  const marker = path.join(storagePath, EMBEDDING_DTYPE_MARKER)
  try {
    const saved = fs.readFileSync(marker, 'utf8').trim()
    if (saved) return saved === 'default' ? undefined : saved
  } catch {
    // not decided yet
  }
  let hasData = false
  try {
    hasData = fs.readdirSync(storagePath).some((name) => !name.startsWith('.'))
  } catch {
    hasData = false
  }
  const choice = hasData ? 'default' : 'q8'
  try {
    fs.mkdirSync(storagePath, { recursive: true })
    fs.writeFileSync(marker, choice, 'utf8')
  } catch {
    // best effort; the next write decides again
  }
  return choice === 'default' ? undefined : choice
}

/** Settings every EasyIdea-written opencode-mem file shares. */
function managedMemoryConfigBase(storagePath: string) {
  const embeddingDtype = resolveEmbeddingDtype(storagePath)
  return {
    $schema: 'https://github.com/tickernelz/opencode-mem/raw/main/config.schema.json',
    _easyideaManaged: true,
    // EasyIdea ships the plugin; opencode-mem must not update itself inside the app.
    autoUpdate: false,
    ...(embeddingDtype ? { embeddingDtype } : {}),
    showAutoCaptureToasts: false,
    showErrorToasts: false,
    showUserProfileToasts: false,
    storagePath,
    webServerEnabled: false
  }
}

export class OpenCodeMemoryService {
  private migratedLegacyBasePath = false

  getBasePath() {
    const basePath = path.join(app.getPath('userData'), OPENCODE_MEMORY_USER_DATA_DIRNAME)
    this.migrateLegacyBasePath(basePath)
    return basePath
  }

  getStoragePath() {
    return path.join(this.getBasePath(), 'data')
  }

  getStatePath() {
    return path.join(this.getBasePath(), 'settings.json')
  }

  getConfigPath(cwd: string) {
    return memoryProjectConfigPath(this.getBasePath(), this.normalizeProjectPath(cwd) || cwd)
  }

  normalizeProjectPath(projectPath?: string) {
    return normalizeMemoryProjectPath(projectPath)
  }

  getGlobalConfigPath() {
    return path.join(this.getBasePath(), OPENCODE_MEMORY_CONFIG_FILENAME)
  }

  /**
   * Environment for the OpenCode host: the patched opencode-mem reads its global settings and data from
   * EasyIdea's memory directory (never ~/.config/opencode or ~/.opencode-mem). Per-project settings are
   * found from the project folder (memoryPaths.ts), so nothing here is per conversation.
   */
  getRuntimeEnv(): OpenCodeMemoryRuntimeEnv {
    this.writeGlobalMemoryConfig(this.readGlobalConfig())
    return {
      [OPENCODE_MEMORY_ENV_CONFIG_DIR]: this.getBasePath(),
      [OPENCODE_MEMORY_ENV_CONFIG_FILE]: this.getGlobalConfigPath(),
      [OPENCODE_MEMORY_ENV_DATA_DIR]: this.getBasePath(),
      [OPENCODE_MEMORY_LOG_FILE_ENV]: this.getLogFilePath()
    }
  }

  getGlobalConfig(): OpenCodeMemoryGlobalConfig {
    const config = this.readGlobalConfig()
    this.writeGlobalMemoryConfig(config)
    return config
  }

  private readGlobalConfig(): OpenCodeMemoryGlobalConfig {
    const raw = readJsonFile<Partial<OpenCodeMemoryGlobalConfig>>(this.getStatePath(), {})
    return normalizeOpenCodeMemoryGlobalConfig({
      ...raw,
      storagePath: this.normalizeManagedStoragePath(raw.storagePath)
    })
  }

  updateGlobalConfig(patch: Partial<OpenCodeMemoryGlobalConfig>): OpenCodeMemoryResult<OpenCodeMemoryGlobalConfig> {
    try {
      const current = this.readGlobalConfig()
      const next = normalizeOpenCodeMemoryGlobalConfig({
        ...current,
        ...patch,
        storagePath: this.normalizeManagedStoragePath(patch.storagePath || current.storagePath)
      })
      writeJsonFile(this.getStatePath(), next)
      this.writeGlobalMemoryConfig(next)
      return asSuccess(next)
    } catch (error) {
      return asError('CONFIG_WRITE_FAILED', 'Failed to update EasyIdea memory settings.', serializeErrorDetail(error))
    }
  }

  normalizeProjectConfig(config?: Partial<OpenCodeMemoryProjectConfig> | null) {
    return normalizeOpenCodeMemoryProjectConfig(config)
  }

  /**
   * Writes this project's memory settings before a turn. The file is written even when memory is off, so
   * the engine (which reads it at the start of every turn) sees switches being turned off as well.
   */
  prepareForConversation(input: OpenCodeMemoryPrepareInput): OpenCodeMemoryPreparedConfig {
    const globalConfig = normalizeOpenCodeMemoryGlobalConfig({
      ...this.getGlobalConfig(),
      ...input.memory?.globalConfig
    })
    const projectConfig = normalizeOpenCodeMemoryProjectConversationConfig(input.memory?.projectConfig)
    const enabled = globalConfig.enabled || projectConfig.memoryEnabled
    const storagePath = globalConfig.storagePath || this.getStoragePath()
    const followOpenCode = enabled && globalConfig.providerMode === 'follow-opencode'
    const autoCaptureModelId = followOpenCode ? input.opencodeModelId : undefined
    const autoCaptureProviderId = followOpenCode ? input.opencodeProviderId : undefined

    let configPath: string | undefined
    try {
      configPath = this.writeMemoryConfig({
        autoCaptureModelId,
        autoCaptureProviderId,
        cwd: input.cwd,
        globalConfig,
        projectConfig,
        storagePath
      })
    } catch (error) {
      logger.warn('Failed to write project memory settings', { error: safeErrorMessage(error) })
    }

    return {
      autoCaptureModelId,
      autoCaptureProviderId,
      cleanup: () => undefined,
      ...(enabled && configPath ? { configPath } : {}),
      enabled,
      globalConfig,
      ...(enabled ? { pluginSpec: `${OPENCODE_MEMORY_PACKAGE_NAME}@${OPENCODE_MEMORY_PACKAGE_VERSION}/v2` } : {}),
      projectConfig,
      storagePath
    }
  }

  buildConfigFingerprint(
    prepared: Pick<
      OpenCodeMemoryPreparedConfig,
      'enabled' | 'globalConfig' | 'pluginSpec' | 'projectConfig' | 'storagePath'
    >
  ) {
    return {
      enabled: prepared.enabled,
      global: {
        autoLearnProfile: prepared.globalConfig.autoLearnProfile,
        enabled: prepared.globalConfig.enabled,
        opencodeModel: prepared.globalConfig.opencodeModel || '',
        opencodeProvider: prepared.globalConfig.opencodeProvider || '',
        providerMode: prepared.globalConfig.providerMode
      },
      pluginSpec: prepared.pluginSpec || '',
      project: prepared.projectConfig,
      storagePath: prepared.storagePath
    }
  }

  /** Where the app's opencode-mem package is (it is a regular dependency loaded by the OpenCode host). */
  resolveMemoryPackage(): { candidates: string[]; packageDir?: string; version?: string } {
    const appPath = typeof app.getAppPath === 'function' ? app.getAppPath() : process.cwd()
    const candidates = Array.from(
      new Set(
        [appPath, process.cwd()].map((root) =>
          path.join(root, 'node_modules', OPENCODE_MEMORY_PACKAGE_NAME, 'package.json')
        )
      )
    )
    for (const candidate of candidates) {
      try {
        const version = JSON.parse(fs.readFileSync(candidate, 'utf8'))?.version
        return { candidates, packageDir: path.dirname(candidate), version }
      } catch {
        // try the next location
      }
    }
    return { candidates }
  }

  async health(input?: {
    cwd?: string
    projectConfig?: Partial<OpenCodeMemoryProjectConfig>
  }): Promise<OpenCodeMemoryResult<OpenCodeMemoryHealth>> {
    try {
      const globalConfig = this.getGlobalConfig()
      const projectConfig = this.normalizeProjectConfig(input?.projectConfig)
      const memoryPackage = this.resolveMemoryPackage()
      const storagePath = globalConfig.storagePath || this.getStoragePath()
      const errors: string[] = []
      if (!memoryPackage.packageDir) {
        errors.push(
          `The memory plugin (${OPENCODE_MEMORY_PACKAGE_NAME}) is missing. Checked: ${memoryPackage.candidates.join(', ')}`
        )
      } else if (memoryPackage.version !== OPENCODE_MEMORY_PACKAGE_VERSION) {
        errors.push(
          `Expected ${OPENCODE_MEMORY_PACKAGE_NAME}@${OPENCODE_MEMORY_PACKAGE_VERSION}, found ${memoryPackage.version || 'unknown'}`
        )
      }
      const engine = await this.engineStatus()
      if (engine?.loadError) {
        errors.push(`The memory plugin failed to load in the AI engine: ${engine.loadError}`)
      }
      if (engine?.embedding?.error) {
        errors.push(`The memory embedding model is unavailable: ${engine.embedding.error}`)
      }
      const configPath = input?.cwd
        ? this.getConfigPath(this.normalizeProjectPath(input.cwd) || input.cwd)
        : this.getGlobalConfigPath()
      return asSuccess({
        available: errors.length === 0,
        configPath,
        enabled: globalConfig.enabled || projectConfig.memoryEnabled,
        globalEnabled: globalConfig.enabled,
        packageVersion: memoryPackage.version || OPENCODE_MEMORY_PACKAGE_VERSION,
        pluginPath: memoryPackage.packageDir,
        projectEnabled: projectConfig.memoryEnabled,
        storagePath,
        ...(errors.length > 0 ? { errors } : {})
      })
    } catch (error) {
      return asError('HEALTH_FAILED', 'Failed to check EasyIdea memory health.', serializeErrorDetail(error))
    }
  }

  async list(request: OpenCodeMemoryListRequest = {}): Promise<OpenCodeMemoryResult<OpenCodeMemoryPaginatedResponse>> {
    const projectPath = this.normalizeProjectPath(request.projectPath)
    return this.callHandlers(
      async (handlers) => {
        const page = normalizePage(request.page)
        const pageSize = normalizePageSize(request.pageSize)
        const response = await this.listFilteredMemories(handlers, {
          ...request,
          page,
          pageSize,
          projectPath
        })

        return response
      },
      { cwd: projectPath }
    )
  }

  async search(request: OpenCodeMemoryListRequest): Promise<OpenCodeMemoryResult<OpenCodeMemoryPaginatedResponse>> {
    return this.list({ ...request, query: request.query || '' })
  }

  async add(request: OpenCodeMemoryMutationRequest): Promise<OpenCodeMemoryResult<{ id: string }>> {
    const projectPath = this.normalizeProjectPath(request.projectPath)
    return this.callHandlers(
      async (handlers) => {
        const content = request.content?.trim()
        if (!content) {
          throw new Error('Memory content is required.')
        }
        const tag = await this.resolveTagForScope(request.scope || 'project', projectPath)
        if (!tag) {
          throw new Error('Project path is required for project memory.')
        }
        const tagInfo = await this.resolveTagInfo(request.scope || 'project', projectPath)
        const result = await handlers.handleAddMemory({
          content,
          containerTag: tag,
          displayName: tagInfo.displayName,
          gitRepoUrl: tagInfo.gitRepoUrl,
          projectName: request.projectName || tagInfo.projectName,
          projectPath: projectPath || tagInfo.projectPath,
          tags: request.tags,
          type: request.type,
          userEmail: tagInfo.userEmail,
          userName: tagInfo.userName
        })
        if (!result.success || !result.data?.id) {
          throwHandlerError(result, 'Failed to add memory.')
        }
        return result.data
      },
      { cwd: projectPath }
    )
  }

  async update(request: OpenCodeMemoryMutationRequest): Promise<OpenCodeMemoryResult<void>> {
    return this.callHandlers(async (handlers) => {
      const id = request.id
      if (!id) {
        throw new Error('Memory id is required.')
      }
      const hasContentUpdate = request.content !== undefined || request.tags !== undefined || request.type !== undefined
      const clientResult = hasContentUpdate
        ? await this.callMemoryClient<unknown>((client) =>
            client.updateMemory(id, {
              content: request.content,
              tags: request.tags,
              type: request.type
            })
          )
        : undefined
      const result = hasContentUpdate
        ? clientResult ||
          (await handlers.handleUpdateMemory(id, {
            content: request.content,
            tags: request.tags,
            type: request.type
          }))
        : { success: true }
      if (!result.success) {
        throwHandlerError(result, 'Failed to update memory.')
      }
      if (request.enabled !== undefined) {
        const enabledResult = await this.engineCall<OpenCodeMemoryHandlerResult>('easyidea.setMemoryEnabled', [
          id,
          Boolean(request.enabled)
        ])
        if (!enabledResult?.success) {
          throwHandlerError(enabledResult || {}, 'Failed to update memory enabled state.')
        }
      }
    })
  }

  async delete(request: OpenCodeMemoryMutationRequest): Promise<OpenCodeMemoryResult<unknown>> {
    return this.callHandlers(async (handlers) => {
      const id = request.id
      if (!id) {
        throw new Error('Memory id is required.')
      }
      const clientResult = await this.callMemoryClient<unknown>((client) => client.deleteMemory?.(id))
      const result = clientResult || (await handlers.handleDeleteMemory(id, true))
      if (!result.success) {
        throwHandlerError(result, 'Failed to delete memory.')
      }
      return result.data
    })
  }

  async bulkDelete(request: OpenCodeMemoryMutationRequest): Promise<OpenCodeMemoryResult<unknown>> {
    return this.callHandlers(async (handlers) => {
      if (!request.ids?.length) {
        throw new Error('Memory ids are required.')
      }
      let deleted = 0
      for (const id of request.ids) {
        const clientResult = await this.callMemoryClient<unknown>((client) => client.deleteMemory?.(id))
        if (clientResult?.success) {
          deleted += 1
          continue
        }
        const fallback = await handlers.handleDeleteMemory(id, true)
        if (fallback.success) {
          deleted += 1
        }
      }
      return { deleted }
    })
  }

  async pin(request: OpenCodeMemoryMutationRequest): Promise<OpenCodeMemoryResult<void>> {
    return this.callHandlers(async (handlers) => {
      if (!request.id) {
        throw new Error('Memory id is required.')
      }
      const result = await handlers.handlePinMemory(request.id)
      if (!result.success) {
        throwHandlerError(result, 'Failed to pin memory.')
      }
    })
  }

  async unpin(request: OpenCodeMemoryMutationRequest): Promise<OpenCodeMemoryResult<void>> {
    return this.callHandlers(async (handlers) => {
      if (!request.id) {
        throw new Error('Memory id is required.')
      }
      const result = await handlers.handleUnpinMemory(request.id)
      if (!result.success) {
        throwHandlerError(result, 'Failed to unpin memory.')
      }
    })
  }

  async stats(): Promise<OpenCodeMemoryResult<OpenCodeMemoryStats>> {
    return this.callHandlers(async (handlers) => {
      const [all, global] = await Promise.all([
        this.listFilteredMemories(handlers, {
          includePrompts: false,
          page: 1,
          pageSize: OPENCODE_MEMORY_INTERNAL_PAGE_SIZE,
          scope: 'all'
        }),
        this.listFilteredMemories(handlers, {
          includePrompts: false,
          page: 1,
          pageSize: OPENCODE_MEMORY_INTERNAL_PAGE_SIZE,
          scope: 'global'
        })
      ])
      const userTotal = global.total
      const projectTotal = Math.max(all.total - userTotal, 0)
      const byType = all.items.reduce<Record<string, number>>((acc, item) => {
        const type = item.memoryType || item.type || 'memory'
        acc[type] = (acc[type] || 0) + 1
        return acc
      }, {})

      return {
        total: projectTotal + userTotal,
        byScope: {
          project: projectTotal,
          user: userTotal
        },
        byType
      }
    })
  }

  async profile(): Promise<OpenCodeMemoryResult<unknown>> {
    return this.callHandlers(async (handlers) => {
      const result = await handlers.handleGetUserProfile()
      if (!result.success) {
        throwHandlerError(result, 'Failed to load memory profile.')
      }
      return result.data ?? null
    })
  }

  async export(
    request: OpenCodeMemoryListRequest = {}
  ): Promise<OpenCodeMemoryResult<{ exportedAt: string; items: OpenCodeMemoryRecord[] }>> {
    const projectPath = this.normalizeProjectPath(request.projectPath)
    return this.callHandlers(
      async (handlers) => {
        const result = await this.listFilteredMemories(handlers, {
          ...request,
          includePrompts: false,
          page: 1,
          pageSize: OPENCODE_MEMORY_INTERNAL_PAGE_SIZE,
          projectPath
        })
        return {
          exportedAt: new Date().toISOString(),
          items: result.items
        }
      },
      { cwd: projectPath }
    )
  }

  async clearAll(request: OpenCodeMemoryListRequest = {}): Promise<OpenCodeMemoryResult<{ deleted: number }>> {
    const projectPath = this.normalizeProjectPath(request.projectPath)
    return this.callHandlers(
      async (handlers) => {
        const listed = await this.listFilteredMemories(handlers, {
          ...request,
          includePrompts: false,
          page: 1,
          pageSize: OPENCODE_MEMORY_INTERNAL_PAGE_SIZE,
          projectPath
        })
        const ids = listed.items
          .filter((item) => item.type !== 'prompt')
          .map((item) => item.id)
          .filter(Boolean)
        let deleted = 0
        for (const id of ids) {
          const clientResult = await this.callMemoryClient<unknown>((client) => client.deleteMemory?.(id))
          if (clientResult?.success) {
            deleted += 1
            continue
          }
          const fallback = await handlers.handleDeleteMemory(id, true)
          if (fallback.success) {
            deleted += 1
          }
        }
        return { deleted }
      },
      { cwd: projectPath }
    )
  }

  private writeMemoryConfig(input: {
    autoCaptureModelId?: string
    autoCaptureProviderId?: string
    cwd: string
    globalConfig: OpenCodeMemoryGlobalConfig
    projectConfig: OpenCodeMemoryProjectConfig
    storagePath: string
  }) {
    const configPath = this.getConfigPath(input.cwd)
    ensureDirSync(path.dirname(configPath))
    ensureDirSync(input.storagePath)

    const useCustomProvider = input.globalConfig.providerMode === 'custom-opencode'
    const opencodeProvider = useCustomProvider ? input.globalConfig.opencodeProvider : input.autoCaptureProviderId
    const opencodeModel = useCustomProvider ? input.globalConfig.opencodeModel : input.autoCaptureModelId
    const projectEnabled = input.projectConfig.memoryEnabled
    const projectCaptureEnabled = projectEnabled && input.projectConfig.autoCaptureEnabled
    const globalLearningEnabled = input.globalConfig.enabled && input.globalConfig.autoLearnProfile
    const projectInjectionEnabled = projectEnabled && input.projectConfig.injectProjectMemoryEnabled
    const globalInjectionEnabled = input.globalConfig.enabled

    const config = {
      ...managedMemoryConfigBase(input.storagePath),
      // opencode-mem 2.4x runs profile learning only after its auto-capture pass, so learning follows the
      // project's auto-capture switch; the interval keeps it off when only capture is wanted.
      autoCaptureEnabled: projectCaptureEnabled,
      userProfileAnalysisInterval: globalLearningEnabled ? PROFILE_LEARNING_INTERVAL : PROFILE_LEARNING_OFF_INTERVAL,
      chatMessage: {
        // Prompt capture needs chatMessage on; maxMemories 0 keeps project recall out of the prompt.
        enabled: projectInjectionEnabled || globalInjectionEnabled || projectCaptureEnabled,
        excludeCurrentSession: true,
        injectOn: 'first',
        maxMemories: projectInjectionEnabled ? MEMORY_INJECTION_LIMIT : 0,
        // Relevant memories first, topped up with the most recent ones (2.17 injected the most recent).
        recall: 'both'
      },
      compaction: {
        enabled: projectEnabled,
        memoryLimit: 10
      },
      injectProfile: input.globalConfig.enabled,
      memory: {
        defaultScope: 'project'
      },
      // Read by the host (host/memory.ts readMemoryPolicy): tool availability and global-memory injection.
      easyidea: {
        autoCaptureProjectEnabled: projectCaptureEnabled,
        autoLearnProfileEnabled: globalLearningEnabled,
        globalMemoryEnabled: globalInjectionEnabled,
        injectProjectMemoryEnabled: projectInjectionEnabled,
        managed: true,
        projectMemoryEnabled: projectEnabled
      },
      ...(opencodeProvider && opencodeModel ? { opencodeModel, opencodeProvider } : {})
    }

    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8')
    return configPath
  }

  private writeGlobalMemoryConfig(globalConfig: OpenCodeMemoryGlobalConfig) {
    const storagePath = globalConfig.storagePath || this.getStoragePath()
    const globalLearningEnabled = globalConfig.enabled && globalConfig.autoLearnProfile
    ensureDirSync(this.getBasePath())
    ensureDirSync(storagePath)

    const config = {
      ...managedMemoryConfigBase(storagePath),
      autoCaptureEnabled: false,
      userProfileAnalysisInterval: globalLearningEnabled ? PROFILE_LEARNING_INTERVAL : PROFILE_LEARNING_OFF_INTERVAL,
      chatMessage: {
        enabled: globalConfig.enabled,
        excludeCurrentSession: true,
        injectOn: 'first',
        maxMemories: 0
      },
      compaction: {
        enabled: false,
        memoryLimit: 10
      },
      injectProfile: globalConfig.enabled,
      memory: {
        defaultScope: 'project'
      },
      easyidea: {
        autoCaptureProjectEnabled: false,
        autoLearnProfileEnabled: globalLearningEnabled,
        globalMemoryEnabled: globalConfig.enabled,
        injectProjectMemoryEnabled: false,
        managed: true,
        projectMemoryEnabled: false
      },
      ...(globalConfig.providerMode === 'custom-opencode' && globalConfig.opencodeProvider && globalConfig.opencodeModel
        ? {
            opencodeModel: globalConfig.opencodeModel,
            opencodeProvider: globalConfig.opencodeProvider
          }
        : {})
    }

    fs.writeFileSync(this.getGlobalConfigPath(), JSON.stringify(config, null, 2), 'utf8')
  }

  private getLogFilePath() {
    const baseLogsDir =
      typeof loggerService.getLogsDir === 'function'
        ? loggerService.getLogsDir()
        : path.join(app.getPath('userData'), 'logs')
    return path.join(baseLogsDir, OPENCODE_MEMORY_LOG_DIRNAME, 'opencode-mem.log')
  }

  /** One memory operation in the OpenCode host (host/memory.ts EasyIdeaMemoryRuntime.handle). */
  private async engineCall<T>(op: string, args: unknown[] = [], directory?: string): Promise<T> {
    const { openCodeFetch } = await import('./opencode/OpenCodeHostService')
    const response = await openCodeFetch(`${OPENCODE_INPROC_ORIGIN}/easyidea/memory`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op, args, ...(directory ? { directory } : {}) })
    })
    const payload = (await response.json().catch(() => undefined)) as
      | { ok: true; result: T }
      | { ok: false; error?: string }
      | undefined
    if (!payload || payload.ok !== true) {
      throw new Error(
        (payload as { error?: string })?.error || `Memory engine request failed (HTTP ${response.status})`
      )
    }
    return payload.result
  }

  /** Engine status when the engine is already running (the health check must not start it). */
  private async engineStatus(): Promise<OpenCodeMemoryEngineStatus | undefined> {
    try {
      const { openCodeHostService } = await import('./opencode/OpenCodeHostService')
      if (!openCodeHostService.getReadyInfo()) return undefined
      return await this.engineCall<OpenCodeMemoryEngineStatus>('status')
    } catch (error) {
      logger.warn('Failed to read memory engine status', { error: safeErrorMessage(error) })
      return undefined
    }
  }

  private engineHandlers(directory?: string): ApiHandlersModule {
    return new Proxy({} as ApiHandlersModule, {
      get: (_target, name) =>
        typeof name === 'string'
          ? (...args: unknown[]) => this.engineCall(`handlers.${name}`, args, directory)
          : undefined
    })
  }

  private async callHandlers<T>(
    operation: (handlers: ApiHandlersModule) => Promise<T> | T,
    options?: { cwd?: string }
  ): Promise<OpenCodeMemoryResult<T>> {
    try {
      return asSuccess(await operation(this.engineHandlers(options?.cwd)))
    } catch (error) {
      const detail = serializeErrorDetail(error)
      logger.warn('OpenCode memory operation failed', { detail, error: safeErrorMessage(error) })
      return asError('OPENCODE_MEMORY_OPERATION_FAILED', safeErrorMessage(error), detail)
    }
  }

  private async callMemoryClient<T>(
    operation: (
      client: MemoryClientApi
    ) => Promise<OpenCodeMemoryHandlerResult<T> | undefined> | OpenCodeMemoryHandlerResult<T> | undefined,
    options?: { cwd?: string }
  ) {
    try {
      const client: MemoryClientApi = {
        deleteMemory: (memoryId) => this.engineCall('client.deleteMemory', [memoryId], options?.cwd),
        updateMemory: (memoryId, data) => this.engineCall('client.updateMemory', [memoryId, data], options?.cwd)
      }
      return await operation(client)
    } catch (error) {
      logger.warn('OpenCode memory client fallback failed', {
        detail: serializeErrorDetail(error),
        error: safeErrorMessage(error)
      })
      return undefined
    }
  }

  private async listFilteredMemories(
    handlers: ApiHandlersModule,
    request: OpenCodeMemoryListRequest & { page: number; pageSize: number }
  ): Promise<OpenCodeMemoryPaginatedResponse> {
    const tag = await this.resolveTagForScope(request.scope, request.projectPath)
    const includePrompts = request.includePrompts ?? request.scope !== 'global'
    const query = request.query?.trim()
    const result = await handlers.handleListMemories(tag, 1, OPENCODE_MEMORY_INTERNAL_PAGE_SIZE, includePrompts)

    if (!result.success) {
      throwHandlerError(result, 'Failed to list memories.')
    }

    const raw = this.annotateMemoryResponse(
      result.data || {
        items: [],
        page: 1,
        pageSize: OPENCODE_MEMORY_INTERNAL_PAGE_SIZE,
        total: 0,
        totalPages: 0
      }
    )

    const scoped = this.filterResponseByScope(raw, {
      page: request.page,
      pageSize: request.pageSize,
      projectPath: request.projectPath,
      scope: request.scope
    })

    return query ? this.filterResponseByQuery(scoped, query, request) : scoped
  }

  private annotateMemoryResponse(response: OpenCodeMemoryPaginatedResponse): OpenCodeMemoryPaginatedResponse {
    return {
      ...response,
      items: response.items.map((item) => {
        if (item.type === 'prompt') {
          return item
        }
        return {
          ...item,
          enabled: item.metadata?.disabled !== true && item.metadata?.enabled !== false
        }
      })
    }
  }

  private filterResponseByQuery(
    response: OpenCodeMemoryPaginatedResponse,
    query: string,
    request: { page: number; pageSize: number }
  ): OpenCodeMemoryPaginatedResponse {
    const normalizedQuery = query.toLowerCase()
    const items = response.items.filter((item) => {
      const haystack = [
        item.content,
        item.projectName,
        item.displayName,
        item.userName,
        item.userEmail,
        item.enabled === false ? 'disabled stopped paused off' : 'enabled active on',
        ...(item.tags || []),
        item.metadata ? JSON.stringify(item.metadata) : ''
      ]
        .filter(Boolean)
        .join('\n')
        .toLowerCase()
      return haystack.includes(normalizedQuery)
    })
    const total = items.length
    const offset = (request.page - 1) * request.pageSize
    return {
      items: items.slice(offset, offset + request.pageSize),
      page: request.page,
      pageSize: request.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / request.pageSize))
    }
  }

  private filterResponseByScope(
    response: OpenCodeMemoryPaginatedResponse,
    request: { page: number; pageSize: number; projectPath?: string; scope?: OpenCodeMemoryScope }
  ): OpenCodeMemoryPaginatedResponse {
    if (request.scope !== 'all' && request.scope !== 'project' && request.scope !== 'global') {
      return response
    }

    const matchesScope = (item: OpenCodeMemoryRecord) => {
      if (request.scope === 'global') {
        return item.type !== 'prompt' && !item.projectPath
      }

      if (request.scope === 'project') {
        if (request.projectPath) {
          return projectPathsEqual(item.projectPath, request.projectPath)
        }
        return Boolean(item.projectPath)
      }

      return true
    }
    const items = response.items.filter(matchesScope)
    const total = items.length
    const offset = (request.page - 1) * request.pageSize
    return {
      items: items.slice(offset, offset + request.pageSize),
      page: request.page,
      pageSize: request.pageSize,
      total,
      totalPages: Math.ceil(total / request.pageSize)
    }
  }

  private async resolveTagForScope(scope: OpenCodeMemoryScope = 'project', projectPath?: string) {
    if (scope === 'all') {
      return undefined
    }
    const tagInfo = await this.resolveTagInfo(scope, projectPath)
    return tagInfo.tag
  }

  private async resolveTagInfo(scope: OpenCodeMemoryScope = 'project', projectPath?: string) {
    if (scope === 'global') {
      const directory = this.normalizeProjectPath(projectPath)
      return await this.engineCall<OpenCodeMemoryTagInfo>(
        'tags.getUserTagInfo',
        directory ? [directory] : [],
        directory
      )
    }
    if (!projectPath) {
      throw new Error('Project path is required for project memory.')
    }
    const directory = this.normalizeProjectPath(projectPath) || projectPath
    return await this.engineCall<OpenCodeMemoryTagInfo>('tags.getProjectTagInfo', [directory], directory)
  }

  private migrateLegacyBasePath(basePath: string) {
    if (this.migratedLegacyBasePath) {
      return
    }
    this.migratedLegacyBasePath = true
    const legacyBasePath = path.join(app.getPath('userData'), OPENCODE_MEMORY_LEGACY_USER_DATA_DIRNAME)
    if (basePath === legacyBasePath || !fs.existsSync(legacyBasePath) || fs.existsSync(basePath)) {
      return
    }
    try {
      fs.renameSync(legacyBasePath, basePath)
    } catch (error) {
      logger.warn('Failed to migrate legacy OpenCode memory data directory', {
        error: safeErrorMessage(error),
        legacyBasePath,
        targetBasePath: basePath
      })
    }
  }

  private normalizeManagedStoragePath(storagePath?: string) {
    if (!storagePath) {
      return this.getStoragePath()
    }
    const legacyBasePath = path.join(app.getPath('userData'), OPENCODE_MEMORY_LEGACY_USER_DATA_DIRNAME)
    const normalizedLegacyBasePath = path.normalize(legacyBasePath)
    const normalizedStoragePath = path.normalize(storagePath)
    if (
      normalizedStoragePath === normalizedLegacyBasePath ||
      normalizedStoragePath.startsWith(`${normalizedLegacyBasePath}${path.sep}`)
    ) {
      return path.join(this.getBasePath(), path.relative(legacyBasePath, storagePath))
    }
    return storagePath
  }
}

export const openCodeMemoryService = new OpenCodeMemoryService()
