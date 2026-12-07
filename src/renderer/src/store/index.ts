import { loggerService } from '@logger'
import { combineReducers, configureStore } from '@reduxjs/toolkit'
import { isBuiltinMCPServerName } from '@renderer/types'
import { IpcChannel } from '@shared/IpcChannel'
import { useDispatch, useSelector } from 'react-redux'
import { FLUSH, PAUSE, PERSIST, persistReducer, persistStore, PURGE, REGISTER, REHYDRATE } from 'redux-persist'
import storage from 'redux-persist/lib/storage'

import storeSyncService from '../services/StoreSyncService'
import assistants from './assistants'
import auth from './auth'
import billing from './billing'
import copilot from './copilot'
import datahubAi from './datahubAi'
import enterprise from './enterprise'
import llm, { initialState as llmDefaults, updateProviders } from './llm'
import mcp, { resolveEffectiveMCPServers, setMCPServers } from './mcp'
import messageBlocks from './messageBlock'
import migrate from './migrate'
import messages from './newMessage'
import note, { fillDefaultNotesFolder } from './note'
import notifications from './notifications'
import openCodeSessionRequests from './openCodeSessionRequests'
import project from './project'
import researchClaw from './researchClaw'
import runtime from './runtime'
import settings from './settings'
import shortcuts from './shortcuts'
import tabs from './tabs'
import { createWindowStorage } from './windowPersistence'
import workspaceContext from './workspaceContext'

const log = loggerService.withContext('Store')

const slices = {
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
  messages,
  messageBlocks,
  openCodeSessionRequests,
  note,
  notifications,
  project,
  workspaceContext
}

type SliceName = keyof typeof slices

/** Slices that start empty on every launch; everything else is saved under the `easyidea` key. */
const SESSION_ONLY: SliceName[] = [
  'runtime',
  'messages',
  'messageBlocks',
  'tabs',
  'billing',
  'notifications',
  'workspaceContext',
  'openCodeSessionRequests'
]

/**
 * Slices mirrored to the other windows by StoreSyncService (see its file). A window that wants
 * the updates subscribes in its entry point. Only the main window saves the store (see
 * windowPersistence.ts), so a persisted slice another window can change must be listed here.
 */
const SHARED_WITH_OTHER_WINDOWS: SliceName[] = [
  'auth',
  'assistants',
  'settings',
  'llm',
  'enterprise',
  'billing',
  'researchClaw',
  'datahubAi',
  'workspaceContext',
  // servers added in the settings show up in the Claw window; tool calls there can add one too
  'mcp',
  // the screenshot button of the Claw window shows the shortcut's keys
  'shortcuts'
]

const rootReducer = combineReducers(slices)

export type RootState = ReturnType<typeof rootReducer>

storeSyncService.setOptions({ syncList: SHARED_WITH_OTHER_WINDOWS.map((name) => `${name}/`) })

const persisted = persistReducer(
  { key: 'easyidea', storage: createWindowStorage(storage), version: 218, blacklist: SESSION_ONLY, migrate },
  rootReducer
) as unknown as typeof rootReducer

const store = configureStore({
  reducer: persisted,
  middleware: (defaults) =>
    defaults({
      // redux-persist's own actions carry functions
      serializableCheck: { ignoredActions: [FLUSH, REHYDRATE, PAUSE, PERSIST, PURGE, REGISTER] }
    }).concat(storeSyncService.createMiddleware()),
  devTools: true
})

export type AppDispatch = typeof store.dispatch

// The main process reaches the store through these globals (ReduxService, the API server).
window.store = store
window.__easyideaReduxStoreReady = false
window.getEffectiveMCPServers = () => {
  const { servers, builtinOverrides } = store.getState().mcp
  return resolveEffectiveMCPServers(servers, builtinOverrides)
}

const isProviderRecord = (value: unknown) =>
  !!value && typeof value === 'object' && typeof (value as { id?: unknown }).id === 'string'

/** Cleans up what older versions could leave in storage; runs once, right after rehydration. */
function repairRestoredState() {
  const { mcp: mcpState, llm: llmState } = store.getState()

  // built-in MCP servers used to be stored in the user list; setMCPServers turns them into overrides
  if ((mcpState?.servers ?? []).some((server) => isBuiltinMCPServerName(server.name))) {
    log.info('Moving stored built-in MCP servers into overrides')
    store.dispatch(setMCPServers(mcpState.servers))
  }

  const providers: unknown = llmState?.providers
  if (!Array.isArray(providers) || !providers.every(isProviderRecord)) {
    log.warn('Stored llm.providers is damaged; restoring the built-in providers')
    store.dispatch(
      updateProviders(llmDefaults.providers.map((provider) => ({ ...provider, models: [...provider.models] })))
    )
  }
}

let mainProcessTold = false

/** Marks the store ready and tells the main process, which waits for it before reading state. */
function announceReady() {
  window.__easyideaReduxStoreReady = true
  if (mainProcessTold) return
  mainProcessTold = true

  const onFailure = (error: unknown) => log.warn('Could not tell the main process the store is ready', error as Error)
  try {
    void window.electron?.ipcRenderer?.invoke(IpcChannel.ReduxStoreReady).catch(onFailure)
  } catch (error) {
    onFailure(error)
  }
  log.info('Store ready; main process notified')
}

/** A store without a notes folder gets the default one (`<userData>/Data/Notes`), as 2.0.46 did. */
function fillNotesFolder() {
  // windows and tests without the app's bridge have nothing to ask
  if (typeof window.api?.getAppInfo !== 'function') return
  void fillDefaultNotesFolder(store, () => window.api.getAppInfo()).then(
    (folder) => folder && log.info('Notes folder set to the default', { folder }),
    (error) => log.error('Could not set the default notes folder', error as Error)
  )
}

export const persistor = persistStore(store, undefined, () => {
  repairRestoredState()
  announceReady()
  fillNotesFolder()
})

export const useAppDispatch = useDispatch.withTypes<AppDispatch>()
export const useAppSelector = useSelector.withTypes<RootState>()

/** Writes the persisted slices to storage now instead of waiting for the next throttled write. */
export async function handleSaveData() {
  log.info('Writing persisted state to storage')
  await persistor.flush()
  log.info('Persisted state written')
}

export default store
