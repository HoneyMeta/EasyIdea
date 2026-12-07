/**
 * A short note ("Copied") next to where the screenshot was taken. The user may be in another application,
 * so it is a tiny window of its own: never focused, click-through, gone after a moment. The page is a
 * static data URL without scripts.
 */
import { isMac } from '@main/constant'
import { BrowserWindow, screen } from 'electron'

import type { Rect } from './geometry'

const SIZE = { width: 180, height: 52 }
const SHOWN_MS = 1200

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

/** The page: a dark pill with a check mark and `text`, centred in the window. */
export function toastPage(text: string): string {
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden}
body{display:flex;align-items:center;justify-content:center;font:500 13px/1 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
div{display:flex;align-items:center;gap:6px;padding:9px 16px;border-radius:999px;background:rgba(24,24,27,.88);color:#fff;box-shadow:0 4px 16px rgba(0,0,0,.25)}
b{color:#00b96b;font-weight:700}
</style></head><body><div><b>✓</b><span>${escapeHtml(text)}</span></div></body></html>`
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
}

/** Where the note goes: centred on `near` (a screen rectangle in DIP), kept inside its display's work area. */
export function toastPosition(near: Rect | null): { x: number; y: number } {
  const anchor = near
    ? { x: near.x + Math.round(near.width / 2), y: near.y + Math.round(near.height / 2) }
    : screen.getCursorScreenPoint()
  const { workArea } = screen.getDisplayNearestPoint(anchor)
  const x = Math.round(anchor.x - SIZE.width / 2)
  const y = Math.round(anchor.y - SIZE.height / 2)
  return {
    x: Math.min(Math.max(x, workArea.x), workArea.x + workArea.width - SIZE.width),
    y: Math.min(Math.max(y, workArea.y), workArea.y + workArea.height - SIZE.height)
  }
}

export function showScreenshotToast(text: string, near: Rect | null): void {
  const toast = new BrowserWindow({
    ...SIZE,
    ...toastPosition(near),
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false }
  })
  toast.setAlwaysOnTop(true, 'screen-saver')
  toast.setIgnoreMouseEvents(true)
  if (isMac) toast.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  toast.once('ready-to-show', () => {
    if (toast.isDestroyed()) return
    toast.showInactive()
    setTimeout(() => !toast.isDestroyed() && toast.destroy(), SHOWN_MS)
  })
  void toast.loadURL(toastPage(text))
}
