import { beforeEach, describe, expect, it, vi } from 'vitest'

import { questionTextKey } from '../questionFilter'

const mocks = vi.hoisted(() => ({
  settings: { recordQuestions: true, autoPlace: true, autoRestructure: false },
  addQuestion: vi.fn(),
  updateQuestion: vi.fn(),
  fileQuestion: vi.fn(),
  ids: 0
}))

vi.mock('@renderer/databases', () => ({
  db: {
    projects: { get: async (id: string) => (id === 'p1' ? { id, name: 'Thesis' } : undefined) },
    reading_notes: { get: async (id: string) => (id === 'n-thesis' ? { id, projectId: 'p1' } : { id }) }
  }
}))
vi.mock('@renderer/i18n', () => ({ default: { t: (key: string) => `prompt:${key}` } }))
vi.mock('../store', () => ({
  addQuestion: mocks.addQuestion,
  updateQuestion: mocks.updateQuestion,
  readMindMapSettings: async () => mocks.settings,
  newMindMapId: () => `q${++mocks.ids}`
}))
vi.mock('../filer', () => ({ fileQuestion: mocks.fileQuestion }))

const { moduleChatRoute, recordModuleChatQuestion, recordResearchClawQuestion, recordTypedQuestion } = await import(
  '../recorder'
)

const settled = () => new Promise((resolve) => setTimeout(resolve, 0))
/** The recorded row of a question (rows are written in whatever order their lookups finish). */
const rowOf = (text: string) => mocks.addQuestion.mock.calls.map((call) => call[0]).find((row) => row.text === text)

beforeEach(() => {
  mocks.settings = { recordQuestions: true, autoPlace: true, autoRestructure: false }
  mocks.addQuestion.mockReset().mockResolvedValue(undefined)
  mocks.updateQuestion.mockReset().mockResolvedValue(undefined)
  mocks.fileQuestion.mockReset().mockResolvedValue('placed')
})

describe('recording typed questions', () => {
  it('records a typed question with where it was asked and files it at once', async () => {
    recordTypedQuestion({
      text: '  How do I report effect sizes? ',
      source: 'module',
      moduleKey: 'writing',
      projectId: 'p1',
      sessionId: 's1',
      route: '/project/p1/writing'
    })
    await settled()
    expect(mocks.addQuestion).toHaveBeenCalledWith(
      expect.objectContaining({
        text: 'How do I report effect sizes?',
        source: 'module',
        moduleKey: 'writing',
        projectId: 'p1',
        projectName: 'Thesis',
        sessionId: 's1',
        route: '/project/p1/writing',
        status: 'pending'
      })
    )
    const id = mocks.addQuestion.mock.calls[0][0].id
    expect(mocks.fileQuestion).toHaveBeenCalledWith(id)
  })

  it('records but does not file when auto-filing is off, and records nothing when paused', async () => {
    mocks.settings.autoPlace = false
    recordTypedQuestion({ text: 'What is a mixed model?', source: 'notes' })
    await settled()
    expect(mocks.addQuestion).toHaveBeenCalledTimes(1)
    expect(mocks.fileQuestion).not.toHaveBeenCalled()

    mocks.settings.recordQuestions = false
    recordTypedQuestion({ text: 'What is a random effect?', source: 'notes' })
    await settled()
    expect(mocks.addQuestion).toHaveBeenCalledTimes(1)
  })

  it('skips trivial replies, canned prompts and a double send of the same text', async () => {
    recordTypedQuestion({ text: '好的！', source: 'module' })
    recordTypedQuestion({ text: 'Summarise this note', source: 'module', cannedPrompts: ['Summarise this note'] })
    recordTypedQuestion({ text: 'Explain the Kalman filter', source: 'claw', sessionId: 'double' })
    recordTypedQuestion({ text: 'Explain the Kalman filter', source: 'claw', sessionId: 'double' })
    await settled()
    expect(mocks.addQuestion).toHaveBeenCalledTimes(1)
  })

  it('keys the question by the message as sent, and adds the conversation id once known', async () => {
    const recorded = recordTypedQuestion({
      text: 'Is this figure readable?',
      sentText: '[附件: /tmp/figure.png]\n\nIs this figure readable?',
      source: 'module'
    })
    recorded.settle('session-9')
    await settled()
    await settled()
    const row = mocks.addQuestion.mock.calls[0][0]
    expect(row.text).toBe('Is this figure readable?')
    expect(row.textKey).toBe(questionTextKey('[附件: /tmp/figure.png]\n\nIs this figure readable?'))
    expect(mocks.updateQuestion).toHaveBeenCalledWith(row.id, { sessionId: 'session-9' })
  })

  it('never throws into the send path', async () => {
    mocks.addQuestion.mockRejectedValue(new Error('disk full'))
    expect(() => recordTypedQuestion({ text: 'Why does Dexie fail here?', source: 'module' }).settle('x')).not.toThrow()
    await settled()
    expect(mocks.updateQuestion).not.toHaveBeenCalled()
  })
})

describe('where a question can be shown again', () => {
  it('maps notes scopes to notes routes and keeps module routes', () => {
    expect(moduleChatRoute('/project/p1/writing', 'default')).toBe('/project/p1/writing')
    expect(moduleChatRoute('/notes', 'notes:note:n 1')).toBe('/notes?note=n%201')
    expect(moduleChatRoute('/notes', 'notes:mindmap:daily')).toBe('/notes?mindmap=daily')
    expect(moduleChatRoute('/notes', 'notes:reference-overview:r1')).toBe('/notes')
  })

  it('tells notes questions from module ones and passes the Claw topic', async () => {
    window.location.hash = '#/notes'
    recordModuleChatQuestion({
      text: 'What did I learn about RAG?',
      moduleType: 'references',
      sessionScopeKey: 'notes:note:n1'
    })
    recordResearchClawQuestion({ text: 'Find papers on LoRA merging', topicId: 'topic-1', projectName: 'Thesis' })
    await settled()
    expect(rowOf('What did I learn about RAG?')).toMatchObject({ source: 'notes', route: '/notes?note=n1' })
    expect(rowOf('Find papers on LoRA merging')).toMatchObject({
      source: 'claw',
      sessionId: 'topic-1',
      projectName: 'Thesis'
    })
  })

  it('gives a notes question the project of its note only, not the project the panel works in', async () => {
    const ask = (text: string, sessionScopeKey: string) =>
      recordModuleChatQuestion({ text, moduleType: 'references', projectId: 'p1', sessionScopeKey })
    ask('What is a mixed effects model?', 'notes:mindmap:daily')
    ask('Which baseline fits this note?', 'notes:note:n-global')
    ask('How do I cite this paper here?', 'notes:note:n-thesis')
    ask('How should I structure the methods?', 'default')
    await settled()
    expect(rowOf('What is a mixed effects model?').projectId).toBeUndefined()
    expect(rowOf('Which baseline fits this note?').projectId).toBeUndefined()
    expect(rowOf('How do I cite this paper here?')).toMatchObject({
      source: 'notes',
      projectId: 'p1',
      projectName: 'Thesis'
    })
    expect(rowOf('How should I structure the methods?')).toMatchObject({
      source: 'module',
      projectId: 'p1',
      projectName: 'Thesis'
    })
  })
})
