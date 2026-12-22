/**
 * Screenshots: freeze every display, let the user select a region in an overlay, then copy it, save it or
 * put it into a chat input as an image ("ask AI"), where it waits for the user's question (nothing is sent).
 *
 * One capture at a time. A capture starts from the global shortcut or from the button of a chat panel; the
 * Research Claw button hides the Claw window while the screens are captured and shows it again afterwards.
 * The pictures are cropped here, at physical pixels; the overlay only reports the region as fractions of
 * its display (see geometry.ts). Where "ask AI" goes is decided in routing.ts.
 */
import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'

import { loggerService } from '@logger'
import { isMac } from '@main/constant'
import { getTempDir } from '@main/utils/file'
import { t } from '@main/utils/locales'
import { IpcChannel } from '@shared/IpcChannel'
import type {
  ScreenshotAttachPayload,
  ScreenshotImage,
  ScreenshotOverlayInit,
  ScreenshotOverlayLabels,
  ScreenshotOverlayResult,
  ScreenshotStartRequest,
  ScreenshotStartResult,
  ScreenshotVisiblePanelReply
} from '@shared/screenshot'
import type { Display, NativeImage, WebContents } from 'electron'
import { app, BrowserWindow, clipboard, desktopCapturer, dialog, screen, webContents } from 'electron'

import { ConfigKeys, configManager } from '../ConfigManager'
import { windowService } from '../WindowService'
import { captureGroups, cropRect, matchSource, normalizeRect, rectOnScreen } from './geometry'
import { createOverlayWindow, revealOverlayWindow } from './overlayWindow'
import { type AskRoute, askRoute, type CaptureContext, routeForVisiblePanel } from './routing'
import { ensureScreenAccess } from './screenAccess'
import { removeOldScreenshots, saveFolder, screenshotFileName, writeTempScreenshot } from './screenshotFiles'
import { showScreenshotToast } from './toast'
import { watchWindowCover, type WindowCover } from './windowCover'

const log = loggerService.withContext('ScreenshotService')

/** Time for the hidden Claw window to leave the screen before it is captured. */
const CLAW_HIDE_SETTLE_MS = 180
/** The same for the Claw bubble (the desktop pet), which has no hide animation. */
const BUBBLE_HIDE_SETTLE_MS = 80
/** How long the main window gets to say which chat panel is on screen. */
const VISIBLE_PANEL_TIMEOUT_MS = 800
/** An overlay that has not painted its picture by then means the capture failed. */
const OVERLAY_READY_TIMEOUT_MS = 8000
/** The overlay shows the frozen screen as a JPEG (fast to encode); the result is cut from the original. */
const OVERLAY_JPEG_QUALITY = 92
const CLEANUP_DELAY_MS = 15_000
/** Longest wait for macOS to report the main window as uncovered after the overlay closed (see windowCover.ts). */
const MAIN_UNCOVER_TIMEOUT_MS = 500

interface Shot {
  display: Display
  image: NativeImage
}

interface Overlay {
  win: BrowserWindow
  displayId: number
  ready: boolean
}

interface Session {
  context: CaptureContext
  displays: Display[]
  cursorDisplayId: number
  shotsReady: Promise<Map<number, Shot>>
  shots: Map<number, Shot>
  /** by webContents id */
  overlays: Map<number, Overlay>
  clawHidden: boolean
  /** the Claw bubble (the desktop pet) was on the screen and comes back afterwards */
  bubbleShown: boolean
  /** the save dialog is open; the overlays are hidden meanwhile */
  saving: boolean
  finished: boolean
  readyTimer: NodeJS.Timeout | null
  stopWatchingScreens: () => void
  /** macOS: whether the overlay hides the main window (stopped when the capture is complete) */
  mainCover: WindowCover
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** The selected part of the picture, at physical pixels; null when nothing usable was selected. */
function selectedPart(result: ScreenshotOverlayResult, shot: Shot | null) {
  const rect = result?.rect ? normalizeRect(result.rect) : null
  if (!shot || !rect || rect.width <= 0 || rect.height <= 0) return null
  return { rect, image: shot.image.crop(cropRect(rect, shot.image.getSize())) }
}

export const screenshotTempDir = () => path.join(getTempDir(), 'screenshots')

const fileNamePrefix = () => t('screenshot.file_name_prefix')

function overlayLabels(): ScreenshotOverlayLabels {
  return {
    copy: t('screenshot.overlay.copy'),
    ask: t('screenshot.overlay.ask'),
    save: t('screenshot.overlay.save'),
    cancel: t('screenshot.overlay.cancel'),
    copyTip: t('screenshot.overlay.copy_tip'),
    askTip: t('screenshot.overlay.ask_tip'),
    saveTip: t('screenshot.overlay.save_tip', { keys: isMac ? '⌘S' : 'Ctrl+S' }),
    cancelTip: t('screenshot.overlay.cancel_tip'),
    hint: t('screenshot.overlay.hint'),
    start: t('screenshot.overlay.start')
  }
}

/** Every display at full resolution, one desktopCapturer call per physical size. */
async function captureDisplays(displays: Display[]): Promise<Map<number, Shot>> {
  const shots = new Map<number, Shot>()
  for (const group of captureGroups(displays)) {
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: group.size })
    for (const display of group.displays) {
      const source = matchSource(display, displays, sources)
      if (source && !source.thumbnail.isEmpty()) shots.set(display.id, { display, image: source.thumbnail })
      else log.warn('No picture for a display', { displayId: display.id, sources: sources.length })
    }
  }
  return shots
}

export class ScreenshotService {
  private session: Session | null = null
  private starting = false
  private readonly panelQueries = new Map<string, (panelId: string | null) => void>()

  // ------------------------------------------------------------------ starting

  /** The global shortcut: remembers whether the main window had the focus, for "ask AI". */
  startFromShortcut(): void {
    const main = windowService.getMainWindow()
    const focused = BrowserWindow.getFocusedWindow()
    const mainWasFocused = !!main && !main.isDestroyed() && focused === main
    void this.start({ origin: 'shortcut', mainWasFocused })
  }

  /** The screenshot button of a chat panel (`panelId`) or of the Research Claw. */
  startFromButton(sender: WebContents, request: ScreenshotStartRequest): Promise<ScreenshotStartResult> {
    const origin = request?.origin === 'claw' ? 'claw' : 'panel'
    const panelId = typeof request?.panelId === 'string' ? request.panelId : undefined
    return this.start({ origin, panelId, senderId: sender.id, mainWasFocused: false })
  }

  isCapturing(): boolean {
    return this.starting || this.session !== null
  }

  private async start(context: CaptureContext): Promise<ScreenshotStartResult> {
    if (this.isCapturing()) {
      this.focusOverlay()
      return { started: false, reason: 'busy' }
    }
    this.starting = true
    let clawHidden = false
    let bubbleHeld = false
    let bubbleShown = false
    try {
      if (!(await ensureScreenAccess())) return { started: false, reason: 'permission' }

      if (context.origin === 'claw') clawHidden = this.hideClaw(context.senderId)
      // the bubble (the desktop pet) keeps out of the picture too
      bubbleHeld = true
      bubbleShown = windowService.holdResearchClawBubble()
      if (clawHidden) await delay(CLAW_HIDE_SETTLE_MS)
      else if (bubbleShown) await delay(BUBBLE_HIDE_SETTLE_MS)

      const startedAt = Date.now()
      const displays = screen.getAllDisplays()
      const cursorDisplayId = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id
      const session: Session = {
        context,
        displays,
        cursorDisplayId,
        shotsReady: Promise.resolve(new Map()),
        shots: new Map(),
        overlays: new Map(),
        clawHidden,
        bubbleShown,
        saving: false,
        finished: false,
        readyTimer: null,
        stopWatchingScreens: () => undefined,
        // a hidden app (Cmd+H) is shown again by the focused overlay, its main window once the overlay is gone
        mainCover: watchWindowCover(isMac ? windowService.getMainWindow() : null, { covered: isMac && app.isHidden() })
      }
      this.session = session
      session.shotsReady = captureDisplays(displays)
      // the overlay pages load while the screens are captured; they stay hidden until they have painted
      for (const display of displays) this.openOverlay(session, display)
      session.stopWatchingScreens = this.cancelWhenScreensChange(session)
      session.readyTimer = setTimeout(() => this.cancelIfNotShown(session), OVERLAY_READY_TIMEOUT_MS)

      let shots: Map<number, Shot>
      try {
        shots = await session.shotsReady
      } catch (error) {
        // desktopCapturer rejects with a plain string ("Failed to get sources.") on macOS without the permission
        log.error('Capturing the screens failed', error instanceof Error ? error : new Error(String(error)))
        shots = new Map()
      }
      session.shots = shots
      if (shots.size === 0) {
        this.end(session)
        session.mainCover.stop()
        if (clawHidden) windowService.showResearchClawMiniWindow()
        windowService.releaseResearchClawBubble(bubbleShown)
        showScreenshotToast(t('screenshot.capture_failed'), null)
        return { started: false, reason: 'failed' }
      }
      for (const [id, overlay] of session.overlays) {
        if (!shots.has(overlay.displayId)) {
          session.overlays.delete(id)
          overlay.win.destroy()
        }
      }
      log.info('Screens captured', {
        origin: context.origin,
        displays: displays.length,
        ms: Date.now() - startedAt,
        sizes: [...shots.values()].map((shot) => `${shot.image.getSize().width}x${shot.image.getSize().height}`)
      })
      return { started: true }
    } catch (error) {
      log.error('Could not start a screenshot', error as Error)
      if (this.session) {
        this.session.mainCover.stop()
        this.end(this.session)
      }
      if (clawHidden) windowService.showResearchClawMiniWindow()
      if (bubbleHeld) windowService.releaseResearchClawBubble(bubbleShown)
      return { started: false, reason: 'failed' }
    } finally {
      this.starting = false
    }
  }

  /** Hides the Claw window that asked for the capture; true when it was on screen. */
  private hideClaw(senderId: number | undefined): boolean {
    const sender = senderId === undefined ? null : webContents.fromId(senderId)
    const win = sender ? BrowserWindow.fromWebContents(sender) : null
    if (!win || win.isDestroyed() || !win.isVisible()) return false
    windowService.hideMiniWindow()
    return true
  }

  private openOverlay(session: Session, display: Display) {
    const win = createOverlayWindow(display)
    const id = win.webContents.id
    session.overlays.set(id, { win, displayId: display.id, ready: false })
    // closed by the system or by the user (Cmd+W): the capture ends as cancelled
    win.on('closed', () => {
      if (session.overlays.delete(id) && !session.finished) this.finish(session, { action: 'cancel' }, null)
    })
  }

  private cancelWhenScreensChange(session: Session): () => void {
    const cancel = () => {
      if (!session.finished) {
        log.info('Displays changed during a capture; cancelled')
        this.finish(session, { action: 'cancel' }, null)
      }
    }
    // a change of the work area alone (the taskbar, a docked side bar such as a PC manager's) leaves the
    // pictures and the overlays right; a change of size, scale or rotation makes them stale
    const metricsChanged = (_event: unknown, _display: Display, changed: string[]) => {
      if (changed.some((metric) => metric !== 'workArea')) cancel()
    }
    screen.on('display-added', cancel)
    screen.on('display-removed', cancel)
    screen.on('display-metrics-changed', metricsChanged)
    return () => {
      screen.removeListener('display-added', cancel)
      screen.removeListener('display-removed', cancel)
      screen.removeListener('display-metrics-changed', metricsChanged)
    }
  }

  private cancelIfNotShown(session: Session) {
    session.readyTimer = null
    if (session.finished || [...session.overlays.values()].some((overlay) => overlay.ready)) return
    log.warn('The capture overlay did not appear in time; cancelled')
    this.finish(session, { action: 'cancel' }, null)
  }

  private focusOverlay() {
    const session = this.session
    if (!session || session.saving) return
    const overlays = [...session.overlays.values()].filter((overlay) => overlay.ready && !overlay.win.isDestroyed())
    const target = overlays.find((overlay) => overlay.displayId === session.cursorDisplayId) ?? overlays[0]
    target?.win.focus()
  }

  // ------------------------------------------------------------- overlay pages

  private overlayOf(sender: WebContents): { session: Session; overlay: Overlay } | null {
    const session = this.session
    const overlay = session?.overlays.get(sender.id)
    return session && overlay && !session.finished ? { session, overlay } : null
  }

  /** The overlay page asks for its picture (waits for the capture to finish). */
  async overlayInit(sender: WebContents): Promise<ScreenshotOverlayInit | null> {
    const found = this.overlayOf(sender)
    if (!found) return null
    const shots = await found.session.shotsReady.catch(() => new Map<number, Shot>())
    const shot = shots.get(found.overlay.displayId)
    if (!shot || found.session.finished) return null
    const { width, height } = shot.image.getSize()
    return {
      image: shot.image.toJPEG(OVERLAY_JPEG_QUALITY),
      mime: 'image/jpeg',
      pixelWidth: width,
      pixelHeight: height,
      isMac,
      labels: overlayLabels()
    }
  }

  /** The overlay painted its picture: show it. */
  overlayReady(sender: WebContents): void {
    const found = this.overlayOf(sender)
    if (!found || found.overlay.ready) return
    const { session, overlay } = found
    overlay.ready = true
    const display = session.displays.find((candidate) => candidate.id === overlay.displayId)
    if (!display) return
    revealOverlayWindow(overlay.win, display, overlay.displayId === session.cursorDisplayId)
  }

  /** A selection started on one display: the others drop theirs (a selection stays on one display). */
  overlaySelectionStarted(sender: WebContents): void {
    const found = this.overlayOf(sender)
    if (!found) return
    for (const [id, overlay] of found.session.overlays) {
      if (id !== sender.id && !overlay.win.isDestroyed())
        overlay.win.webContents.send(IpcChannel.Screenshot_OverlayReset)
    }
  }

  overlayFinish(sender: WebContents, result: ScreenshotOverlayResult): void {
    const found = this.overlayOf(sender)
    if (!found || found.session.saving) return
    const shot = found.session.shots.get(found.overlay.displayId) ?? null
    if (result?.action === 'save') void this.saveFromOverlay(found.session, found.overlay, result, shot)
    else this.finish(found.session, result, shot)
  }

  // ------------------------------------------------------------------ finishing

  private finish(session: Session, result: ScreenshotOverlayResult, shot: Shot | null) {
    if (session.finished) return
    this.end(session)
    void this.complete(session, result, shot).catch((error) => {
      log.error('Screenshot action failed', error as Error)
      showScreenshotToast(t('screenshot.action_failed'), null)
    })
  }

  /** Closes the overlays and releases the session (the Claw comes back in complete()). */
  private end(session: Session) {
    session.finished = true
    session.stopWatchingScreens()
    if (session.readyTimer) clearTimeout(session.readyTimer)
    for (const overlay of session.overlays.values()) if (!overlay.win.isDestroyed()) overlay.win.destroy()
    session.overlays.clear()
    if (this.session === session) this.session = null
  }

  private async complete(session: Session, result: ScreenshotOverlayResult, shot: Shot | null) {
    const action = result?.action
    const selected = action === 'copy' || action === 'ask' ? selectedPart(result, shot) : null
    let clawShown = false

    try {
      // the main window must count as visible again before a chat panel is looked for or the Claw comes back
      await session.mainCover.uncovered(MAIN_UNCOVER_TIMEOUT_MS)
      if (selected && shot) {
        log.info('Screenshot taken', { action, ...selected.image.getSize() })
        if (action === 'copy') {
          clipboard.writeImage(selected.image)
          showScreenshotToast(t('screenshot.copied'), rectOnScreen(selected.rect, shot.display))
        } else {
          clawShown = await this.ask(session.context, selected.image)
        }
      }
    } finally {
      session.mainCover.stop()
      if (session.clawHidden && !clawShown) windowService.showResearchClawMiniWindow()
      windowService.releaseResearchClawBubble(session.bubbleShown)
    }
  }

  /**
   * Save keeps the capture open: the overlays step aside for the save dialog, and come back with the
   * selection when the dialog is cancelled. A saved picture ends the capture.
   */
  private async saveFromOverlay(
    session: Session,
    overlay: Overlay,
    result: ScreenshotOverlayResult,
    shot: Shot | null
  ) {
    const selected = selectedPart(result, shot)
    if (!selected) return this.finish(session, { action: 'cancel' }, null)
    log.info('Screenshot taken', { action: 'save', ...selected.image.getSize() })

    session.saving = true
    for (const each of session.overlays.values()) if (!each.win.isDestroyed()) each.win.hide()
    let cancelled = false
    try {
      cancelled = !(await this.save(selected.image))
    } catch (error) {
      log.error('Saving the screenshot failed', error as Error)
      showScreenshotToast(t('screenshot.action_failed'), null)
    } finally {
      session.saving = false
    }

    if (session.finished) return
    if (!cancelled) return this.finish(session, { action: 'cancel' }, null)
    for (const each of session.overlays.values()) {
      const display = session.displays.find((candidate) => candidate.id === each.displayId)
      if (display && each.ready) revealOverlayWindow(each.win, display, each === overlay)
    }
    if (!overlay.win.isDestroyed()) overlay.win.webContents.send(IpcChannel.Screenshot_OverlayResume)
  }

  /** True when the picture was written, false when the user cancelled the dialog. */
  private async save(image: NativeImage): Promise<boolean> {
    const folder = await saveFolder(configManager.get<string>(ConfigKeys.ScreenshotSaveFolder), (name) =>
      app.getPath(name)
    )
    // the dialog has no parent window, so EasyIdea must be in front for it to show
    if (isMac) app.focus({ steal: true })
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: t('screenshot.save_dialog_title'),
      defaultPath: path.join(folder, screenshotFileName(fileNamePrefix(), new Date())),
      filters: [{ name: 'PNG', extensions: ['png'] }]
    })
    if (canceled || !filePath) return false
    const target = path.extname(filePath) ? filePath : `${filePath}.png`
    await fs.writeFile(target, image.toPNG())
    configManager.set(ConfigKeys.ScreenshotSaveFolder, path.dirname(target))
    log.info('Screenshot saved')
    return true
  }

  /** Puts the picture into a chat input; true when it went to the Research Claw (which is then shown). */
  private async ask(context: CaptureContext, image: NativeImage): Promise<boolean> {
    const png = image.toPNG()
    const filePath = await writeTempScreenshot(
      screenshotTempDir(),
      screenshotFileName(fileNamePrefix(), new Date()),
      png
    )
    const { width, height } = image.getSize()
    const picture: ScreenshotImage = {
      path: filePath,
      name: path.basename(filePath),
      dataUrl: `data:image/png;base64,${png.toString('base64')}`,
      width,
      height
    }

    let route: AskRoute = askRoute(context)
    if (route.kind === 'visible-panel') {
      const main = windowService.getMainWindow()
      const panelId = await this.queryVisiblePanel(main)
      route = routeForVisiblePanel(panelId, main && !main.isDestroyed() ? main.webContents.id : null)
    }
    log.info('Screenshot goes to a chat input', { route: route.kind })

    if (route.kind === 'panel' && this.deliverToPanel(route.webContentsId, route.panelId, picture)) return false
    if (isMac && app.isHidden()) await this.unhideApp()
    const payload: ScreenshotAttachPayload = { target: 'claw', image: picture }
    windowService.sendToResearchClawView(IpcChannel.Screenshot_Attach, payload)
    return true
  }

  /**
   * macOS: showing the Claw of a hidden app (Cmd+H) shows all its windows, and the main window's 'show'
   * would hide the Claw again; so the app comes back first and the Claw after that.
   */
  private async unhideApp(): Promise<void> {
    const cover = watchWindowCover(windowService.getMainWindow(), { covered: true })
    app.show()
    await cover.uncovered(MAIN_UNCOVER_TIMEOUT_MS)
    cover.stop()
  }

  private deliverToPanel(webContentsId: number, panelId: string, image: ScreenshotImage): boolean {
    const target = webContents.fromId(webContentsId)
    if (!target || target.isDestroyed()) return false
    const win = BrowserWindow.fromWebContents(target)
    if (win && !win.isDestroyed()) {
      if (win === windowService.getMainWindow()) windowService.showMainWindow()
      else win.show()
      win.focus()
    }
    const payload: ScreenshotAttachPayload = { target: 'panel', panelId, image }
    target.send(IpcChannel.Screenshot_Attach, payload)
    return true
  }

  // ------------------------------------------------------------ visible panel

  /** Asks the main window which chat panel is on screen; null when none is or it does not answer in time. */
  private queryVisiblePanel(main: BrowserWindow | null): Promise<string | null> {
    if (!main || main.isDestroyed() || !main.isVisible() || main.isMinimized()) return Promise.resolve(null)
    const requestId = randomUUID()
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.panelQueries.delete(requestId)
        log.warn('The main window did not say which chat panel is visible')
        resolve(null)
      }, VISIBLE_PANEL_TIMEOUT_MS)
      this.panelQueries.set(requestId, (panelId) => {
        clearTimeout(timer)
        this.panelQueries.delete(requestId)
        resolve(panelId)
      })
      main.webContents.send(IpcChannel.Screenshot_QueryVisiblePanel, { requestId })
    })
  }

  receiveVisiblePanel(reply: ScreenshotVisiblePanelReply): void {
    if (!reply || typeof reply.requestId !== 'string') return
    this.panelQueries.get(reply.requestId)?.(typeof reply.panelId === 'string' && reply.panelId ? reply.panelId : null)
  }

  // -------------------------------------------------------------- housekeeping

  /** Removes week-old "ask AI" pictures a little after start-up. */
  scheduleCleanup(): void {
    setTimeout(() => {
      void removeOldScreenshots(screenshotTempDir()).then(
        (removed) => removed > 0 && log.info('Removed old screenshots', { removed }),
        (error) => log.warn('Could not remove old screenshots', error as Error)
      )
    }, CLEANUP_DELAY_MS).unref?.()
  }
}

export const screenshotService = new ScreenshotService()
