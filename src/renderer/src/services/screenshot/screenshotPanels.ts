/**
 * The main window's side of "ask AI" with a screenshot.
 *
 * Every mounted ModuleChatPanel (the right-hand AI panel of the project modules and the notes page; tabs
 * stay mounted) registers here. When the screenshot was taken with the global shortcut while the main
 * window had the focus, the main process asks which panel is on screen; the picture then arrives for that
 * panel, or for the panel whose button started the capture.
 */
import type { ScreenshotImage } from '@shared/screenshot'

export interface ScreenshotPanel {
  /** on screen and open (not collapsed, not in a hidden tab) */
  isVisible: () => boolean
  /** puts the picture into the panel's input and focuses it */
  attach: (image: ScreenshotImage) => void
}

const panels = new Map<string, ScreenshotPanel & { activeAt: number }>()

export function registerScreenshotPanel(id: string, panel: ScreenshotPanel): () => void {
  panels.set(id, { ...panel, activeAt: 0 })
  return () => {
    if (panels.get(id)?.attach === panel.attach) panels.delete(id)
  }
}

/** The user worked in this panel (it wins when several are on screen). */
export function markScreenshotPanelActive(id: string, at: number = Date.now()): void {
  const panel = panels.get(id)
  if (panel) panel.activeAt = at
}

/** The panel on screen; with several, the one used last (else the first registered). */
export function findVisiblePanel(): string | null {
  let best: { id: string; activeAt: number } | null = null
  for (const [id, panel] of panels) {
    let visible = false
    try {
      visible = panel.isVisible()
    } catch {
      visible = false
    }
    if (visible && (!best || panel.activeAt > best.activeAt)) best = { id, activeAt: panel.activeAt }
  }
  return best?.id ?? null
}

/** Hands the picture to the panel; when that panel is gone (tab closed), to the one on screen. */
export function deliverToPanel(id: string, image: ScreenshotImage): boolean {
  const target = panels.get(id) ?? panels.get(findVisiblePanel() ?? '')
  if (!target) return false
  target.attach(image)
  return true
}

/** For tests. */
export function clearScreenshotPanels(): void {
  panels.clear()
}

/**
 * True when the element is laid out on screen: connected, not inside something hidden with
 * display:none or visibility:hidden, and at least partly inside the window. Page visibility is not
 * used: macOS reports a window under the capture overlay as hidden.
 */
export function isElementShown(element: Element | null | undefined): boolean {
  if (!element || !element.isConnected || element.getClientRects().length === 0) return false
  const rect = element.getBoundingClientRect()
  if (rect.width < 1 || rect.height < 1) return false
  if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= window.innerWidth || rect.top >= window.innerHeight) {
    return false
  }
  return getComputedStyle(element).visibility !== 'hidden'
}

type ScreenshotBridgeApi = Pick<Window['api']['screenshot'], 'onAttach' | 'onVisiblePanelQuery' | 'replyVisiblePanel'>

/** Answers the main process's questions and hands pictures to the panels; returns the uninstaller. */
export function installScreenshotBridge(api: ScreenshotBridgeApi | undefined = window.api?.screenshot): () => void {
  if (!api) return () => undefined
  const stopQueries = api.onVisiblePanelQuery((query) => {
    if (!query || typeof query.requestId !== 'string') return
    api.replyVisiblePanel({ requestId: query.requestId, panelId: findVisiblePanel() })
  })
  const stopPictures = api.onAttach((payload) => {
    if (payload?.target === 'panel' && payload.image) deliverToPanel(payload.panelId, payload.image)
  })
  return () => {
    stopQueries()
    stopPictures()
  }
}
