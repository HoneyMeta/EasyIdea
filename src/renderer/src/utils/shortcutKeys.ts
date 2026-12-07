/**
 * Global shortcut keys as the settings record and show them. Stored keys are Electron accelerator parts
 * (['Ctrl', 'Alt', 'Q']); recording reads KeyboardEvent.code so the physical key counts, whatever the
 * layout or the character Option/Alt makes of it.
 */

export interface RecordedKeyEvent {
  key: string
  code: string
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  metaKey: boolean
}

const MODIFIER_ORDER = ['Ctrl', 'Alt', 'Shift', 'Command', 'CommandOrControl', 'Super'] as const

const CODE_NAMES: Record<string, string> = {
  Space: 'Space',
  Enter: 'Enter',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Comma: ',',
  Period: '.',
  Slash: '/',
  PrintScreen: 'PrintScreen'
}

const MODIFIER_CODES = new Set([
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'ShiftLeft',
  'ShiftRight',
  'MetaLeft',
  'MetaRight',
  'OSLeft',
  'OSRight'
])

/** The accelerator name of the pressed (non-modifier) key, or null for keys a shortcut cannot use. */
export function keyName(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3)
  if (/^Digit[0-9]$/.test(code)) return code.slice(5)
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code
  if (/^Numpad[0-9]$/.test(code)) return `num${code.slice(6)}`
  return CODE_NAMES[code] ?? null
}

const isFunctionKey = (name: string) => /^F([1-9]|1[0-9]|2[0-4])$/.test(name)

export type RecordResult =
  /** a usable shortcut */
  | { kind: 'keys'; keys: string[] }
  /** only modifiers so far: keep listening */
  | { kind: 'pending' }
  /** Esc: stop recording without a change */
  | { kind: 'cancel' }
  /** a key shortcuts cannot use, or a combination that would take ordinary keys away from other apps */
  | { kind: 'invalid' }

/**
 * What a key press means while a shortcut is being recorded. A shortcut needs Ctrl, Alt or Cmd (Win) with
 * a key, and Ctrl or Cmd alone with a letter or digit is refused (copy, paste, …); function keys may also
 * stand alone or with Shift.
 */
export function recordShortcut(event: RecordedKeyEvent, isMac: boolean): RecordResult {
  if (MODIFIER_CODES.has(event.code) || ['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) {
    return { kind: 'pending' }
  }
  const plain = !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey
  if (event.code === 'Escape' && plain) return { kind: 'cancel' }

  const name = keyName(event.code)
  if (!name) return { kind: 'invalid' }
  if (!isFunctionKey(name)) {
    const strong = event.ctrlKey || event.altKey || event.metaKey
    // Ctrl (Cmd) alone with a letter or digit is copy, paste, save, … in every application
    const editingKey = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && /^[A-Z0-9]$/.test(name)
    if (!strong || editingKey) return { kind: 'invalid' }
  }

  const keys: string[] = []
  if (event.ctrlKey) keys.push('Ctrl')
  if (event.altKey) keys.push('Alt')
  if (event.shiftKey) keys.push('Shift')
  if (event.metaKey) keys.push(isMac ? 'Command' : 'Super')
  keys.push(name)
  return { kind: 'keys', keys }
}

const MAC_GLYPHS: Record<string, string> = {
  Ctrl: '⌃',
  Control: '⌃',
  Alt: '⌥',
  Option: '⌥',
  Shift: '⇧',
  Command: '⌘',
  Cmd: '⌘',
  CommandOrControl: '⌘',
  Super: '⌘',
  Up: '↑',
  Down: '↓',
  Left: '←',
  Right: '→',
  Enter: '↩',
  Backspace: '⌫',
  Delete: '⌦',
  Tab: '⇥'
}

const OTHER_NAMES: Record<string, string> = {
  CommandOrControl: 'Ctrl',
  Command: 'Ctrl',
  Cmd: 'Ctrl',
  Control: 'Ctrl',
  Super: 'Win',
  Option: 'Alt'
}

const modifierRank = (key: string) => {
  const at = MODIFIER_ORDER.indexOf(key as (typeof MODIFIER_ORDER)[number])
  return at === -1 ? MODIFIER_ORDER.length : at
}

/** How the keys are shown: ⌃⌥Q on macOS, Ctrl+Alt+Q elsewhere; modifiers first, in the usual order. */
export function formatShortcut(keys: readonly string[], isMac: boolean): string {
  const ordered = [...keys].sort((a, b) => modifierRank(a) - modifierRank(b))
  const shown = (key: string) => {
    if (key.startsWith('num') && key.length === 4) return `Num${key.slice(3)}`
    return isMac ? (MAC_GLYPHS[key] ?? key) : (OTHER_NAMES[key] ?? key)
  }
  return ordered.map(shown).join(isMac ? '' : '+')
}

/** The keys as one comparable string (order and spelling of modifiers do not matter). */
export function shortcutSignature(keys: readonly string[], isMac: boolean): string {
  const canonical = (key: string) => {
    if (key === 'Control') return 'Ctrl'
    if (key === 'Option') return 'Alt'
    if (key === 'Cmd' || key === 'Command') return isMac ? 'Command' : 'Ctrl'
    if (key === 'CommandOrControl') return isMac ? 'Command' : 'Ctrl'
    return key.length === 1 ? key.toUpperCase() : key
  }
  return [...new Set(keys.map(canonical))].sort().join('+')
}
