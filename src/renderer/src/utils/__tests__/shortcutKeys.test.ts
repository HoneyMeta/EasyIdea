import { describe, expect, it } from 'vitest'

import { formatShortcut, keyName, type RecordedKeyEvent, recordShortcut, shortcutSignature } from '../shortcutKeys'

const press = (code: string, mods: Partial<RecordedKeyEvent> = {}, key = ''): RecordedKeyEvent => ({
  key,
  code,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...mods
})

describe('keyName', () => {
  it('names letters, digits, function keys and the usual others like Electron does', () => {
    expect(keyName('KeyQ')).toBe('Q')
    expect(keyName('Digit7')).toBe('7')
    expect(keyName('F12')).toBe('F12')
    expect(keyName('Numpad3')).toBe('num3')
    expect(keyName('ArrowLeft')).toBe('Left')
    expect(keyName('Slash')).toBe('/')
    expect(keyName('IntlBackslash')).toBeNull()
  })
})

describe('recordShortcut', () => {
  it('records Ctrl+Alt+Q from the physical keys (Option turns Q into œ on a Mac)', () => {
    expect(recordShortcut(press('KeyQ', { ctrlKey: true, altKey: true }, 'œ'), true)).toEqual({
      kind: 'keys',
      keys: ['Ctrl', 'Alt', 'Q']
    })
  })

  it('records Cmd on macOS and the Windows key elsewhere', () => {
    expect(recordShortcut(press('KeyA', { metaKey: true, shiftKey: true }), true)).toEqual({
      kind: 'keys',
      keys: ['Shift', 'Command', 'A']
    })
    expect(recordShortcut(press('KeyA', { metaKey: true, altKey: true }), false)).toEqual({
      kind: 'keys',
      keys: ['Alt', 'Super', 'A']
    })
  })

  it('keeps listening while only modifiers are down', () => {
    expect(recordShortcut(press('ControlLeft', { ctrlKey: true }, 'Control'), false)).toEqual({ kind: 'pending' })
    expect(recordShortcut(press('AltRight', { altKey: true }, 'Alt'), true)).toEqual({ kind: 'pending' })
  })

  it('stops on a plain Esc', () => {
    expect(recordShortcut(press('Escape', {}, 'Escape'), false)).toEqual({ kind: 'cancel' })
  })

  it('refuses keys that would take typing or copy/paste away from other apps', () => {
    expect(recordShortcut(press('KeyQ'), false)).toEqual({ kind: 'invalid' })
    expect(recordShortcut(press('KeyQ', { shiftKey: true }), false)).toEqual({ kind: 'invalid' })
    expect(recordShortcut(press('KeyC', { ctrlKey: true }), false)).toEqual({ kind: 'invalid' })
    expect(recordShortcut(press('KeyV', { metaKey: true }), true)).toEqual({ kind: 'invalid' })
    expect(recordShortcut(press('IntlBackslash', { ctrlKey: true, altKey: true }), false)).toEqual({
      kind: 'invalid'
    })
  })

  it('allows function keys alone and Ctrl with Shift or Alt', () => {
    expect(recordShortcut(press('F1'), false)).toEqual({ kind: 'keys', keys: ['F1'] })
    expect(recordShortcut(press('F9', { shiftKey: true }), false)).toEqual({ kind: 'keys', keys: ['Shift', 'F9'] })
    expect(recordShortcut(press('KeyS', { ctrlKey: true, shiftKey: true }), false)).toEqual({
      kind: 'keys',
      keys: ['Ctrl', 'Shift', 'S']
    })
    expect(recordShortcut(press('KeyA', { altKey: true }), false)).toEqual({ kind: 'keys', keys: ['Alt', 'A'] })
  })
})

describe('formatShortcut', () => {
  it('shows symbols on macOS and names elsewhere, modifiers first', () => {
    expect(formatShortcut(['Ctrl', 'Alt', 'Q'], true)).toBe('⌃⌥Q')
    expect(formatShortcut(['Ctrl', 'Alt', 'Q'], false)).toBe('Ctrl+Alt+Q')
    expect(formatShortcut(['Q', 'Shift', 'Command'], true)).toBe('⇧⌘Q')
    expect(formatShortcut(['CommandOrControl', 'F'], false)).toBe('Ctrl+F')
    expect(formatShortcut(['Super', 'Alt', 'num5'], false)).toBe('Alt+Win+Num5')
  })
})

describe('shortcutSignature', () => {
  it('compares keys regardless of order and spelling', () => {
    expect(shortcutSignature(['Alt', 'O'], false)).toBe(shortcutSignature(['O', 'Alt'], false))
    expect(shortcutSignature(['CommandOrControl', '='], false)).toBe(shortcutSignature(['Ctrl', '='], false))
    expect(shortcutSignature(['CommandOrControl', ','], true)).toBe(shortcutSignature(['Command', ','], true))
    expect(shortcutSignature(['Ctrl', 'Alt', 'Q'], true)).not.toBe(shortcutSignature(['Command', 'Alt', 'Q'], true))
  })
})
