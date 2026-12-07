import type { MindMapQuestionRecord } from '@renderer/types/mindMap'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  requestFocus: vi.fn(),
  setActiveTopic: vi.fn(),
  showDialogWindow: vi.fn().mockResolvedValue(undefined),
  navigateMainWindow: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('@renderer/services/NavigationService', () => ({ default: { navigate: null } }))
vi.mock('@renderer/services/BackgroundTaskCenter', () => ({
  backgroundTaskCenter: { requestFocus: mocks.requestFocus }
}))
vi.mock('@renderer/services/ResearchClawSharedSession', () => ({ setResearchClawActiveTopicId: mocks.setActiveTopic }))

const NavigationService = (await import('@renderer/services/NavigationService')).default as { navigate: unknown }
const {
  canOpenConversation,
  CLAW_TOPIC_REQUEST_KEY,
  mindMapRoute,
  openConversation,
  openMainWindowRoute,
  readClawTopicRequest
} = await import('../navigation')

const question = (extra: Partial<MindMapQuestionRecord>): MindMapQuestionRecord => ({
  id: 'q1',
  text: 'What is RAG?',
  textKey: 'k',
  createdAt: 5,
  source: 'module',
  status: 'placed',
  ...extra
})

beforeEach(() => {
  vi.clearAllMocks()
  NavigationService.navigate = mocks.navigate
  window.api = {
    ...window.api,
    researchClaw: { showDialogWindow: mocks.showDialogWindow, navigateMainWindow: mocks.navigateMainWindow }
  } as any
  window.localStorage.removeItem(CLAW_TOPIC_REQUEST_KEY)
})

describe('mind map navigation', () => {
  it('builds the notes route of a map node', () => {
    expect(mindMapRoute('daily')).toBe('/notes?mindmap=daily')
    expect(mindMapRoute('daily', 'n 1')).toBe('/notes?mindmap=daily&node=n+1')
  })

  it('navigates in the main window and asks the main process from other windows', () => {
    openMainWindowRoute('/notes')
    expect(mocks.navigate).toHaveBeenCalledWith('/notes')
    NavigationService.navigate = null
    openMainWindowRoute('/notes?mindmap=daily')
    expect(mocks.navigateMainWindow).toHaveBeenCalledWith('/notes?mindmap=daily', { focus: true })
  })

  it('opens a module conversation through its page and the focus request', () => {
    const asked = question({ moduleKey: 'writing', route: '/project/p1/writing', sessionId: 's1', projectId: 'p1' })
    expect(canOpenConversation(asked)).toBe(true)
    expect(openConversation(asked)).toBe(true)
    expect(mocks.navigate).toHaveBeenCalledWith('/project/p1/writing')
    expect(mocks.requestFocus).toHaveBeenCalledWith(
      expect.objectContaining({ module: 'writing', projectId: 'p1', sessionId: 's1' })
    )
  })

  it('opens a Research Claw topic through the stored request and the Claw window', () => {
    expect(openConversation(question({ source: 'claw', sessionId: 'topic-1' }))).toBe(true)
    expect(mocks.setActiveTopic).toHaveBeenCalledWith('topic-1')
    expect(mocks.showDialogWindow).toHaveBeenCalled()
    expect(readClawTopicRequest(window.localStorage.getItem(CLAW_TOPIC_REQUEST_KEY), Date.now())).toBe('topic-1')
  })

  it('cannot open a question without its conversation', () => {
    expect(canOpenConversation(question({ moduleKey: 'writing', route: '/x' }))).toBe(false)
    expect(openConversation(question({ source: 'claw' }))).toBe(false)
  })

  it('ignores stale or malformed topic requests', () => {
    const now = 100_000
    expect(readClawTopicRequest(JSON.stringify({ topicId: 't', at: now - 1000 }), now)).toBe('t')
    expect(readClawTopicRequest(JSON.stringify({ topicId: 't', at: now - 60_000 }), now)).toBeNull()
    expect(readClawTopicRequest('{oops', now)).toBeNull()
    expect(readClawTopicRequest(JSON.stringify({ at: now }), now)).toBeNull()
    expect(readClawTopicRequest(null, now)).toBeNull()
  })
})
