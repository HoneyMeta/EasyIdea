/**
 * A real Redux store built from the app's slice reducers, standing in for `@renderer/store`
 * (whose module also starts redux-persist and the cross-window sync). Every dispatched action is
 * logged so a suite can record what a control writes. It is reached through ./storeModule.
 */
import type { Middleware } from '@reduxjs/toolkit'
import { combineReducers, configureStore } from '@reduxjs/toolkit'
import assistants from '@renderer/store/assistants'
import auth from '@renderer/store/auth'
import billing from '@renderer/store/billing'
import copilot from '@renderer/store/copilot'
import datahubAi from '@renderer/store/datahubAi'
import enterprise from '@renderer/store/enterprise'
import llm from '@renderer/store/llm'
import mcp from '@renderer/store/mcp'
import notifications from '@renderer/store/notifications'
import project from '@renderer/store/project'
import researchClaw from '@renderer/store/researchClaw'
import runtime from '@renderer/store/runtime'
import settings from '@renderer/store/settings'
import shortcuts from '@renderer/store/shortcuts'
import tabs from '@renderer/store/tabs'
import workspaceContext from '@renderer/store/workspaceContext'

import { plugStore, storeFacade } from './storeModule'

const reducer = combineReducers({
  auth,
  billing,
  enterprise,
  assistants,
  llm,
  settings,
  runtime,
  shortcuts,
  mcp,
  copilot,
  datahubAi,
  researchClaw,
  tabs,
  notifications,
  project,
  workspaceContext
})

export type TestState = ReturnType<typeof reducer>
export type StateOverrides = { [K in keyof TestState]?: Partial<TestState[K]> }

export const actionLog: { type: string; payload?: unknown }[] = []

const logActions: Middleware = () => (next) => (action) => {
  const { type, payload } = action as { type: string; payload?: unknown }
  actionLog.push(payload === undefined ? { type } : { type, payload })
  return next(action)
}

function build(overrides: StateOverrides = {}) {
  const initial = reducer(undefined, { type: '@@test/init' })
  const preloaded = { ...initial } as Record<string, unknown>
  for (const [slice, value] of Object.entries(overrides)) {
    preloaded[slice] = { ...(initial as Record<string, object>)[slice], ...value }
  }
  return configureStore({
    reducer,
    preloadedState: preloaded as TestState,
    middleware: (defaults) => defaults({ serializableCheck: false, immutableCheck: false }).concat(logActions)
  })
}

export type TestStore = ReturnType<typeof build>

/** Starts a fresh store (and an empty action log) with the given slices partly overridden. */
export function resetStore(overrides?: StateOverrides): TestStore {
  const store = build(overrides)
  plugStore(store)
  actionLog.length = 0
  ;(window as unknown as { store: unknown }).store = storeFacade
  return store
}
