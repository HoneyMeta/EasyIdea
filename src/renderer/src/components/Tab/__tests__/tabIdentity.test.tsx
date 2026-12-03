import { Gear, Notepad } from '@phosphor-icons/react'
import { isValidElement } from 'react'
import { describe, expect, it } from 'vitest'

import { iconForTab, tabIdForPath } from '../tabIdentity'

const glyphOf = (icon: unknown) => (isValidElement(icon) ? icon.type : null)

describe('tabs of fixed pages', () => {
  it('opens My Notes in a tab of its own, with the notepad icon', () => {
    expect(tabIdForPath('/notes')).toBe('notes')
    expect(tabIdForPath('/notes?from=home')).toBe('notes')
    expect(glyphOf(iconForTab('notes'))).toBe(Notepad)
  })

  it('keeps the icons of the other fixed pages', () => {
    expect(glyphOf(iconForTab('settings'))).toBe(Gear)
    expect(iconForTab('no-such-page')).toBeNull()
  })
})
