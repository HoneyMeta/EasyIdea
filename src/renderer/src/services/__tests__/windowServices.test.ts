/** TabsService, StoreSyncService and NotificationService: the small services that talk to the window. */
import { IpcChannel } from '@shared/IpcChannel'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  tabs: { tabs: [] as Array<{ id: string; path: string }>, activeTabId: '' },
  settings: { notification: {} as Record<string, boolean> | undefined }
}))
const navigation = vi.hoisted(() => ({ navigate: vi.fn() as any }))
const queueAdd = vi.hoisted(() => vi.fn(async () => undefined))

vi.mock('@renderer/store', () => ({
  default: {
    getState: () => state,
    dispatch: (action: { type: string; payload: string }) => {
      // the real slice activates the tab before the removed one
      const index = state.tabs.tabs.findIndex((tab) => tab.id === action.payload)
      state.tabs.tabs = state.tabs.tabs.filter((tab) => tab.id !== action.payload)
      if (state.tabs.activeTabId === action.payload) state.tabs.activeTabId = state.tabs.tabs[Math.max(0, index - 1)].id
    }
  }
}))
vi.mock('@renderer/store/tabs', () => ({ removeTab: (id: string) => ({ type: 'tabs/removeTab', payload: id }) }))
vi.mock('@renderer/services/NavigationService', () => ({ default: navigation }))
vi.mock('../NavigationService', () => ({ default: navigation }))
vi.mock('../../queue/NotificationQueue', () => ({ NotificationQueue: { getInstance: () => ({ add: queueAdd }) } }))

const ipc = window.electron.ipcRenderer as unknown as { on: ReturnType<typeof vi.fn> }

beforeEach(() => {
  vi.clearAllMocks()
  navigation.navigate = vi.fn()
})

describe('TabsService', () => {
  const tabs = (active: string, ...ids: string[]) => {
    state.tabs = { tabs: ids.map((id) => ({ id, path: `/${id}` })), activeTabId: active }
  }

  it('closes an inactive tab without navigating', async () => {
    const { default: tabsService } = await import('../TabsService')
    tabs('a', 'a', 'b')
    expect(tabsService.closeTab('b')).toBe(true)
    expect(state.tabs.tabs.map((tab) => tab.id)).toEqual(['a'])
    expect(navigation.navigate).not.toHaveBeenCalled()
  })

  it('shows the tab the store activates after closing the active one', async () => {
    const { default: tabsService } = await import('../TabsService')
    tabs('c', 'a', 'b', 'c')
    expect(tabsService.closeTab('c')).toBe(true)
    expect(navigation.navigate).toHaveBeenCalledWith('/b')
    expect(tabsService.getActiveTabId()).toBe('b')
  })

  it('waits for the router when it is not ready yet', async () => {
    vi.useFakeTimers()
    const { default: tabsService } = await import('../TabsService')
    tabs('b', 'a', 'b')
    navigation.navigate = null
    tabsService.closeTab('b')
    const later = vi.fn()
    navigation.navigate = later
    vi.advanceTimersByTime(100)
    expect(later).toHaveBeenCalledWith('/a')
    vi.useRealTimers()
  })

  it('keeps the last tab and ignores unknown ones', async () => {
    const { default: tabsService } = await import('../TabsService')
    tabs('a', 'a')
    expect(tabsService.closeTab('a')).toBe(false)
    expect(tabsService.closeTab('nope')).toBe(false)
    expect(state.tabs.tabs).toHaveLength(1)
  })

  it('closes every tab of a deleted project and nothing else', async () => {
    const { default: tabsService } = await import('../TabsService')
    tabs(
      'home',
      'home',
      'project:p1',
      'project-datahub:p1:chart-1',
      'project-reference-viewer:p1:ref-1',
      'project-journal:p1:journal-1',
      'project-submit:p1:session-1',
      'project:p10',
      'project-datahub:p2:chart-2',
      'settings'
    )
    expect(tabsService.closeProjectTabs('p1')).toBe(5)
    expect(state.tabs.tabs.map((tab) => tab.id)).toEqual([
      'home',
      'project:p10',
      'project-datahub:p2:chart-2',
      'settings'
    ])
    expect(navigation.navigate).not.toHaveBeenCalled()
  })
})

describe('StoreSyncService', () => {
  const storeSync = { onUpdate: vi.fn(), subscribe: vi.fn(), unsubscribe: vi.fn() }

  async function fresh() {
    vi.resetModules()
    vi.stubGlobal('api', { storeSync })
    return (await import('../StoreSyncService')).default
  }

  it('passes every action on and shares only the listed slices', async () => {
    const service = await fresh()
    const middleware = service.createMiddleware()(undefined as never)
    const next = vi.fn((action) => `handled ${action.type}`)
    const run = (action: object) => middleware(next)(action)

    expect(run({ type: 'settings/setX' })).toBe('handled settings/setX')
    expect(storeSync.onUpdate).not.toHaveBeenCalled()

    service.setOptions({ syncList: ['settings/', 'llm/'] })
    run({ type: 'settings/setX' })
    run({ type: 'llm/setModel', meta: { fromSync: true } })
    run({ type: 'tabs/add' })
    expect(storeSync.onUpdate.mock.calls.map(([action]) => action.type)).toEqual(['settings/setX'])
    expect(next).toHaveBeenCalledTimes(4)
  })

  it('subscribes once, dispatches broadcast actions and unsubscribes when the window unloads', async () => {
    const service = await fresh()
    const remove = vi.fn()
    ipc.on.mockReturnValueOnce(remove)
    const dispatch = vi.fn()
    vi.stubGlobal('store', { dispatch })

    service.subscribe()
    service.subscribe()
    expect(storeSync.subscribe).toHaveBeenCalledTimes(1)
    const [channel, listener] = ipc.on.mock.calls.at(-1)!
    expect(channel).toBe(IpcChannel.StoreSync_BroadcastSync)
    listener({}, { type: 'settings/setX', meta: { fromSync: true } })
    expect(dispatch).toHaveBeenCalledWith({ type: 'settings/setX', meta: { fromSync: true } })

    window.dispatchEvent(new Event('beforeunload'))
    expect(storeSync.unsubscribe).toHaveBeenCalled()
    expect(remove).toHaveBeenCalled()
  })
})

describe('NotificationService', () => {
  const notification = (extra: object) => ({
    id: 'n',
    type: 'action',
    title: '',
    message: '',
    timestamp: 0,
    source: 'aiTask',
    ...extra
  })

  async function fresh() {
    vi.resetModules()
    const { NotificationService } = await import('../NotificationService')
    const service = NotificationService.getInstance()
    const click = ipc.on.mock.calls.find(([channel]) => channel === 'notification-click')![1]
    return { service, click: (sent: object) => click({}, notification(sent)) }
  }

  it('queues notifications unless their source is switched off', async () => {
    const { service } = await fresh()
    state.settings.notification = { assistant: false, aiTask: true }
    await service.send(notification({ source: 'assistant' }) as never)
    await service.send(notification({ source: 'aiTask' }) as never)
    await service.send(notification({ source: 'update' }) as never)
    expect(queueAdd.mock.calls.map(([sent]: any) => sent.source)).toEqual(['aiTask', 'update'])
  })

  it('opens the route of a clicked action notification', async () => {
    const { click } = await fresh()
    click({ actionKey: 'references.open-viewer', meta: { projectId: 'p1', referenceId: 'r9' } })
    click({ actionKey: 'references.open-viewer', meta: { projectId: 'p1' } })
    click({ actionKey: 'ai-task.open-module', meta: { path: ' /project/p1/coding ' } })
    expect(navigation.navigate.mock.calls).toEqual([['/project/p1/references/view/r9'], ['/project/p1/coding']])
  })

  it('runs the handler of other action notifications and ignores the rest', async () => {
    const { click } = await fresh()
    const onClick = vi.fn()
    click({ actionKey: 'custom', onClick })
    click({ actionKey: 'constructor', onClick })
    click({ type: 'info', onClick })
    expect(onClick).toHaveBeenCalledTimes(2)
    expect(navigation.navigate).not.toHaveBeenCalled()
  })
})
