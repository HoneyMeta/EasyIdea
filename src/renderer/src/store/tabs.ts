import { createSlice, type PayloadAction } from '@reduxjs/toolkit'

/** An open top-level tab (not persisted: every start opens on the projects page). */
export interface Tab {
  id: string
  path: string
}

interface TabsState {
  tabs: Tab[]
  activeTabId: string
}

const HOME: Tab = { id: 'home', path: '/projects' }

const tabsSlice = createSlice({
  name: 'tabs',
  initialState: (): TabsState => ({ tabs: [{ ...HOME }], activeTabId: HOME.id }),
  reducers: {
    setTabs(state, { payload }: PayloadAction<Tab[]>) {
      state.tabs = payload
    },
    /** Opens `tab` unless a tab with its id is already open, and focuses it either way. */
    addTab(state, { payload: tab }: PayloadAction<Tab>) {
      if (!state.tabs.some((open) => open.id === tab.id)) state.tabs.push(tab)
      state.activeTabId = tab.id
    },
    /** Closes a tab; closing the focused one focuses the last tab left. */
    removeTab(state, { payload: id }: PayloadAction<string>) {
      const at = state.tabs.findIndex((tab) => tab.id === id)
      if (at < 0) return
      state.tabs.splice(at, 1)
      const last = state.tabs.at(-1)
      if (id === state.activeTabId && last) state.activeTabId = last.id
    },
    updateTab(state, { payload: { id, updates } }: PayloadAction<{ id: string; updates: Partial<Tab> }>) {
      const tab = state.tabs.find((open) => open.id === id)
      if (tab) Object.assign(tab, updates)
    },
    setActiveTab(state, { payload: id }: PayloadAction<string>) {
      state.activeTabId = id
    }
  }
})

export const { setTabs, addTab, removeTab, setActiveTab, updateTab } = tabsSlice.actions
export default tabsSlice.reducer
