import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  projects: [] as Array<{ id: string; dataPath: string }>,
  items: [] as Array<{ id: string; projectId: string; filePath?: string }>,
  tabs: [{ id: 'home', path: '/projects' }] as Array<{ id: string; path: string }>,
  openSessions: new Set<string>()
}))

vi.mock('@renderer/config/constant', () => ({ isWin: true }))
vi.mock('@renderer/databases', () => ({
  db: {
    projects: { toArray: async () => state.projects },
    writing_items: {
      where: () => ({
        equals: (projectId: string) => ({
          toArray: async () => state.items.filter((item) => item.projectId === projectId)
        })
      })
    }
  }
}))
vi.mock('@renderer/store', () => ({
  default: { getState: () => ({ tabs: { tabs: state.tabs } }) }
}))
vi.mock('@renderer/pages/project/writing/writingDocxSessionStore', () => ({
  getDocxEditorSession: (filePath: string) => (state.openSessions.has(filePath.toLowerCase()) ? {} : null)
}))
vi.mock('@renderer/services/WritingWorkspaceFocusService', () => ({
  default: { requestFocus: vi.fn() }
}))

import WritingWorkspaceFocusService from '@renderer/services/WritingWorkspaceFocusService'

import { openDocxFilesFromSystem } from '../DocxOpenRequestService'
import { buildQuickDocxRoute } from '../quickDocxRoute'

const requestFocus = vi.mocked(WritingWorkspaceFocusService.requestFocus)

beforeEach(() => {
  state.projects = [{ id: 'p1', dataPath: 'D:\\EasyIdeaProjects\\论文' }]
  state.items = [{ id: 'main', projectId: 'p1', filePath: 'D:/EasyIdeaProjects/论文/papers/main' }]
  state.tabs = [{ id: 'home', path: '/projects' }]
  state.openSessions.clear()
  requestFocus.mockClear()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('openDocxFilesFromSystem', () => {
  it('opens a file outside every project in a quick-open tab', async () => {
    const navigate = vi.fn()
    const outside = 'C:\\Users\\张三\\Desktop\\周报 11月.docx'
    await openDocxFilesFromSystem([outside], () => navigate)
    expect(navigate).toHaveBeenCalledWith(buildQuickDocxRoute(outside), undefined)
    expect(requestFocus).not.toHaveBeenCalled()
  })

  it('opens a file inside a project in its writing page without switching away from open tabs', async () => {
    const navigate = vi.fn()
    const inside = 'D:\\EasyIdeaProjects\\论文\\papers\\main\\论文.docx'
    state.openSessions.add(inside.toLowerCase())
    await openDocxFilesFromSystem([inside], () => navigate)
    expect(requestFocus).toHaveBeenCalledWith({
      projectId: 'p1',
      itemId: 'main',
      filePath: inside,
      preferCurrentItem: true,
      focusMainWindow: true
    })
    expect(navigate).toHaveBeenCalledWith('/project/p1/writing', undefined)
  })

  it('uses no writing item for a project file outside every writing folder', async () => {
    const navigate = vi.fn()
    const loose = 'D:\\EasyIdeaProjects\\论文\\references\\notes.docx'
    state.openSessions.add(loose.toLowerCase())
    await openDocxFilesFromSystem([loose], () => navigate)
    expect(requestFocus).toHaveBeenCalledWith(expect.objectContaining({ itemId: '', filePath: loose }))
  })

  it('handles files one at a time: a second file for a project waits until the first has an editor', async () => {
    vi.useFakeTimers()
    const navigate = vi.fn()
    const first = 'D:\\EasyIdeaProjects\\论文\\papers\\main\\a.docx'
    const second = 'D:\\EasyIdeaProjects\\论文\\papers\\main\\b.docx'

    const done = openDocxFilesFromSystem([first, second], () => navigate)
    await vi.advanceTimersByTimeAsync(0)
    expect(requestFocus).toHaveBeenCalledTimes(1)
    expect(requestFocus.mock.calls[0][0].filePath).toBe(first)

    await vi.advanceTimersByTimeAsync(600)
    expect(requestFocus).toHaveBeenCalledTimes(1)

    state.openSessions.add(first.toLowerCase())
    state.openSessions.add(second.toLowerCase())
    await vi.advanceTimersByTimeAsync(200)
    expect(requestFocus).toHaveBeenCalledTimes(2)
    expect(requestFocus.mock.calls[1][0].filePath).toBe(second)
    await done
  })

  it('gives up waiting after a while so one slow document never blocks the next', async () => {
    vi.useFakeTimers()
    const navigate = vi.fn()
    const first = 'D:\\EasyIdeaProjects\\论文\\papers\\main\\slow.docx'
    const outside = 'C:\\tmp\\x.docx'

    const done = openDocxFilesFromSystem([first, outside], () => navigate)
    await vi.advanceTimersByTimeAsync(9000)
    await done
    expect(navigate).toHaveBeenLastCalledWith(buildQuickDocxRoute(outside), undefined)
  })

  it('drops requests while navigation is unavailable instead of throwing', async () => {
    await expect(openDocxFilesFromSystem(['C:\\tmp\\y.docx'], () => null)).resolves.toBeUndefined()
  })
})
