export const PROJECT_DATA_RESTORE_EVENT = 'easyidea:project-data-restore'

export interface ProjectDataRestoreEventDetail {
  phase: 'started' | 'completed'
  projectId?: string
  dataPath?: string
}

export function dispatchProjectDataRestoreEvent(detail: ProjectDataRestoreEventDetail): void {
  window.dispatchEvent(new CustomEvent<ProjectDataRestoreEventDetail>(PROJECT_DATA_RESTORE_EVENT, { detail }))
}

export function getProjectDataRestoreEventDetail(event: Event): ProjectDataRestoreEventDetail | null {
  if (!(event instanceof CustomEvent)) {
    return null
  }
  const detail = event.detail as ProjectDataRestoreEventDetail | undefined
  if (!detail || (detail.phase !== 'started' && detail.phase !== 'completed')) {
    return null
  }
  return detail
}
