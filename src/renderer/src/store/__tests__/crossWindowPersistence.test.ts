/**
 * Several windows load the same persisted store (`persist:easyidea`): the main window, the Research Claw
 * mini window and the other secondary windows. Each test opens real copies of the store module as separate
 * "windows" over one shared localStorage, wires their store sync the way the main process relays it, and
 * then restarts the app (a fresh main window) to see what was saved.
 *
 * Seen in the app: an MCP server added in the main window was gone after a restart once the Claw window
 * had done anything, because the Claw window wrote back its own, older copy of the mcp slice.
 */
import { IpcChannel } from '@shared/IpcChannel'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../services/StartupDiagnosticsService', () => ({ reportStartupDiagnostics: vi.fn() }))

type AnyAction = { type: string; payload?: unknown; meta?: { fromSync?: boolean } }
type Store = { dispatch: (action: AnyAction) => unknown; getState: () => any }
type Persistor = {
  getState: () => { bootstrapped: boolean }
  subscribe: (fn: () => void) => () => void
  flush: () => Promise<unknown>
  pause: () => void
}

const settle = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms))

/** IPC takes a moment: a relayed action lands after the sending window has saved its own change. */
const RELAY_DELAY_MS = 25

/** Stands in for the main process's StoreSyncService: replays a window's actions in the other windows. */
function createSyncBus() {
  const listeners = new Map<string, (event: unknown, action: AnyAction) => void>()
  const stores = new Map<string, Store>()
  const bus = {
    loading: '',
    origin: '',
    listeners,
    stores,
    relay(action: AnyAction) {
      const from = bus.origin || bus.loading
      const tagged = { ...action, meta: { ...action.meta, fromSync: true } }
      for (const [name, listener] of listeners) {
        if (name === from) continue
        setTimeout(() => {
          if (!listeners.has(name)) return
          // the renderer's sync handler dispatches into its own window's store
          Object.assign(window, { store: stores.get(name) })
          listener({}, tagged)
        }, RELAY_DELAY_MS)
      }
    }
  }
  return bus
}

/** A shared Web Lock manager: locks belong to the window that asked and go away when it closes. */
function createLockManager(bus: { loading: string }) {
  const held = new Map<string, string>()
  return {
    held,
    request(name: string, ...rest: unknown[]) {
      const callback = rest[rest.length - 1] as (lock: { name: string } | null) => unknown
      const options = (rest.length > 1 ? rest[0] : {}) as { ifAvailable?: boolean }
      if (held.has(name)) {
        if (options.ifAvailable) return Promise.resolve(callback(null))
        return new Promise(() => {})
      }
      held.set(name, bus.loading)
      return Promise.resolve(callback({ name }))
    },
    query: async () => ({ held: [...held.keys()].map((name) => ({ name, mode: 'exclusive' })), pending: [] }),
    releaseAll(owner: string) {
      for (const [name, by] of [...held]) if (by === owner) held.delete(name)
    }
  }
}

let bus: ReturnType<typeof createSyncBus>
let locks: ReturnType<typeof createLockManager>
/** Every persistor a test started; paused afterwards so a leftover window cannot write into the next test. */
const persistors: Persistor[] = []

async function rehydrated(persistor: Persistor) {
  if (persistor.getState().bootstrapped) return
  await new Promise<void>((resolve) => {
    const stop = persistor.subscribe(() => {
      if (persistor.getState().bootstrapped) {
        stop()
        resolve()
      }
    })
  })
}

/**
 * Opens a window. The main window boots through init.ts (its real entry); the others load the store and
 * start the store sync, as mountWindow does for the mini window.
 */
async function openWindow(name: string, kind: 'main' | 'secondary') {
  vi.resetModules()
  bus.loading = name
  if (kind === 'main') {
    await import('../../init')
  } else {
    await import('../index')
    ;(await import('../../services/StoreSyncService')).default.subscribe()
  }
  const { default: store, persistor } = (await import('../index')) as unknown as {
    default: Store
    persistor: Persistor
  }
  bus.stores.set(name, store)
  persistors.push(persistor)
  await rehydrated(persistor)
  await settle()
  bus.loading = ''
  return {
    store,
    state: () => store.getState(),
    dispatch(action: AnyAction) {
      bus.origin = name
      try {
        store.dispatch(action)
      } finally {
        bus.origin = ''
      }
    },
    async close() {
      await settle()
      await persistor.flush()
      await settle()
      bus.listeners.delete(name)
      bus.stores.delete(name)
      locks.releaseAll(name)
    }
  }
}

const userServer = {
  id: 'user-echo',
  name: 'echo',
  type: 'stdio',
  command: 'node',
  args: ['echo.mjs'],
  env: {},
  isActive: false
}

const mcp = async () => import('../mcp')
const researchClaw = async () => import('../researchClaw')
const project = async () => import('../project')

beforeEach(() => {
  localStorage.clear()
  bus = createSyncBus()
  locks = createLockManager(bus)
  Object.defineProperty(navigator, 'locks', { value: locks, configurable: true })
  ;(window as any).api = {
    file: { read: vi.fn().mockResolvedValue('[]') },
    storeSync: { subscribe: vi.fn(), unsubscribe: vi.fn(), onUpdate: (action: AnyAction) => bus.relay(action) }
  }
  ;(window as any).electron = {
    ipcRenderer: {
      invoke: vi.fn().mockResolvedValue(undefined),
      send: vi.fn(),
      on: (channel: string, listener: (event: unknown, action: AnyAction) => void) => {
        if (channel === IpcChannel.StoreSync_BroadcastSync) bus.listeners.set(bus.loading, listener)
        return () => undefined
      }
    }
  }
})

afterEach(async () => {
  for (const persistor of persistors.splice(0)) persistor.pause()
  await settle()
  localStorage.clear()
  Reflect.deleteProperty(navigator, 'locks')
})

describe('the persisted store across windows', () => {
  it('keeps an MCP server added in the main window when the Claw window writes after it', async () => {
    const main = await openWindow('main', 'main')
    const claw = await openWindow('claw', 'secondary')

    main.dispatch((await mcp()).addMCPServer(userServer as any))
    await settle()
    claw.dispatch((await researchClaw()).setResearchClawContextScope('global'))
    await settle()
    // a shared change made in the main window reaches the Claw window a moment later, so the Claw window
    // saves after the main window
    main.dispatch((await researchClaw()).setResearchClawSilentModeEnabled(true))
    await settle()

    await main.close()
    await claw.close()

    const restarted = await openWindow('restarted', 'main')
    expect(restarted.state().mcp.servers.map((server: { id: string }) => server.id)).toContain('user-echo')
    expect(restarted.state().researchClaw.silentModeEnabled).toBe(true)
  }, 60_000)

  it('shows the Claw window an MCP server added in the main window without a restart', async () => {
    const main = await openWindow('main', 'main')
    const claw = await openWindow('claw', 'secondary')

    expect(claw.store).not.toBe(main.store)
    main.dispatch((await mcp()).addMCPServer(userServer as any))
    await settle()

    expect(claw.state().mcp.servers.map((server: { id: string }) => server.id)).toContain('user-echo')
  }, 60_000)

  it.each(['main', 'claw'] as const)(
    'keeps what the Claw window changed when the %s window closes last',
    async (last) => {
      const main = await openWindow('main', 'main')
      main.dispatch((await mcp()).addMCPServer(userServer as any))
      await settle()
      const claw = await openWindow('claw', 'secondary')

      claw.dispatch((await mcp()).setMCPServerActive({ id: 'user-echo', isActive: true }))
      claw.dispatch((await researchClaw()).setResearchClawSilentModeEnabled(true))
      await settle()
      // the main window keeps working (and saving) after that
      main.dispatch((await project()).setActiveProject('project-opened-in-main'))
      await settle()

      const [first, second] = last === 'main' ? [claw, main] : [main, claw]
      await first.close()
      await second.close()

      const restarted = await openWindow('restarted', 'main')
      expect(restarted.state().mcp.servers.find((server: { id: string }) => server.id === 'user-echo')?.isActive).toBe(
        true
      )
      expect(restarted.state().researchClaw.silentModeEnabled).toBe(true)
    },
    60_000
  )

  it('saves the Claw window changes made after the main window is gone, without replacing what it never touched', async () => {
    const main = await openWindow('main', 'main')
    const claw = await openWindow('claw', 'secondary')

    // not shared with the other windows: the Claw window keeps its own, older copy
    main.dispatch((await project()).setActiveProject('project-opened-in-main'))
    await settle()
    await main.close()

    claw.dispatch((await researchClaw()).setResearchClawSilentModeEnabled(true))
    await settle()
    await claw.close()

    const restarted = await openWindow('restarted', 'main')
    expect(restarted.state().researchClaw.silentModeEnabled).toBe(true)
    expect(restarted.state().project.activeProjectId).toBe('project-opened-in-main')
  }, 60_000)
})
