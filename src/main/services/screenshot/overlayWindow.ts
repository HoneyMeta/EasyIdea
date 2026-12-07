/**
 * The capture overlay: one frameless window per display, above everything (menu bar, taskbar, full-screen
 * apps), showing the frozen picture of that display (screenshotOverlay.html). It is created hidden and
 * shown once its page has painted the picture, so it never shows up in a capture itself.
 *
 * macOS: a panel, which joins every space (full-screen ones too) and takes the keyboard without bringing
 * EasyIdea's other windows forward, so the user ends up where they were once the overlay closes.
 */
import { isMac } from '@main/constant'
import { resolvePreloadPath } from '@main/utils/preload'
import type { Display } from 'electron'
import { BrowserWindow } from 'electron'

import { loadRendererPage } from '../window/mainWindow'

export const OVERLAY_PAGE = 'screenshotOverlay.html'

export function createOverlayWindow(display: Display): BrowserWindow {
  const { bounds } = display
  const win = new BrowserWindow({
    ...bounds,
    show: false,
    frame: false,
    backgroundColor: '#000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    closable: true,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    enableLargerThanScreen: true,
    roundedCorners: false,
    autoHideMenuBar: true,
    acceptFirstMouse: true,
    ...(isMac ? { type: 'panel' } : {}),
    webPreferences: {
      preload: resolvePreloadPath(),
      sandbox: false,
      backgroundThrottling: false,
      spellcheck: false
    }
  })
  win.setAlwaysOnTop(true, 'screen-saver')
  if (isMac) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  // [Windows] a window created on a display with another scale factor can come out the wrong size
  win.setBounds(bounds)

  const contents = win.webContents
  void contents.setVisualZoomLevelLimits(1, 1)
  contents.on('will-navigate', (event) => event.preventDefault())
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  loadRendererPage(win, OVERLAY_PAGE, { display: String(display.id) })
  return win
}

/** Shows the overlay over its display; the one under the pointer takes the keyboard. */
export function revealOverlayWindow(win: BrowserWindow, display: Display, focus: boolean): void {
  if (win.isDestroyed()) return
  win.setBounds(display.bounds)
  if (focus) {
    win.show()
    win.focus()
    win.webContents.focus()
  } else {
    win.showInactive()
  }
}
