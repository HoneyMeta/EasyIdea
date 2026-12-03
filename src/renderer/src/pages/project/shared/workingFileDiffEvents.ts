export const WORKING_FILE_DIFF_SAVED_EVENT = 'easyidea:working-file-diff-saved'

export interface WorkingFileDiffSavedEventDetail {
  content: string
  filePath: string
  mtimeMs?: number
  size?: number
}

export function dispatchWorkingFileDiffSaved(detail: WorkingFileDiffSavedEventDetail): void {
  window.dispatchEvent(new CustomEvent<WorkingFileDiffSavedEventDetail>(WORKING_FILE_DIFF_SAVED_EVENT, { detail }))
}

export function getWorkingFileDiffSavedDetail(event: Event): WorkingFileDiffSavedEventDetail | null {
  if (!(event instanceof CustomEvent)) {
    return null
  }

  const detail = event.detail as Partial<WorkingFileDiffSavedEventDetail> | undefined
  if (!detail || typeof detail.filePath !== 'string' || typeof detail.content !== 'string') {
    return null
  }

  return {
    content: detail.content,
    filePath: detail.filePath,
    mtimeMs: typeof detail.mtimeMs === 'number' ? detail.mtimeMs : undefined,
    size: typeof detail.size === 'number' ? detail.size : undefined
  }
}
