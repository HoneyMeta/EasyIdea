import { describe, expect, it } from 'vitest'

import { isWritingSaveShortcut } from '../writingSaveShortcut'

const key = (overrides: Partial<KeyboardEvent> = {}) => ({
  altKey: false,
  ctrlKey: true,
  defaultPrevented: false,
  key: 's',
  metaKey: false,
  shiftKey: false,
  ...overrides
})

describe('isWritingSaveShortcut', () => {
  it('takes Ctrl+S and Cmd+S on the visible writing page', () => {
    expect(isWritingSaveShortcut(key(), true)).toBe(true)
    expect(isWritingSaveShortcut(key({ ctrlKey: false, metaKey: true, key: 'S' }), true)).toBe(true)
  })

  it('leaves the key to the visible tab when this page belongs to a hidden project tab', () => {
    expect(isWritingSaveShortcut(key(), false)).toBe(false)
  })

  it('ignores other keys, modified combinations and events already handled', () => {
    expect(isWritingSaveShortcut(key({ key: 'd' }), true)).toBe(false)
    expect(isWritingSaveShortcut(key({ shiftKey: true }), true)).toBe(false)
    expect(isWritingSaveShortcut(key({ altKey: true }), true)).toBe(false)
    expect(isWritingSaveShortcut(key({ ctrlKey: false }), true)).toBe(false)
    expect(isWritingSaveShortcut(key({ defaultPrevented: true }), true)).toBe(false)
  })
})
