/**
 * Drives the windows of the built-in browser MCP server.
 *
 * There are two browsing sessions: normal (persistent storage shared by everyone who uses the server) and
 * private (nothing written to disk). Each gets one BrowserWindow, created on first use, holding any number of
 * tabs (BrowserViews) under a Chrome-like tab strip. Scripts run in a tab through the Chrome DevTools
 * Protocol. Windows left alone for `idleTimeoutMs` are closed the next time the controller is used, and at most
 * `maxWindows` stay open.
 */
import { randomUUID } from 'node:crypto'

import { titleBarOverlayDark, titleBarOverlayLight } from '@main/config'
import { isMac, isWin } from '@main/constant'
import { app, BrowserView, BrowserWindow, nativeTheme, type WebContents } from 'electron'
import TurndownService from 'turndown'

import { parseStripMessage, type StripAction, stripCalls, TAB_STRIP_HEIGHT, tabStripUrl } from './tabStrip'
import { type BrowserSession, type BrowserTab, logger, userAgent } from './types'

export type PageFormat = 'html' | 'txt' | 'markdown' | 'json'

/** Where and how a page is opened. Defaults: normal window, visible tab, hidden window, 10 s. */
export interface PageOptions {
  timeout?: number
  privateMode?: boolean
  newTab?: boolean
  showWindow?: boolean
}

export interface ScriptOptions {
  timeout?: number
  privateMode?: boolean
  tabId?: string
}

export type TabSummary = { tabId: string; url: string; title: string }

type SessionKey = BrowserSession['key']
type Limits = { maxWindows: number; idleTimeoutMs: number }

const keyOf = (privateMode = false): SessionKey => (privateMode ? 'private' : 'default')
const usable = (view: BrowserView) => !view.webContents.isDestroyed()

/** Page views are sandboxed; normal browsing keeps storage on disk, private browsing in memory only. */
const pagePreferences = (privateMode: boolean): Electron.WebPreferences => ({
  partition: privateMode ? 'private' : 'persist:default',
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  devTools: true
})

/** Ignores rejected fire-and-forget calls into a page that may already be gone. */
const quietly = (contents: WebContents, script: string, what: string) => {
  contents.executeJavaScript(script).catch((error) => logger.debug(`${what} failed`, { error }))
}

/** Loads `url` and resolves at DOM-ready or load, whichever comes first. */
function navigate(contents: WebContents, url: string, timeoutMs: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let done = false
    const ready = () => finish()
    const failed = (_event: unknown, code: number, description: string, _url: string, isMainFrame = true) => {
      // A broken iframe or image does not make the page itself unusable.
      if (isMainFrame) finish(new Error(`Navigation failed (${code}): ${description}`))
    }
    const timer = setTimeout(() => finish(new Error('Navigation timed out')), timeoutMs)
    function finish(error?: Error) {
      if (done) return
      done = true
      clearTimeout(timer)
      contents.removeListener('did-finish-load', ready)
      contents.removeListener('dom-ready', ready)
      contents.removeListener('did-fail-load', failed)
      if (error) reject(error)
      else resolve()
    }
    contents.once('did-finish-load', ready)
    contents.once('dom-ready', ready)
    contents.once('did-fail-load', failed)
    contents.loadURL(url).then(
      () => finish(),
      (error: Error) => finish(error)
    )
  })
}

/** Evaluates `expression` in the page through CDP, failing with `timeoutMessage` after `timeoutMs`. */
async function evaluate(
  contents: WebContents,
  expression: string,
  options: { awaitPromise?: boolean; timeoutMs: number; timeoutMessage: string }
): Promise<{ result?: { value?: unknown; description?: string }; exceptionDetails?: any }> {
  const cdp = contents.debugger
  if (!cdp.isAttached()) {
    try {
      logger.info('Attaching the DevTools protocol to a tab')
      cdp.attach('1.3')
      await cdp.sendCommand('Page.enable')
      await cdp.sendCommand('Runtime.enable')
    } catch (error) {
      logger.error('Could not attach the DevTools protocol', { error })
      throw error
    }
  }
  let timer: NodeJS.Timeout | undefined
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(options.timeoutMessage)), options.timeoutMs)
  })
  try {
    return await Promise.race([
      cdp.sendCommand('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: options.awaitPromise }),
      expired
    ])
  } finally {
    clearTimeout(timer)
  }
}

/** What the address box should load for the text the user typed. */
function addressToUrl(typed: string): string {
  const text = typed.trim()
  if (/^https?:\/\//i.test(text)) return text
  // Anything that looks like a host name is opened; everything else is searched for.
  return text.includes('.') ? `https://${text}` : `https://www.google.com/search?q=${encodeURIComponent(text)}`
}

export class CdpBrowserController {
  private readonly sessions = new Map<SessionKey, BrowserSession>()
  private readonly limits: Limits
  private readonly markdown = new TurndownService()

  constructor(limits: Partial<Limits> = {}) {
    this.limits = { maxWindows: 5, idleTimeoutMs: 5 * 60 * 1000, ...limits }
    nativeTheme.on('updated', () => this.applyTheme())
  }

  private applyTheme() {
    const script = stripCalls.theme(nativeTheme.shouldUseDarkColors)
    for (const { strip } of this.sessions.values()) {
      if (strip && usable(strip)) quietly(strip.webContents, script, 'Theme update')
    }
  }

  // ------------------------------------------------------------------------------------------
  // Sessions (windows)

  private touch(session: BrowserSession, tab?: BrowserTab) {
    session.lastActive = Date.now()
    if (tab) tab.lastActive = session.lastActive
  }

  /** Detaches CDP and destroys a tab's view; the tab is forgotten. */
  private discardTab(session: BrowserSession, tabId: string) {
    const tab = session.tabs.get(tabId)
    if (!tab) return
    session.tabs.delete(tabId)
    try {
      if (usable(tab.view) && tab.view.webContents.debugger.isAttached()) tab.view.webContents.debugger.detach()
      if (!session.win.isDestroyed()) session.win.removeBrowserView(tab.view)
      ;(tab.view as BrowserView & { destroy?: () => void }).destroy?.()
    } catch (error) {
      logger.warn('A tab did not close cleanly', { error, windowKey: session.key, tabId })
    }
  }

  private closeSession(session: BrowserSession) {
    for (const tabId of [...session.tabs.keys()]) this.discardTab(session, tabId)
    if (!session.win.isDestroyed()) session.win.close()
    this.sessions.delete(session.key)
  }

  /** Closes windows nobody has used for `idleTimeoutMs`, then the oldest one if `incoming` needs room. */
  private makeRoom(incoming: SessionKey) {
    const cutoff = Date.now() - this.limits.idleTimeoutMs
    for (const session of [...this.sessions.values()]) {
      if (session.lastActive < cutoff) this.closeSession(session)
    }
    if (this.sessions.has(incoming) || this.sessions.size < this.limits.maxWindows) return
    const [oldest] = [...this.sessions.values()].sort((a, b) => a.lastActive - b.lastActive)
    if (!oldest) return
    this.closeSession(oldest)
    logger.info('Closed the least recently used browser window', { evicted: oldest.key })
  }

  private openWindow(key: SessionKey, show: boolean): BrowserWindow {
    const overlay = nativeTheme.shouldUseDarkColors ? titleBarOverlayDark : titleBarOverlayLight
    // On macOS the traffic lights sit inside the tab strip; elsewhere the strip draws its own window buttons.
    const chrome = isMac
      ? { titleBarStyle: 'hidden' as const, titleBarOverlay: overlay, trafficLightPosition: { x: 8, y: 13 } }
      : { frame: false }
    const win = new BrowserWindow({
      show,
      width: 1200,
      height: 800,
      ...chrome,
      webPreferences: pagePreferences(key === 'private')
    })
    win.on('closed', () => {
      const session = this.sessions.get(key)
      if (!session) return
      for (const tabId of [...session.tabs.keys()]) this.discardTab(session, tabId)
      this.sessions.delete(key)
    })
    win.on('resize', () => {
      const session = this.sessions.get(key)
      if (session) this.layout(session)
    })
    return win
  }

  /** The window for this mode, opening it (with its tab strip) when there is none. */
  private async sessionFor(privateMode = false, show = false): Promise<BrowserSession> {
    if (!app.isReady()) await app.whenReady()
    const key = keyOf(privateMode)
    this.makeRoom(key)
    let session = this.sessions.get(key)
    if (!session) {
      session = { key, win: this.openWindow(key, show), tabs: new Map(), visibleTabId: null, lastActive: Date.now() }
      this.sessions.set(key, session)
      session.strip = this.attachStrip(session)
      logger.info('Opened a browser window', { windowKey: key })
    } else if (show && !session.win.isDestroyed()) {
      session.win.show()
    }
    this.touch(session)
    return session
  }

  private visibleTab(session: BrowserSession): BrowserTab | undefined {
    return session.visibleTabId ? session.tabs.get(session.visibleTabId) : undefined
  }

  /** Places the strip at the top and the visible tab below it. */
  private layout(session: BrowserSession) {
    if (session.win.isDestroyed()) return
    const [width, height] = session.win.getContentSize()
    if (session.strip && usable(session.strip)) session.strip.setBounds({ x: 0, y: 0, width, height: TAB_STRIP_HEIGHT })
    const tab = this.visibleTab(session)
    if (tab && usable(tab.view)) {
      tab.view.setBounds({ x: 0, y: TAB_STRIP_HEIGHT, width, height: Math.max(0, height - TAB_STRIP_HEIGHT) })
    }
  }

  /** Makes `tab` the visible one (none: the window shows only its strip). */
  private reveal(session: BrowserSession, tab: BrowserTab | undefined) {
    session.visibleTabId = tab?.id ?? null
    if (tab && !session.win.isDestroyed()) {
      session.win.addBrowserView(tab.view)
      this.layout(session)
    }
  }

  // ------------------------------------------------------------------------------------------
  // Tab strip

  private attachStrip(session: BrowserSession): BrowserView {
    const strip = new BrowserView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } })
    session.win.addBrowserView(strip)
    strip.setBounds({ x: 0, y: 0, width: session.win.getContentSize()[0], height: TAB_STRIP_HEIGHT })
    strip.setAutoResize({ width: true, height: false })

    const page = strip.webContents
    page.on('console-message', (details) => {
      const action = parseStripMessage(details.message ?? '')
      if (action) this.onStripAction(session, action)
    })
    page.on('did-finish-load', () => {
      quietly(page, stripCalls.platform(isMac ? 'mac' : isWin ? 'win' : 'linux'), 'Tab strip platform setup')
      quietly(page, stripCalls.theme(nativeTheme.shouldUseDarkColors), 'Tab strip theme setup')
      this.refreshStrip(session)
    })
    void page.loadURL(tabStripUrl())
    return strip
  }

  private refreshStrip(session: BrowserSession) {
    const strip = session.strip
    if (!strip?.webContents || !usable(strip)) return
    const visible = this.visibleTab(session)
    const page = visible && usable(visible.view) ? visible.view.webContents : undefined
    const tabs = [...session.tabs.values()].map(({ id, title, url }) => ({
      id,
      title,
      url,
      isActive: id === visible?.id
    }))
    const state = {
      tabs,
      url: page?.getURL() ?? '',
      canGoBack: !!page?.canGoBack(),
      canGoForward: !!page?.canGoForward()
    }
    quietly(strip.webContents, stripCalls.render(state), 'Tab strip update')
  }

  private onStripAction(session: BrowserSession, action: StripAction) {
    const { win } = session
    const privateMode = session.key === 'private'
    const visible = this.visibleTab(session)?.view.webContents
    const page = visible && !visible.isDestroyed() ? visible : undefined
    const complain = (what: string) => (error: unknown) =>
      logger.warn(`${what} failed`, { error, windowKey: session.key })

    const onWindow = (act: () => void) => () => {
      if (!win.isDestroyed()) act()
    }
    const handlers: { [T in StripAction['type']]: (action: Extract<StripAction, { type: T }>) => void } = {
      switch: ({ tabId }) => void this.switchTab(tabId, privateMode).catch(complain('Tab switch')),
      close: ({ tabId }) => void this.closeTab(tabId, privateMode).catch(complain('Tab close')),
      new: () =>
        void this.createTab({ privateMode, showWindow: true })
          .then(({ tabId }) => this.switchTab(tabId, privateMode))
          .catch(complain('New tab')),
      navigate: ({ url }) => void page?.loadURL(addressToUrl(url)).catch(complain('Address box')),
      back: () => {
        if (page?.canGoBack()) page.goBack()
      },
      forward: () => {
        if (page?.canGoForward()) page.goForward()
      },
      refresh: () => page?.reload(),
      'window-minimize': onWindow(() => win.minimize()),
      'window-maximize': onWindow(() => (win.isMaximized() ? win.unmaximize() : win.maximize())),
      'window-close': onWindow(() => win.close())
    }
    const handle = handlers[action.type] as ((action: StripAction) => void) | undefined
    handle?.(action)
  }

  // ------------------------------------------------------------------------------------------
  // Tabs

  /** Opens an empty tab; it becomes the visible one when the window had none. */
  async createTab(where: { privateMode?: boolean; showWindow?: boolean } = {}) {
    const privateMode = !!where.privateMode
    const session = await this.sessionFor(privateMode, where.showWindow)
    const view = new BrowserView({ webPreferences: pagePreferences(privateMode) })
    const tab: BrowserTab = { id: randomUUID(), view, url: '', title: '', lastActive: Date.now() }
    const page = view.webContents
    page.setUserAgent(userAgent)

    const context = { windowKey: session.key, tabId: tab.id }
    for (const stage of ['did-start-loading', 'dom-ready', 'did-finish-load'] as const) {
      page.on(stage as 'dom-ready', () => logger.info(stage, context))
    }
    page.on('did-fail-load', (_event, code, desc) => logger.warn('Navigation failed', { code, desc }))
    page.on('page-title-updated', (_event, title) => {
      tab.title = title
      this.refreshStrip(session)
    })
    const followUrl = (_event: unknown, url: string) => {
      tab.url = url
      this.refreshStrip(session)
    }
    page.on('did-navigate', followUrl)
    page.on('did-navigate-in-page', followUrl)
    page.on('destroyed', () => {
      session.tabs.delete(tab.id)
      if (session.visibleTabId === tab.id) this.reveal(session, session.tabs.values().next().value)
      this.refreshStrip(session)
    })
    // Links that want a new window (target="_blank", window.open) open as a tab instead.
    page.setWindowOpenHandler(({ url }) => {
      this.createTab({ privateMode, showWindow: true })
        .then(async ({ tabId }) => {
          await this.switchTab(tabId, privateMode)
          const opened = session.tabs.get(tabId)
          if (opened && usable(opened.view)) void opened.view.webContents.loadURL(url)
        })
        .catch((error) => logger.warn('Failed to open link in new tab', { error, url }))
      return { action: 'deny' }
    })

    session.tabs.set(tab.id, tab)
    if (!session.visibleTabId || session.tabs.size === 1) this.reveal(session, tab)
    this.refreshStrip(session)
    logger.info('Created new tab', { ...context, privateMode })
    return { tabId: tab.id, view }
  }

  /** The tab to work in: a fresh one when asked, else the requested one, else the visible one, else a new one. */
  private async pickTab(where: { privateMode?: boolean; tabId?: string; newTab?: boolean; showWindow?: boolean }) {
    const session = await this.sessionFor(where.privateMode, where.showWindow)
    const candidates = where.newTab ? [] : [where.tabId, session.visibleTabId]
    for (const id of candidates) {
      const tab = id ? session.tabs.get(id) : undefined
      if (tab && usable(tab.view)) {
        this.touch(session, tab)
        return { tab, session }
      }
    }
    const { tabId } = await this.createTab(where)
    const tab = session.tabs.get(tabId)
    if (!tab) throw new Error(`Tab ${tabId} was created but not found - it may have been closed`)
    return { tab, session }
  }

  /** Navigates a tab to `url` and reports where it ended up. */
  async open(url: string, options: PageOptions = {}) {
    const { tab, session } = await this.pickTab(options)
    logger.info('Loading URL', { url, windowKey: session.key, tabId: tab.id })
    const page = tab.view.webContents
    await navigate(page, url, options.timeout ?? 10000)
    tab.url = page.getURL()
    tab.title = await page.getTitle()
    return { currentUrl: tab.url, title: tab.title, tabId: tab.id }
  }

  /** Runs `code` in a tab (the visible one unless `tabId` is given) and returns its value. */
  async execute(code: string, options: ScriptOptions = {}) {
    const { tab } = await this.pickTab({ privateMode: options.privateMode, tabId: options.tabId })
    const outcome = await evaluate(tab.view.webContents, code, {
      awaitPromise: true,
      timeoutMs: options.timeout ?? 5000,
      timeoutMessage: 'Execution timed out'
    })
    const thrown = outcome?.exceptionDetails
    if (thrown) {
      const reason = thrown.exception?.description || 'Unknown script error'
      logger.warn('The script threw', { reason })
      throw new Error(reason)
    }
    return outcome?.result?.value ?? outcome?.result?.description ?? null
  }

  /**
   * Opens `url` and returns the page in `format`: the HTML, its visible text, Markdown made from the HTML, or
   * the visible text parsed as JSON (`{ data: text }` when it is not JSON).
   */
  async fetch(url: string, format: PageFormat = 'markdown', options: PageOptions = {}) {
    const { tabId } = await this.open(url, options)
    const { tab } = await this.pickTab({ privateMode: options.privateMode, tabId, showWindow: options.showWindow })
    const textOnly = format === 'txt' || format === 'json'
    const outcome = await evaluate(
      tab.view.webContents,
      textOnly ? 'document.body.innerText' : 'document.documentElement.outerHTML',
      { timeoutMs: options.timeout ?? 10000, timeoutMessage: 'Fetch content timed out' }
    )
    const raw = String(outcome?.result?.value ?? '')

    let content: string | object = raw
    if (format === 'markdown') content = this.markdown.turndown(raw)
    else if (format === 'json') {
      try {
        content = JSON.parse(raw)
      } catch (error) {
        logger.warn('JSON parse failed, returning raw content', { url, contentLength: raw.length, error })
        content = { data: raw }
      }
    }
    return { tabId, content }
  }

  async listTabs(privateMode = false): Promise<TabSummary[]> {
    const session = this.sessions.get(keyOf(privateMode))
    return [...(session?.tabs.values() ?? [])].map(({ id, url, title }) => ({ tabId: id, url, title }))
  }

  async closeTab(tabId: string, privateMode = false) {
    await this.reset({ privateMode, tabId })
  }

  async switchTab(tabId: string, privateMode = false) {
    const session = this.sessions.get(keyOf(privateMode))
    const tab = session?.tabs.get(tabId)
    if (!session) throw new Error(`Window not found for ${privateMode ? 'private' : 'normal'} mode`)
    if (!tab) throw new Error(`Tab ${tabId} not found`)

    const previous = this.visibleTab(session)
    if (previous && previous !== tab && !session.win.isDestroyed()) session.win.removeBrowserView(previous.view)
    this.reveal(session, tab)
    this.touch(session, tab)
    this.refreshStrip(session)
    logger.info('Switched active tab', { windowKey: session.key, tabId })
  }

  /**
   * Closes one tab (`privateMode` and `tabId` given; the window goes with its last tab), one window
   * (`privateMode` only) or everything (nothing given).
   */
  async reset(scope: { privateMode?: boolean; tabId?: string } = {}) {
    if (scope.privateMode === undefined) {
      for (const session of [...this.sessions.values()]) this.closeSession(session)
      logger.info('Closed all browser windows')
      return
    }
    const session = this.sessions.get(keyOf(scope.privateMode))
    if (!session) return
    if (!scope.tabId) {
      this.closeSession(session)
      return
    }
    this.discardTab(session, scope.tabId)
    if (session.tabs.size === 0) {
      this.closeSession(session)
      return
    }
    if (session.visibleTabId === scope.tabId) this.reveal(session, session.tabs.values().next().value)
    this.refreshStrip(session)
  }
}
