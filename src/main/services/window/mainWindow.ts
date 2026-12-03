/**
 * Building blocks for the app windows: the main window itself, loading renderer pages, keeping
 * zoom and size in sync with the renderer, and recovering from renderer crashes.
 */
import { is } from '@electron-toolkit/utils'
import { loggerService } from '@logger'
import { isLinux, isMac, isWin } from '@main/constant'
import { resolvePreloadPath } from '@main/utils/preload'
import { MIN_WINDOW_HEIGHT, MIN_WINDOW_WIDTH } from '@shared/config/constant'
import { IpcChannel } from '@shared/IpcChannel'
import { app, BrowserWindow, nativeImage, nativeTheme } from 'electron'
import windowStateKeeper from 'electron-window-state'
import { join } from 'path'

import iconPath from '../../../../build/icon.png?asset'
import { titleBarOverlayDark, titleBarOverlayLight } from '../../config'
import { configManager } from '../ConfigManager'

const log = loggerService.withContext('WindowService')

/** Window icon; Linux (Wayland) and the Windows taskbar in dev need it explicitly. */
export const windowIcon = isLinux || isWin ? nativeImage.createFromPath(iconPath) : undefined

/** EASYIDEA_DEBUG_NO_SANDBOX=1 (or true) turns context isolation off, for debugging only. */
export function isolationDisabledForDebug(): boolean {
  const flag = process.env.EASYIDEA_DEBUG_NO_SANDBOX
  return flag === '1' || flag === 'true'
}

/** A second crash within this window of time means a crash loop: quit instead of reloading. */
const CRASH_LOOP_MS = 60 * 1000

/**
 * The main window, with its size/position/maximized state restored from and saved to
 * electron-window-state's default file (window-state.json in userData).
 */
export function openMainWindow(): BrowserWindow {
  const noIsolation = isolationDisabledForDebug()
  if (noIsolation) log.warn('Debug: main window running without sandbox/contextIsolation')

  const saved = windowStateKeeper({
    defaultWidth: MIN_WINDOW_WIDTH,
    defaultHeight: MIN_WINDOW_HEIGHT,
    fullScreen: false,
    maximize: true
  })
  const dark = nativeTheme.shouldUseDarkColors

  // macOS keeps the native traffic lights over a hidden title bar; Windows and Linux draw their own
  // controls in a frameless window (Linux may opt into the system title bar).
  const chrome: Electron.BrowserWindowConstructorOptions = isMac
    ? {
        titleBarStyle: 'hidden',
        titleBarOverlay: dark ? titleBarOverlayDark : titleBarOverlayLight,
        trafficLightPosition: { x: 8, y: 13 }
      }
    : { frame: Boolean(isLinux && configManager.getUseSystemTitleBar()) }

  const win = new BrowserWindow({
    x: saved.x,
    y: saved.y,
    width: saved.width,
    height: saved.height,
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    show: false,
    autoHideMenuBar: true,
    transparent: false,
    vibrancy: 'sidebar',
    visualEffectState: 'active',
    ...chrome,
    backgroundColor: isMac ? undefined : dark ? '#181818' : '#FFFFFF',
    darkTheme: dark,
    ...(windowIcon ? { icon: windowIcon } : {}),
    webPreferences: {
      preload: resolvePreloadPath(),
      sandbox: false,
      contextIsolation: !noIsolation,
      nodeIntegration: noIsolation,
      webSecurity: false,
      webviewTag: true,
      allowRunningInsecureContent: true,
      zoomFactor: configManager.getZoomFactor(),
      backgroundThrottling: false
    }
  })
  saved.manage(win)
  return win
}

/** Load a renderer entry page (index.html, miniWindow.html, ...) from the dev server or the bundle. */
export function loadRendererPage(win: BrowserWindow, page: string, query?: Record<string, string>): void {
  const devServer = process.env['ELECTRON_RENDERER_URL']
  if (is.dev && devServer) {
    if (page === 'index.html' && !query) {
      void win.loadURL(devServer)
      return
    }
    const url = new URL(`/${page}`, devServer)
    for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value)
    void win.loadURL(url.toString())
    return
  }
  void win.loadFile(join(__dirname, `../renderer/${page}`), query ? { query } : undefined)
}

/**
 * Electron resets the zoom factor after resizes, restores and route changes, so it is re-applied;
 * the renderer also hears about size and fullscreen changes.
 */
export function syncZoomAndSize(win: BrowserWindow): void {
  const contents = win.webContents
  const reapplyZoom = () => contents.setZoomFactor(configManager.getZoomFactor())
  const reportSize = () => contents.send(IpcChannel.Windows_Resize, win.getSize())

  win.on('enter-full-screen', () => contents.send(IpcChannel.FullscreenStatusChanged, true))
  win.on('leave-full-screen', () => contents.send(IpcChannel.FullscreenStatusChanged, false))
  win.on('restore', reapplyZoom)
  win.on('maximize', reportSize)
  win.on('unmaximize', reportSize)

  // `will-resize` does not fire on Linux; `resize` does, at the cost of some flicker.
  const onResize = () => {
    reapplyZoom()
    reportSize()
  }
  if (isLinux) win.on('resize', onResize)
  else win.on('will-resize', onResize)
}

/** Reload the renderer after a crash, unless it crashed less than a minute ago (then quit). */
export function reloadAfterRendererCrash(win: BrowserWindow): void {
  let previousCrashAt = 0
  win.webContents.on('render-process-gone', (_event, details) => {
    log.error(`Renderer process crashed with: ${JSON.stringify(details)}`)
    const now = Date.now()
    const crashLoop = now - previousCrashAt <= CRASH_LOOP_MS
    previousCrashAt = now
    if (crashLoop) {
      log.error('Renderer crash recovery: exiting app due to repeated crash within 60s')
      app.exit(1)
      return
    }
    log.error('Renderer crash recovery: reloading window')
    // Not from inside the event: reloading while Chromium still dispatches it hits a NOTREACHED
    // ("Observers can only be added once") and takes the whole app down.
    setTimeout(() => {
      if (!win.isDestroyed()) win.webContents.reload()
    }, 0)
  })
}

/**
 * Closing the main window quits the app on Windows and Linux unless "close to tray" is on (which
 * needs the tray). On macOS the window is always hidden instead, as on any Mac app.
 */
export function closingQuitsApp(): boolean {
  const closeToTray = configManager.getTray() && configManager.getTrayOnClose()
  return !closeToTray && (isWin || isLinux)
}

/** Restore the configured spell-check languages when spell check is on. */
export function applySpellCheckLanguages(win: BrowserWindow): void {
  if (!configManager.get('enableSpellCheck', false)) return
  try {
    const languages = configManager.get('spellCheckLanguages', []) as string[]
    if (languages.length > 0) win.webContents.session.setSpellCheckerLanguages(languages)
  } catch (error) {
    log.error('Failed to set spell check languages:', error as Error)
  }
}
