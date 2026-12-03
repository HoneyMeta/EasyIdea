/**
 * Project Export/Import Service
 * 用于将项目数据导出到 .easyidea/db_backup.json 并支持从目录导入项目
 */
import { db } from '@renderer/databases'
import { loggerService } from '@renderer/services/LoggerService'
import type {
  Author,
  DatahubItem,
  IdeaAnnotation,
  IdeaMap,
  IdeaSnapshot,
  ModuleChatSession,
  Project,
  Reference,
  ReportItem,
  ReportRelease,
  ResearchWorkflowRun,
  WritingItem,
  WritingSnapshot
} from '@renderer/types/easyidea'
import type { ResearchWorkflowArtifactRef, ResearchWorkflowStageState } from '@shared/researchWorkflow'
import { v4 as uuid } from 'uuid'

import { ensureProjectInitialArchive } from './ProjectGitArchiveService'
import {
  buildMainWritingItem,
  getDefaultMainWritingFolderPath,
  initializeMainWritingFolder
} from './WritingItemService'

const BACKUP_FILE_NAME = 'db_backup.json'
const EASYIDEA_DIR = '.easyidea'
const BACKUP_VERSION = 1
const logger = loggerService.withContext('ProjectExportService')
export const PLAIN_PROJECT_IMPORT_EXCLUDED_DIRECTORIES = [
  '.git',
  '.easyidea',
  'node_modules',
  'dist',
  'build',
  '.next',
  '.nuxt',
  'coverage',
  '.cache',
  '.idea',
  '.vscode'
] as const
// custom：用户自定义文件夹（如一个项目里的多个课题），各模块不读取，内部层级原样保留
export const PLAIN_PROJECT_IMPORT_CUSTOM_ROOT = 'custom'
const PLAIN_PROJECT_IMPORT_TARGET_KEYS = new Set([
  'codes',
  'papers',
  'references',
  'reports',
  'datahub',
  PLAIN_PROJECT_IMPORT_CUSTOM_ROOT
])
const IMPORT_FOLDER_NAME_MAX_LENGTH = 60

const IMPORT_FOLDER_NAME_INVALID_CHARS = /[<>:"/\\|?*\u0000-\u001f]/
const WINDOWS_RESERVED_FOLDER_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i

export type ImportFolderNameError = 'empty' | 'tooLong' | 'invalidChars' | 'reserved' | 'duplicate'

/** 校验导入向导里新建的文件夹名（Windows 规则，跨平台都安全） */
export function validateImportFolderName(rawName: string, siblingNames: string[] = []): ImportFolderNameError | null {
  const name = rawName.trim()
  if (!name) return 'empty'
  if (name.length > IMPORT_FOLDER_NAME_MAX_LENGTH) return 'tooLong'
  if (IMPORT_FOLDER_NAME_INVALID_CHARS.test(name)) return 'invalidChars'
  if (name.startsWith('.') || name.endsWith('.') || WINDOWS_RESERVED_FOLDER_NAME.test(name)) return 'reserved'
  const lower = name.toLowerCase()
  if (siblingNames.some((sibling) => sibling.trim().toLowerCase() === lower)) return 'duplicate'
  return null
}
const IMPORT_STRUCTURE_DIRECTORIES = [
  'codes',
  'codes/src',
  'codes/data',
  'codes/models',
  'codes/outputs',
  'codes/_others',
  'papers',
  'papers/main',
  'papers/figures',
  'papers/tables',
  'references',
  'reports',
  'reports/slides',
  'reports/pptx',
  'datahub',
  'datahub/charts',
  'datahub/images',
  '.easyidea'
] as const

/** 项目备份数据结构 */
export interface ProjectBackupData {
  version: number
  exportedAt: string
  project: Project
  idea_maps: IdeaMap[]
  idea_annotations: IdeaAnnotation[]
  idea_snapshots: IdeaSnapshot[]
  writing_items: WritingItem[]
  writing_snapshots: WritingSnapshot[]
  report_items: ReportItem[]
  report_releases: ReportRelease[]
  datahub_items: DatahubItem[]
  references: Reference[]
  authors: Author[]
  module_chat_sessions: ModuleChatSession[]
  research_workflow_runs?: ResearchWorkflowRun[]
}

type ProjectDirectoryValidationReason = 'missing_backup' | 'empty_backup' | 'invalid_backup' | 'read_failed'

interface ProjectDirectoryValidationResult {
  valid: boolean
  error?: string
  reason?: ProjectDirectoryValidationReason
  backupData?: ProjectBackupData
}

export interface RestoreProjectDataFromBackupResult {
  projectId: string
  restoredIdeaMapCount: number
}

export type PlainProjectImportTargetKey = 'codes' | 'papers' | 'references' | 'reports' | 'datahub' | 'custom'

export interface PlainProjectImportMove {
  sourcePath: string
  sourceType: 'file' | 'folder' | 'root'
  targetDirectory: PlainProjectImportTargetKey
  targetRelativePath?: string
}

export interface PlainProjectImportProgressEvent {
  stage: 'scan' | 'validate' | 'move' | 'scaffold' | 'database' | 'backup' | 'done' | 'error'
  percent: number
  message: string
  logLevel?: 'info' | 'warning' | 'error'
  sourcePath?: string
  targetPath?: string
}

export interface PlainProjectImportOptions {
  movePlan?: PlainProjectImportMove[]
  onProgress?: (event: PlainProjectImportProgressEvent) => void
  abortSignal?: AbortSignal
}

interface PreparedPlainProjectImportMove extends PlainProjectImportMove {
  normalizedSourcePath: string
  targetDirPath: string
  finalTargetPath: string
  sourceName: string
}

function getPathSeparator(targetPath: string): string {
  return targetPath.includes('\\') ? '\\' : '/'
}

function getDirectoryName(dirPath: string): string {
  const normalizedPath = dirPath.replace(/[\\/]+$/, '')
  const segments = normalizedPath.split(/[\\/]/).filter(Boolean)
  return segments.at(-1) || 'Imported Project'
}

function normalizeImportPath(value: string): string {
  const normalized = String(value || '')
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/\/$/, '')

  return normalized
}

function normalizeImportComparablePath(value: string): string {
  return normalizeImportPath(value).toLowerCase()
}

function joinImportPath(...parts: string[]): string {
  const [firstPart, ...restParts] = parts
  const prefix = firstPart || ''
  const joined = [prefix.replace(/[\\/]+$/, ''), ...restParts.map((part) => part.replace(/^[\\/]+|[\\/]+$/g, ''))]
    .filter((part) => part.length > 0)
    .join('/')
    .replace(/\/+/g, '/')

  return joined
}

function getImportPathName(filePath: string): string {
  return normalizeImportPath(filePath).split('/').filter(Boolean).at(-1) || filePath
}

function splitImportPathName(name: string): { baseName: string; extension: string } {
  const lastDotIndex = name.lastIndexOf('.')
  if (lastDotIndex <= 0) {
    return { baseName: name, extension: '' }
  }

  return {
    baseName: name.slice(0, lastDotIndex),
    extension: name.slice(lastDotIndex)
  }
}

function isSameOrInsideImportPath(childPath: string, parentPath: string): boolean {
  const normalizedChild = normalizeImportComparablePath(childPath)
  const normalizedParent = normalizeImportComparablePath(parentPath)

  return normalizedChild === normalizedParent || normalizedChild.startsWith(`${normalizedParent}/`)
}

function emitPlainImportProgress(
  options: PlainProjectImportOptions | undefined,
  event: PlainProjectImportProgressEvent
): void {
  options?.onProgress?.({
    logLevel: 'info',
    ...event,
    percent: Math.max(0, Math.min(100, Math.round(event.percent)))
  })
}

function assertPlainImportNotAborted(options: PlainProjectImportOptions | undefined): void {
  if (options?.abortSignal?.aborted) {
    throw new Error('导入已取消')
  }
}

async function pathExists(filePath: string): Promise<boolean> {
  return window.api.file.exists(filePath)
}

async function buildAvailableImportPath(targetPath: string, reservedPaths: Set<string>): Promise<string> {
  const normalizedTargetPath = normalizeImportPath(targetPath)
  const parentPath = normalizedTargetPath.replace(/\/[^/]+$/, '')
  const targetName = getImportPathName(normalizedTargetPath)
  const { baseName, extension } = splitImportPathName(targetName)
  let candidatePath = normalizedTargetPath
  let counter = 1

  while (reservedPaths.has(normalizeImportComparablePath(candidatePath)) || (await pathExists(candidatePath))) {
    const nextName = extension ? `${baseName} (${counter})${extension}` : `${baseName} (${counter})`
    candidatePath = joinImportPath(parentPath, nextName)
    counter += 1
  }

  reservedPaths.add(normalizeImportComparablePath(candidatePath))
  return candidatePath
}

function sortMovesByPathDepth(moves: PreparedPlainProjectImportMove[]): PreparedPlainProjectImportMove[] {
  return [...moves].sort((left, right) => {
    const leftDepth = left.normalizedSourcePath.split('/').filter(Boolean).length
    const rightDepth = right.normalizedSourcePath.split('/').filter(Boolean).length
    return leftDepth - rightDepth || left.normalizedSourcePath.localeCompare(right.normalizedSourcePath)
  })
}

function collapseNestedPreparedMoves(moves: PreparedPlainProjectImportMove[]): PreparedPlainProjectImportMove[] {
  const sortedMoves = sortMovesByPathDepth(moves)
  const keptMoves: PreparedPlainProjectImportMove[] = []

  for (const move of sortedMoves) {
    const coveredByParent = keptMoves.some((keptMove) =>
      isSameOrInsideImportPath(move.normalizedSourcePath, keptMove.normalizedSourcePath)
    )

    if (!coveredByParent) {
      keptMoves.push(move)
    }
  }

  return keptMoves
}

function collapseNestedPlainProjectImportMoves(
  dirPath: string,
  movePlan: PlainProjectImportMove[]
): PlainProjectImportMove[] {
  const normalizedRootPath = normalizeImportPath(dirPath)
  const movesWithSourcePath = movePlan.map((move, index) => ({
    move,
    index,
    normalizedSourcePath: move.sourceType === 'root' ? normalizedRootPath : normalizeImportPath(move.sourcePath || '')
  }))

  const sortedMoves = [...movesWithSourcePath].sort((left, right) => {
    const leftDepth = left.normalizedSourcePath.split('/').filter(Boolean).length
    const rightDepth = right.normalizedSourcePath.split('/').filter(Boolean).length
    return leftDepth - rightDepth || left.index - right.index
  })
  const keptMoves: typeof sortedMoves = []

  for (const move of sortedMoves) {
    const coveredByParent =
      move.normalizedSourcePath &&
      keptMoves.some((keptMove) => isSameOrInsideImportPath(move.normalizedSourcePath, keptMove.normalizedSourcePath))

    if (!coveredByParent) {
      keptMoves.push(move)
    }
  }

  return keptMoves.sort((left, right) => left.index - right.index).map((entry) => entry.move)
}

async function preparePlainProjectImportMoves(
  dirPath: string,
  movePlan: PlainProjectImportMove[]
): Promise<PreparedPlainProjectImportMove[]> {
  const normalizedRootPath = normalizeImportPath(dirPath)
  const reservedTargets = new Set<string>()
  const preparedMoves: PreparedPlainProjectImportMove[] = []

  for (const move of collapseNestedPlainProjectImportMoves(dirPath, movePlan)) {
    const normalizedSourcePath =
      move.sourceType === 'root' ? normalizedRootPath : normalizeImportPath(move.sourcePath || '')

    if (!normalizedSourcePath) {
      throw new Error('导入计划包含空的源路径')
    }

    if (!isSameOrInsideImportPath(normalizedSourcePath, normalizedRootPath)) {
      throw new Error(`源路径不在所选目录内: ${move.sourcePath}`)
    }

    const targetRelativePath = normalizeImportPath(move.targetRelativePath || move.targetDirectory)
    const targetRelativePathParts = targetRelativePath.split('/').filter(Boolean)
    const targetRoot = targetRelativePathParts[0]
    if (
      !targetRelativePath ||
      targetRelativePath.startsWith('/') ||
      targetRelativePathParts.some((part) => part === '..') ||
      targetRelativePathParts.slice(1).some((part) => validateImportFolderName(part) !== null) ||
      targetRoot !== move.targetDirectory ||
      !PLAIN_PROJECT_IMPORT_TARGET_KEYS.has(move.targetDirectory)
    ) {
      throw new Error(`无效的目标目录: ${move.targetRelativePath || move.targetDirectory}`)
    }

    const targetDirPath = joinImportPath(normalizedRootPath, targetRelativePath)
    if (!isSameOrInsideImportPath(targetDirPath, normalizedRootPath)) {
      throw new Error(`目标路径不在项目目录内: ${targetDirPath}`)
    }

    const sourceName = getImportPathName(normalizedSourcePath)
    const finalSourceName = move.sourceType === 'root' ? getDirectoryName(normalizedRootPath) : sourceName
    const finalTargetPath = await buildAvailableImportPath(
      joinImportPath(targetDirPath, finalSourceName),
      reservedTargets
    )

    preparedMoves.push({
      ...move,
      normalizedSourcePath,
      targetDirPath,
      finalTargetPath,
      sourceName: finalSourceName
    })
  }

  return collapseNestedPreparedMoves(preparedMoves)
}

async function moveImportEntryWithStaging(move: PreparedPlainProjectImportMove): Promise<void> {
  const normalizedSourcePath = move.normalizedSourcePath
  const finalTargetPath = normalizeImportPath(move.finalTargetPath)

  if (move.sourceType === 'root') {
    const stagingParentDir = joinImportPath(
      normalizedSourcePath.replace(/\/[^/]+$/, ''),
      `.easyidea-import-staging-${uuid()}`
    )
    const stagedRootPath = joinImportPath(stagingParentDir, move.sourceName)
    const excludedNames = new Set(PLAIN_PROJECT_IMPORT_EXCLUDED_DIRECTORIES.map((name) => name.toLowerCase()))

    await window.api.file.mkdir(stagedRootPath)

    const rootEntries = await window.api.file.getDirectoryStructureAll(normalizedSourcePath, {
      recursive: false,
      fileExtensions: [],
      ignoreHiddenFiles: false,
      excludeDirectories: []
    })

    for (const entry of rootEntries) {
      if (entry.type === 'folder' && excludedNames.has(entry.name.toLowerCase())) {
        continue
      }

      const stagedEntryPath = joinImportPath(stagedRootPath, getImportPathName(entry.externalPath))
      if (entry.type === 'folder') {
        await window.api.file.moveDir(entry.externalPath, stagedEntryPath)
      } else if (entry.type === 'file') {
        await window.api.file.move(entry.externalPath, stagedEntryPath)
      }
    }

    await window.api.file.mkdir(move.targetDirPath)
    await window.api.file.moveDir(stagedRootPath, finalTargetPath)
    await window.api.file.deleteExternalDir(stagingParentDir).catch(() => undefined)
    return
  }

  const targetInsideSource = isSameOrInsideImportPath(finalTargetPath, normalizedSourcePath)

  if (!targetInsideSource) {
    await window.api.file.mkdir(move.targetDirPath)
    if (move.sourceType === 'file') {
      await window.api.file.move(normalizedSourcePath, finalTargetPath)
      return
    }
    await window.api.file.moveDir(normalizedSourcePath, finalTargetPath)
    return
  }

  const stagingDir = joinImportPath(normalizedSourcePath.replace(/\/[^/]+$/, ''), `.easyidea-import-staging-${uuid()}`)
  const stagedPath = joinImportPath(stagingDir, move.sourceName)
  await window.api.file.mkdir(stagingDir)

  if (move.sourceType === 'file') {
    await window.api.file.move(normalizedSourcePath, stagedPath)
  } else {
    await window.api.file.moveDir(normalizedSourcePath, stagedPath)
  }

  await window.api.file.mkdir(move.targetDirPath)

  if (move.sourceType === 'file') {
    await window.api.file.move(stagedPath, finalTargetPath)
  } else {
    await window.api.file.moveDir(stagedPath, finalTargetPath)
  }

  await window.api.file.deleteExternalDir(stagingDir).catch(() => undefined)
}

async function executePlainProjectImportMovePlan(dirPath: string, options: PlainProjectImportOptions): Promise<void> {
  const movePlan = options.movePlan || []

  emitPlainImportProgress(options, {
    stage: 'scan',
    percent: 5,
    message: '正在读取导入计划'
  })
  assertPlainImportNotAborted(options)

  emitPlainImportProgress(options, {
    stage: 'validate',
    percent: 18,
    message: '正在校验源路径和目标目录'
  })
  const preparedMoves = await preparePlainProjectImportMoves(dirPath, movePlan)
  assertPlainImportNotAborted(options)

  if (preparedMoves.length === 0) {
    emitPlainImportProgress(options, {
      stage: 'move',
      percent: 70,
      message: '未指定需要移动的源文件，将直接接入项目目录'
    })
    return
  }

  for (const [index, move] of preparedMoves.entries()) {
    const percent = 25 + Math.round((index / preparedMoves.length) * 45)
    emitPlainImportProgress(options, {
      stage: 'move',
      percent,
      message: `正在移动 ${index + 1}/${preparedMoves.length}: ${move.sourceName}`,
      sourcePath: move.normalizedSourcePath,
      targetPath: move.finalTargetPath
    })

    await moveImportEntryWithStaging(move)

    if (
      normalizeImportPath(joinImportPath(move.targetDirPath, move.sourceName)) !==
      normalizeImportPath(move.finalTargetPath)
    ) {
      emitPlainImportProgress(options, {
        stage: 'move',
        percent,
        message: `目标重名，已自动重命名为 ${getImportPathName(move.finalTargetPath)}`,
        logLevel: 'warning',
        sourcePath: move.normalizedSourcePath,
        targetPath: move.finalTargetPath
      })
    }
  }

  emitPlainImportProgress(options, {
    stage: 'move',
    percent: 70,
    message: '源文件整理完成'
  })
}

async function ensureImportedProjectStructure(dirPath: string): Promise<void> {
  const sep = getPathSeparator(dirPath)

  for (const directory of IMPORT_STRUCTURE_DIRECTORIES) {
    const fullPath = `${dirPath}${sep}${directory.replace(/\//g, sep)}`

    try {
      await window.api.file.mkdir(fullPath)
    } catch {
      // Ignore existing directories and continue.
    }
  }
}

function parseJsonArray<T>(value?: string | null): T[] {
  try {
    const parsed = JSON.parse(value || '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

async function syncIdeaMapPersistenceFromBackup(projectId: string, maps: IdeaMap[]): Promise<void> {
  const existingMaps = await window.api.ideamap.list(projectId).catch(() => [])
  const safeExistingMaps = Array.isArray(existingMaps) ? existingMaps : []
  const existingIds = new Set(safeExistingMaps.map((map: { id: string }) => map.id))
  const restoredIds = new Set(maps.map((map) => map.id))

  for (const existing of safeExistingMaps) {
    if (existing?.id && !restoredIds.has(existing.id)) {
      await window.api.ideamap.delete(existing.id).catch(() => undefined)
    }
  }

  for (const map of maps) {
    if (!existingIds.has(map.id)) {
      await window.api.ideamap
        .create({
          id: map.id,
          projectId,
          title: map.title,
          initialNodes: parseJsonArray(map.nodesJson),
          initialEdges: parseJsonArray(map.edgesJson),
          referenceId: map.referenceId
        })
        .catch(() => undefined)
    }

    await window.api.ideamap
      .update(map.id, {
        title: map.title,
        nodesJson: map.nodesJson || '[]',
        edgesJson: map.edgesJson || '[]',
        referenceId: map.referenceId,
        mainBranchNodeId: map.mainBranchNodeId || null,
        chatMessagesJson: map.chatMessagesJson || null
      })
      .catch(() => undefined)
  }
}

async function replaceProjectDataInDatabase(data: ProjectBackupData): Promise<void> {
  const projectId = data.project.id
  await db.transaction(
    'rw',
    [
      db.projects,
      db.idea_maps,
      db.idea_annotations,
      db.idea_snapshots,
      db.writing_items,
      db.writing_snapshots,
      db.report_items,
      db.report_releases,
      db.datahub_items,
      db.references,
      db.authors,
      db.research_workflow_runs
    ],
    async () => {
      const existingMaps = await db.idea_maps.where('projectId').equals(projectId).toArray()
      for (const map of existingMaps) {
        await db.idea_annotations.where('mapId').equals(map.id).delete()
        await db.idea_snapshots.where('mapId').equals(map.id).delete()
      }
      await db.idea_maps.where('projectId').equals(projectId).delete()

      const existingWritingItems = await db.writing_items.where('projectId').equals(projectId).toArray()
      for (const item of existingWritingItems) {
        await db.writing_snapshots.where('itemId').equals(item.id).delete()
      }
      await db.writing_items.where('projectId').equals(projectId).delete()

      const existingReportItems = await db.report_items.where('projectId').equals(projectId).toArray()
      for (const item of existingReportItems) {
        await db.report_releases.where('itemId').equals(item.id).delete()
      }
      await db.report_items.where('projectId').equals(projectId).delete()

      await db.datahub_items.where('projectId').equals(projectId).delete()
      await db.references.where('projectId').equals(projectId).delete()
      await db.authors.where('projectId').equals(projectId).delete()
      await db.research_workflow_runs.where('projectId').equals(projectId).delete()

      await db.projects.put(data.project)
      if (data.idea_maps.length > 0) await db.idea_maps.bulkPut(data.idea_maps)
      if (data.idea_annotations.length > 0) await db.idea_annotations.bulkPut(data.idea_annotations)
      if (data.idea_snapshots.length > 0) await db.idea_snapshots.bulkPut(data.idea_snapshots)
      if (data.writing_items.length > 0) await db.writing_items.bulkPut(data.writing_items)
      if (data.writing_snapshots.length > 0) await db.writing_snapshots.bulkPut(data.writing_snapshots)
      if (data.report_items.length > 0) await db.report_items.bulkPut(data.report_items)
      if (data.report_releases.length > 0) await db.report_releases.bulkPut(data.report_releases)
      if (data.datahub_items.length > 0) await db.datahub_items.bulkPut(data.datahub_items)
      if (data.references.length > 0) await db.references.bulkPut(data.references)
      if (data.authors.length > 0) await db.authors.bulkPut(data.authors)
      if ((data.research_workflow_runs || []).length > 0)
        await db.research_workflow_runs.bulkPut(data.research_workflow_runs || [])
    }
  )
}

/** ID 映射表 */
interface IdMapping {
  projectId: string
  ideaMapIds: Map<string, string>
  writingItemIds: Map<string, string>
  reportItemIds: Map<string, string>
  datahubItemIds: Map<string, string>
  referenceIds: Map<string, string>
  authorIds: Map<string, string>
  chatSessionIds: Map<string, string>
  annotationIds: Map<string, string>
  snapshotIds: Map<string, string>
  writingSnapshotIds: Map<string, string>
  reportReleaseIds: Map<string, string>
  researchWorkflowRunIds: Map<string, string>
}

/**
 * 导出项目数据到 .easyidea/db_backup.json
 */
export async function exportProjectData(projectId: string): Promise<void> {
  const project = await db.projects.get(projectId)
  if (!project) {
    throw new Error(`Project not found: ${projectId}`)
  }

  if (!project.dataPath) {
    throw new Error('Project has no dataPath')
  }

  // 收集所有相关数据
  const backupData = await collectProjectData(project)

  // 写入文件
  const sep = project.dataPath.includes('\\') ? '\\' : '/'
  const backupPath = `${project.dataPath}${sep}${EASYIDEA_DIR}${sep}${BACKUP_FILE_NAME}`

  await window.api.file.write(backupPath, JSON.stringify(backupData, null, 2))
}

/**
 * 收集项目的所有相关数据
 */
async function collectProjectData(project: Project): Promise<ProjectBackupData> {
  const projectId = project.id

  // 获取所有 idea_maps
  const ideaMaps = await db.idea_maps.where('projectId').equals(projectId).toArray()
  const mapIds = ideaMaps.map((m) => m.id)

  // 获取所有 annotations 和 snapshots
  const annotations: IdeaAnnotation[] = []
  const snapshots: IdeaSnapshot[] = []
  for (const mapId of mapIds) {
    const mapAnnotations = await db.idea_annotations.where('mapId').equals(mapId).toArray()
    const mapSnapshots = await db.idea_snapshots.where('mapId').equals(mapId).toArray()
    annotations.push(...mapAnnotations)
    snapshots.push(...mapSnapshots)
  }

  // 获取 writing_items 和 snapshots
  const writingItems = await db.writing_items.where('projectId').equals(projectId).toArray()
  const writingSnapshots: WritingSnapshot[] = []
  for (const item of writingItems) {
    const itemSnapshots = await db.writing_snapshots.where('itemId').equals(item.id).toArray()
    writingSnapshots.push(...itemSnapshots)
  }

  // 获取 report_items 和 releases
  const reportItems = await db.report_items.where('projectId').equals(projectId).toArray()
  const reportReleases: ReportRelease[] = []
  for (const item of reportItems) {
    const itemReleases = await db.report_releases.where('itemId').equals(item.id).toArray()
    reportReleases.push(...itemReleases)
  }

  // 获取其他数据
  const datahubItems = await db.datahub_items.where('projectId').equals(projectId).toArray()
  const references = await db.references.where('projectId').equals(projectId).toArray()
  const authors = await db.authors.where('projectId').equals(projectId).toArray()
  const chatSessions: ModuleChatSession[] = []
  const researchWorkflowRuns = await db.research_workflow_runs.where('projectId').equals(projectId).toArray()

  return {
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    project,
    idea_maps: ideaMaps,
    idea_annotations: annotations,
    idea_snapshots: snapshots,
    writing_items: writingItems,
    writing_snapshots: writingSnapshots,
    report_items: reportItems,
    report_releases: reportReleases,
    datahub_items: datahubItems,
    references,
    authors,
    module_chat_sessions: chatSessions,
    research_workflow_runs: researchWorkflowRuns
  }
}

/**
 * 验证目录是否是有效的 EasyIdea 项目
 */
export async function validateProjectDirectory(dirPath: string): Promise<ProjectDirectoryValidationResult> {
  const sep = getPathSeparator(dirPath)
  const backupPath = `${dirPath}${sep}${EASYIDEA_DIR}${sep}${BACKUP_FILE_NAME}`

  try {
    const content = await window.api.fs.readText(backupPath)
    if (!content) {
      return { valid: false, error: '备份文件为空', reason: 'empty_backup' }
    }

    const data = JSON.parse(content) as ProjectBackupData
    if (!data.version || !data.project) {
      return { valid: false, error: '无效的备份文件格式', reason: 'invalid_backup' }
    }

    return { valid: true, backupData: data }
  } catch (error: any) {
    if (error.code === 'ENOENT' || error.message?.includes('ENOENT')) {
      return { valid: false, error: '未找到项目备份文件（.easyidea/db_backup.json）', reason: 'missing_backup' }
    }

    return { valid: false, error: `读取备份文件失败: ${error.message}`, reason: 'read_failed' }
  }
}

export async function importProjectFromDirectory(dirPath: string): Promise<Project> {
  // 验证目录
  const validation = await validateProjectDirectory(dirPath)
  if (!validation.valid || !validation.backupData) {
    throw new Error(validation.error || '无效的项目目录')
  }

  await ensureImportedProjectStructure(dirPath)

  const backupData = validation.backupData
  const oldDataPath = backupData.project.dataPath

  // 生成新的 ID 映射
  const idMapping = generateIdMapping(backupData)

  // 替换所有 ID 和路径
  const transformedData = transformBackupData(backupData, idMapping, oldDataPath, dirPath)

  // 写入数据库
  await writeToDatabase(transformedData)

  // 立即保存备份到新位置
  await exportProjectData(transformedData.project.id)
  try {
    const archiveResult = await ensureProjectInitialArchive(transformedData.project, {
      beforeInitialCommit: async () => {
        transformedData.project.gitInitialized = true
        await db.projects.update(transformedData.project.id, { gitInitialized: true })
        await exportProjectData(transformedData.project.id)
      }
    })
    if (archiveResult.repoPath) {
      transformedData.project.gitInitialized = true
      await db.projects.update(transformedData.project.id, { gitInitialized: true })
    }
  } catch (error) {
    logger.warn('Failed to create initial archive for imported project', error as Error, {
      projectId: transformedData.project.id,
      dirPath
    })
  }

  return transformedData.project
}

export async function restoreProjectDataFromBackupFile(dirPath: string): Promise<RestoreProjectDataFromBackupResult> {
  const validation = await validateProjectDirectory(dirPath)
  if (!validation.valid || !validation.backupData) {
    throw new Error(validation.error || '无效的项目备份')
  }

  const backupData = validation.backupData
  backupData.project = {
    ...backupData.project,
    dataPath: dirPath
  }

  await replaceProjectDataInDatabase(backupData)
  await syncIdeaMapPersistenceFromBackup(backupData.project.id, backupData.idea_maps)

  return {
    projectId: backupData.project.id,
    restoredIdeaMapCount: backupData.idea_maps.length
  }
}

/**
 * 生成新的 ID 映射
 */
export async function importProjectFromPlainDirectory(
  dirPath: string,
  options: PlainProjectImportOptions = {}
): Promise<Project> {
  const isGuidedImport = options.movePlan !== undefined

  try {
    if (isGuidedImport) {
      await executePlainProjectImportMovePlan(dirPath, options)
    }

    emitPlainImportProgress(options, {
      stage: 'scaffold',
      percent: isGuidedImport ? 74 : 0,
      message: '正在创建 EasyIdea 项目结构'
    })
    await ensureImportedProjectStructure(dirPath)

    const now = new Date().toISOString()
    const projectId = uuid()
    const project: Project = {
      id: projectId,
      name: getDirectoryName(dirPath),
      description: '',
      major: '',
      researchDirection: '',
      template: 'ieee',
      language: 'zh',
      targetJournal: '',
      dataPath: dirPath,
      gitInitialized: false,
      createdAt: now,
      updatedAt: now
    }

    const mainWritingItem: WritingItem | null = isGuidedImport
      ? buildMainWritingItem({
          projectId,
          filePath: getDefaultMainWritingFolderPath(dirPath),
          orderIndex: 0
        })
      : null

    if (mainWritingItem?.filePath) {
      await initializeMainWritingFolder(mainWritingItem.filePath, mainWritingItem.templateId)
    }

    const mainReportItem: ReportItem = {
      id: uuid(),
      projectId,
      itemType: 'main',
      title: 'Main Presentation',
      createdAt: now
    }

    emitPlainImportProgress(options, {
      stage: 'database',
      percent: isGuidedImport ? 86 : 0,
      message: '正在写入项目数据'
    })

    await db.transaction('rw', [db.projects, db.report_items, db.writing_items], async () => {
      await db.projects.add(project)
      if (mainWritingItem) {
        await db.writing_items.add(mainWritingItem)
      }
      await db.report_items.add(mainReportItem)
    })

    emitPlainImportProgress(options, {
      stage: 'backup',
      percent: isGuidedImport ? 93 : 0,
      message: '正在生成项目备份'
    })
    await exportProjectData(projectId)
    try {
      const archiveResult = await ensureProjectInitialArchive(project, {
        beforeInitialCommit: async () => {
          project.gitInitialized = true
          await db.projects.update(project.id, { gitInitialized: true })
          await exportProjectData(project.id)
        }
      })
      if (archiveResult.repoPath) {
        project.gitInitialized = true
        await db.projects.update(project.id, { gitInitialized: true })
      }
    } catch (error) {
      logger.warn('Failed to create initial archive for plain imported project', error as Error, {
        projectId: project.id,
        dirPath
      })
    }

    emitPlainImportProgress(options, {
      stage: 'done',
      percent: 100,
      message: '项目导入完成'
    })

    return project
  } catch (error) {
    if (isGuidedImport) {
      emitPlainImportProgress(options, {
        stage: 'error',
        percent: 0,
        message: error instanceof Error ? error.message : '导入失败',
        logLevel: 'error'
      })
    }
    throw error
  }
}

function generateIdMapping(data: ProjectBackupData): IdMapping {
  const mapping: IdMapping = {
    projectId: uuid(),
    ideaMapIds: new Map(),
    writingItemIds: new Map(),
    reportItemIds: new Map(),
    datahubItemIds: new Map(),
    referenceIds: new Map(),
    authorIds: new Map(),
    chatSessionIds: new Map(),
    annotationIds: new Map(),
    snapshotIds: new Map(),
    writingSnapshotIds: new Map(),
    reportReleaseIds: new Map(),
    researchWorkflowRunIds: new Map()
  }

  // 为每个实体生成新 ID
  data.idea_maps.forEach((m) => mapping.ideaMapIds.set(m.id, uuid()))
  data.idea_annotations.forEach((a) => mapping.annotationIds.set(a.id, uuid()))
  data.idea_snapshots.forEach((s) => mapping.snapshotIds.set(s.id, uuid()))
  data.writing_items.forEach((w) => mapping.writingItemIds.set(w.id, uuid()))
  data.writing_snapshots.forEach((s) => mapping.writingSnapshotIds.set(s.id, uuid()))
  data.report_items.forEach((r) => mapping.reportItemIds.set(r.id, uuid()))
  data.report_releases.forEach((r) => mapping.reportReleaseIds.set(r.id, uuid()))
  data.datahub_items.forEach((d) => mapping.datahubItemIds.set(d.id, uuid()))
  data.references.forEach((r) => mapping.referenceIds.set(r.id, uuid()))
  data.authors.forEach((a) => mapping.authorIds.set(a.id, uuid()))
  ;(data.research_workflow_runs || []).forEach((run) => mapping.researchWorkflowRunIds.set(run.id, uuid()))

  return mapping
}

/**
 * 替换路径中的旧 dataPath 为新路径
 */
function replacePath(path: string | undefined, oldDataPath: string, newDataPath: string): string | undefined {
  if (!path) return path
  // 规范化路径分隔符进行比较
  const normalizedOld = oldDataPath.replace(/\\/g, '/')
  const normalizedPath = path.replace(/\\/g, '/')
  if (normalizedPath.startsWith(normalizedOld)) {
    const relativePart = normalizedPath.slice(normalizedOld.length)
    // 使用新路径的分隔符风格
    const sep = newDataPath.includes('\\') ? '\\' : '/'
    return newDataPath + relativePart.replace(/\//g, sep)
  }
  return path
}

/**
 * 转换备份数据，替换所有 ID 和路径
 */

function remapResearchWorkflowArtifactTargetId(
  targetId: string | undefined,
  moduleTarget: ResearchWorkflowArtifactRef['moduleTarget'],
  mapping: IdMapping
): string | undefined {
  if (!targetId) return targetId

  switch (moduleTarget) {
    case 'idea':
      return mapping.ideaMapIds.get(targetId) || targetId
    case 'references':
      return mapping.referenceIds.get(targetId) || targetId
    case 'datahub':
      return mapping.datahubItemIds.get(targetId) || targetId
    case 'writing':
      return mapping.writingItemIds.get(targetId) || targetId
    case 'report':
      return mapping.reportItemIds.get(targetId) || targetId
    case 'authors':
      return mapping.authorIds.get(targetId) || targetId
    default:
      return targetId
  }
}

function transformResearchWorkflowArtifacts(
  artifacts: ResearchWorkflowArtifactRef[],
  mapping: IdMapping,
  oldDataPath: string,
  newDataPath: string
): ResearchWorkflowArtifactRef[] {
  return artifacts.map((artifact) => ({
    ...artifact,
    targetId: remapResearchWorkflowArtifactTargetId(artifact.targetId, artifact.moduleTarget, mapping),
    path: replacePath(artifact.path, oldDataPath, newDataPath)
  }))
}

function transformResearchWorkflowArtifactRefsJson(
  artifactRefsJson: string,
  mapping: IdMapping,
  oldDataPath: string,
  newDataPath: string
): string {
  try {
    const artifacts = JSON.parse(artifactRefsJson || '[]') as ResearchWorkflowArtifactRef[]
    return JSON.stringify(transformResearchWorkflowArtifacts(artifacts, mapping, oldDataPath, newDataPath))
  } catch {
    return artifactRefsJson || '[]'
  }
}

function transformResearchWorkflowStageStatesJson(
  stageStatesJson: string,
  mapping: IdMapping,
  oldDataPath: string,
  newDataPath: string
): string {
  try {
    const stageStates = JSON.parse(stageStatesJson || '[]') as ResearchWorkflowStageState[]
    const transformed = stageStates.map((stage) => ({
      ...stage,
      artifactRefs: transformResearchWorkflowArtifacts(stage.artifactRefs || [], mapping, oldDataPath, newDataPath)
    }))
    return JSON.stringify(transformed)
  } catch {
    return stageStatesJson || '[]'
  }
}

function transformBackupData(
  data: ProjectBackupData,
  mapping: IdMapping,
  oldDataPath: string,
  newDataPath: string
): ProjectBackupData {
  const now = new Date().toISOString()

  // 转换 project
  const project: Project = {
    ...data.project,
    id: mapping.projectId,
    source:
      data.project.source?.type === 'reference'
        ? {
            ...data.project.source,
            referenceId: mapping.referenceIds.get(data.project.source.referenceId) || data.project.source.referenceId,
            pdfPath: replacePath(data.project.source.pdfPath, oldDataPath, newDataPath) || data.project.source.pdfPath
          }
        : data.project.source,
    dataPath: newDataPath,
    createdAt: now,
    updatedAt: now
  }

  // 转换 idea_maps
  const ideaMaps: IdeaMap[] = data.idea_maps.map((m) => ({
    ...m,
    id: mapping.ideaMapIds.get(m.id)!,
    projectId: mapping.projectId,
    referenceId: m.referenceId ? mapping.referenceIds.get(m.referenceId) || m.referenceId : undefined
  }))

  // 转换 idea_annotations
  const ideaAnnotations: IdeaAnnotation[] = data.idea_annotations.map((a) => ({
    ...a,
    id: mapping.annotationIds.get(a.id)!,
    mapId: mapping.ideaMapIds.get(a.mapId)!
  }))

  // 转换 idea_snapshots
  const ideaSnapshots: IdeaSnapshot[] = data.idea_snapshots.map((s) => ({
    ...s,
    id: mapping.snapshotIds.get(s.id)!,
    mapId: mapping.ideaMapIds.get(s.mapId)!
  }))

  // 转换 writing_items
  const writingItems: WritingItem[] = data.writing_items.map((w) => ({
    ...w,
    id: mapping.writingItemIds.get(w.id)!,
    projectId: mapping.projectId,
    filePath: replacePath(w.filePath, oldDataPath, newDataPath)
  }))

  // 转换 writing_snapshots
  const writingSnapshots: WritingSnapshot[] = data.writing_snapshots.map((s) => ({
    ...s,
    id: mapping.writingSnapshotIds.get(s.id)!,
    itemId: mapping.writingItemIds.get(s.itemId)!
  }))

  // 转换 report_items
  const reportItems: ReportItem[] = data.report_items.map((r) => ({
    ...r,
    id: mapping.reportItemIds.get(r.id)!,
    projectId: mapping.projectId,
    referenceId: r.referenceId ? mapping.referenceIds.get(r.referenceId) || r.referenceId : undefined,
    pptxPath: replacePath(r.pptxPath, oldDataPath, newDataPath)
  }))

  // 转换 report_releases
  const reportReleases: ReportRelease[] = data.report_releases.map((r) => ({
    ...r,
    id: mapping.reportReleaseIds.get(r.id)!,
    itemId: mapping.reportItemIds.get(r.itemId)!,
    pptxPath: replacePath(r.pptxPath, oldDataPath, newDataPath)
  }))

  // 转换 datahub_items
  const datahubItems: DatahubItem[] = data.datahub_items.map((d) => {
    // 处理 dataFilePathsJson 中的路径
    let dataFilePathsJson = d.dataFilePathsJson
    if (dataFilePathsJson) {
      try {
        const paths = JSON.parse(dataFilePathsJson) as string[]
        const newPaths = paths.map((p) => replacePath(p, oldDataPath, newDataPath) || p)
        dataFilePathsJson = JSON.stringify(newPaths)
      } catch {
        // 保持原样
      }
    }

    // 处理 citationsJson 中的路径
    let citationsJson = d.citationsJson
    if (citationsJson) {
      try {
        const citations = JSON.parse(citationsJson) as Array<{ filePath?: string; [key: string]: any }>
        const newCitations = citations.map((c) => ({
          ...c,
          filePath: replacePath(c.filePath, oldDataPath, newDataPath)
        }))
        citationsJson = JSON.stringify(newCitations)
      } catch {
        // 保持原样
      }
    }

    return {
      ...d,
      id: mapping.datahubItemIds.get(d.id)!,
      projectId: mapping.projectId,
      diagramXmlPath: replacePath(d.diagramXmlPath, oldDataPath, newDataPath),
      previewSvgPath: replacePath(d.previewSvgPath, oldDataPath, newDataPath),
      sourceHtmlPath: replacePath(d.sourceHtmlPath, oldDataPath, newDataPath),
      dataFilePathsJson,
      renderedImagePath: replacePath(d.renderedImagePath, oldDataPath, newDataPath),
      userReplacedImagePath: replacePath(d.userReplacedImagePath, oldDataPath, newDataPath),
      citationsJson
    }
  })

  // 转换 references
  const references: Reference[] = data.references.map((r) => ({
    ...r,
    id: mapping.referenceIds.get(r.id)!,
    projectId: mapping.projectId,
    pdfPath: replacePath(r.pdfPath, oldDataPath, newDataPath),
    parsedTextPath: replacePath(r.parsedTextPath, oldDataPath, newDataPath),
    parsedMarkdownPath: replacePath(r.parsedMarkdownPath, oldDataPath, newDataPath)
  }))

  // 转换 authors
  const authors: Author[] = data.authors.map((a) => ({
    ...a,
    id: mapping.authorIds.get(a.id)!,
    projectId: mapping.projectId
  }))

  const researchWorkflowRuns: ResearchWorkflowRun[] = (data.research_workflow_runs || []).map((run) => ({
    ...run,
    id: mapping.researchWorkflowRunIds.get(run.id) || uuid(),
    projectId: mapping.projectId,
    stageStatesJson: transformResearchWorkflowStageStatesJson(run.stageStatesJson, mapping, oldDataPath, newDataPath),
    artifactRefsJson: transformResearchWorkflowArtifactRefsJson(run.artifactRefsJson, mapping, oldDataPath, newDataPath)
  }))

  const chatSessions: ModuleChatSession[] = []

  return {
    version: BACKUP_VERSION,
    exportedAt: now,
    project,
    idea_maps: ideaMaps,
    idea_annotations: ideaAnnotations,
    idea_snapshots: ideaSnapshots,
    writing_items: writingItems,
    writing_snapshots: writingSnapshots,
    report_items: reportItems,
    report_releases: reportReleases,
    datahub_items: datahubItems,
    references,
    authors,
    module_chat_sessions: chatSessions,
    research_workflow_runs: researchWorkflowRuns
  }
}

/**
 * 将转换后的数据写入数据库
 */
async function writeToDatabase(data: ProjectBackupData): Promise<void> {
  await db.transaction(
    'rw',
    [
      db.projects,
      db.idea_maps,
      db.idea_annotations,
      db.idea_snapshots,
      db.writing_items,
      db.writing_snapshots,
      db.report_items,
      db.report_releases,
      db.datahub_items,
      db.references,
      db.authors,
      db.research_workflow_runs
    ],
    async () => {
      await db.projects.add(data.project)
      if (data.idea_maps.length > 0) await db.idea_maps.bulkAdd(data.idea_maps)
      if (data.idea_annotations.length > 0) await db.idea_annotations.bulkAdd(data.idea_annotations)
      if (data.idea_snapshots.length > 0) await db.idea_snapshots.bulkAdd(data.idea_snapshots)
      if (data.writing_items.length > 0) await db.writing_items.bulkAdd(data.writing_items)
      if (data.writing_snapshots.length > 0) await db.writing_snapshots.bulkAdd(data.writing_snapshots)
      if (data.report_items.length > 0) await db.report_items.bulkAdd(data.report_items)
      if (data.report_releases.length > 0) await db.report_releases.bulkAdd(data.report_releases)
      if (data.datahub_items.length > 0) await db.datahub_items.bulkAdd(data.datahub_items)
      if (data.references.length > 0) await db.references.bulkAdd(data.references)
      if (data.authors.length > 0) await db.authors.bulkAdd(data.authors)
      if ((data.research_workflow_runs || []).length > 0)
        await db.research_workflow_runs.bulkAdd(data.research_workflow_runs || [])
    }
  )
}

/**
 * 检查项目是否已存在（通过 dataPath）
 */
export async function checkProjectExists(dataPath: string): Promise<Project | undefined> {
  const projects = await db.projects.toArray()
  // 规范化路径进行比较
  const normalizedPath = dataPath.replace(/\\/g, '/').toLowerCase()
  return projects.find((p) => p.dataPath?.replace(/\\/g, '/').toLowerCase() === normalizedPath)
}
