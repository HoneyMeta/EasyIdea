import { app, BrowserWindow } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { windowService } from '../WindowService'
import { writingPdfPreviewWindowService } from '../WritingPdfPreviewWindowService'

vi.mock('../WindowService', () => ({
  windowService: { navigateMainWindow: vi.fn(() => true), getMainWindow: vi.fn(() => null) }
}))
vi.mock('../LaTeXService', () => ({ LaTeXService: vi.fn() }))
vi.mock('@main/utils/preload', () => ({ resolvePreloadPath: vi.fn(() => '/mock/preload.js') }))
// the real package loads Electron itself, outside the setup's mock
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: false } }))

function fakeWindow() {
  const handlers = new Map<string, () => void>()
  return {
    handlers,
    on: vi.fn((event: string, handler: () => void) => {
      handlers.set(event, handler)
    }),
    isDestroyed: vi.fn(() => false),
    isMinimized: vi.fn(() => false),
    restore: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
    loadFile: vi.fn(),
    loadURL: vi.fn(),
    webContents: { getURL: vi.fn(() => ''), send: vi.fn() }
  }
}

const quitting = (value: boolean) => {
  ;(app as unknown as { isQuitting: boolean }).isQuitting = value
}

describe('WritingPdfPreviewWindowService: closing the preview window', () => {
  const payload = { projectId: 'p1', itemId: 'i1', pdfPath: '/x/main.pdf' }
  let win: ReturnType<typeof fakeWindow>

  beforeEach(() => {
    vi.useFakeTimers()
    win = fakeWindow()
    vi.mocked(BrowserWindow).mockImplementation(function () {
      return win
    } as unknown as () => BrowserWindow)
    vi.mocked(windowService.navigateMainWindow).mockClear()
    quitting(false)
  })

  afterEach(() => {
    quitting(false)
    vi.useRealTimers()
  })

  it('brings the writing page of the main window back when the user closes it', async () => {
    await writingPdfPreviewWindowService.openWindow({} as never, payload)
    win.handlers.get('closed')?.()
    expect(windowService.navigateMainWindow).toHaveBeenCalledWith('/project/p1/writing', { focus: true })
  })

  // Quitting closes every window. Navigating here re-created the main window, and the app kept running.
  it('leaves the main window alone while the app quits', async () => {
    await writingPdfPreviewWindowService.openWindow({} as never, payload)
    quitting(true)
    win.handlers.get('closed')?.()
    expect(windowService.navigateMainWindow).not.toHaveBeenCalled()
  })
})
