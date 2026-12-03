import { IpcChannel } from '@shared/IpcChannel'
import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const env = vi.hoisted(() => ({
  pathname: '/projects',
  navigate: vi.fn(),
  dispatch: vi.fn(),
  shortcutEnabled: true as boolean | undefined,
  hotkeys: [] as Array<{ keys: string; callback: () => void; options: Record<string, unknown> }>,
  listeners: new Map<string, (...args: any[]) => void>(),
  removed: [] as string[],
  resolveStay: vi.fn(),
  guard: vi.fn(),
  setNavigate: vi.fn(),
  requestFocus: vi.fn()
}))

vi.mock('react-router-dom', () => ({
  useLocation: () => ({ pathname: env.pathname }),
  useNavigate: () => env.navigate
}))
vi.mock('react-hotkeys-hook', () => ({
  useHotkeys: (keys: string, callback: () => void, options: Record<string, unknown>) =>
    env.hotkeys.push({ keys, callback, options })
}))
vi.mock('@renderer/store', () => ({
  useAppDispatch: () => env.dispatch,
  useAppSelector: (select: (state: unknown) => unknown) =>
    select({
      shortcuts: {
        shortcuts: [
          { key: 'other', enabled: false },
          { key: 'show_settings', enabled: env.shortcutEnabled }
        ]
      }
    })
}))
vi.mock('@renderer/store/workspaceContext', () => ({
  setWorkspaceContext: (payload: unknown) => ({ type: 'workspaceContext/set', payload })
}))
vi.mock('@renderer/store/researchClaw', () => ({
  setResearchClawTaskState: (payload: unknown) => ({ type: 'researchClaw/taskState', payload })
}))
vi.mock('@renderer/services/ResearchClawStayContextService', () => ({
  resolveResearchClawStayContext: env.resolveStay
}))
vi.mock('@renderer/utils/navigationGuard', () => ({ navigateWithNavigationGuard: env.guard }))
vi.mock('@renderer/services/NavigationService', () => ({ default: { setNavigate: env.setNavigate } }))
vi.mock('@renderer/services/WritingWorkspaceFocusService', () => ({ default: { requestFocus: env.requestFocus } }))
vi.mock('@renderer/services/ReferenceCitationNavigation', () => ({
  REFERENCE_FOCUS_BLOCK_EVENT: 'focus-block',
  REFERENCE_FOCUS_BLOCK_STORAGE_PREFIX: 'focus:'
}))

import NavigationHandler from '../NavigationHandler'

const RESET = {
  moduleKey: null,
  projectId: null,
  projectLabel: null,
  entityType: null,
  entityId: null,
  entityLabel: null,
  label: null,
  promptContext: null
}

beforeEach(() => {
  env.hotkeys.length = 0
  env.listeners.clear()
  env.removed.length = 0
  ;(window as any).electron = {
    ipcRenderer: {
      on: (channel: string, listener: (...args: any[]) => void) => {
        env.listeners.set(channel, listener)
        return () => env.removed.push(channel)
      }
    }
  }
})

afterEach(() => {
  vi.clearAllMocks()
  window.sessionStorage.clear()
})

const flush = () => act(async () => {})

describe('NavigationHandler', () => {
  it('resets the workspace context for the route, then fills it from the stay context', async () => {
    env.resolveStay.mockResolvedValue({
      route: '/project/p1/writing',
      moduleKey: 'writing',
      projectId: 'p1',
      projectLabel: 'Paper',
      entityType: 'item',
      entityId: 'i1',
      entityLabel: 'Draft',
      label: 'Paper / Draft',
      promptContext: 'ctx',
      extra: 'ignored'
    })
    render(<NavigationHandler />)
    await flush()
    expect(env.resolveStay).toHaveBeenCalledWith('/projects')
    expect(env.dispatch.mock.calls.map((call) => call[0])).toEqual([
      { type: 'workspaceContext/set', payload: { route: '/projects', ...RESET } },
      {
        type: 'researchClaw/taskState',
        payload: { currentStayRoute: '/projects', currentStayLabel: null, currentStayContext: null }
      },
      {
        type: 'workspaceContext/set',
        payload: {
          route: '/project/p1/writing',
          moduleKey: 'writing',
          projectId: 'p1',
          projectLabel: 'Paper',
          entityType: 'item',
          entityId: 'i1',
          entityLabel: 'Draft',
          label: 'Paper / Draft',
          promptContext: 'ctx'
        }
      },
      {
        type: 'researchClaw/taskState',
        payload: {
          boundProjectName: 'Paper',
          currentProjectId: 'p1',
          currentStayRoute: '/project/p1/writing',
          currentStayLabel: 'Paper / Draft',
          currentStayContext: 'ctx'
        }
      }
    ])
  })

  it('falls back to an empty context when the stay context cannot be resolved', async () => {
    env.resolveStay.mockRejectedValue(new Error('no'))
    render(<NavigationHandler />)
    await flush()
    expect(env.dispatch.mock.calls.slice(2).map((call) => call[0])).toEqual([
      { type: 'workspaceContext/set', payload: { route: '/projects', ...RESET } },
      {
        type: 'researchClaw/taskState',
        payload: {
          boundProjectName: null,
          currentProjectId: null,
          currentStayRoute: '/projects',
          currentStayLabel: null,
          currentStayContext: null
        }
      }
    ])
  })

  it('ignores a stay context that arrives after unmounting', async () => {
    let resolve!: (value: unknown) => void
    env.resolveStay.mockReturnValue(new Promise((done) => (resolve = done)))
    const view = render(<NavigationHandler />)
    view.unmount()
    resolve({ route: '/x' })
    await flush()
    expect(env.dispatch).toHaveBeenCalledTimes(2)
  })

  it('hands navigate to NavigationService', async () => {
    env.resolveStay.mockResolvedValue({})
    render(<NavigationHandler />)
    await flush()
    expect(env.setNavigate).toHaveBeenCalledWith(env.navigate)
  })

  it('opens the provider settings with Cmd/Ctrl+comma unless settings are already open', async () => {
    env.resolveStay.mockResolvedValue({})
    env.shortcutEnabled = true
    const view = render(<NavigationHandler />)
    await flush()
    const hotkey = env.hotkeys.at(-1)!
    expect(hotkey.keys).toBe('meta+, ! ctrl+,')
    expect(hotkey.options).toEqual({
      splitKey: '!',
      enableOnContentEditable: true,
      enableOnFormTags: true,
      enabled: true
    })
    hotkey.callback()
    expect(env.guard).toHaveBeenCalledWith(env.navigate, '/settings/provider')
    view.unmount()

    env.guard.mockClear()
    env.pathname = '/settings/general'
    env.shortcutEnabled = false
    render(<NavigationHandler />)
    await flush()
    expect(env.hotkeys.at(-1)!.options.enabled).toBe(false)
    env.hotkeys.at(-1)!.callback()
    expect(env.guard).not.toHaveBeenCalled()
    env.pathname = '/projects'
    env.shortcutEnabled = true
  })

  it('follows navigation requests from the main process and stops listening on unmount', async () => {
    env.resolveStay.mockResolvedValue({})
    const view = render(<NavigationHandler />)
    await flush()
    const fire = (channel: string, payload?: unknown) => env.listeners.get(channel)!({}, payload)

    fire(IpcChannel.Windows_NavigateToAbout)
    expect(env.guard).toHaveBeenCalledWith(env.navigate, '/settings/general')

    fire(IpcChannel.ResearchClaw_MainWindowNavigate, {})
    fire(IpcChannel.ResearchClaw_MainWindowNavigate, { route: '/project/p2/coding' })
    expect(env.navigate.mock.calls).toEqual([['/project/p2/coding']])

    env.navigate.mockClear()
    fire(IpcChannel.Writing_RequestWorkspaceFocus, { projectId: 'p1' })
    expect(env.requestFocus).not.toHaveBeenCalled()
    fire(IpcChannel.Writing_RequestWorkspaceFocus, {
      projectId: 'p1',
      itemId: 'i1',
      lineNumber: 12,
      assistantMode: 'plan',
      unrelated: true
    })
    expect(env.requestFocus).toHaveBeenCalledWith({
      projectId: 'p1',
      itemId: 'i1',
      filePath: undefined,
      pdfPath: undefined,
      showPdfPreview: undefined,
      showCompileLog: undefined,
      assistantInput: undefined,
      assistantInternalSystemPrompt: undefined,
      assistantAutoSend: undefined,
      assistantMode: 'plan',
      lineNumber: 12,
      pdfAnnotationApply: undefined,
      focusMainWindow: undefined
    })
    expect(env.navigate).toHaveBeenLastCalledWith('/project/p1/writing')

    env.navigate.mockClear()
    const focused = vi.fn()
    window.addEventListener('focus-block', focused)
    fire(IpcChannel.ReadingNote_RequestWorkspaceFocus, { projectId: 'p1' })
    fire(IpcChannel.ReadingNote_RequestWorkspaceFocus, { projectId: 'p1', referenceId: 'r1' })
    expect(focused).not.toHaveBeenCalled()
    fire(IpcChannel.ReadingNote_RequestWorkspaceFocus, { projectId: 'p1', referenceId: 'r2', blockId: 'b9' })
    expect(window.sessionStorage.getItem('focus:r2')).toBe('b9')
    expect(focused).toHaveBeenCalledTimes(1)
    expect(env.navigate.mock.calls).toEqual([['/project/p1/references/view/r1'], ['/project/p1/references/view/r2']])
    window.removeEventListener('focus-block', focused)

    view.unmount()
    expect(env.removed.sort()).toEqual(
      [
        IpcChannel.Windows_NavigateToAbout,
        IpcChannel.ResearchClaw_MainWindowNavigate,
        IpcChannel.Writing_RequestWorkspaceFocus,
        IpcChannel.ReadingNote_RequestWorkspaceFocus
      ].sort()
    )
  })
})
