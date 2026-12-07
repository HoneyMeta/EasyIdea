import { describe, expect, it, vi } from 'vitest'

const stored = vi.hoisted(() => ({ questions: [] as Array<{ sessionId?: string; text: string }> }))

vi.mock('@renderer/databases', () => ({
  db: {
    mind_map_questions: {
      where: () => ({
        anyOf: (ids: string[]) => ({
          toArray: async () => stored.questions.filter((question) => ids.includes(question.sessionId ?? ''))
        })
      })
    }
  }
}))
vi.mock('@renderer/i18n', () => ({
  default: {
    getFixedT: (language: string) => (key: string) => (key.startsWith('mindMap.') ? `${language}:${key}` : key)
  }
}))
vi.mock('@renderer/pages/project/shared/moduleChatSessionIdentity', () => ({ parseModuleChatSessionTitle: vi.fn() }))
vi.mock('@renderer/services/OpenCodeConversationBridge', () => ({ openCodeConversationBridge: {} }))
vi.mock('@renderer/services/OpenCodeMessageProjectionService', () => ({ projectOpenCodeSessionMessages: vi.fn() }))
vi.mock('@renderer/services/OpenCodeSurfaceSessionService', () => ({ openCodeSurfaceSessionService: {} }))
vi.mock('@renderer/services/ResearchClawSharedSession', () => ({ listResearchClawTopics: vi.fn() }))
vi.mock('../filer', () => ({ filePendingQuestions: vi.fn() }))

const { cannedPromptsForHistory, moduleSessionRoute, typedPartOf, unrecordedQuestions } = await import('../history')

describe('importing past questions', () => {
  it('keeps only the typed part of a stored message', () => {
    expect(typedPartOf('[图片: a.png]\n[附件: /x/y.pdf]\n\nWhat does figure 2 show?')).toBe('What does figure 2 show?')
    expect(typedPartOf('[附件: /x/y.pdf]')).toBe('')
  })

  it('finds the page of a module conversation', () => {
    expect(moduleSessionRoute('p1', 'writing', 'default')).toBe('/project/p1/writing')
    expect(moduleSessionRoute('p1', 'references', 'reader:r1')).toBeUndefined()
    expect(moduleSessionRoute('p1', 'references', 'notes:mindmap:daily')).toBe('/notes?mindmap=daily')
  })

  it('knows the one-click prompts in both languages', () => {
    const prompts = cannedPromptsForHistory(['module prompt'])
    expect(prompts).toEqual(
      expect.arrayContaining(['module prompt', 'zh-CN:mindMap.quick.gapsPrompt', 'en-US:mindMap.quick.gapsPrompt'])
    )
  })

  it('leaves out questions already recorded in the same conversation, and repeats', async () => {
    stored.questions = [{ sessionId: 's1', text: 'What is RAG?' }]
    const asked = (sessionId: string, text: string) => ({ sessionId, text, createdAt: 1, source: 'module' as const })
    const fresh = await unrecordedQuestions([
      asked('s1', 'What is RAG?'),
      asked('s2', 'What is RAG?'),
      asked('s2', 'What  is RAG?'),
      asked('s1', 'What is LoRA?')
    ])
    expect(fresh.map((question) => `${question.sessionId}|${question.text}`)).toEqual([
      's2|What is RAG?',
      's1|What is LoRA?'
    ])
  })
})
