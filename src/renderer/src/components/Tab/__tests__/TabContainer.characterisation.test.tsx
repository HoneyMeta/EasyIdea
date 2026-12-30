/**
 * Characterisation of the top tab bar: which tab each route opens or focuses, the titles and icons
 * of the tabs, closing (button, middle click, guarded project tabs, unsaved quick documents),
 * reordering and the settings button. The buttons on the right (billing,
 * archive, notifications) are stubbed. Recorded on the code inherited from the fork.
 */
import { combineReducers, configureStore } from '@reduxjs/toolkit'
import type * as Dnd from '@renderer/components/dnd'
import i18n from '@renderer/i18n'
import tabsReducer from '@renderer/store/tabs'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useEffect, useState } from 'react'
import { Provider } from 'react-redux'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { domShape, texts } from '../../__tests__/helpers/domShape'

const hoisted = vi.hoisted(() => ({
  closeTab: vi.fn(),
  sortEnd: null as null | ((event: { oldIndex: number; newIndex: number }) => void),
  tables: {
    projects: [] as Array<Record<string, unknown>>,
    journal_submission_sessions: [] as Array<Record<string, unknown>>,
    datahub_items: [] as Array<Record<string, unknown>>,
    references: [] as Array<Record<string, unknown>>
  },
  loginShow: vi.fn()
}))

const stub = vi.hoisted(() => (name: string) => () => <i data-stub={name} />)

vi.mock('@renderer/components/app/BackgroundTaskCenterButton', () => ({ default: stub('tasks') }))
vi.mock('@renderer/components/app/NotificationBell', () => ({ default: stub('bell') }))
vi.mock('@renderer/components/Billing/BillingPlanModal', () => ({ default: stub('plans') }))
vi.mock('@renderer/components/Billing/BillingUsageCard', () => ({ default: stub('usage') }))
vi.mock('@renderer/components/Billing/EnterpriseUsageCard', () => ({ default: stub('enterprise-usage') }))
vi.mock('@renderer/components/Billing/EasyIdeaTrialActivationModal', () => ({ default: { show: vi.fn() } }))
vi.mock('@renderer/components/Git/GitPanelDrawer', () => ({ default: stub('git-drawer') }))
vi.mock('@renderer/components/Project/ProjectSubTabsPool', () => ({ default: stub('project-pool') }))
vi.mock('@renderer/components/Tab/TopTabRoutesPool', () => ({
  default: stub('top-pool'),
  isCurrentLocationHandledByTopTabRoutePool: () => false
}))
vi.mock('@renderer/components/Submission/JournalSubmissionTabsPool', () => ({ default: stub('submission-pool') }))
vi.mock('@renderer/components/WindowControls', () => ({ default: stub('window-controls') }))
vi.mock('@renderer/components/HorizontalScrollContainer', () => ({
  default: ({ children, className }: any) => <div className={className}>{children}</div>
}))
vi.mock('@renderer/pages/home/components/UpdateAppButton', () => ({ default: stub('update') }))
vi.mock('@renderer/components/Auth/LoginModal', () => ({ default: { show: hoisted.loginShow } }))
vi.mock('@renderer/components/Auth/EnterpriseActivationModal', () => ({ default: { show: vi.fn() } }))
vi.mock('@renderer/components/Popups/UserPopup', () => ({ default: { show: vi.fn() } }))
vi.mock('@renderer/components/dnd', async (importOriginal) => {
  const actual = await importOriginal<typeof Dnd>()
  return {
    ...actual,
    Sortable: ({ items, renderItem, onSortEnd, className }: any) => {
      hoisted.sortEnd = onSortEnd
      return (
        <div className={className}>
          {items.map((item: any) => (
            <div key={item.id} data-sortable-item={item.id}>
              {renderItem(item, { dragging: false })}
            </div>
          ))}
        </div>
      )
    }
  }
})
vi.mock('@renderer/services/TabsService', () => ({ default: { closeTab: hoisted.closeTab } }))
vi.mock('@renderer/services/AuthService', () => ({ default: { logout: vi.fn() } }))
vi.mock('@renderer/services/BillingService', () => ({
  default: { refreshInBackground: vi.fn(), syncBillingState: vi.fn() }
}))
vi.mock('@renderer/services/ProjectGitArchiveService', () => ({ getMeaningfulGitStatusFiles: vi.fn(async () => []) }))
vi.mock('@renderer/hooks/useAvatar', () => ({ default: () => '' }))
vi.mock('@renderer/hooks/useFullscreen', () => ({ useFullscreen: () => false }))
vi.mock('@renderer/hooks/useSettings', () => ({ useSettings: () => ({ useSystemTitleBar: false }) }))
vi.mock('@renderer/hooks/useProjects', () => ({ useProject: () => ({ project: undefined }) }))
vi.mock('@renderer/store', async () => {
  const redux = await import('react-redux')
  return { useAppDispatch: redux.useDispatch, useAppSelector: redux.useSelector }
})
vi.mock('@renderer/databases', () => {
  const table = (name: keyof typeof hoisted.tables) => ({
    where: () => ({
      anyOf: (ids: string[]) => ({
        toArray: async () => hoisted.tables[name].filter((row) => ids.includes(row.id as string))
      })
    })
  })
  return {
    db: {
      projects: table('projects'),
      journal_submission_sessions: table('journal_submission_sessions'),
      datahub_items: table('datahub_items'),
      references: table('references')
    }
  }
})
vi.mock('dexie-react-hooks', async () => {
  const react = await import('react')
  return {
    useLiveQuery: (query: () => Promise<unknown>, deps: unknown[]) => {
      const [value, setValue] = react.useState<unknown>()
      // oxlint-disable-next-line react-hooks/exhaustive-deps
      react.useEffect(() => void query().then(setValue), deps)
      return value
    }
  }
})

import { setQuickDocxDirty } from '@renderer/pages/quick-docx/quickDocxDirtyRegistry'
import { buildQuickDocxRoute } from '@renderer/services/docxOpen/quickDocxRoute'

import TabsContainer from '../TabContainer'

function makeStore() {
  const signedOut = { isLoggedIn: false, user: null }
  return configureStore({
    reducer: combineReducers({
      tabs: tabsReducer,
      auth: (state = signedOut) => state,
      enterprise: (state = { activationStatus: 'inactive', licenseStatus: 'inactive' }) => state,
      billing: (state = { summary: null, plans: null, loading: false }) => state
    })
  })
}

let store: ReturnType<typeof makeStore>
let go: (path: string) => void
let where = ''

function Driver() {
  const navigate = useNavigate()
  const location = useLocation()
  useEffect(() => {
    go = (path) => act(() => void navigate(path))
  }, [navigate])
  where = `${location.pathname}${location.search}`
  return null
}

function Page() {
  const [renders] = useState(() => 'page')
  return <main data-testid="route-children">{renders}</main>
}

function mount(path = '/projects') {
  return render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[path]}>
        <Driver />
        <TabsContainer>
          <Page />
        </TabsContainer>
      </MemoryRouter>
    </Provider>
  )
}

const flush = async () => act(async () => void (await Promise.resolve()))
const tabState = () => store.getState().tabs
const tabTitles = () => texts(document.body, '.tabs-sortable [data-sortable-item]')
const tabElement = (id: string) =>
  document.querySelector(`[data-sortable-item="${CSS.escape(id)}"]`)?.firstElementChild as HTMLElement

beforeAll(async () => {
  await i18n.changeLanguage('cimode')
})

beforeEach(() => {
  store = makeStore()
  hoisted.closeTab.mockReset()
  hoisted.loginShow.mockReset()
  hoisted.tables.projects = [{ id: 'p1', name: 'Thesis' }]
  hoisted.tables.journal_submission_sessions = [{ id: 's1', journalName: 'Nature' }]
  hoisted.tables.datahub_items = [
    { id: 'd1', name: ' Growth chart ' },
    { id: 'd2', name: '' }
  ]
  hoisted.tables.references = [{ id: 'r1', title: 'Attention is all you need' }]
})

afterEach(() => {
  cleanup()
  delete (window as any).__easyideaNavigationGuard
})

describe('top tab bar', () => {
  it('starts with the home tab on the projects page', async () => {
    const view = mount()
    await flush()
    expect(tabState()).toEqual({ tabs: [{ id: 'home', path: '/projects' }], activeTabId: 'home' })
    expect(domShape(view.container.querySelector('.tabs-sortable'))).toMatchSnapshot()
    expect(screen.getByTestId('route-children')).toBeInTheDocument()
  })

  it('opens or focuses one tab per route', async () => {
    mount()
    const visits: Array<[string, string]> = []
    const visit = async (path: string) => {
      go(path)
      await flush()
      visits.push([path, tabState().activeTabId])
    }
    await visit('/settings/provider')
    await visit('/project/p1/idea')
    await visit('/project/p1/coding?file=a.ts')
    await visit('/project/p1/journals/detail/j1/my-journal')
    await visit('/project/p1/journals/submit/s1')
    await visit('/project/p1/references/view/r1')
    await visit('/project/p1/datahub/d1/editor')
    await visit('/project/p1/datahub/d2/editor?fromTab=x')
    await visit(buildQuickDocxRoute('C:/docs/Report.docx'))
    await visit('/topic-plaza')
    await visit('/growth')
    await visit('/enterprise')
    await visit('/wizard')
    await visit('/settings')
    await visit('/')
    await visit('/settings/general')
    expect(visits).toMatchSnapshot('active tab per route')
    expect(tabState().tabs).toMatchSnapshot('open tabs')
    expect(tabTitles()).toMatchSnapshot('titles')
  })

  it('shows an icon for each kind of tab', async () => {
    mount()
    for (const path of [
      '/settings/provider',
      '/project/p1/idea',
      '/project/p1/journals/detail/j1/x',
      '/project/p1/journals/submit/s1',
      '/project/p1/references/view/r1',
      '/project/p1/datahub/d1/editor',
      buildQuickDocxRoute('/tmp/a.docx'),
      '/topic-plaza',
      '/growth',
      '/enterprise',
      '/wizard',
      '/unknown-page'
    ]) {
      go(path)
      await flush()
    }
    expect(domShape(document.querySelector('.tabs-sortable'))).toMatchSnapshot()
  })

  it('falls back to generic titles when the records are missing', async () => {
    hoisted.tables.projects = []
    hoisted.tables.journal_submission_sessions = []
    hoisted.tables.references = []
    hoisted.tables.datahub_items = []
    mount()
    for (const path of [
      '/project/p9/idea',
      '/project/p9/journals/detail/j1',
      '/project/p9/journals/submit/s9',
      '/project/p9/references/view/r9',
      '/project/p9/datahub/d9/editor'
    ]) {
      go(path)
      await flush()
    }
    expect(tabTitles()).toMatchSnapshot()
  })

  it('renders the routed page only where no tab pool takes over', async () => {
    mount()
    const shown: Array<[string, boolean]> = []
    for (const path of [
      '/settings/provider',
      '/project/p1/journals/submit/s1',
      '/project/p1/journals/detail/j1',
      '/project/p1/references/view/r1',
      '/project/p1/idea'
    ]) {
      go(path)
      await flush()
      shown.push([path, screen.queryByTestId('route-children') !== null])
    }
    expect(shown).toMatchSnapshot()
  })

  it('switches tabs by navigating to their path', async () => {
    mount()
    go('/project/p1/coding?file=a.ts')
    await flush()
    go('/settings/provider')
    await flush()
    fireEvent.click(tabElement('project:p1'))
    await flush()
    expect(where).toBe('/project/p1/coding?file=a.ts')
    expect(tabState().activeTabId).toBe('project:p1')
  })

  it('closes tabs from the close button and the middle button, never home', async () => {
    mount()
    go('/settings/provider')
    await flush()
    expect(tabElement('home').querySelector('.close-button')).toBeNull()
    fireEvent.click(tabElement('settings').querySelector('.close-button')!)
    expect(hoisted.closeTab).toHaveBeenLastCalledWith('settings')
    expect(tabState().activeTabId).toBe('settings')
    fireEvent(tabElement('settings'), new MouseEvent('auxclick', { bubbles: true, button: 1 }))
    expect(hoisted.closeTab).toHaveBeenCalledTimes(2)
    fireEvent(tabElement('settings'), new MouseEvent('auxclick', { bubbles: true, button: 2 }))
    fireEvent(tabElement('home'), new MouseEvent('auxclick', { bubbles: true, button: 1 }))
    expect(hoisted.closeTab).toHaveBeenCalledTimes(2)
    expect(tabElement('settings').querySelector('.close-button')?.hasAttribute('data-no-dnd')).toBe(true)
  })

  it('lets a page guard veto closing its active project tab', async () => {
    mount()
    go('/project/p1/idea')
    await flush()
    const guard = { shouldBlock: vi.fn(() => true), showWarning: vi.fn() }
    ;(window as any).__easyideaNavigationGuard = guard
    fireEvent.click(tabElement('project:p1').querySelector('.close-button')!)
    expect(guard.showWarning).toHaveBeenCalledWith('__close_tab__:project:p1')
    expect(hoisted.closeTab).not.toHaveBeenCalled()

    go('/settings/provider')
    await flush()
    fireEvent.click(tabElement('project:p1').querySelector('.close-button')!)
    expect(hoisted.closeTab).toHaveBeenCalledWith('project:p1')
  })

  it('asks before closing a quick document with unsaved edits', async () => {
    const path = 'C:/docs/Draft.docx'
    const holder = Symbol('editor')
    setQuickDocxDirty(path, holder, true)
    const confirm = vi.fn(() => ({ destroy: vi.fn() }))
    ;(window as any).modal = { confirm }
    try {
      mount()
      go(buildQuickDocxRoute(path))
      await flush()
      const tabId = tabState().activeTabId
      fireEvent.click(tabElement(tabId).querySelector('.close-button')!)
      expect(hoisted.closeTab).not.toHaveBeenCalled()
      const config = (confirm.mock.calls[0] as any)[0]
      expect({
        title: config.title,
        content: config.content,
        okText: config.okText,
        cancelText: config.cancelText,
        closable: config.closable,
        maskClosable: config.maskClosable
      }).toMatchSnapshot()

      // "don't save" closes at once
      const footer = render(<>{config.footer(null, { OkBtn: () => <b>ok</b>, CancelBtn: () => <b>cancel</b> })}</>)
      expect(texts(footer.container, 'b, button')).toEqual(['cancel', 'coding.dontSave', 'ok'])
      fireEvent.click(footer.getByText('coding.dontSave'))
      expect(hoisted.closeTab).toHaveBeenCalledWith(tabId)

      // saving without an editor session fails and keeps the dialog
      const toastError = vi.fn()
      ;(window as any).toast = { error: toastError }
      await expect(config.onOk()).rejects.toThrow('save failed')
      expect(toastError).toHaveBeenCalledWith('writing.docx.saveFailed')
    } finally {
      setQuickDocxDirty(path, holder, false)
    }
  })

  it('reorders the tabs it shows', async () => {
    mount()
    go('/settings/provider')
    await flush()
    go('/growth')
    await flush()
    act(() => hoisted.sortEnd!({ oldIndex: 2, newIndex: 0 }))
    expect(tabState().tabs.map((tab) => tab.id)).toEqual(['growth', 'home', 'settings'])
  })

  it('renames old datahub tab ids', async () => {
    store.dispatch({
      type: 'tabs/setTabs',
      payload: [
        { id: 'home', path: '/projects' },
        { id: 'datahub-old', path: '/project/p1/datahub/d1/editor' },
        { id: 'datahub-dup', path: '/project/p1/datahub/d1' }
      ]
    })
    store.dispatch({ type: 'tabs/setActiveTab', payload: 'datahub-old' })
    mount('/projects')
    await flush()
    expect(tabState().tabs).toEqual([
      { id: 'home', path: '/projects' },
      { id: 'project-datahub:p1:d1', path: '/project/p1/datahub/d1/editor' }
    ])
  })

  it('opens the last settings page from the gear button', async () => {
    const view = mount()
    go('/settings/general')
    await flush()
    go('/projects')
    await flush()
    const right = view.container.querySelector('[data-stub="update"]')!.parentElement!
    fireEvent.click(right.lastElementChild!)
    await flush()
    expect(where).toBe('/settings/general')
  })

  it('offers sign-in from the avatar when signed out', async () => {
    const view = mount()
    await flush()
    const right = view.container.querySelector('[data-stub="update"]')!.parentElement!
    expect(domShape(right)).toMatchSnapshot()
    fireEvent.click(right.querySelector('img')!.closest('div')!)
    expect(hoisted.loginShow).toHaveBeenCalledTimes(1)
  })
})
