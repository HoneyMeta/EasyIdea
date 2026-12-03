import { loggerService } from '@logger'
import { handleZoomFactor } from '@main/utils/zoom'
import type { Shortcut } from '@types'
import type { BrowserWindow } from 'electron'
import { globalShortcut } from 'electron'

import { configManager } from './ConfigManager'
import { windowService } from './WindowService'

const log = loggerService.withContext('ShortcutService')

// Shortcuts are registered with Electron's globalShortcut while the main window has focus and dropped
// when it loses focus, except the "universal" ones (show the app, ResearchClaw win), which stay
// registered so they work from other applications too.

type Action = (win: BrowserWindow) => void

const ACTIONS: Partial<Record<Shortcut['key'], Action>> = {
  zoom_in: (win) => handleZoomFactor([win], 0.1),
  zoom_out: (win) => handleZoomFactor([win], -0.1),
  zoom_reset: (win) => handleZoomFactor([win], 0, true),
  show_app: () => windowService.toggleMainWindow(),
  research_claw_window: () => windowService.toggleResearchClawMiniWindow()
}

const UNIVERSAL_KEYS: ReadonlyArray<Shortcut['key']> = ['show_app', 'research_claw_window']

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
function toAccelerator(keys: string | string[]): string {
  const parts = Array.isArray(keys) ? keys : keys.split('+').map((part) => part.trim())
  return parts.map((part) => (Object.hasOwn(KEY_ALIASES, part) ? KEY_ALIASES[part] : part)).join('+')
}

// The universal accelerators currently in use, re-registered after a blur clears everything else.
let showAppKeys: string | null = null
let researchClawKeys: string | null = null
let firstWindow = true
/** Windows whose focus and blur already (re)register the shortcuts. */
const wiredWindows = new WeakSet<BrowserWindow>()

function bind(win: BrowserWindow, key: Shortcut['key'], accelerator: string): boolean {
  const action = ACTIONS[key]
  if (!action) return false
  const ok = globalShortcut.register(accelerator, () => action(win))
  if (!ok) log.warn('Could not register shortcut', { shortcutKey: key, shortcut: accelerator })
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
      if (shortcut.key === 'show_app') showAppKeys = shortcut.shortcut.join('+')
      if (shortcut.key === 'research_claw_window') {
        researchClawConfigured = true
        researchClawKeys = shortcut.shortcut.join('+')
        log.debug(`ResearchClaw window accelerator set to: ${researchClawKeys}`)
      }
      bind(win, shortcut.key, toAccelerator(shortcut.shortcut))
    } catch (error) {
      log.warn(`Failed to register shortcut ${shortcut.key}`, error as Error)
    }
  }

  // The ResearchClaw window must always be reachable; without an enabled shortcut it gets Alt+O.
  if (!researchClawConfigured) {
    researchClawKeys = RESEARCH_CLAW_DEFAULT
    bind(win, 'research_claw_window', toAccelerator(RESEARCH_CLAW_DEFAULT))
    log.info('Registered fallback ResearchClaw shortcut', { shortcut: RESEARCH_CLAW_DEFAULT })
  }
}

/** On blur: drop everything, then put the universal shortcuts back. */
function keepOnlyUniversal(win: BrowserWindow): void {
  if (win.isDestroyed()) return
  try {
    globalShortcut.unregisterAll()
    if (showAppKeys) bind(win, 'show_app', toAccelerator(showAppKeys))
    if (researchClawKeys) bind(win, 'research_claw_window', toAccelerator(researchClawKeys))
  } catch {
    log.warn('Failed to unregister shortcuts')
  }
}

/**
 * Wires shortcuts to `window`: registered on focus, reduced to the universal ones on blur.
 * When the app starts hidden in the tray, the universal ones are registered as soon as the window is ready.
 */
export function registerShortcuts(win: BrowserWindow) {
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
