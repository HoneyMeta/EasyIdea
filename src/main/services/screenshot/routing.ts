/**
 * Where "ask AI" puts the picture.
 *
 * - From a button: back to the panel that owns the button (a ModuleChatPanel or the Research Claw).
 * - From the global shortcut: into the right-hand AI panel of the main window when the main window had the
 *   focus right before the capture and its current page shows such a panel; otherwise into the Research Claw,
 *   which is shown and focused.
 */
import type { ScreenshotOrigin } from '@shared/screenshot'

export interface CaptureContext {
  origin: ScreenshotOrigin
  /** the ModuleChatPanel whose button started the capture */
  panelId?: string
  /** the webContents that sent the start request */
  senderId?: number
  /** the main window had the focus when the shortcut was pressed */
  mainWasFocused: boolean
}

export type AskRoute =
  | { kind: 'panel'; webContentsId: number; panelId: string }
  /** ask the main window which panel is on screen, then go there (or to the Claw when none is) */
  | { kind: 'visible-panel' }
  | { kind: 'claw' }

export function askRoute(context: CaptureContext): AskRoute {
  if (context.origin === 'panel' && context.panelId && context.senderId !== undefined) {
    return { kind: 'panel', webContentsId: context.senderId, panelId: context.panelId }
  }
  if (context.origin === 'shortcut' && context.mainWasFocused) return { kind: 'visible-panel' }
  return { kind: 'claw' }
}

/** The answer of the main window to "which panel is visible" (null, or no answer in time, means none). */
export function routeForVisiblePanel(panelId: string | null | undefined, mainWebContentsId: number | null): AskRoute {
  if (panelId && mainWebContentsId !== null) return { kind: 'panel', webContentsId: mainWebContentsId, panelId }
  return { kind: 'claw' }
}
