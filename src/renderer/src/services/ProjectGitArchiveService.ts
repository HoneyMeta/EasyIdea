import { loggerService } from '@renderer/services/LoggerService'

const logger = loggerService.withContext('ProjectGitArchiveService')

export const PROJECT_BACKUP_GIT_PATH = '.easyidea/db_backup.json'
export const OPENCODE_CONFIG_GIT_PATH = 'opencode.json'
const INITIAL_ARCHIVE_MESSAGE = '初版提交'

export interface GitStatusDetailLike {
  path: string
  indexStatus: string
  workTreeStatus: string
  staged: boolean
  unstaged: boolean
  untracked: boolean
  renamedFrom?: string
  summary: string
}

export interface ProjectInitialArchiveResult {
  repoPath: string | null
  committed: boolean
  oid: string | null
}

export interface EnsureProjectInitialArchiveOptions {
  beforeInitialCommit?: (repoPath: string) => Promise<void>
}

function normalizeGitPath(value?: string | null): string {
  return String(value || '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\/+/g, '/')
}

export function isProjectBackupGitPath(value?: string | null): boolean {
  return normalizeGitPath(value).toLowerCase() === PROJECT_BACKUP_GIT_PATH
}

export function isOpencodeConfigGitPath(value?: string | null): boolean {
  return normalizeGitPath(value).toLowerCase() === OPENCODE_CONFIG_GIT_PATH
}

function joinProjectPath(rootPath: string, relativePath: string): string {
  const sep = rootPath.includes('\\') ? '\\' : '/'
  return `${rootPath.replace(/[\\/]+$/, '')}${sep}${relativePath.replace(/\//g, sep)}`
}

function normalizeBackupJsonForStatusCompare(value: string): string | null {
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null
    }
    const { exportedAt: _exportedAt, ...rest } = parsed
    return JSON.stringify(rest)
  } catch {
    return null
  }
}

async function isBackupExportedAtOnlyChange(repoPath: string): Promise<boolean> {
  const headContent = await window.api.git.getFileAtRef(repoPath, 'HEAD', PROJECT_BACKUP_GIT_PATH).catch(() => null)
  if (!headContent) {
    return false
  }

  const currentPath = joinProjectPath(repoPath, PROJECT_BACKUP_GIT_PATH)
  const currentContent = await window.api.fs.readText(currentPath).catch(() => null)
  if (!currentContent) {
    return false
  }

  const normalizedHead = normalizeBackupJsonForStatusCompare(headContent)
  const normalizedCurrent = normalizeBackupJsonForStatusCompare(currentContent)
  return Boolean(normalizedHead && normalizedCurrent && normalizedHead === normalizedCurrent)
}

export async function getMeaningfulGitStatusFiles(repoPath: string): Promise<GitStatusDetailLike[]> {
  const statusFiles = (await window.api.git.statusDetailed(repoPath).catch(() => [])) as GitStatusDetailLike[]
  if (statusFiles.length === 0) {
    return []
  }

  const meaningfulFiles: GitStatusDetailLike[] = []
  for (const file of statusFiles) {
    if (isOpencodeConfigGitPath(file.path)) {
      continue
    }

    if (!isProjectBackupGitPath(file.path)) {
      meaningfulFiles.push(file)
      continue
    }

    if (file.untracked || file.summary === 'deleted' || file.renamedFrom) {
      meaningfulFiles.push(file)
      continue
    }

    const exportedAtOnly = await isBackupExportedAtOnlyChange(repoPath)
    if (!exportedAtOnly) {
      meaningfulFiles.push(file)
    }
  }

  return meaningfulFiles
}

export async function ensureProjectInitialArchive(
  project: {
    id?: string
    dataPath?: string | null
  },
  options: EnsureProjectInitialArchiveOptions = {}
): Promise<ProjectInitialArchiveResult> {
  const projectDataPath = project.dataPath?.trim()
  if (!projectDataPath) {
    return { repoPath: null, committed: false, oid: null }
  }

  let repoInfo = await window.api.git.getRepoInfo(projectDataPath)
  if (!repoInfo?.isRepo) {
    await window.api.git.init(projectDataPath)
    repoInfo = await window.api.git.getRepoInfo(projectDataPath)
  }

  const repoPath = repoInfo?.rootPath || projectDataPath
  const existingLog = await window.api.git.log(repoPath, 1).catch(() => [])
  if (Array.isArray(existingLog) && existingLog.length > 0) {
    return { repoPath, committed: false, oid: null }
  }

  await options.beforeInitialCommit?.(repoPath)
  await window.api.git.addAll(repoPath)
  const statusFiles = (await window.api.git.statusDetailed(repoPath).catch(() => [])) as GitStatusDetailLike[]
  if (statusFiles.length === 0) {
    return { repoPath, committed: false, oid: null }
  }

  try {
    const oid = await window.api.git.commit(repoPath, INITIAL_ARCHIVE_MESSAGE)
    return { repoPath, committed: true, oid }
  } catch (error) {
    logger.warn('Failed to create initial project archive', error as Error, {
      projectId: project.id,
      projectDataPath
    })
    throw error
  }
}
