export type WordDocxWorkbenchStatusPayload = Record<string, unknown> | null | undefined

export type WordDocxWorkbenchStatusHandlers = {
  clearPlainTextCache: () => void
  reloadDocument: (reason: string) => void
  setPendingViewportRestore?: (viewport: Record<string, unknown>) => void
  setDirtyState: (dirty: boolean) => void
  setOfflineFrozen: (frozen: boolean) => void
  setSaving: (saving: boolean) => void
  setReloading?: (reloading: boolean) => void
}

const SAVING_STAGES = new Set(['bridge-save-requested', 'native-save-requested', 'native-converting-save'])

function getStatusStage(data: WordDocxWorkbenchStatusPayload): string {
  return typeof data?.stage === 'string' ? data.stage : ''
}

export function applyWordDocxWorkbenchStatusPayload(
  data: WordDocxWorkbenchStatusPayload,
  handlers: WordDocxWorkbenchStatusHandlers
): void {
  if (!data) return

  if (typeof data.offlineFrozen === 'boolean') {
    handlers.setOfflineFrozen(data.offlineFrozen)
  }

  const stage = getStatusStage(data)
  if (data.saving || SAVING_STAGES.has(stage)) {
    handlers.setSaving(true)
  } else if (data.saving === false) {
    handlers.setSaving(false)
  }

  if (data.unsaved || data.dirty) {
    handlers.setDirtyState(true)
  }

  if (data.reloadRequired) {
    const restoreViewport =
      data.restoreViewport && typeof data.restoreViewport === 'object'
        ? (data.restoreViewport as Record<string, unknown>)
        : data.viewportBeforeReload && typeof data.viewportBeforeReload === 'object'
          ? (data.viewportBeforeReload as Record<string, unknown>)
          : null
    if (restoreViewport) {
      handlers.setPendingViewportRestore?.(restoreViewport)
    }
    handlers.clearPlainTextCache()
    handlers.setReloading?.(true)
    handlers.reloadDocument('docx-workbench-status-reload-required')
  }
}
