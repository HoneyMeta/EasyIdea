import { EventEmitter } from 'node:events'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { reloadAfterRendererCrash } from '../mainWindow'

vi.mock('electron', () => ({
  app: { exit: vi.fn(), getPath: vi.fn(() => '/mock') },
  BrowserWindow: vi.fn(),
  nativeImage: { createFromPath: vi.fn(() => ({})) },
  nativeTheme: { shouldUseDarkColors: false, on: vi.fn() }
}))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: false } }))
vi.mock('../../../../../build/icon.png?asset', () => ({ default: '/mock/icon.png' }))
vi.mock('electron-window-state', () => ({ default: vi.fn() }))
vi.mock('../../ConfigManager', () => ({ configManager: {} }))
vi.mock('../../../config', () => ({ titleBarOverlayDark: {}, titleBarOverlayLight: {} }))

afterEach(() => {
  vi.useRealTimers()
})

describe('renderer crash recovery', () => {
  it('reloads the crashed page after the crash event has been handled, not from inside it', () => {
    vi.useFakeTimers()
    const contents = Object.assign(new EventEmitter(), { reload: vi.fn() })
    const win = { webContents: contents, isDestroyed: () => false }
    reloadAfterRendererCrash(win as never)

    contents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: -2147483645 })

    // Chromium aborts the whole app ("Observers can only be added once") on a reload made while it
    // still dispatches render-process-gone.
    expect(contents.reload).not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(contents.reload).toHaveBeenCalledTimes(1)
  })

  it('does not reload a window that was closed in the meantime', () => {
    vi.useFakeTimers()
    const contents = Object.assign(new EventEmitter(), { reload: vi.fn() })
    let destroyed = false
    reloadAfterRendererCrash({ webContents: contents, isDestroyed: () => destroyed } as never)

    contents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
    destroyed = true
    vi.runAllTimers()

    expect(contents.reload).not.toHaveBeenCalled()
  })
})
