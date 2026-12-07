// The theme has to be applied before the first window exists.
import './ThemeService'

import { loggerService } from '@logger'
import { isDev, isLinux, isMac, isWin } from '@main/constant'
import { resolvePreloadPath } from '@main/utils/preload'
import { shouldStartMainWindowHiddenOnStartup } from '@main/utils/startupLaunch'
import { IpcChannel } from '@shared/IpcChannel'
import type {
  ResearchClawLocalTaskPayload,
  ResearchClawRemoteCommandPayload,
  ResearchClawRemoteCommandResultPayload
} from '@shared/researchClaw'
import { app, BrowserWindow, Menu, screen } from 'electron'
import windowStateKeeper from 'electron-window-state'

import { configManager } from './ConfigManager'
import { contextMenu } from './ContextMenu'
import type { desktopPetService as DesktopPetServiceInstance } from './DesktopPetService'
import { privacyLockService } from './PrivacyLockService'
import { initSessionUserAgent } from './WebviewService'
import { bottomRight, centeredIn, keepInside, keepInsideWithInset, type Point, type Size } from './window/geometry'
import {
  applySpellCheckLanguages,
  closingQuitsApp,
  isolationDisabledForDebug,
  loadRendererPage,
  openMainWindow,
  reloadAfterRendererCrash,
  syncZoomAndSize,
  windowIcon
} from './window/mainWindow'
import { applyWebContentsPolicy } from './window/webContentsPolicy'

const log = loggerService.withContext('WindowService')

/** ResearchClaw mini window: first-run size (later sizes come from its window-state file). */
const MINI_FIRST_RUN_SIZE: Size = { width: 550, height: 400 }
/** ResearchClaw chat layout, without and with the session history column. */
const CHAT_WIDTH = 560
const CHAT_WIDTH_WITH_HISTORY = 960
const CHAT_HEIGHT = 720
const CHAT_MIN_SIZE: Size = { width: 420, height: 560 }
/** Floating bubble / desktop pet. */
const BUBBLE_DEFAULT_EDGE = 74
const BUBBLE_MARGIN = 24
const BUBBLE_LIFT = 88
const BUBBLE_INSET = 8
/** The mini window is kept above others only this long after it is raised. */
const RAISE_HOLD_MS = 900
const REVEAL_DELAY_MS = 120
const REMOTE_COMMAND_TIMEOUT_MS = 45000

type Waiter = { resolve: (message: string) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }

const alive = (win: BrowserWindow | null): win is BrowserWindow => win !== null && !win.isDestroyed()

/** DesktopPetService imports this module, so it is only loaded when first needed. */
function desktopPet(): typeof DesktopPetServiceInstance {
  return (require('./DesktopPetService') as { desktopPetService: typeof DesktopPetServiceInstance }).desktopPetService
}

/**
 * Owns the three app windows: the main window, the ResearchClaw mini window (chat on top of other
 * apps) and the floating bubble / desktop pet that opens it.
 */
export class WindowService {
  private mainWindow: BrowserWindow | null = null
  /** The main window was sent to the tray; showing it again asks the privacy lock first. */
  private mainHiddenToTray = false
  private contextMenuHookInstalled = false

  private miniWindow: BrowserWindow | null = null
  /** Mini window view to show once its page is up. */
  private pendingMiniView: 'researchclaw' | null = null
  /** Explicitly opened mini windows stay up when they lose focus. */
  private miniStaysOnBlur = false
  private miniRestoreBounds: Electron.Rectangle | null = null
  private miniPseudoMaximized = false
  private historyCollapsedBounds: Electron.Rectangle | null = null
  private historyExpanded = false
  private raiseTimer: NodeJS.Timeout | null = null
  private miniViewReady = false
  private pendingLocalTasks: ResearchClawLocalTaskPayload[] = []
  private pendingRemoteCommands: ResearchClawRemoteCommandPayload[] = []
  /** Other messages for the ResearchClaw view (a screenshot to attach, …), sent once it is ready. */
  private pendingViewMessages: Array<{ channel: IpcChannel; payload: unknown }> = []
  private readonly remoteCommandWaiters = new Map<string, Waiter>()

  private bubbleWindow: BrowserWindow | null = null
  private bubbleEnabled = false
  /** "Hide for now" from the bubble menu lasts until the main window is shown again. */
  private bubbleHiddenUntilMainShows = false
  /** A screenshot is being taken: the bubble (the desktop pet) stays off the screen until it is released. */
  private bubbleHeld = false
  private bubbleWantedWhileHeld = false
  private bubblePosition: Point | null = null
  /** 74×74 for the classic ball; the desktop pet supplies its own size per skin. */
  private bubbleSize: Size = { width: BUBBLE_DEFAULT_EDGE, height: BUBBLE_DEFAULT_EDGE }

  // ================================================================ main window

  public getMainWindow(): BrowserWindow | null {
    return this.mainWindow
  }

  public createMainWindow(): BrowserWindow {
    const existing = this.mainWindow
    if (alive(existing)) {
      existing.show()
      existing.focus()
      return existing
    }

    const win = openMainWindow()
    this.mainWindow = win

    // Always maximized; with launch-to-tray that happens the first time it is shown.
    if (configManager.getLaunchToTray()) win.once('show', () => win.maximize())
    else win.maximize()

    this.attachContextMenus(win)
    applySpellCheckLanguages(win)
    this.revealWhenReady(win)
    syncZoomAndSize(win)
    applyWebContentsPolicy(win)
    this.handleMainWindowLifecycle(win)
    reloadAfterRendererCrash(win)
    loadRendererPage(win, 'index.html')

    // User agent for embedded webviews (persist:webview partition).
    initSessionUserAgent()
    return win
  }

  private attachContextMenus(win: BrowserWindow) {
    contextMenu.contextMenu(win.webContents)
    if (!this.contextMenuHookInstalled) {
      this.contextMenuHookInstalled = true
      // Webviews and the other windows get the menu too; the mini window draws its own.
      app.on('web-contents-created', (_event, contents) => {
        contextMenu.contextMenu(contents, { shouldSuppress: () => this.isMiniWindowContents(contents) })
      })
    }
    // Development builds inject the dev preload into webviews.
    win.webContents.on('will-attach-webview', (_event, preferences) => {
      if (isDev) preferences.preload = resolvePreloadPath()
    })
  }

  private isMiniWindowContents(contents: Electron.WebContents): boolean {
    return alive(this.miniWindow) && this.miniWindow.webContents.id === contents.id
  }

  private revealWhenReady(win: BrowserWindow) {
    win.once('ready-to-show', () => {
      win.webContents.setZoomFactor(configManager.getZoomFactor())

      const startHidden = shouldStartMainWindowHiddenOnStartup({
        launchToTray: configManager.getLaunchToTray(),
        trayEnabled: configManager.getTray()
      })
      this.mainHiddenToTray = startHidden
      if (startHidden) return

      // [macOS] the mini window's visibleOnFullScreen can leave the dock icon hidden.
      app.dock?.show()
      privacyLockService.requestLock()
      win.show()
      win.focus()
      setTimeout(() => !win.isDestroyed() && win.webContents.invalidate(), 0)
    })
  }

  private handleMainWindowLifecycle(win: BrowserWindow) {
    win.on('close', (event) => {
      // Install and quit flows close the window for real.
      if (app.isQuitting) return

      try {
        win.webContents.send(IpcChannel.App_SaveData)
      } catch (error) {
        log.error('Failed to save data:', error as Error)
      }

      if (closingQuitsApp()) {
        app.quit()
        return
      }

      // Hide instead of closing (a fullscreen window on macOS is let go, as before).
      if (!win.isFullScreen()) event.preventDefault()
      const closeToTray = configManager.getTrayOnClose()
      this.mainHiddenToTray = configManager.getTray() && closeToTray
      win.hide()

      if (isMac && closeToTray) {
        app.dock?.hide()
        // Bring the dock icon back when the window returns (cmd+H keeps working that way).
        win.once('show', () => app.dock?.show())
      }
    })

    win.on('closed', () => {
      this.mainWindow = null
    })

    win.on('show', () => {
      if (alive(this.miniWindow)) this.miniWindow.hide()
      if (this.bubbleEnabled) {
        this.bubbleHiddenUntilMainShows = false
        this.restoreBubble()
      }
    })
  }

  /** Coming back from the tray (main window or mini window) goes through the privacy lock. */
  private lockIfRevealedFromTray(): boolean {
    if (!this.mainHiddenToTray) return false
    privacyLockService.requestLock()
    this.mainHiddenToTray = false
    return true
  }

  public showMainWindow() {
    if (alive(this.miniWindow) && !this.miniStaysOnBlur) this.miniWindow.hide()

    const win = this.mainWindow
    if (!alive(win)) {
      this.createMainWindow()
      return
    }

    if (win.isMinimized()) {
      win.restore()
      setTimeout(() => this.bringMiniBack(), REVEAL_DELAY_MS)
      return
    }

    // [Linux] a visible window covered by others only comes forward after hide + show.
    if (isLinux && win.isVisible() && !win.isFocused()) {
      win.hide()
      setImmediate(() => {
        if (win.isDestroyed()) return
        win.show()
        win.focus()
        this.bringMiniBack()
      })
      return
    }

    // Being visible on all workspaces for a moment pulls the window to the current desktop on
    // Windows (macOS ignores it; on Linux, KDE Wayland in particular, it misbehaves).
    if (!isLinux) win.setVisibleOnAllWorkspaces(true)
    // [macOS] a window closed while fullscreen returns in a broken fullscreen state.
    if (win.isFullScreen() && !win.isVisible()) win.setFullScreen(false)
    if (!win.isVisible()) this.lockIfRevealedFromTray()

    win.show()
    win.focus()
    if (!isLinux) win.setVisibleOnAllWorkspaces(false)
    setTimeout(() => this.bringMiniBack(), REVEAL_DELAY_MS)
  }

  /** Tray click / shortcut: hide a focused main window to the tray, otherwise bring it forward. */
  public toggleMainWindow() {
    const win = this.mainWindow
    // A visible fullscreen window stays; one closed to the tray from fullscreen (macOS) may return.
    if (alive(win) && win.isFullScreen() && win.isVisible()) return

    if (alive(win) && win.isVisible()) {
      if (!win.isFocused()) {
        win.focus()
      } else if (configManager.getTray()) {
        this.mainHiddenToTray = true
        win.hide()
        app.dock?.hide()
      }
      return
    }
    this.showMainWindow()
  }

  public getMainWindowState() {
    const win = this.mainWindow
    if (!alive(win)) return { visible: false, minimized: false, focused: false }
    return { visible: win.isVisible(), minimized: win.isMinimized(), focused: win.isFocused() }
  }

  /** Ask the main window's router to open `route`; without `focus` only a window already on screen is used. */
  public navigateMainWindow(route: string, options?: { focus?: boolean }) {
    if (options?.focus) this.showMainWindow()

    const win = this.mainWindow
    if (!alive(win)) return false
    if (!options?.focus && (!win.isVisible() || win.isMinimized())) return false

    setTimeout(
      () => !win.isDestroyed() && win.webContents.send(IpcChannel.ResearchClaw_MainWindowNavigate, { route }),
      options?.focus ? REVEAL_DELAY_MS : 0
    )
    return true
  }

  /** Show the main window and hand it text to quote into the chat input. */
  public quoteToMainWindow(text: string): void {
    try {
      this.showMainWindow()
      const win = this.mainWindow
      if (alive(win)) setTimeout(() => win.webContents.send(IpcChannel.App_QuoteToMain, text), 100)
    } catch (error) {
      log.error('Failed to quote to main window:', error as Error)
    }
  }

  // ============================================================ bubble / pet

  public createResearchClawBubbleWindow(): BrowserWindow {
    if (alive(this.bubbleWindow)) return this.bubbleWindow

    try {
      this.bubbleSize = desktopPet().getWindowSize()
    } catch {
      // Keep the current size when the pet settings cannot be read.
    }

    const { width, height } = this.bubbleSize
    const noIsolation = isolationDisabledForDebug()
    const bubble = new BrowserWindow({
      width,
      height,
      minWidth: width,
      minHeight: height,
      maxWidth: width,
      maxHeight: height,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      backgroundColor: '#00000000',
      roundedCorners: false,
      autoHideMenuBar: true,
      ...(windowIcon ? { icon: windowIcon } : {}),
      webPreferences: {
        preload: resolvePreloadPath(),
        sandbox: false,
        contextIsolation: !noIsolation,
        nodeIntegration: noIsolation,
        webSecurity: false,
        backgroundThrottling: false
      }
    })
    this.bubbleWindow = bubble

    bubble.setAlwaysOnTop(true, 'floating')
    bubble.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    applyWebContentsPolicy(bubble)
    bubble.on('closed', () => {
      this.bubbleWindow = null
    })
    bubble.on('ready-to-show', () => {
      this.placeBubble()
      bubble.showInactive()
    })
    loadRendererPage(bubble, 'researchClawBubble.html')
    return bubble
  }

  public getResearchClawBubbleWindow(): BrowserWindow | null {
    return alive(this.bubbleWindow) ? this.bubbleWindow : null
  }

  private bubbleDefaultPosition(): Point {
    const display = alive(this.mainWindow)
      ? screen.getDisplayMatching(this.mainWindow.getBounds())
      : screen.getPrimaryDisplay()
    return bottomRight(this.bubbleSize, display.workArea, BUBBLE_MARGIN, BUBBLE_LIFT)
  }

  private clampBubble(point: Point): Point {
    const { workArea } = screen.getDisplayNearestPoint(point)
    return keepInsideWithInset(point, this.bubbleSize, workArea, BUBBLE_INSET)
  }

  private placeBubble() {
    const bubble = this.bubbleWindow
    if (!alive(bubble)) return
    this.bubblePosition = this.clampBubble(this.bubblePosition ?? this.bubbleDefaultPosition())
    bubble.setBounds({ ...this.bubblePosition, ...this.bubbleSize })
  }

  public moveResearchClawBubbleWindow(targetX: number, targetY: number) {
    const bubble = this.bubbleWindow
    if (!alive(bubble)) return false
    this.bubblePosition = this.clampBubble({ x: targetX, y: targetY })
    bubble.setBounds({ ...this.bubblePosition, ...this.bubbleSize })
    return true
  }

  /** The desktop pet changed skin or size: resize the bubble and keep it on screen. */
  public applyResearchClawBubbleWindowSize(width: number, height: number) {
    const next = { width: Math.max(32, Math.round(width)), height: Math.max(32, Math.round(height)) }
    if (next.width === this.bubbleSize.width && next.height === this.bubbleSize.height) return
    this.bubbleSize = next

    const bubble = this.bubbleWindow
    if (!alive(bubble)) return
    bubble.setMinimumSize(next.width, next.height)
    bubble.setMaximumSize(next.width, next.height)
    this.placeBubble()
  }

  public showResearchClawBubbleContextMenu() {
    const bubble = this.bubbleWindow
    if (!alive(bubble)) return false

    const pet = desktopPet()
    const config = pet.getConfig()
    const sizes: Array<[string, number]> = [
      ['小', 128],
      ['中', 168],
      ['大', 208],
      ['特大', 256]
    ]
    const sourceTag = (source: string) => (source === 'codex' ? '（Codex）' : source === 'user' ? '（导入）' : '')

    Menu.buildFromTemplate([
      { label: '打开科研Claw', click: () => this.showResearchClawMiniWindow() },
      { type: 'separator' },
      {
        label: '皮肤',
        submenu: pet.listSkins().map((skin) => ({
          label: skin.displayName + sourceTag(skin.source),
          type: 'radio' as const,
          checked: config.skin === skin.slug,
          click: () => void pet.setConfig({ skin: skin.slug })
        }))
      },
      {
        label: '大小',
        enabled: config.skin !== 'classic',
        submenu: sizes.map(([label, size]) => ({
          label: `${label}（${size}px）`,
          type: 'radio' as const,
          checked: config.size === size,
          click: () => void pet.setConfig({ size })
        }))
      },
      {
        label: '桌宠设置',
        click: () => {
          this.showMainWindow()
          this.navigateMainWindow('/settings/desktop-pet', { focus: true })
        }
      },
      { type: 'separator' },
      { label: '暂时隐藏', click: () => this.hideResearchClawBubbleWindow(true) }
    ]).popup({ window: bubble })
    return true
  }

  public showResearchClawBubbleWindow(force: boolean = false) {
    if (!this.bubbleEnabled) return
    if (this.bubbleHiddenUntilMainShows && !force) return
    if (this.bubbleHeld) {
      this.bubbleWantedWhileHeld = true
      return
    }

    const bubble = alive(this.bubbleWindow) ? this.bubbleWindow : this.createResearchClawBubbleWindow()
    this.placeBubble()
    bubble.setAlwaysOnTop(true, 'floating')
    if (bubble.isMinimized()) {
      bubble.restore()
      bubble.setOpacity(1)
    }
    bubble.showInactive()
    bubble.setOpacity(1)
    bubble.moveTop()
    this.placeBubble()
  }

  public hideResearchClawBubbleWindow(temporary: boolean = false) {
    if (temporary) this.bubbleHiddenUntilMainShows = true
    if (alive(this.bubbleWindow)) this.bubbleWindow.hide()
  }

  /** Takes the bubble (the desktop pet) off the screen while a screenshot is taken; true when it was on it. */
  public holdResearchClawBubble(): boolean {
    this.bubbleHeld = true
    this.bubbleWantedWhileHeld = false
    const bubble = this.bubbleWindow
    if (!alive(bubble) || !bubble.isVisible()) return false
    bubble.hide()
    return true
  }

  /** Lets the bubble back after a screenshot if it was on the screen, or was asked for meanwhile. */
  public releaseResearchClawBubble(wasShown: boolean) {
    if (!this.bubbleHeld) return
    this.bubbleHeld = false
    const wanted = wasShown || this.bubbleWantedWhileHeld
    this.bubbleWantedWhileHeld = false
    if (wanted) this.showResearchClawBubbleWindow()
  }

  public setResearchClawBubbleEnabled(enabled: boolean) {
    this.bubbleEnabled = enabled
    this.bubbleHiddenUntilMainShows = false

    if (!enabled) {
      if (alive(this.bubbleWindow)) this.bubbleWindow.close()
      return
    }
    // Preload the (hidden) mini window so the first click opens instantly.
    this.pendingMiniView = 'researchclaw'
    this.createMiniWindow(true)
    this.showResearchClawBubbleWindow(true)
  }

  /** The pet and the mini window may be on screen together, so showing one never hides the other. */
  private restoreBubble(delayMs: number = 0) {
    if (!this.bubbleEnabled) return
    if (delayMs > 0) setTimeout(() => this.showResearchClawBubbleWindow(), delayMs)
    else this.showResearchClawBubbleWindow()
  }

  // =============================================================== mini window

  /** The ResearchClaw mini window, created if needed (and kept hidden when `preload` is set). */
  private createMiniWindow(preload: boolean = false): BrowserWindow {
    if (alive(this.miniWindow)) return this.miniWindow

    const saved = windowStateKeeper({
      defaultWidth: MINI_FIRST_RUN_SIZE.width,
      defaultHeight: MINI_FIRST_RUN_SIZE.height,
      file: 'researchClawMiniWindow-state.json'
    })
    const mini = new BrowserWindow({
      x: saved.x,
      y: saved.y,
      width: saved.width,
      height: saved.height,
      minWidth: 350,
      minHeight: 380,
      show: false,
      autoHideMenuBar: true,
      transparent: isMac,
      vibrancy: 'under-window',
      visualEffectState: 'followWindow',
      frame: false,
      alwaysOnTop: false,
      useContentSize: true,
      skipTaskbar: true,
      resizable: true,
      minimizable: false,
      maximizable: true,
      fullscreenable: false,
      ...(isMac ? { acceptFirstMouse: true } : {}),
      webPreferences: {
        preload: resolvePreloadPath(),
        sandbox: false,
        webSecurity: false,
        webviewTag: true,
        backgroundThrottling: false
      }
    })
    this.miniWindow = mini

    applyWebContentsPolicy(mini)
    saved.manage(mini)
    // Opens on whatever desktop is current, fullscreen apps included; on top only briefly (raiseMiniBriefly).
    mini.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    mini.setAlwaysOnTop(false)
    this.wireMiniWindow(mini, preload)

    const initialView = this.pendingMiniView
    loadRendererPage(mini, 'miniWindow.html', initialView === 'researchclaw' ? { view: 'researchclaw' } : undefined)
    return mini
  }

  private wireMiniWindow(mini: BrowserWindow, preload: boolean) {
    const repaintSoon = () => setTimeout(() => !mini.isDestroyed() && mini.webContents.invalidate(), 0)

    mini.on('ready-to-show', () => {
      if (preload) return
      this.fitMini({ moveToCursorDisplay: true, centerOnTargetDisplay: true })
      if (this.pendingMiniView === 'researchclaw') {
        mini.webContents.send(IpcChannel.ResearchClaw_ShowMiniView)
        this.pendingMiniView = null
      }
      this.lockIfRevealedFromTray()
      mini.show()
      this.raiseMiniBriefly()
      repaintSoon()
    })

    mini.on('blur', () => {
      this.releaseMiniOnTop()
      this.restoreBubble(REVEAL_DELAY_MS)
      if (!this.miniStaysOnBlur) this.hideMiniWindow()
    })

    mini.on('maximize', () => mini.webContents.send(IpcChannel.MiniWindow_MaximizedChanged, true))
    mini.on('unmaximize', () => mini.webContents.send(IpcChannel.MiniWindow_MaximizedChanged, false))
    mini.on('hide', () => this.releaseMiniOnTop())

    mini.on('show', () => {
      if (this.pendingMiniView === 'researchclaw') {
        setTimeout(() => {
          if (mini.isDestroyed()) return
          mini.webContents.send(IpcChannel.ResearchClaw_ShowMiniView)
          this.pendingMiniView = null
        }, 16)
      }
      repaintSoon()
    })

    mini.on('closed', () => {
      if (this.miniWindow === mini) this.forgetMiniWindow()
    })
  }

  /** Window-bound state that does not outlive the mini window. */
  private forgetMiniWindow() {
    this.miniWindow = null
    this.miniRestoreBounds = null
    this.historyCollapsedBounds = null
    this.historyExpanded = false
    this.releaseMiniOnTop()
    this.miniPseudoMaximized = false
    this.miniViewReady = false
    this.pendingRemoteCommands = []
  }

  /** Size the chat to its layout (with or without history) and keep it on the right display. */
  private fitMini(options?: { moveToCursorDisplay?: boolean; centerOnTargetDisplay?: boolean }) {
    const mini = this.miniWindow
    if (!alive(mini)) return

    const bounds = mini.getBounds()
    const current = screen.getDisplayMatching(bounds)
    const underCursor = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const changeDisplay = !!options?.moveToCursorDisplay && underCursor.id !== current.id
    const { workArea } = changeDisplay ? underCursor : current

    const size: Size = {
      width: Math.min(this.historyExpanded ? CHAT_WIDTH_WITH_HISTORY : CHAT_WIDTH, workArea.width),
      height: Math.min(CHAT_HEIGHT, workArea.height)
    }
    mini.setMinimumSize(Math.min(CHAT_MIN_SIZE.width, size.width), Math.min(CHAT_MIN_SIZE.height, size.height))

    const origin =
      options?.centerOnTargetDisplay || changeDisplay ? centeredIn(size, workArea) : keepInside(bounds, size, workArea)
    mini.setBounds({ ...bounds, ...origin, ...size })
  }

  private clampMini(origin: Point, size: Size): Point {
    const centre = { x: origin.x + Math.round(size.width / 2), y: origin.y + Math.round(size.height / 2) }
    return keepInside(origin, size, screen.getDisplayNearestPoint(centre).workArea)
  }

  private isMiniMaximizedNow(mini: BrowserWindow): boolean {
    return mini.isMaximized() || this.miniPseudoMaximized
  }

  /** Raise the mini window above other apps for a moment, then let it behave normally again. */
  private raiseMiniBriefly() {
    const mini = this.miniWindow
    if (!alive(mini)) return
    if (this.raiseTimer) clearTimeout(this.raiseTimer)
    mini.setAlwaysOnTop(true, 'floating')
    mini.moveTop()
    this.raiseTimer = setTimeout(() => this.releaseMiniOnTop(), RAISE_HOLD_MS)
  }

  private releaseMiniOnTop() {
    if (this.raiseTimer) clearTimeout(this.raiseTimer)
    this.raiseTimer = null
    if (alive(this.miniWindow)) this.miniWindow.setAlwaysOnTop(false)
  }

  /** After the main window comes forward, an explicitly opened mini window comes back on top of it. */
  private bringMiniBack() {
    const mini = this.miniWindow
    if (!this.miniStaysOnBlur || !alive(mini)) return
    if (mini.isMinimized()) {
      mini.restore()
      mini.setOpacity(1)
    }
    if (!mini.isVisible()) mini.showInactive()
    mini.setOpacity(1)
    this.raiseMiniBriefly()
  }

  public showResearchClawMiniWindow() {
    this.miniStaysOnBlur = true
    this.pendingMiniView = 'researchclaw'
    this.miniViewReady = false
    const mini = (this.miniWindow = this.createMiniWindow())

    if (alive(mini) && !mini.webContents.isLoadingMainFrame()) {
      mini.webContents.send(IpcChannel.ResearchClaw_ShowMiniView)
      this.pendingMiniView = null
    }
    this.revealMini()
  }

  public toggleResearchClawMiniWindow() {
    const mini = this.miniWindow
    if (alive(mini) && mini.isVisible() && this.miniStaysOnBlur && mini.isFocused()) {
      this.hideMiniWindow()
      return
    }
    this.showResearchClawMiniWindow()
  }

  /** Throw the mini window away (pending remote commands fail) and reopen it if it was open. */
  public resetResearchClawMiniWindow(): boolean {
    const previous = this.miniWindow
    const reopen = alive(previous) && (previous.isVisible() || this.miniStaysOnBlur)

    this.miniStaysOnBlur = false
    this.pendingMiniView = null
    for (const [requestId, waiter] of this.remoteCommandWaiters) {
      clearTimeout(waiter.timer)
      waiter.reject(new Error('ResearchClaw mini window was reset.'))
      this.remoteCommandWaiters.delete(requestId)
    }
    if (alive(previous)) {
      previous.removeAllListeners()
      previous.destroy()
    }
    this.forgetMiniWindow()

    if (reopen) this.showResearchClawMiniWindow()
    else this.restoreBubble()
    return true
  }

  private revealMini() {
    this.miniStaysOnBlur = true
    const mini = this.miniWindow
    if (alive(mini) && !this.isMiniMaximizedNow(mini)) this.fitMini()
    this.showMini()
    this.raiseMiniBriefly()
  }

  private showMini() {
    const existing = this.miniWindow
    if (alive(existing)) {
      if (existing.webContents.isLoadingMainFrame()) return
      if (existing.isMinimized() || !existing.isVisible()) this.lockIfRevealedFromTray()
      // Restoring from minimized while transparent skips the restore animation.
      if (existing.isMinimized()) {
        existing.setOpacity(0)
        existing.show()
      }
      this.fitMini({ moveToCursorDisplay: true })
      existing.setOpacity(1)
      existing.show()
      this.raiseMiniBriefly()
      return
    }

    const created = (this.miniWindow = this.createMiniWindow())
    if (created.webContents.isLoadingMainFrame()) return
    this.lockIfRevealedFromTray()
    created.show()
    this.raiseMiniBriefly()
  }

  public hideMiniWindow() {
    this.miniStaysOnBlur = false
    const mini = this.miniWindow
    if (!alive(mini)) return

    this.releaseMiniOnTop()
    // [Windows] minimizing an invisible window, rather than hiding it, gives focus back to the app
    // that was active before.
    if (isWin) {
      mini.setOpacity(0)
      mini.minimize()
      this.restoreBubble(REVEAL_DELAY_MS)
      return
    }
    mini.hide()
    this.restoreBubble()
  }

  public closeMiniWindow() {
    this.miniStaysOnBlur = false
    this.historyCollapsedBounds = null
    this.historyExpanded = false
    this.releaseMiniOnTop()
    if (alive(this.miniWindow)) this.miniWindow.close()
  }

  public moveResearchClawMiniWindow(deltaX: number, deltaY: number) {
    const mini = this.miniWindow
    if (!alive(mini) || this.isMiniMaximizedNow(mini)) return false
    if (deltaX === 0 && deltaY === 0) return true

    const bounds = mini.getBounds()
    const origin = this.clampMini({ x: bounds.x + Math.round(deltaX), y: bounds.y + Math.round(deltaY) }, bounds)
    mini.setBounds({ ...bounds, ...origin })
    return true
  }

  /** Widen to the left for the history column, and give the remembered width back when it closes. */
  public setResearchClawHistoryExpanded(expanded: boolean) {
    this.historyExpanded = expanded
    const mini = this.miniWindow
    if (!alive(mini)) return false
    if (this.isMiniMaximizedNow(mini)) return true

    const bounds = mini.getBounds()
    if (expanded) {
      this.historyCollapsedBounds ??= bounds
      const { workArea } = screen.getDisplayMatching(bounds)
      const width = Math.min(CHAT_WIDTH_WITH_HISTORY, workArea.width)
      const origin = keepInside(
        { x: bounds.x + bounds.width - width, y: bounds.y },
        { width, height: bounds.height },
        workArea
      )
      mini.setBounds({ ...bounds, ...origin, width })
      return true
    }

    const collapsed = this.historyCollapsedBounds
    this.historyCollapsedBounds = null
    if (!collapsed) {
      this.fitMini()
      return true
    }
    const origin = keepInside(collapsed, collapsed, screen.getDisplayMatching(collapsed).workArea)
    mini.setBounds({ ...collapsed, ...origin })
    return true
  }

  /** Windows maximizes frameless transparent windows badly, so there it fills the work area by hand. */
  public maximizeMiniWindow() {
    const mini = this.miniWindow
    if (!alive(mini)) return
    if (!isWin) {
      mini.maximize()
      return
    }
    if (this.miniPseudoMaximized) return
    this.miniRestoreBounds = mini.getBounds()
    mini.setBounds(screen.getDisplayMatching(this.miniRestoreBounds).workArea)
    this.miniPseudoMaximized = true
    mini.webContents.send(IpcChannel.MiniWindow_MaximizedChanged, true)
  }

  public unmaximizeMiniWindow() {
    const mini = this.miniWindow
    if (!alive(mini)) return
    if (!isWin) {
      mini.unmaximize()
      return
    }
    if (!this.miniPseudoMaximized) return
    const restore = this.miniRestoreBounds
    this.miniPseudoMaximized = false
    this.miniRestoreBounds = null
    if (restore) mini.setBounds(restore)
    mini.webContents.send(IpcChannel.MiniWindow_MaximizedChanged, false)
  }

  public isMiniWindowMaximized() {
    const mini = this.miniWindow
    return alive(mini) && this.isMiniMaximizedNow(mini)
  }

  // ============================================== ResearchClaw tasks and commands

  public markResearchClawMiniViewReady() {
    this.miniViewReady = true
    this.flushMiniQueues()
  }

  /** A task started elsewhere in the app that should run in the ResearchClaw chat (opens the window). */
  public dispatchResearchClawLocalTask(payload: ResearchClawLocalTaskPayload): boolean {
    this.pendingLocalTasks.push(payload)
    return this.deliverToMiniView(true)
  }

  /** A message from a remote channel (DingTalk, Feishu, ...) for the ResearchClaw chat (stays hidden). */
  public dispatchResearchClawRemoteCommand(payload: ResearchClawRemoteCommandPayload): boolean {
    this.pendingRemoteCommands.push(payload)
    return this.deliverToMiniView(false)
  }

  /** A message for the ResearchClaw view: the window is shown and focused, the message waits for the view. */
  public sendToResearchClawView(channel: IpcChannel, payload: unknown): boolean {
    this.pendingViewMessages.push({ channel, payload })
    return this.deliverToMiniView(true)
  }

  /** Make sure the mini window and its view exist, then hand over whatever is queued. */
  private deliverToMiniView(reveal: boolean): boolean {
    this.pendingMiniView = 'researchclaw'
    const target = (this.miniWindow = this.createMiniWindow(true))
    if (!alive(target)) return false

    // The renderer reports readiness again after (re)loading.
    if (!this.miniViewReady || target.webContents.isLoadingMainFrame()) this.miniViewReady = false

    const handOver = () => {
      if (target.isDestroyed()) return
      if (reveal && this.miniWindow === target) this.revealMini()
      target.webContents.send(IpcChannel.ResearchClaw_ShowMiniView)
      this.flushMiniQueues()
    }
    if (target.webContents.isLoadingMainFrame()) target.webContents.once('did-finish-load', handOver)
    else handOver()
    return true
  }

  private flushMiniQueues() {
    const mini = this.miniWindow
    if (!this.miniViewReady || !alive(mini)) return

    const tasks = this.pendingLocalTasks.splice(0)
    for (const task of tasks) mini.webContents.send(IpcChannel.ResearchClaw_LocalTask, task)
    const commands = this.pendingRemoteCommands.splice(0)
    for (const command of commands) mini.webContents.send(IpcChannel.ResearchClaw_RemoteCommand, command)
    const messages = this.pendingViewMessages.splice(0)
    for (const message of messages) mini.webContents.send(message.channel, message.payload)
  }

  /** Forward a remote command and wait for the chat's answer (see resolveResearchClawRemoteCommandResult). */
  public async dispatchResearchClawRemoteCommandAndWait(
    payload: ResearchClawRemoteCommandPayload,
    timeoutMs: number = REMOTE_COMMAND_TIMEOUT_MS
  ): Promise<string> {
    const requestId =
      payload.requestId || `researchclaw-remote-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`

    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.remoteCommandWaiters.delete(requestId)
        reject(new Error('科研Claw 远控执行超时，请稍后查看 EasyIdea 中的处理结果。'))
      }, timeoutMs)
      const settle =
        <T>(finish: (value: T) => void) =>
        (value: T) => {
          clearTimeout(timer)
          finish(value)
        }
      this.remoteCommandWaiters.set(requestId, { resolve: settle(resolve), reject: settle(reject), timer })

      if (!this.dispatchResearchClawRemoteCommand({ ...payload, requestId, awaitResponse: true })) {
        clearTimeout(timer)
        this.remoteCommandWaiters.delete(requestId)
        reject(new Error('科研Claw 会话窗口尚未就绪，无法转发远控消息。'))
      }
    })
  }

  public resolveResearchClawRemoteCommandResult(payload: ResearchClawRemoteCommandResultPayload) {
    const waiter = this.remoteCommandWaiters.get(payload.requestId)
    if (!waiter) return
    this.remoteCommandWaiters.delete(payload.requestId)
    if (payload.success) waiter.resolve(payload.message)
    else waiter.reject(new Error(payload.message || '科研Claw 远控执行失败。'))
  }
}

export const windowService = new WindowService()
