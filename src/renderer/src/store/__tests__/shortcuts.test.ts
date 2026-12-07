import { describe, expect, it } from 'vitest'

import reducer, { initialState, updateShortcut } from '../shortcuts'

const entry = (key: string, shortcut: string[], editable: boolean, enabled: boolean, system: boolean) => ({
  key,
  shortcut,
  editable,
  enabled,
  system
})

describe('shortcuts slice', () => {
  it('ships the default shortcut list in this order', () => {
    expect(initialState.shortcuts).toEqual([
      entry('zoom_in', ['CommandOrControl', '='], false, true, true),
      entry('zoom_out', ['CommandOrControl', '-'], false, true, true),
      entry('zoom_reset', ['CommandOrControl', '0'], false, true, true),
      entry('show_settings', ['CommandOrControl', ','], false, true, true),
      entry('show_app', [], true, true, true),
      entry('research_claw_window', ['Alt', 'O'], true, true, true),
      entry('screenshot', ['Ctrl', 'Alt', 'Q'], true, true, true),
      entry('project_editor_search', ['CommandOrControl', 'F'], true, true, false),
      entry('exit_fullscreen', ['Escape'], false, true, true)
    ])
  })

  it('ignores actions that are not its own', () => {
    const state = reducer(undefined, { type: '@init' })
    expect(state).toEqual(initialState)
    expect(reducer(state, { type: 'shortcuts/anything' })).toBe(state)
  })

  describe('updateShortcut', () => {
    it('changes the keys of one shortcut and leaves the others as they are', () => {
      const state = reducer(initialState, updateShortcut({ key: 'screenshot', shortcut: ['Ctrl', 'Shift', 'X'] }))
      expect(state.shortcuts.find((shortcut) => shortcut.key === 'screenshot')).toEqual(
        entry('screenshot', ['Ctrl', 'Shift', 'X'], true, true, true)
      )
      expect(state.shortcuts.filter((shortcut) => shortcut.key !== 'screenshot')).toEqual(
        initialState.shortcuts.filter((shortcut) => shortcut.key !== 'screenshot')
      )
      expect(initialState.shortcuts.find((shortcut) => shortcut.key === 'screenshot')?.shortcut).toEqual([
        'Ctrl',
        'Alt',
        'Q'
      ])
    })

    it('switches a shortcut off without forgetting its keys', () => {
      const state = reducer(initialState, updateShortcut({ key: 'screenshot', enabled: false }))
      expect(state.shortcuts.find((shortcut) => shortcut.key === 'screenshot')).toEqual(
        entry('screenshot', ['Ctrl', 'Alt', 'Q'], true, false, true)
      )
    })

    it('does not touch shortcuts that cannot be edited or do not exist', () => {
      expect(reducer(initialState, updateShortcut({ key: 'zoom_in', shortcut: ['F1'] }))).toBe(initialState)
      expect(reducer(initialState, updateShortcut({ key: 'nope', enabled: false }))).toBe(initialState)
    })
  })
})
