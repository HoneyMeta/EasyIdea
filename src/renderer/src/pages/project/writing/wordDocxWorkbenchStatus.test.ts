// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

import { applyWordDocxWorkbenchStatusPayload } from './wordDocxWorkbenchStatus'

function createHandlers() {
  return {
    clearPlainTextCache: vi.fn(),
    reloadDocument: vi.fn(),
    setPendingViewportRestore: vi.fn(),
    setDirtyState: vi.fn(),
    setOfflineFrozen: vi.fn(),
    setSaving: vi.fn()
  }
}

describe('applyWordDocxWorkbenchStatusPayload', () => {
  it('handles unlock and reload from the same offline commit status event', () => {
    const handlers = createHandlers()

    applyWordDocxWorkbenchStatusPayload(
      {
        offlineFrozen: false,
        offlineTransactionId: 'docx-tx-test',
        reloadRequired: true,
        stage: 'offline-transaction-committed'
      },
      handlers
    )

    expect(handlers.setOfflineFrozen).toHaveBeenCalledWith(false)
    expect(handlers.clearPlainTextCache).toHaveBeenCalledTimes(1)
    expect(handlers.reloadDocument).toHaveBeenCalledWith('docx-workbench-status-reload-required')
  })

  it('preserves a pending viewport restore payload before reload', () => {
    const handlers = createHandlers()

    applyWordDocxWorkbenchStatusPayload(
      {
        reloadRequired: true,
        restoreViewport: {
          pageIndex: 4,
          scrollX: 12,
          scrollY: 3456
        }
      },
      handlers
    )

    expect(handlers.setPendingViewportRestore).toHaveBeenCalledWith({
      pageIndex: 4,
      scrollX: 12,
      scrollY: 3456
    })
    expect(handlers.reloadDocument).toHaveBeenCalledWith('docx-workbench-status-reload-required')
  })

  it('handles save and dirty status updates independently', () => {
    const handlers = createHandlers()

    applyWordDocxWorkbenchStatusPayload(
      {
        dirty: true,
        saving: false
      },
      handlers
    )

    expect(handlers.setSaving).toHaveBeenCalledWith(false)
    expect(handlers.setDirtyState).toHaveBeenCalledWith(true)
  })
})
