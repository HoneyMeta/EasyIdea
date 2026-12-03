import type { Reducer } from '@reduxjs/toolkit'
import type { Shortcut } from '@renderer/types'
import { ZOOM_SHORTCUTS } from '@shared/config/constant'

/*
 * Keyboard shortcuts. The stored list is seeded from the defaults below and only changed by
 * persist migrations (there is no editor any more). `system` shortcuts are registered by the
 * main process for the whole window; the others are handled by the page that owns them.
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
    // find in the coding and writing editors
    pageShortcut('project_editor_search', [MOD, 'F']),
    windowShortcut('exit_fullscreen', ['Escape'], false)
  ]
}

/** The slice has no actions; it only carries the persisted list. */
const shortcutsReducer: Reducer<ShortcutsState> = (state = initialState) => state

export default shortcutsReducer
export { initialState }
