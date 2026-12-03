/**
 * The shells of the mini window and the reading-note window (which providers wrap the content, in which
 * order, the loading and sign-in gates, the toast and modal bridge) and the mini window's home view (when
 * it shows ResearchClaw and how it tells the main process). Recorded on the code inherited from the fork;
 * the rewrite must give the same recordings. Providers and content are stand-ins that name themselves.
 */
import { IpcChannel } from '@shared/IpcChannel'
import { act, cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const probe = vi.hoisted(() => ({
  state: { auth: { isLoggedIn: false } },
  dispatched: [] as unknown[],
  persisted: true,
  stored: false,
  savedUser: null as unknown,
  steps: [] as unknown[],
  settings: { language: 'zh-CN', windowStyle: 'opaque' },
  theme: 'light',
  mac: false,
  listeners: new Map<string, (...args: unknown[]) => void>(),
  sent: [] as unknown[]
}))
const translation = vi.hoisted(() => ({ t: (key: string) => key, i18n: { language: 'en-US' } }))
// as in the app, dispatch keeps its identity between renders
const dispatch = vi.hoisted(() => (action: unknown) => void probe.dispatched.push(action))

const layer = vi.hoisted(() => (name: string) => ({ children }: { children?: ReactNode }) => (
  <div data-layer={name}>{children}</div>
))

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => translation
}))
vi.mock('@renderer/databases', () => ({ db: {} }))
vi.mock('@renderer/store', () => ({
  default: { getState: () => probe.state, subscribe: () => () => undefined, dispatch: vi.fn() },
  persistor: {},
  useAppDispatch: () => dispatch,
  useAppSelector: (select: (state: unknown) => unknown) => select(probe.state)
}))
vi.mock('@renderer/store/auth', () => ({
  setAuthUser: (user: unknown) => ({ type: 'auth/setAuthUser', payload: user })
}))
vi.mock('react-redux', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Provider: layer('redux')
}))
vi.mock('redux-persist/integration/react', () => ({
  PersistGate: ({ children, loading }: { children: ReactNode; loading: ReactNode }) => (
    <div data-layer="persist-gate">{probe.persisted ? children : loading}</div>
  )
}))
vi.mock('@renderer/context/ThemeProvider', () => ({
  ThemeProvider: layer('theme'),
  useTheme: () => ({ theme: probe.theme })
}))
vi.mock('@renderer/context/AntdProvider', () => ({ default: layer('antd') }))
vi.mock('@renderer/context/CodeStyleProvider', () => ({ CodeStyleProvider: layer('code-style') }))
vi.mock('@renderer/components/QuickPanel', () => ({ QuickPanelProvider: layer('quick-panel') }))
vi.mock('@renderer/components/ErrorBoundary', () => ({ ErrorBoundary: layer('error-boundary') }))
vi.mock('@renderer/components/PrivacyLock/PrivacyLockGate', () => ({
  default: (props: { compact?: boolean }) => <i data-layer="privacy-lock" data-compact={String(props.compact)} />
}))
vi.mock('@renderer/components/ResearchClaw/ResearchClawLogo', () => ({ default: () => <i data-testid="claw-logo" /> }))
vi.mock('@renderer/components/TopView/toast', () => ({
  initMessageApi: (api: unknown) => probe.steps.push(['initMessageApi', api]),
  getToastUtilities: () => 'toast-utilities'
}))
vi.mock('antd', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  App: { useApp: () => ({ message: 'message-api', modal: 'modal-api' }) }
}))
vi.mock('@renderer/services/AuthService', () => ({
  default: { hasStoredSession: () => probe.stored, getSavedUser: () => probe.savedUser }
}))
vi.mock('@renderer/windows/mini/home/ResearchClawMiniView', () => ({
  default: () => <div data-testid="researchclaw" />
}))
vi.mock('@renderer/hooks/useSettings', () => ({ useSettings: () => probe.settings }))
vi.mock('@renderer/config/constant', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  get isMac() {
    return probe.mac
  }
}))
vi.mock('@renderer/i18n', () => ({
  default: {
    t: (key: string) => key,
    changeLanguage: (language: string) => probe.steps.push(['language', language])
  }
}))
vi.mock('@renderer/components/Notes/AffineNoteEditor', () => ({ default: () => <div data-testid="note-editor" /> }))
vi.mock('@renderer/services/ReadingNotesService', () => ({
  ReadingNotesService: { get: vi.fn(), update: vi.fn() },
  serializeReadingNoteAffineSnapshot: vi.fn()
}))
vi.mock('@renderer/services/NoteAssetStorageService', () => ({ buildReadingNoteAssetDirectory: () => '' }))
vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => undefined }))

import HomeWindow from '../mini/home/HomeWindow'
import MiniWindowApp from '../mini/MiniWindowApp'
import ReadingNoteWindowApp from '../readingNote/ReadingNoteWindowApp'

/** The provider layers from the outside in, down to the first element that is not a layer. */
function layersAbove(element: Element | null) {
  const path: string[] = []
  for (let at = element?.parentElement; at; at = at.parentElement) {
    const name = at.getAttribute('data-layer')
    if (name) path.unshift(name)
  }
  return path
}

const frames = (count = 3) =>
  act(async () => {
    for (let i = 0; i < count; i++) await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))
  })

beforeEach(() => {
  probe.state = { auth: { isLoggedIn: false } }
  probe.dispatched = []
  probe.persisted = true
  probe.stored = false
  probe.savedUser = null
  probe.steps = []
  probe.settings = { language: 'zh-CN', windowStyle: 'opaque' }
  probe.theme = 'light'
  probe.mac = false
  probe.listeners = new Map()
  probe.sent = []
  ;(window as any).electron = {
    ipcRenderer: {
      on: (channel: string, listener: (...args: unknown[]) => void) => {
        probe.listeners.set(channel, listener)
        return () => probe.listeners.delete(channel)
      },
      send: (channel: string) => probe.sent.push(channel)
    }
  }
  delete (window as any).toast
  delete (window as any).modal
  window.history.replaceState(null, '', '/')
})

afterEach(cleanup)

describe('mini window shell', () => {
  it('wraps the home view in the store, theme, antd, code style, quick panel, persist and sign-in gates', () => {
    render(<MiniWindowApp />)
    const home = document.querySelector('[data-testid="researchclaw"], [data-layer="error-boundary"]')!
    expect(layersAbove(home)).toEqual(['redux', 'theme', 'antd', 'code-style', 'quick-panel', 'persist-gate'])
    expect(layersAbove(document.querySelector('[data-layer="privacy-lock"]'))).toEqual([
      'redux',
      'theme',
      'antd',
      'code-style',
      'quick-panel',
      'persist-gate'
    ])
    expect(document.querySelector('[data-layer="privacy-lock"]')!.getAttribute('data-compact')).toBe('true')
    expect([(window as any).toast, (window as any).modal, probe.steps]).toEqual([
      'toast-utilities',
      'modal-api',
      [
        ['initMessageApi', 'message-api'],
        ['language', 'zh-CN']
      ]
    ])
  })

  it('shows the preparing card while the store loads', () => {
    probe.persisted = false
    render(<MiniWindowApp />)
    expect(screen.getByTestId('claw-logo')).toBeTruthy()
    expect(document.querySelector('[data-layer="persist-gate"]')!.textContent).toBe(
      'openclaw.miniview.app_nameopenclaw.miniview.preparing_window'
    )
    expect(document.querySelector('[data-layer="error-boundary"]')).toBeNull()
  })

  it('restores the saved user of a stored session before showing the content', () => {
    probe.stored = true
    probe.savedUser = { id: 'u1', username: 'ada' }
    render(<MiniWindowApp />)
    expect(probe.dispatched).toEqual([{ type: 'auth/setAuthUser', payload: { id: 'u1', username: 'ada' } }])
    expect(document.querySelector('[data-layer="error-boundary"]')).not.toBeNull()
    cleanup()
    probe.dispatched = []
    probe.savedUser = null
    render(<MiniWindowApp />)
    expect(probe.dispatched).toEqual([])
    expect(document.querySelector('[data-layer="error-boundary"]')).not.toBeNull()
  })

  it('needs no restore when signed in already', () => {
    probe.state = { auth: { isLoggedIn: true } }
    probe.stored = true
    probe.savedUser = { id: 'u1' }
    render(<MiniWindowApp />)
    expect(probe.dispatched).toEqual([])
  })
})

describe('mini window home view', () => {
  it('stays empty until asked, then shows ResearchClaw and reports ready a frame later', async () => {
    const view = render(<HomeWindow />)
    expect(screen.queryByTestId('researchclaw')).toBeNull()
    expect(probe.steps).toEqual([['language', 'zh-CN']])
    const shell = view.container.firstElementChild as HTMLElement
    expect(shell.style.backgroundColor).toBe('var(--color-background)')
    const resized = vi.fn()
    window.addEventListener('resize', resized)
    act(() => probe.listeners.get(IpcChannel.ResearchClaw_ShowMiniView)!())
    expect(screen.getByTestId('researchclaw')).toBeTruthy()
    expect(probe.sent).toEqual([])
    await frames()
    window.removeEventListener('resize', resized)
    expect([probe.sent, resized.mock.calls.length]).toEqual([[IpcChannel.ResearchClaw_MiniViewReady], 2])
  })

  it('shows ResearchClaw at once when loaded with view=researchclaw', () => {
    window.history.replaceState(null, '', '/?view=researchclaw')
    render(<HomeWindow />)
    expect(screen.getByTestId('researchclaw')).toBeTruthy()
    expect(probe.sent).toEqual([])
  })

  it('is see-through only on macOS with the transparent style in the light theme', () => {
    const background = (view: { container: HTMLElement }) =>
      (view.container.firstElementChild as HTMLElement).style.backgroundColor
    probe.mac = true
    probe.settings = { language: '', windowStyle: 'transparent' }
    const macLight = background(render(<HomeWindow />))
    cleanup()
    probe.theme = 'dark'
    const macDark = background(render(<HomeWindow />))
    cleanup()
    probe.mac = false
    probe.theme = 'light'
    const otherLight = background(render(<HomeWindow />))
    expect([macLight, macDark, otherLight]).toEqual([
      'transparent',
      'var(--color-background)',
      'var(--color-background)'
    ])
    // without a language setting the browser's language is used
    expect(probe.steps[0]).toEqual(['language', 'en-US'])
  })

  it('stops listening when it goes away', () => {
    const view = render(<HomeWindow />)
    view.unmount()
    expect(probe.listeners.has(IpcChannel.ResearchClaw_ShowMiniView)).toBe(false)
  })
})

describe('reading-note window shell', () => {
  it('wraps the note in the store, theme and antd, bridges toasts and asks for a note id', () => {
    render(<ReadingNoteWindowApp />)
    const empty = document.querySelector('.ant-empty')!
    expect(layersAbove(empty)).toEqual(['redux', 'theme', 'antd'])
    expect(empty.querySelector('.ant-empty-description')!.textContent).toBe('readingNote.missingId')
    expect([(window as any).toast, (window as any).modal]).toEqual(['toast-utilities', 'modal-api'])
  })
})
