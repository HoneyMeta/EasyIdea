/**
 * Main-process access to the renderer's Redux store (settings, providers, MCP servers), by running
 * small scripts in the main renderer window.
 *
 * The store counts as ready when the renderer reports ReduxStoreReady, or when the window exposes
 * `window.store` with `window.__easyideaReduxStoreReady` set (checked every 250 ms). If neither
 * happens in time, an exposed store without the flag is accepted as a last resort.
 */
import { loggerService } from '@logger'
import { IpcChannel } from '@shared/IpcChannel'
import { BrowserWindow, ipcMain } from 'electron'

import { isDev } from '../constant'
import { windowService } from './WindowService'

const log = loggerService.withContext('ReduxService')

const READY_TIMEOUT_MS = Number(process.env.EASYIDEA_REDUX_STORE_READY_TIMEOUT_MS || (isDev ? '30000' : '10000'))
const READY_POLL_MS = 250

/** Pages that also load the renderer bundle but do not own the store. */
const SECONDARY_PAGES = [
  'pdfPreviewWindow.html',
  'readingNoteWindow.html',
  'researchClawBubble.html',
  'miniWindow.html',
  'screenshotOverlay.html'
]

/** The main window, or (while it does not exist) the first window showing the main page. */
function storeWindow(): BrowserWindow | null {
  const main = windowService.getMainWindow()
  if (main && !main.isDestroyed()) return main

  const open = BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed())
  const ownsStore = (win: BrowserWindow) => {
    const url = win.webContents.getURL()
    return !url || !SECONDARY_PAGES.some((page) => url.includes(page))
  }
  return open.find(ownsStore) ?? open[0] ?? null
}

function storeProbe(requireReadyFlag: boolean): string {
  const flag = requireReadyFlag ? ' && window.__easyideaReduxStoreReady === true' : ''
  return `Boolean(window.store && typeof window.store.getState === 'function' && typeof window.store.dispatch === 'function'${flag})`
}

async function storeExposed(contents: Electron.WebContents, requireReadyFlag = true): Promise<boolean> {
  if (contents.isDestroyed()) return false
  try {
    return Boolean(await contents.executeJavaScript(storeProbe(requireReadyFlag), true))
  } catch {
    return false
  }
}

export class ReduxService {
  private ready = false
  private signalReady!: () => void
  private readonly readySignal = new Promise<void>((resolve) => (this.signalReady = resolve))

  constructor() {
    ipcMain.handle(IpcChannel.ReduxStoreReady, () => this.markReady())
  }

  private markReady(): void {
    if (this.ready) return
    this.ready = true
    this.signalReady()
  }

  private async untilReady(contents?: Electron.WebContents): Promise<void> {
    if (this.ready) return
    if (contents && (await storeExposed(contents))) {
      log.info('Redux store is available before ready IPC notification')
      this.markReady()
      return
    }

    const timers: ReturnType<typeof setTimeout>[] = []
    const later = (fn: () => void, ms: number) => timers.push(setTimeout(fn, ms))

    const polled = new Promise<void>((resolve) => {
      if (!contents) return
      const poll = async () => {
        if (this.ready) return resolve()
        if (await storeExposed(contents)) {
          log.warn('Redux ready IPC was delayed; using renderer store availability as readiness signal')
          this.markReady()
          return resolve()
        }
        later(poll, READY_POLL_MS)
      }
      later(poll, READY_POLL_MS)
    })

    const deadline = new Promise<void>((resolve, reject) => {
      later(async () => {
        if (contents && (await storeExposed(contents, false))) {
          log.warn('Redux ready IPC timed out; falling back to exposed renderer store')
          this.markReady()
          resolve()
        } else {
          reject(new Error('Timeout waiting for Redux store to be ready'))
        }
      }, READY_TIMEOUT_MS)
    })

    try {
      await Promise.race([this.readySignal, polled, deadline])
    } finally {
      timers.forEach(clearTimeout)
    }
  }

  private async readyContents(): Promise<Electron.WebContents> {
    const win = storeWindow()
    if (!win) {
      await this.untilReady()
      throw new Error('Main window is not available')
    }
    await this.untilReady(win.webContents)
    return win.webContents
  }

  /** Evaluate `selector` (an expression over `state`, e.g. 'state.settings') in the renderer. */
  async select<T = any>(selector: string): Promise<T> {
    try {
      const contents = await this.readyContents()
      return await contents.executeJavaScript(
        `(() => { const state = window.store.getState(); return ${selector}; })()`
      )
    } catch (error) {
      log.error('Failed to select store value:', error as Error)
      throw error
    }
  }

  async dispatch(action: any): Promise<void> {
    try {
      const contents = await this.readyContents()
      await contents.executeJavaScript(`window.store.dispatch(${JSON.stringify(action)})`)
    } catch (error) {
      log.error('Failed to dispatch action:', error as Error)
      throw error
    }
  }
}

export const reduxService = new ReduxService()
