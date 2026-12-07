import { loggerService } from '@logger'
import { handleZoomFactor } from '@main/utils/zoom'
import {
  SCREENSHOT_SHORTCUT_KEY,
  type ScreenshotShortcutSetting,
  type ScreenshotShortcutStatus
} from '@shared/screenshot'
import type { Shortcut } from '@types'
import type { BrowserWindow } from 'electron'
import { globalShortcut } from 'electron'

import { configManager } from './ConfigManager'
import { screenshotService } from './screenshot/ScreenshotService'
import { windowService } from './WindowService'

const log = loggerService.withContext('ShortcutService')

// Shortcuts are registered with Electron's globalShortcut while the main window has focus and dropped
// when it loses focus, except the "universal" ones (show the app, ResearchClaw window, screenshot),
// which stay registered so they work from other applications too.

type Action = (win: BrowserWindow) => void

const ACTIONS: Partial<Record<Shortcut['key'], Action>> = {
  zoom_in: (win) => handleZoomFactor([win], 0.1),
  zoom_out: (win) => handleZoomFactor([win], -0.1),
  zoom_reset: (win) => handleZoomFactor([win], 0, true),
  show_app: () => windowService.toggleMainWindow(),
  research_claw_window: () => windowService.toggleResearchClawMiniWindow(),
  [SCREENSHOT_SHORTCUT_KEY]: () => screenshotService.startFromShortcut()
}

const UNIVERSAL_KEYS: ReadonlyArray<Shortcut['key']> = ['show_app', 'research_claw_window', SCREENSHOT_SHORTCUT_KEY]

// Zoom uses fixed keys (including the numeric keypad) whatever was recorded.
const FIXED_ZOOM_ACCELERATORS: Partial<Record<Shortcut['key'], string[]>> = {
  zoom_in: ['CommandOrControl+=', 'CommandOrControl+numadd'],
  zoom_out: ['CommandOrControl+-', 'CommandOrControl+numsub'],
  zoom_reset: ['CommandOrControl+0']
}

const RESEARCH_CLAW_DEFAULT = 'Alt+O'

// Recorded key names (KeyboardEvent.key / older stored values) that Electron accelerators spell differently.
const KEY_ALIASES: Record<string, string> = {
  Command: 'CommandOrControl',
  Cmd: 'CommandOrControl',
  Control: 'Ctrl',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  AltGraph: 'AltGr',
  Slash: '/',
  Semicolon: ';',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Quote: "'",
  Comma: ',',
  Minus: '-',
  Equal: '='
}

/** Recorded keys ('Ctrl+Shift+ArrowUp' or ['Ctrl', 'ArrowUp']) as an Electron accelerator. */
export function toAccelerator(keys: string | string[]): string {
  const parts = Array.isArray(keys) ? keys : keys.split('+').map((part) => part.trim())
  return parts.map((part) => (Object.hasOwn(KEY_ALIASES, part) ? KEY_ALIASES[part] : part)).join('+')
}

/** The universal accelerators currently in use, re-registered after a blur clears everything else. */
const universalAccelerators = new Map<Shortcut['key'], string>()
/** Which shortcut holds each accelerator EasyIdea registered. */
const owners = new Map<string, Shortcut['key']>()
/** Whether each universal shortcut was registered the last time it was tried. */
const registered = new Map<Shortcut['key'], boolean>()
let mainWindow: BrowserWindow | null = null
let firstWindow = true
/** Windows whose focus and blur already (re)register the shortcuts. */
const wiredWindows = new WeakSet<BrowserWindow>()

function bind(win: BrowserWindow, key: Shortcut['key'], accelerator: string): boolean {
  const action = ACTIONS[key]
  if (!action) return false
  // a universal shortcut stays registered while the window is in the background
  if (owners.has(accelerator)) {
    const ours = owners.get(accelerator) === key
    if (!ours)
      log.warn('Shortcut already used by another EasyIdea shortcut', { shortcutKey: key, shortcut: accelerator })
    registered.set(key, ours)
    return ours
  }
  const ok = globalShortcut.register(accelerator, () => action(win))
  if (ok) owners.set(accelerator, key)
  else log.warn('Could not register shortcut', { shortcutKey: key, shortcut: accelerator })
  registered.set(key, ok)
  return ok
}

/** Registers the configured shortcuts for `window`; `universalOnly` limits it to the always-on ones. */
function registerFor(win: BrowserWindow, universalOnly = false): void {
  if (win.isDestroyed()) return
  const configured = configManager.getShortcuts()
  if (!configured) return

  let researchClawConfigured = false
  for (const shortcut of configured) {
    try {
      if (shortcut.shortcut.length === 0 || !shortcut.enabled) continue
      if (universalOnly && !UNIVERSAL_KEYS.includes(shortcut.key)) continue
      if (!ACTIONS[shortcut.key]) continue

      const fixed = FIXED_ZOOM_ACCELERATORS[shortcut.key]
      if (fixed) {
        for (const accelerator of fixed) globalShortcut.register(accelerator, () => ACTIONS[shortcut.key]!(win))
        continue
      }
      const accelerator = toAccelerator(shortcut.shortcut)
      if (UNIVERSAL_KEYS.includes(shortcut.key)) universalAccelerators.set(shortcut.key, accelerator)
      if (shortcut.key === 'research_claw_window') {
        researchClawConfigured = true
        log.debug(`ResearchClaw window accelerator set to: ${accelerator}`)
      }
      bind(win, shortcut.key, accelerator)
    } catch (error) {
      log.warn(`Failed to register shortcut ${shortcut.key}`, error as Error)
    }
  }

  // The ResearchClaw window must always be reachable; without an enabled shortcut it gets Alt+O.
  if (!researchClawConfigured) {
    universalAccelerators.set('research_claw_window', RESEARCH_CLAW_DEFAULT)
    bind(win, 'research_claw_window', toAccelerator(RESEARCH_CLAW_DEFAULT))
    log.info('Registered fallback ResearchClaw shortcut', { shortcut: RESEARCH_CLAW_DEFAULT })
  }
}

/** On blur: drop everything, then put the universal shortcuts back. */
function keepOnlyUniversal(win: BrowserWindow): void {
  if (win.isDestroyed()) return
  try {
    globalShortcut.unregisterAll()
    owners.clear()
    for (const [key, accelerator] of universalAccelerators) bind(win, key, accelerator)
  } catch {
    log.warn('Failed to unregister shortcuts')
  }
}

/**
 * Wires shortcuts to `window`: registered on focus, reduced to the universal ones on blur.
 * When the app starts hidden in the tray, the universal ones are registered as soon as the window is ready.
 */
export function registerShortcuts(win: BrowserWindow) {
  mainWindow = win
  if (firstWindow) {
    firstWindow = false
    win.once('ready-to-show', () => {
      if (configManager.getLaunchToTray()) registerFor(win, true)
    })
  }

  if (!wiredWindows.has(win)) {
    win.on('focus', () => registerFor(win))
    win.on('blur', () => keepOnlyUniversal(win))
    wiredWindows.add(win)
  }

  if (!win.isDestroyed() && win.isFocused()) registerFor(win)
}

/** The screenshot shortcut as stored for the main process, and whether its keys could be registered. */
export function screenshotShortcutStatus(): ScreenshotShortcutStatus {
  const stored = configManager.getShortcuts().find((shortcut) => shortcut.key === SCREENSHOT_SHORTCUT_KEY)
  const accelerator = stored && stored.shortcut.length > 0 ? toAccelerator(stored.shortcut) : null
  const enabled = !!stored?.enabled && accelerator !== null
  return { accelerator, enabled, registered: enabled && registered.get(SCREENSHOT_SHORTCUT_KEY) === true }
}

/**
 * The renderer changed (or, at start-up, synced) the screenshot shortcut: store it for the next start,
 * release the old keys and register the new ones. Answers whether that worked, so the settings can say
 * when another application holds the keys.
 */
export function applyScreenshotShortcut(setting: ScreenshotShortcutSetting): ScreenshotShortcutStatus {
  const keys = Array.isArray(setting?.keys) ? setting.keys.filter((key) => typeof key === 'string' && key) : []
  const enabled = setting?.enabled !== false && keys.length > 0
  configManager.saveShortcut({ key: SCREENSHOT_SHORTCUT_KEY, shortcut: keys, enabled, editable: true, system: true })

  const previous = universalAccelerators.get(SCREENSHOT_SHORTCUT_KEY)
  if (previous && owners.get(previous) === SCREENSHOT_SHORTCUT_KEY) {
    globalShortcut.unregister(previous)
    owners.delete(previous)
  }
  universalAccelerators.delete(SCREENSHOT_SHORTCUT_KEY)
  registered.delete(SCREENSHOT_SHORTCUT_KEY)

  if (enabled) {
    const accelerator = toAccelerator(keys)
    universalAccelerators.set(SCREENSHOT_SHORTCUT_KEY, accelerator)
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : windowService.getMainWindow()
    if (win && !win.isDestroyed()) {
      const ok = bind(win, SCREENSHOT_SHORTCUT_KEY, accelerator)
      log.info('Screenshot shortcut set', { shortcut: accelerator, registered: ok })
    }
  } else {
    log.info('Screenshot shortcut turned off')
  }
  return screenshotShortcutStatus()
}
