import type { Reducer } from '@reduxjs/toolkit'
import { createAction } from '@reduxjs/toolkit'
import type { Shortcut } from '@renderer/types'
import { ZOOM_SHORTCUTS } from '@shared/config/constant'
import { DEFAULT_SCREENSHOT_SHORTCUT, SCREENSHOT_SHORTCUT_KEY } from '@shared/screenshot'

/*
 * Keyboard shortcuts. The stored list is seeded from the defaults below and changed by persist
 * migrations; the only editor is the screenshot shortcut's row in the general settings
 * (`updateShortcut`). `system` shortcuts are registered by the main process for the whole window;
 * the others are handled by the page that owns them.
 */

export interface ShortcutsState {
  shortcuts: Shortcut[]
}

const MOD = 'CommandOrControl'

const windowShortcut = (key: string, keys: string[], editable = true): Shortcut => ({
  key,
  shortcut: keys,
  editable,
  enabled: true,
  system: true
})

const pageShortcut = (key: string, keys: string[]): Shortcut => ({
  key,
  shortcut: keys,
  editable: true,
  enabled: true,
  system: false
})

const initialState: ShortcutsState = {
  shortcuts: [
    ...ZOOM_SHORTCUTS,
    windowShortcut('show_settings', [MOD, ','], false),
    windowShortcut('show_app', []),
    windowShortcut('research_claw_window', ['Alt', 'O']),
    // screenshot to copy, save or ask AI; works while EasyIdea is in the background
    windowShortcut(SCREENSHOT_SHORTCUT_KEY, [...DEFAULT_SCREENSHOT_SHORTCUT]),
    // find in the coding and writing editors
    pageShortcut('project_editor_search', [MOD, 'F']),
    windowShortcut('exit_fullscreen', ['Escape'], false)
  ]
}

/** New keys and/or on/off for one editable shortcut; anything else in the list stays as it is. */
export const updateShortcut = createAction<Pick<Shortcut, 'key'> & Partial<Pick<Shortcut, 'shortcut' | 'enabled'>>>(
  'shortcuts/updateShortcut'
)

const shortcutsReducer: Reducer<ShortcutsState> = (state = initialState, action) => {
  if (!updateShortcut.match(action)) return state
  const { key, shortcut, enabled } = action.payload
  const at = state.shortcuts.findIndex((entry) => entry.key === key)
  if (at === -1 || !state.shortcuts[at].editable) return state
  const current = state.shortcuts[at]
  const next: Shortcut = {
    ...current,
    ...(shortcut ? { shortcut: [...shortcut] } : {}),
    ...(enabled === undefined ? {} : { enabled })
  }
  return { ...state, shortcuts: state.shortcuts.map((entry, index) => (index === at ? next : entry)) }
}

export default shortcutsReducer
export { initialState }
