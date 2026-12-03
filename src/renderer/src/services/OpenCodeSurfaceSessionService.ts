import { openCodeConversationBridge } from './OpenCodeConversationBridge'

export type OpenCodeSurfaceKey = 'module-chat' | 'researchclaw'

export type OpenCodeSurfaceSessionScope = {
  /** true=只列已归档会话；缺省/false=只列未归档会话 */
  archived?: boolean
  includeAllDirectories?: boolean
  projectId?: string
  scopeKey?: string
  workingDirectory?: string
}

export type OpenCodeSurfaceSessionSummary = {
  /** 归档时间戳（毫秒）；未归档为 undefined */
  archivedAt?: number
  directory?: string
  id: string
  projectID?: string
  title: string
  updatedAt?: number
  workspaceID?: string
}

function buildSessionTitlePrefix(surface: OpenCodeSurfaceKey, scope: OpenCodeSurfaceSessionScope) {
  return ['EasyIdea', surface, scope.projectId || 'session', scope.scopeKey || 'default'].join(' · ')
}

function toSessionSummary(session: Record<string, unknown>): OpenCodeSurfaceSessionSummary | null {
  const id = typeof session.id === 'string' ? session.id : ''
  const title = typeof session.title === 'string' ? session.title : ''
  if (!id || !title) {
    return null
  }

  const time = session.time as Record<string, unknown> | undefined
  const updatedAt = typeof time?.updated === 'number' ? Number(time.updated) : undefined
  const archivedAt = typeof time?.archived === 'number' && time.archived > 0 ? Number(time.archived) : undefined
  const directory = typeof session.directory === 'string' ? session.directory : undefined
  const projectID = typeof session.projectID === 'string' ? session.projectID : undefined
  const workspaceID = typeof session.workspaceID === 'string' ? session.workspaceID : undefined

  return { archivedAt, directory, id, projectID, title, updatedAt, workspaceID }
}

export class OpenCodeSurfaceSessionService {
  async listSessions(
    surface: OpenCodeSurfaceKey,
    scope: OpenCodeSurfaceSessionScope
  ): Promise<OpenCodeSurfaceSessionSummary[]> {
    return this.listSessionsWithTitlePrefix(buildSessionTitlePrefix(surface, scope), scope)
  }

  /** 标题以 prefix 开头的会话（如某项目全部模块的助手会话），最近更新的在前 */
  async listSessionsWithTitlePrefix(
    prefix: string,
    scope: Pick<OpenCodeSurfaceSessionScope, 'archived' | 'includeAllDirectories' | 'workingDirectory'>,
    limit = 100
  ): Promise<OpenCodeSurfaceSessionSummary[]> {
    const sessions = await openCodeConversationBridge.listSessions({
      limit,
      archived: scope.archived,
      includeAllDirectories: scope.includeAllDirectories,
      roots: true,
      search: prefix,
      workingDirectory: scope.workingDirectory
    })

    // OpenCode 列表不做服务端归档过滤（实测），这里按 time.archived 客户端过滤
    return sessions
      .map((session) => toSessionSummary(session))
      .filter((session): session is OpenCodeSurfaceSessionSummary => !!session)
      .filter((session) => session.title.startsWith(prefix))
      .filter((session) => (scope.archived ? !!session.archivedAt : !session.archivedAt))
      .sort((left, right) => (right.updatedAt || 0) - (left.updatedAt || 0))
  }

  buildSessionTitle(surface: OpenCodeSurfaceKey, scope: OpenCodeSurfaceSessionScope) {
    return buildSessionTitlePrefix(surface, scope)
  }
}

export const openCodeSurfaceSessionService = new OpenCodeSurfaceSessionService()
