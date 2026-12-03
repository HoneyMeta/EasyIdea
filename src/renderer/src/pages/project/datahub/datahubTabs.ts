export const DATAHUB_TAB_PREFIX = 'project-datahub:'
export const DATAHUB_RETURN_TAB_PARAM = 'fromTab'

export function buildDataHubTabId(projectId: string, itemId: string): string {
  return `${DATAHUB_TAB_PREFIX}${projectId}:${itemId}`
}

export function parseDataHubTabId(tabId: string): { projectId: string; itemId: string } | null {
  if (!tabId.startsWith(DATAHUB_TAB_PREFIX)) return null
  const [, projectId, itemId] = tabId.split(':')
  if (!projectId || !itemId) return null
  return { projectId, itemId }
}

export function getDataHubTabIdFromPath(path: string): string | null {
  const segments = path.split(/[?#]/, 1)[0].split('/')
  if (segments[1] !== 'project' || !segments[2] || segments[3] !== 'datahub' || !segments[4]) {
    return null
  }
  return buildDataHubTabId(segments[2], segments[4])
}

export function getDataHubReturnTabId(search: string): string | null {
  const value = new URLSearchParams(search).get(DATAHUB_RETURN_TAB_PARAM)?.trim()
  return value || null
}

export function withDataHubReturnTab(path: string, returnTabId?: string | null): string {
  if (!returnTabId) return path
  const searchParams = new URLSearchParams()
  searchParams.set(DATAHUB_RETURN_TAB_PARAM, returnTabId)
  return `${path}?${searchParams.toString()}`
}

export function buildDataHubItemPath(
  projectId: string,
  itemId: string,
  options?: { editor?: boolean; returnTabId?: string | null }
): string {
  // 详情预览页已下线：条目一律直达编辑页（旧的 /datahub/:itemId 路由重定向到 editor）。
  const basePath = `/project/${projectId}/datahub/${itemId}${options?.editor === false ? '' : '/editor'}`
  return withDataHubReturnTab(basePath, options?.returnTabId)
}
