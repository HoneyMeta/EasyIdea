import { describe, expect, it } from 'vitest'

import { type OverlayKey, overlayKeyAction } from '../overlayKeys'

const press = (key: string, code: string, mods: Partial<OverlayKey> = {}): OverlayKey => ({
  key,
  code,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods
})

const mac = { isMac: true, hasSelection: true }
const win = { isMac: false, hasSelection: true }

describe('overlayKeyAction', () => {
  it('copies with Enter and with Cmd+C on macOS / Ctrl+C elsewhere', () => {
    expect(overlayKeyAction(press('Enter', 'Enter'), win)).toBe('copy')
    expect(overlayKeyAction(press('Enter', 'NumpadEnter'), mac)).toBe('copy')
    expect(overlayKeyAction(press('c', 'KeyC', { metaKey: true }), mac)).toBe('copy')
    expect(overlayKeyAction(press('c', 'KeyC', { ctrlKey: true }), win)).toBe('copy')
  })

  it('does not take the other platform’s modifier for copy and save', () => {
    expect(overlayKeyAction(press('c', 'KeyC', { ctrlKey: true }), mac)).toBeNull()
    expect(overlayKeyAction(press('s', 'KeyS', { metaKey: true }), win)).toBeNull()
  })

  it('asks AI with Space and saves with Cmd/Ctrl+S', () => {
    expect(overlayKeyAction(press(' ', 'Space'), mac)).toBe('ask')
    expect(overlayKeyAction(press('s', 'KeyS', { metaKey: true }), mac)).toBe('save')
    expect(overlayKeyAction(press('s', 'KeyS', { ctrlKey: true }), win)).toBe('save')
  })

  it('matches letters by key code (other layouts, Option characters)', () => {
    expect(overlayKeyAction(press('ç', 'KeyC', { metaKey: true }), mac)).toBe('copy')
  })

  it('cancels with Esc, also before anything is selected', () => {
    expect(overlayKeyAction(press('Escape', 'Escape'), { isMac: false, hasSelection: false })).toBe('cancel')
    expect(overlayKeyAction(press('Escape', 'Escape'), mac)).toBe('cancel')
  })

  it('does nothing else without a selection', () => {
    const none = { isMac: false, hasSelection: false }
    expect(overlayKeyAction(press('Enter', 'Enter'), none)).toBeNull()
    expect(overlayKeyAction(press(' ', 'Space'), none)).toBeNull()
    expect(overlayKeyAction(press('s', 'KeyS', { ctrlKey: true }), none)).toBeNull()
  })

  it('ignores modified Enter/Space, held-down repeats and input-method composition', () => {
    expect(overlayKeyAction(press('Enter', 'Enter', { shiftKey: true }), win)).toBeNull()
    expect(overlayKeyAction(press(' ', 'Space', { ctrlKey: true }), win)).toBeNull()
    expect(overlayKeyAction(press('Enter', 'Enter', { repeat: true }), win)).toBeNull()
    expect(overlayKeyAction(press('Enter', 'Enter', { isComposing: true }), win)).toBeNull()
    expect(overlayKeyAction(press('a', 'KeyA'), win)).toBeNull()
  })
})
