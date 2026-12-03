/**
 * Keeps chosen Redux slices the same in every window. The store's middleware sends matching
 * actions to the main process (`window.api.storeSync.onUpdate`), which rebroadcasts them on
 * StoreSync_BroadcastSync to the other subscribed windows; those dispatch them with
 * `meta.fromSync` set, so they are not sent back.
 */
import { loggerService } from '@logger'
import type { Middleware } from '@reduxjs/toolkit'
import { IpcChannel } from '@shared/IpcChannel'
import type { StoreSyncAction } from '@types'

const log = loggerService.withContext('StoreSyncService')

/** Action type prefixes (`slice/`) to share; nothing is shared until they are set. */
let sharedPrefixes: string[] = []
let stopListening: (() => void) | null = null

const isShared = (action: StoreSyncAction) =>
  !action.meta?.fromSync && sharedPrefixes.some((prefix) => action.type.startsWith(prefix))

function unsubscribe() {
  window.api?.storeSync?.unsubscribe()
  stopListening?.()
  stopListening = null
}

const storeSyncService = {
  setOptions(options: { syncList?: string[] }): void {
    if (options.syncList) sharedPrefixes = options.syncList
  },

  /** Passes every action on, then shares the ones that match. */
  createMiddleware(): Middleware {
    return () => (next) => (action) => {
      const result = next(action)
      if (isShared(action as StoreSyncAction)) window.api?.storeSync?.onUpdate(action as StoreSyncAction)
      return result
    }
  },

  /** Starts receiving the other windows' actions (once per window); stops when the window unloads. */
  subscribe(): void {
    if (stopListening || !window.api?.storeSync) return

    stopListening = window.electron.ipcRenderer.on(IpcChannel.StoreSync_BroadcastSync, (_event, action) => {
      try {
        window.store?.dispatch(action as StoreSyncAction)
      } catch (error) {
        log.error('Error dispatching synced action:', error as Error)
      }
    })
    window.api.storeSync.subscribe()
    window.addEventListener('beforeunload', unsubscribe)
  }
}

export default storeSyncService
