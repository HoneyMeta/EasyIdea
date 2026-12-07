/**
 * Screenshot to copy, save or ask AI: what the main process (capture, overlay windows, routing), the preload
 * bridge and the renderer (overlay page, chat panels, settings) say to each other.
 *
 * A capture freezes every display, lets the user select a region on one of them and then copies, saves or
 * hands the region to a chat input as an image ("ask AI"), where it waits for the user's question.
 */

/** The global shortcut's key in the shortcuts list. */
export const SCREENSHOT_SHORTCUT_KEY = 'screenshot'

/**
 * Ctrl+Alt+Q on every platform (⌃⌥Q on macOS): the common chat apps' screenshot keys (Alt+A, Ctrl+Alt+A,
 * Ctrl+Shift+A) and F1 are taken, Alt+Shift switches the input method on Windows; Q stands for "question".
 */
export const DEFAULT_SCREENSHOT_SHORTCUT: readonly string[] = ['Ctrl', 'Alt', 'Q']

/** How a capture was started: a chat panel's button, the Research Claw button, or the global shortcut. */
export type ScreenshotOrigin = 'panel' | 'claw' | 'shortcut'

/** A button asks for a capture; "ask AI" then goes back to that panel (`panelId`) or to the Claw. */
export interface ScreenshotStartRequest {
  origin: 'panel' | 'claw'
  panelId?: string
}

export type ScreenshotStartResult =
  | { started: true }
  | { started: false; reason: 'busy' | 'permission' | 'failed' | 'unavailable' }

/** The picture "ask AI" puts into a chat input: a PNG in the app's temp folder, also as a data URL. */
export interface ScreenshotImage {
  path: string
  name: string
  dataUrl: string
  /** physical pixels */
  width: number
  height: number
}

/** Main → renderer: put the image into the input of a ModuleChatPanel (`panelId`) or of the Research Claw. */
export type ScreenshotAttachPayload =
  | { target: 'panel'; panelId: string; image: ScreenshotImage }
  | { target: 'claw'; image: ScreenshotImage }

/** Main → main window: which ModuleChatPanel is on screen? Answered on Screenshot_VisiblePanelReply. */
export interface ScreenshotVisiblePanelQuery {
  requestId: string
}

export interface ScreenshotVisiblePanelReply {
  requestId: string
  panelId: string | null
}

/** What the user chose in the overlay. */
export type ScreenshotAction = 'copy' | 'ask' | 'save' | 'cancel'

/** A rectangle as fractions (0..1) of the display it lies on, so zoom and pixel density do not matter. */
export interface ScreenshotRect {
  x: number
  y: number
  width: number
  height: number
}

/** Overlay → main: the action and, unless cancelled, the selected region. */
export interface ScreenshotOverlayResult {
  action: ScreenshotAction
  rect?: ScreenshotRect
}

/** The overlay's texts, translated by the main process so the overlay page needs no i18n of its own. */
export interface ScreenshotOverlayLabels {
  copy: string
  ask: string
  save: string
  cancel: string
  /** the buttons' tooltips, with their keys */
  copyTip: string
  askTip: string
  saveTip: string
  cancelTip: string
  /** under the toolbar: "drag the edges to adjust · Enter copies · Esc cancels" */
  hint: string
  /** before anything is selected */
  start: string
}

/** Main → overlay window: the frozen picture of its display and how to talk to the user. */
export interface ScreenshotOverlayInit {
  /** encoded picture of the whole display (`mime`) */
  image: Uint8Array
  mime: string
  /** size of the captured picture in physical pixels */
  pixelWidth: number
  pixelHeight: number
  isMac: boolean
  labels: ScreenshotOverlayLabels
}

/** The global shortcut as the main process holds it. */
export interface ScreenshotShortcutStatus {
  /** the Electron accelerator, or null when no keys are set */
  accelerator: string | null
  enabled: boolean
  /** false when another application holds the keys (or Electron refused them) */
  registered: boolean
}

/** What the renderer sends when the shortcut is changed, switched off or synced at start-up. */
export interface ScreenshotShortcutSetting {
  keys: string[]
  enabled: boolean
}
