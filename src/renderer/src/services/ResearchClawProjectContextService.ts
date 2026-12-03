export type ResearchClawProjectContextStateLike = {
  project?: {
    activeProjectId?: string | null
  } | null
  researchClaw?: {
    task?: {
      currentStayRoute?: string | null
    } | null
  } | null
  workspaceContext?: {
    projectId?: string | null
    route?: string | null
  } | null
}

export type ResearchClawProjectBindingHints = {
  activeProjectId: string
  currentPageProjectId: string
  currentPageRoute: string
  currentStayRouteProjectId: string
  workspaceProjectId: string
  workspaceRouteProjectId: string
}

const PROJECT_ROUTE_ID_PATTERN = /^\/project\/([^/]+)/i

export function normalizeProjectName(value?: string | null): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

export function extractProjectIdFromRoute(route?: string | null): string {
  return route?.match(PROJECT_ROUTE_ID_PATTERN)?.[1]?.trim() || ''
}

export function getResearchClawProjectBindingHints(
  state: ResearchClawProjectContextStateLike
): ResearchClawProjectBindingHints {
  const workspaceProjectId =
    typeof state.workspaceContext?.projectId === 'string' ? state.workspaceContext.projectId.trim() : ''
  const workspaceRouteProjectId = extractProjectIdFromRoute(state.workspaceContext?.route)
  const currentStayRouteProjectId = extractProjectIdFromRoute(state.researchClaw?.task?.currentStayRoute)
  const activeProjectId = typeof state.project?.activeProjectId === 'string' ? state.project.activeProjectId.trim() : ''
  const currentPageRoute =
    typeof state.workspaceContext?.route === 'string'
      ? state.workspaceContext.route.trim()
      : typeof state.researchClaw?.task?.currentStayRoute === 'string'
        ? state.researchClaw.task.currentStayRoute.trim()
        : ''
  const activeProjectFallback =
    !currentPageRoute || PROJECT_ROUTE_ID_PATTERN.test(currentPageRoute) ? activeProjectId : ''

  return {
    activeProjectId,
    currentPageProjectId:
      workspaceProjectId || workspaceRouteProjectId || currentStayRouteProjectId || activeProjectFallback || '',
    currentPageRoute,
    currentStayRouteProjectId,
    workspaceProjectId,
    workspaceRouteProjectId
  }
}

export function getResearchClawCurrentPageProjectId(state: ResearchClawProjectContextStateLike): string {
  return getResearchClawProjectBindingHints(state).currentPageProjectId
}
