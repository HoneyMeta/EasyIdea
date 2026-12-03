import { IpcChannel } from '@shared/IpcChannel'
import type { StoreSyncAction } from '@types'
import { BrowserWindow, ipcMain } from 'electron'

/**
 * Keeps the Redux stores of several renderer windows in step. A window subscribes over IPC; every
 * action it reports is replayed in the other subscribed windows, tagged `meta.fromSync` so the
 * receiving store does not report it back.
 */
export class StoreSyncService {
  private readonly subscribers = new Set<number>()
  private handlersRegistered = false

  private static windowIdOf(event: Electron.IpcMainInvokeEvent): number | undefined {
    return BrowserWindow.fromWebContents(event.sender)?.id
  }

  subscribe(windowId: number): void {
    this.subscribers.add(windowId)
  }

  unsubscribe(windowId: number): void {
    this.subscribers.delete(windowId)
  }

  /** Registers the StoreSync_* IPC handlers (only once). */
  registerIpcHandler(): void {
    if (this.handlersRegistered) return
    this.handlersRegistered = true

    const byWindow: Array<[IpcChannel, (windowId: number, action: StoreSyncAction) => void]> = [
      [IpcChannel.StoreSync_Subscribe, (id) => this.subscribe(id)],
      [IpcChannel.StoreSync_Unsubscribe, (id) => this.unsubscribe(id)],
      [IpcChannel.StoreSync_OnUpdate, (id, action) => this.relay(id, action)]
    ]
    for (const [channel, run] of byWindow) {
      ipcMain.handle(channel, (event, action: StoreSyncAction) => {
        const id = StoreSyncService.windowIdOf(event)
        if (id) run(id, action)
      })
    }
  }

  /** Sends the action to every subscriber except its origin, forgetting windows that have closed. */
  private relay(originId: number, action: StoreSyncAction): void {
    const tagged: StoreSyncAction = {
      ...action,
      meta: { ...action.meta, fromSync: true, source: `windowId:${originId}` }
    }
    for (const id of [...this.subscribers]) {
      if (id === originId) continue
      const target = BrowserWindow.fromId(id)
      if (!target || target.isDestroyed()) {
        this.subscribers.delete(id)
        continue
      }
      target.webContents.send(IpcChannel.StoreSync_BroadcastSync, tagged)
    }
  }
}

export default new StoreSyncService()
