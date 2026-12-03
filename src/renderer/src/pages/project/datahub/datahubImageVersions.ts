import type { DatahubItem } from '@renderer/types/easyidea'

export type DatahubImageVersionSource =
  | 'ai_generate'
  | 'ai_edit'
  | 'user_upload'
  | 'canvas_render'
  | 'manual'
  | 'existing'

export interface DatahubImageVersion {
  id: string
  source: DatahubImageVersionSource
  imagePath: string
  /** 建版本时画布 diagram.drawio 的快照文件；回滚时画布随图片一并恢复 */
  diagramXmlPath?: string
  note?: string
  createdAt: string
}

export interface DatahubImageVersionCaptureOptions {
  versionSource?: DatahubImageVersionSource
  versionNote?: string
  /** 新版本创建后把画布同步版本对齐到该版本（如手动存档且此前已对齐） */
  alignCanvas?: boolean
}

const IMMUTABLE_VERSION_DIR_PATTERN = /[\\/](image-generations|versions|uploads)[\\/]/i
const ITEM_DIR_PATTERN = /^(.*?[\\/]datahub[\\/][^\\/]+)[\\/]/i

export function newDatahubImageVersionId(): string {
  return `ver_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

export function parseDatahubImageVersions(json?: string): DatahubImageVersion[] {
  if (!json?.trim()) return []
  try {
    const parsed = JSON.parse(json)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (entry): entry is DatahubImageVersion =>
        !!entry && typeof entry === 'object' && typeof entry.id === 'string' && typeof entry.imagePath === 'string'
    )
  } catch {
    return []
  }
}

export function getDatahubCurrentVersion(
  item?: Pick<DatahubItem, 'imageVersionsJson' | 'currentVersionId'> | null
): DatahubImageVersion | null {
  if (!item?.currentVersionId) return null
  return parseDatahubImageVersions(item.imageVersionsJson).find((entry) => entry.id === item.currentVersionId) || null
}

/** 画布是否落后于当前主图版本（有主图版本但画布未同步）。 */
export function isDatahubCanvasStale(
  item?: Pick<DatahubItem, 'currentVersionId' | 'canvasSyncedVersionId'> | null
): boolean {
  if (!item?.currentVersionId) return false
  return item.canvasSyncedVersionId !== item.currentVersionId
}

function normalizePathForCompare(path: string): string {
  return path.replace(/\\/g, '/').trim().toLowerCase()
}

function getPathExtension(path: string): string {
  const match = path
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    ?.match(/(\.[A-Za-z0-9]+)$/)
  return match?.[1]?.toLowerCase() || '.png'
}

function deriveItemDirFromImagePath(imagePath: string): string {
  const match = imagePath.match(ITEM_DIR_PATTERN)
  return match?.[1] || ''
}

/** 位于共享可覆写路径（如 final.png）的图片需要先快照，避免后续覆写丢失历史。 */
function isMutableSharedPath(imagePath: string): boolean {
  return !IMMUTABLE_VERSION_DIR_PATTERN.test(imagePath)
}

/** 是否位于不可变版本目录（image-generations/versions/uploads）；渲染输出禁止写入这些目录。 */
export function isDatahubImmutableVersionPath(imagePath: string): boolean {
  return IMMUTABLE_VERSION_DIR_PATTERN.test(imagePath)
}

async function snapshotImageFile(imagePath: string): Promise<string> {
  const itemDir = deriveItemDirFromImagePath(imagePath)
  if (!itemDir) return imagePath

  const versionsDir = `${itemDir}/versions`
  const targetPath = `${versionsDir}/${newDatahubImageVersionId()}${getPathExtension(imagePath)}`
  try {
    await window.api.file.mkdir(versionsDir).catch(() => {})
    const result = await window.api.copy(imagePath, targetPath)
    if (result && typeof result === 'object' && 'success' in result && !result.success) {
      return imagePath
    }
    return targetPath
  } catch {
    return imagePath
  }
}

/** 快照当前画布 diagram.drawio 到 versions 目录；无画布或失败时返回 undefined。 */
async function snapshotDiagramFile(diagramXmlPath: string | undefined, entryId: string): Promise<string | undefined> {
  const sourcePath = (diagramXmlPath || '').trim()
  if (!sourcePath) return undefined
  const itemDir = deriveItemDirFromImagePath(sourcePath)
  if (!itemDir) return undefined

  const versionsDir = `${itemDir}/versions`
  const targetPath = `${versionsDir}/${entryId}.drawio`
  try {
    await window.api.file.mkdir(versionsDir).catch(() => {})
    const result = await window.api.copy(sourcePath, targetPath)
    if (result && typeof result === 'object' && 'success' in result && !result.success) {
      return undefined
    }
    return targetPath
  } catch {
    return undefined
  }
}

/**
 * 主图变更时的中央版本捕获：由 CrossModuleService.datahubUpdateItem 调用。
 * 返回需要合并进本次 DB 更新的版本字段；无主图变更时返回 null。
 */
export async function captureDatahubImageVersionFields(
  item: DatahubItem,
  updates: { renderedImagePath?: string; userReplacedImagePath?: string },
  options?: DatahubImageVersionCaptureOptions
): Promise<Partial<DatahubItem> | null> {
  const nextUserReplaced = typeof updates.userReplacedImagePath === 'string' ? updates.userReplacedImagePath.trim() : ''
  const nextRendered = typeof updates.renderedImagePath === 'string' ? updates.renderedImagePath.trim() : ''
  const newPath = nextUserReplaced || nextRendered
  if (!newPath) return null

  const versions = parseDatahubImageVersions(item.imageVersionsJson)
  const existing = versions.find(
    (entry) => normalizePathForCompare(entry.imagePath) === normalizePathForCompare(newPath)
  )

  // 回滚 / 重复提交同一份不可变版本文件：只移动当前版本指针，不新增记录。
  // 仅在调用方未显式声明来源时按回滚处理；显式来源（如 canvas_render）意味着文件内容
  // 被覆写成了新内容，必须按新版本捕获，否则画布同步版本永远无法对齐。
  if (existing && !isMutableSharedPath(newPath) && !options?.versionSource) {
    if (item.currentVersionId === existing.id) return null
    return { currentVersionId: existing.id }
  }

  const fields: Partial<DatahubItem> = {}
  const now = new Date().toISOString()

  // 首次捕获时把旧主图补录为基线版本，保证可以回滚到改动前。
  const previousPath = String(item.userReplacedImagePath || item.renderedImagePath || '').trim()
  if (
    versions.length === 0 &&
    previousPath &&
    normalizePathForCompare(previousPath) !== normalizePathForCompare(newPath)
  ) {
    const baselineId = newDatahubImageVersionId()
    const baselinePath = isMutableSharedPath(previousPath) ? await snapshotImageFile(previousPath) : previousPath
    versions.push({
      id: baselineId,
      source: 'existing',
      imagePath: baselinePath,
      diagramXmlPath: await snapshotDiagramFile(item.diagramXmlPath, baselineId),
      createdAt: item.updatedAt || now
    })
  }

  // 已有条目指向同一路径（说明该文件被覆写）时也要快照，避免两个版本共享同一文件。
  const entryId = newDatahubImageVersionId()
  const archivedPath = isMutableSharedPath(newPath) || existing ? await snapshotImageFile(newPath) : newPath
  const entry: DatahubImageVersion = {
    id: entryId,
    source: options?.versionSource || (nextUserReplaced && !nextRendered ? 'user_upload' : 'ai_generate'),
    imagePath: archivedPath,
    diagramXmlPath: await snapshotDiagramFile(item.diagramXmlPath, entryId),
    note: options?.versionNote?.trim() || undefined,
    createdAt: now
  }
  versions.push(entry)

  fields.imageVersionsJson = JSON.stringify(versions)
  fields.currentVersionId = entry.id
  if (entry.source === 'canvas_render' || options?.alignCanvas) {
    fields.canvasSyncedVersionId = entry.id
  }

  // AI 出图/画布出图成为新主图时清掉旧的人工替换图，避免旧图继续覆盖显示。
  if (nextRendered && !nextUserReplaced && item.userReplacedImagePath) {
    fields.userReplacedImagePath = ''
  }

  return fields
}
