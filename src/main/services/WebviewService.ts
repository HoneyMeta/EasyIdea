/**
 * Embedded webviews (provider consoles, journal sites, the remote IDE) and HTML → PDF printing.
 */
import zlib from 'node:zlib'

import { IpcChannel } from '@shared/IpcChannel'
import { app, BrowserWindow, session, shell, webContents } from 'electron'
import { promises as fs } from 'fs'
import path from 'path'
import { pathToFileURL } from 'url'

import { configManager } from './ConfigManager'

export type HtmlToPdfPrintRequest = {
  html: string
  outputPath: string
  landscape?: boolean
  pageSize?: 'A4' | 'A5' | 'Legal' | 'Letter' | 'Tabloid'
}

// ------------------------------------------------------------------ session

/**
 * Webview pages see a plain Chrome user agent (EasyIdea/x and Electron/x removed), except Google,
 * which gets the unmodified one, and an Accept-Language that follows the app language.
 */
export function initSessionUserAgent() {
  const webviewSession = session.fromPartition('persist:webview')
  const electronAgent = webviewSession.getUserAgent()
  const chromeAgent = electronAgent.replace(/EasyIdea\/\S+\s/, '').replace(/Electron\/\S+\s/, '')

  webviewSession.setUserAgent(chromeAgent)
  webviewSession.webRequest.onBeforeSendHeaders((details, callback) => {
    callback({
      requestHeaders: {
        ...details.requestHeaders,
        'User-Agent': details.url.includes('google.com') ? electronAgent : chromeAgent,
        'Accept-Language': `${configManager.getLanguage()}, en;q=0.9, *;q=0.5`
      }
    })
  })
}

// ------------------------------------------------------------- link opening

type WebviewWindowOpenMode = 'same-window' | 'popup'

const DENY = { action: 'deny' } as const

const POPUP_DEFAULT = { width: 1100, height: 760 }
const POPUP_WIDTH = { min: 480, max: 1600 }
const POPUP_HEIGHT = { min: 320, max: 1200 }

const within = (value: number, range: { min: number; max: number }) => Math.max(range.min, Math.min(value, range.max))

/** Size and position from a window.open() features string ("width=…,height=…,left=…,top=…"). */
function popupGeometry(features?: string): { width: number; height: number; x?: number; y?: number } {
  const geometry: { width: number; height: number; x?: number; y?: number } = { ...POPUP_DEFAULT }
  for (const part of features?.split(',') ?? []) {
    const [name, raw] = part.split('=')
    const key = name?.trim().toLowerCase()
    const value = Number.parseInt(raw?.trim() || '', 10)
    if (!key || Number.isNaN(value) || value <= 0) continue
    if (key === 'width') geometry.width = within(value, POPUP_WIDTH)
    else if (key === 'height') geometry.height = within(value, POPUP_HEIGHT)
    else if (key === 'left') geometry.x = value
    else if (key === 'top') geometry.y = value
  }
  return geometry
}

/**
 * What window.open() / target=_blank does inside a webview: open in the system browser, open a
 * sandboxed pop-up that shares the webview session (sites that log in through a pop-up), or
 * replace the webview's own page.
 */
export function setOpenLinkExternal(
  webviewId: number,
  isExternal: boolean,
  openMode: WebviewWindowOpenMode = 'same-window'
) {
  const guest = webContents.fromId(webviewId)
  if (!guest) return

  guest.setWindowOpenHandler(({ url, features }) => {
    if (isExternal) {
      if (url) void shell.openExternal(url)
      return DENY
    }

    if (openMode === 'popup') {
      const { x, y, width, height } = popupGeometry(features)
      const host = guest.hostWebContents ? BrowserWindow.fromWebContents(guest.hostWebContents) : null
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          parent: host || undefined,
          autoHideMenuBar: true,
          show: true,
          useContentSize: true,
          width,
          height,
          minWidth: POPUP_WIDTH.min,
          minHeight: POPUP_HEIGHT.min,
          ...(typeof x === 'number' ? { x } : {}),
          ...(typeof y === 'number' ? { y } : {}),
          webPreferences: { session: guest.session, sandbox: true, contextIsolation: true, nodeIntegration: false }
        }
      }
    }

    if (url && !guest.isDestroyed()) guest.loadURL(url).catch(() => undefined)
    return DENY
  })
}

// -------------------------------------------------------------- shortcuts

/** Keys a webview forwards to its host page (find bar, print, save, and Escape/Enter for the find bar). */
function forwardedKey(input: Electron.Input): { key: string; blockGuest: boolean } | null {
  const key = input?.key?.toLowerCase()
  if (!key) return null
  const withModifier = Boolean(input.control || input.meta)
  // The guest's own find / print / save dialogs are suppressed; Escape and Enter stay with the
  // guest unless the renderer decides otherwise.
  if (withModifier && (key === 'f' || key === 'p' || key === 's')) return { key, blockGuest: true }
  if (key === 'escape' || key === 'enter') return { key, blockGuest: false }
  return null
}

const MODIFIER_KEYS = ['control', 'meta', 'shift', 'alt'] as const

function forwardShortcuts(contents: Electron.WebContents) {
  if (contents.getType?.() !== 'webview') return

  const onInput = (event: Electron.Event, input: Electron.Input) => {
    const hit = forwardedKey(input)
    const owner = contents.hostWebContents
    if (!hit || !owner || owner.isDestroyed()) return
    if (hit.blockGuest) event.preventDefault()
    const modifiers = Object.fromEntries(MODIFIER_KEYS.map((name) => [name, Boolean(input[name])]))
    owner.send(IpcChannel.Webview_SearchHotkey, { webviewId: contents.id, key: hit.key, ...modifiers })
  }
  contents.on('before-input-event', onInput)
  contents.once('destroyed', () => contents.removeListener('before-input-event', onInput))
}

export function initWebviewHotkeys() {
  for (const contents of webContents.getAllWebContents()) {
    if (!contents.isDestroyed()) forwardShortcuts(contents)
  }
  app.on('web-contents-created', (_event, contents) => forwardShortcuts(contents))
}

// ------------------------------------------------------------ HTML → PDF

const MAC_PDF_FONT_FAMILY = 'EasyIdeaPdfCJK'
/** CJK-capable system fonts on macOS, first match wins. */
const MAC_CJK_FONTS = [
  '/System/Library/Fonts/Supplemental/Arial Unicode.ttf',
  '/System/Library/Fonts/Hiragino Sans GB.ttc',
  '/System/Library/Fonts/STHeiti Medium.ttc',
  '/System/Library/Fonts/STHeiti Light.ttc',
  '/Library/Fonts/Arial Unicode.ttf'
]
const FONT_KIND: Record<string, { format: string; mime: string }> = {
  '.ttc': { format: 'truetype-collection', mime: 'font/collection' },
  '.otf': { format: 'opentype', mime: 'font/otf' },
  '.woff2': { format: 'truetype', mime: 'font/woff2' },
  '.woff': { format: 'truetype', mime: 'font/woff' }
}

async function firstReadable(candidates: string[]): Promise<{ path: string; data: Buffer } | null> {
  for (const fontPath of candidates) {
    const data = await fs.readFile(fontPath).catch(() => null)
    if (data) return { path: fontPath, data }
  }
  return null
}

/**
 * On macOS, printToPDF of a data: URL can drop CJK glyphs. Non-ASCII documents there get a system
 * CJK font embedded and are loaded from a temporary file instead.
 */
async function prepareForPrint(html: string): Promise<{ html: string; loadFromFile: boolean }> {
  if (process.platform !== 'darwin' || !/[^\u0000-\u007f]/.test(html)) return { html, loadFromFile: false }

  const font = await firstReadable(MAC_CJK_FONTS)
  if (!font) return { html, loadFromFile: false }

  const kind = FONT_KIND[path.extname(font.path).toLowerCase()] ?? { format: 'truetype', mime: 'font/truetype' }
  const source = `data:${kind.mime};base64,${font.data.toString('base64')}`
  const style = [
    '<style data-easyidea-pdf-font="macos-cjk">',
    `@font-face { font-family: "${MAC_PDF_FONT_FAMILY}"; src: url("${source}") format("${kind.format}"); font-weight: 400 700; font-style: normal; }`,
    `body, body * { font-family: "${MAC_PDF_FONT_FAMILY}", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SimSun", Arial, sans-serif !important; }`,
    '</style>'
  ].join('\n')
  const withStyle = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${style}</head>`) : `${style}${html}`
  return { html: withStyle, loadFromFile: true }
}

/** Fonts loaded and two frames painted. */
function settled(win: BrowserWindow): Promise<unknown> {
  return win.webContents.executeJavaScript(
    `new Promise((resolve) => {
      const fontsReady = document.fonts && document.fonts.ready ? document.fonts.ready.catch(() => undefined) : Promise.resolve()
      fontsReady.then(() => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 120))))
    })`,
    true
  )
}

async function visibleTextLength(win: BrowserWindow): Promise<number> {
  const length = Number(
    await win.webContents.executeJavaScript(
      'document.body && document.body.innerText ? document.body.innerText.trim().length : 0',
      true
    )
  )
  return Number.isFinite(length) ? length : 0
}

/** Does any (deflated) content stream draw text? A PDF of a text page without any is broken. */
function pdfDrawsText(pdf: Buffer): boolean {
  const body = pdf.toString('latin1')
  for (const match of body.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let content: string
    try {
      content = zlib.inflateSync(Buffer.from(match[1], 'latin1')).toString('latin1')
    } catch {
      continue
    }
    if (/\b(?:BT|Tj|TJ|Tf|Tm)\b/.test(content)) return true
  }
  return false
}

/**
 * Render an HTML document to a PDF with selectable text at `outputPath` (no dialog). A hidden
 * window sometimes prints without text; then the window is shown (inactive) and printed again.
 */
export async function printHTMLToPDF(request: HtmlToPdfPrintRequest): Promise<{ filePath: string; size: number }> {
  const prepared = await prepareForPrint(String(request.html || ''))
  const outputPath = String(request.outputPath || '').trim()
  if (!prepared.html.trim()) throw new Error('HTML content is required')
  if (!outputPath) throw new Error('outputPath is required')

  const page = new BrowserWindow({
    show: false,
    width: 1240,
    height: 1754,
    webPreferences: { backgroundThrottling: false, contextIsolation: true, nodeIntegration: false, sandbox: true }
  })
  let tempFile = ''

  try {
    if (prepared.loadFromFile) {
      tempFile = path.join(
        app.getPath('temp'),
        `easyidea-html-print-${Date.now()}-${Math.random().toString(36).slice(2)}.html`
      )
      await fs.writeFile(tempFile, prepared.html, 'utf8')
      await page.loadURL(pathToFileURL(tempFile).toString())
    } else {
      await page.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(prepared.html)}`)
    }
    await settled(page)

    const textLength = await visibleTextLength(page)
    if (textLength <= 0) throw new Error('HTML document has no printable text')

    const options: Electron.PrintToPDFOptions = {
      landscape: Boolean(request.landscape),
      margins: { marginType: 'none' },
      pageSize: request.pageSize || 'A4',
      preferCSSPageSize: true,
      printBackground: true
    }
    let pdf = await page.webContents.printToPDF(options)
    if (!pdfDrawsText(pdf)) {
      page.showInactive()
      await settled(page)
      pdf = await page.webContents.printToPDF(options)
    }
    if (!pdfDrawsText(pdf)) throw new Error(`Generated PDF appears to be missing text content: ${pdf.byteLength} bytes`)

    await fs.mkdir(path.dirname(outputPath), { recursive: true }).catch(() => undefined)
    await fs.writeFile(outputPath, pdf)
    return { filePath: outputPath, size: pdf.byteLength }
  } finally {
    if (tempFile) await fs.unlink(tempFile).catch(() => undefined)
    if (!page.isDestroyed()) page.destroy()
  }
}
