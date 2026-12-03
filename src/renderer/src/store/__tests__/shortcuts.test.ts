import { describe, expect, it } from 'vitest'

import reducer, { initialState } from '../shortcuts'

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
      entry('project_editor_search', ['CommandOrControl', 'F'], true, true, false),
      entry('exit_fullscreen', ['Escape'], false, true, true)
    ])
  })

  it('has no actions of its own', () => {
    const state = reducer(undefined, { type: '@init' })
    expect(state).toEqual(initialState)
    expect(reducer(state, { type: 'shortcuts/anything' })).toBe(state)
  })
})
