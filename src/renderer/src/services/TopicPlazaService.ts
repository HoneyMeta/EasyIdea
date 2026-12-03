import { loggerService } from '@logger'
import { buildDefaultProjectPathCandidates, getWritableProbePath } from '@renderer/pages/projects/projectPathDefaults'
import AuthService from '@renderer/services/AuthService'
import { importProjectFromDirectory, type ProjectBackupData } from '@renderer/services/ProjectExportService'
import store from '@renderer/store'
import type { Project } from '@renderer/types/easyidea'

const logger = loggerService.withContext('TopicPlazaService')

// ==================== Types ====================

export interface TopicDirection {
  name: string
  score?: number
  journals?: string[]
  analysis?: string
}

export interface PlazaTopic {
  id: string
  topicId: string
  name: string
  cover: string
  summary: string
  version: string
  changelog: string | null
  directions: TopicDirection[]
  tags: string[]
  downloads: number
  likes: number
  favorites: number
  source: 'OFFICIAL' | 'USER'
  status: string
  createdAt: string
  updatedAt: string
  publishedAt: string | null
  liked?: boolean
  favored?: boolean
  bundle?: string
  author?: { id: string; username: string; nickname: string | null; avatar: string | null }
}

export interface ListTopicsParams {
  page?: number
  pageSize?: number
  tags?: string[]
  search?: string
  sortBy?: 'createdAt' | 'downloads' | 'likeCount' | 'updatedAt'
  sortOrder?: 'asc' | 'desc'
}

export interface TopicListResult {
  data: PlazaTopic[]
  pagination: { page: number; pageSize: number; total: number; totalPages: number }
}

export interface DownloadQuota {
  limit: number
  used: number
  remaining: number
}

export class TopicPlazaError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status: number
  ) {
    super(message)
    this.name = 'TopicPlazaError'
  }
}

// ==================== Helpers ====================

function isLoggedIn(): boolean {
  return store.getState().auth?.isLoggedIn === true
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await AuthService.authFetch(path, options)
  let payload: unknown
  try {
    payload = await res.json()
  } catch {
    payload = undefined
  }
  if (!res.ok) {
    const body = payload as { error?: string; message?: string } | undefined
    throw new TopicPlazaError(body?.message || `请求失败（${res.status}）`, body?.error || 'REQUEST_FAILED', res.status)
  }
  return payload as T
}

async function resolveProjectsBaseDir(): Promise<string> {
  const info = await window.api.getAppInfo()
  const filesPath = info?.filesPath
  if (!filesPath) throw new Error('无法解析项目存储目录')
  const candidates = buildDefaultProjectPathCandidates(filesPath)
  for (const candidate of candidates) {
    try {
      if (await window.api.hasWritePermission(getWritableProbePath(candidate))) return candidate
    } catch {
      // try next
    }
  }
  return candidates[candidates.length - 1] || candidates[0] || filesPath
}

function slugify(name: string): string {
  const cleaned = name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '')
  return (cleaned || 'topic').slice(0, 40)
}

// ==================== API ====================

export const TopicPlazaService = {
  isLoggedIn,

  async list(params: ListTopicsParams = {}): Promise<TopicListResult> {
    const q = new URLSearchParams()
    if (params.page) q.set('page', String(params.page))
    if (params.pageSize) q.set('pageSize', String(params.pageSize))
    if (params.tags?.length) q.set('tags', params.tags.join(','))
    if (params.search) q.set('search', params.search)
    if (params.sortBy) q.set('sortBy', params.sortBy)
    if (params.sortOrder) q.set('sortOrder', params.sortOrder)
    const res = await request<{ success: boolean; data: PlazaTopic[]; pagination: TopicListResult['pagination'] }>(
      `/api/topics?${q.toString()}`
    )
    return { data: res.data, pagination: res.pagination }
  },

  async listFavorites(params: { page?: number; pageSize?: number } = {}): Promise<TopicListResult> {
    const q = new URLSearchParams()
    if (params.page) q.set('page', String(params.page))
    if (params.pageSize) q.set('pageSize', String(params.pageSize))
    const res = await request<{ success: boolean; data: PlazaTopic[]; pagination: TopicListResult['pagination'] }>(
      `/api/topics/favorites?${q.toString()}`
    )
    return { data: res.data, pagination: res.pagination }
  },

  async getDetail(id: string): Promise<PlazaTopic> {
    const res = await request<{ success: boolean; data: PlazaTopic }>(`/api/topics/${encodeURIComponent(id)}`)
    return res.data
  },

  async getTags(): Promise<string[]> {
    const res = await request<{ success: boolean; data: string[] }>(`/api/topics/store/tags`)
    return res.data
  },

  async toggleLike(id: string): Promise<{ liked: boolean; likes: number }> {
    // authFetch 默认带 Content-Type: application/json，POST 必须给 body，否则 Fastify 报 FST_ERR_CTP_EMPTY_JSON_BODY
    const res = await request<{ success: boolean; data: { liked: boolean; likes: number } }>(
      `/api/topics/${encodeURIComponent(id)}/like`,
      { method: 'POST', body: '{}' }
    )
    return res.data
  },

  async toggleFavorite(id: string): Promise<{ favored: boolean; favorites: number }> {
    const res = await request<{ success: boolean; data: { favored: boolean; favorites: number } }>(
      `/api/topics/${encodeURIComponent(id)}/favorite`,
      { method: 'POST', body: '{}' }
    )
    return res.data
  },

  async getQuota(): Promise<DownloadQuota> {
    const res = await request<{ success: boolean; data: DownloadQuota }>(`/api/topics/quota/download`)
    return res.data
  },

  /**
   * Download a topic bundle and import it as a new local project (idea-map only).
   * Throws TopicPlazaError with code 'DAILY_LIMIT_REACHED' (status 429) when quota is exhausted.
   */
  async downloadAndImport(id: string): Promise<{ project: Project; remaining: number }> {
    const res = await request<{ success: boolean; data: PlazaTopic; remaining: number }>(
      `/api/topics/${encodeURIComponent(id)}/download`
    )
    const topic = res.data
    if (!topic.bundle) throw new Error('下载内容为空')

    // Validate it is a project backup payload before touching disk.
    let backup: ProjectBackupData
    try {
      backup = JSON.parse(topic.bundle) as ProjectBackupData
    } catch {
      throw new Error('下载内容格式不正确')
    }
    if (!backup.project) throw new Error('下载内容缺少项目信息')

    const base = await resolveProjectsBaseDir()
    const separator = base.includes('\\') ? '\\' : '/'
    const dirName = `${slugify(topic.name)}_${Date.now()}`
    const projectDir = `${base.replace(/[\\/]+$/, '')}${separator}${dirName}`
    const easyideaDir = `${projectDir}${separator}.easyidea`

    await window.api.file.mkdir(easyideaDir)
    await window.api.file.write(`${easyideaDir}${separator}db_backup.json`, topic.bundle)

    const project = await importProjectFromDirectory(projectDir)
    logger.info('Imported plaza topic as project', { topicId: id, projectId: project.id })
    return { project, remaining: res.remaining }
  }
}

export default TopicPlazaService
