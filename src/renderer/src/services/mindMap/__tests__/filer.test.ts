/**
 * Filing and restructuring against an in-memory store: the model is a mock that returns scripted
 * answers, so no network or model is involved.
 */
import type { MindMapNodeRecord, MindMapQuestionRecord, MindMapRecord } from '@renderer/types/mindMap'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  nodes: new Map<string, any>(),
  questions: new Map<string, any>(),
  maps: new Map<string, any>(),
  kinds: [] as Array<string | null>,
  settings: { recordQuestions: true, autoPlace: true, autoRestructure: false },
  ids: 0
}))

vi.mock('@renderer/databases', () => ({
  db: {
    mind_map_questions: {
      get: async (id: string) => state.questions.get(id),
      bulkGet: async (ids: string[]) => ids.map((id) => state.questions.get(id)),
      update: async (id: string, patch: object) => {
        const row = state.questions.get(id)
        if (row) state.questions.set(id, { ...row, ...patch })
      }
    },
    mind_maps: { get: async (id: string) => state.maps.get(id) }
  }
}))

vi.mock('../quickModel', () => ({ completeWithQuickModel: vi.fn() }))

vi.mock('../store', () => {
  const rowsOf = (mapId: string) => [...state.nodes.values()].filter((row) => row.mapId === mapId)
  return {
    newMindMapId: () => `id${++state.ids}`,
    ensureDailyMap: async () => state.maps.get('daily'),
    loadNodes: async (mapId: string) => rowsOf(mapId),
    getQuestion: async (id: string) => state.questions.get(id),
    pendingQuestions: async () =>
      [...state.questions.values()].filter((row) => row.status === 'pending').sort((l, r) => l.createdAt - r.createdAt),
    readMindMapSettings: async () => state.settings,
    changeMindMap: async (request: any) => {
      const planned = await request.plan(rowsOf(request.mapId), 777)
      if (!planned) return null
      for (const id of planned.change.remove) state.nodes.delete(id)
      for (const row of planned.change.put) state.nodes.set(row.id, row)
      for (const row of planned.questions ?? []) state.questions.set(row.id, row)
      if (planned.mapPatch) state.maps.set(request.mapId, { ...state.maps.get(request.mapId), ...planned.mapPatch })
      if (planned.change.put.length || planned.change.remove.length) state.kinds.push(request.kind)
      return planned.result
    }
  }
})

const { fileQuestion, filePendingQuestions, batchCallCount, questionOrigin } = await import('../filer')
const { restructureDailyMap, restructureDue } = await import('../restructure')

const topic = (id: string, parentId: string, title: string, extra: Partial<MindMapNodeRecord> = {}) =>
  ({
    id,
    mapId: 'daily',
    parentId,
    order: 0,
    title,
    kind: 'topic',
    createdAt: 1,
    updatedAt: 1,
    ...extra
  }) as MindMapNodeRecord

const ask = (id: string, text: string, extra: Partial<MindMapQuestionRecord> = {}) =>
  state.questions.set(id, { id, text, textKey: id, createdAt: 10, source: 'module', status: 'pending', ...extra })

beforeEach(() => {
  state.nodes.clear()
  state.questions.clear()
  state.kinds.length = 0
  state.ids = 0
  state.settings = { recordQuestions: true, autoPlace: true, autoRestructure: false }
  const daily: MindMapRecord = {
    id: 'daily',
    kind: 'daily',
    title: '',
    createdAt: 1,
    updatedAt: 1,
    filedSinceRestructure: 0
  }
  state.maps.set('daily', daily)
  // t1 写作 / t2 引言
  for (const row of [topic('w', '', '写作'), topic('i', 'w', '引言')]) state.nodes.set(row.id, row)
})

describe('filing one question', () => {
  it('files it where the model says and counts it towards the next restructure', async () => {
    ask('q', '引言第一句怎么写')
    const complete = vi.fn().mockResolvedValue('{"action":"place","topic":"t2","title":"引言第一句怎么写"}')
    expect(await fileQuestion('q', { complete })).toBe('placed')
    const question = state.questions.get('q')
    expect(question).toMatchObject({ status: 'placed', mapId: 'daily', filedAt: 777 })
    expect(state.nodes.get(question.nodeId)).toMatchObject({ parentId: 'i', kind: 'question', questionId: 'q' })
    expect(state.maps.get('daily').filedSinceRestructure).toBe(1)
    expect(state.kinds).toEqual(['place'])
    expect(complete.mock.calls[0][0].userPrompt).toContain('t2 引言')
    expect(complete.mock.calls[0][0].userPrompt).toContain('引言第一句怎么写')
  })

  it('asks once more after an unusable answer', async () => {
    ask('q', '摘要写什么')
    const complete = vi
      .fn()
      .mockResolvedValueOnce('I would put it under writing.')
      .mockResolvedValueOnce('{"action":"new_topic","parent":"t1","topic_title":"摘要","title":"摘要写什么"}')
    expect(await fileQuestion('q', { complete })).toBe('placed')
    expect(complete).toHaveBeenCalledTimes(2)
    expect(complete.mock.calls[1][0].userPrompt).toContain('not a JSON object')
    const leafRow = state.nodes.get(state.questions.get('q').nodeId)
    expect(state.nodes.get(leafRow.parentId)).toMatchObject({ title: '摘要', parentId: 'w', collapsed: true })
  })

  it('leaves the question pending after two bad answers, or at once when the model fails', async () => {
    ask('q', '摘要写什么')
    const invented = vi.fn().mockResolvedValue('{"action":"place","topic":"t42","title":"摘要"}')
    expect(await fileQuestion('q', { complete: invented })).toBe('pending')
    expect(invented).toHaveBeenCalledTimes(2)
    expect(state.questions.get('q')).toMatchObject({ status: 'pending', attempts: 1 })

    const offline = vi.fn().mockResolvedValue(null)
    expect(await fileQuestion('q', { complete: offline })).toBe('pending')
    expect(offline).toHaveBeenCalledTimes(1)
    expect(state.questions.get('q').attempts).toBe(2)
    expect(state.kinds).toEqual([])
  })

  it('marks a question the model skips and does not file a question twice', async () => {
    ask('q', '你好，在吗，测试一下')
    expect(await fileQuestion('q', { complete: vi.fn().mockResolvedValue('{"action":"skip"}') })).toBe('skipped')
    expect(state.questions.get('q').status).toBe('skipped')
    const complete = vi.fn()
    expect(await fileQuestion('q', { complete })).toBe('skipped')
    expect(await fileQuestion('missing', { complete })).toBe('gone')
    expect(complete).not.toHaveBeenCalled()
  })

  it('runs the opt-in restructure once it is due', async () => {
    state.settings.autoRestructure = true
    state.maps.set('daily', { ...state.maps.get('daily'), filedSinceRestructure: 29 })
    ask('q', '引言多长合适')
    const complete = vi
      .fn()
      .mockResolvedValueOnce('{"action":"place","topic":"t2","title":"引言多长合适"}')
      .mockResolvedValueOnce('{"ops":[{"op":"rename","node":"t2","title":"引言写法"}]}')
    await fileQuestion('q', { complete })
    await vi.waitFor(() => expect(state.nodes.get('i').title).toBe('引言写法'))
    expect(state.maps.get('daily')).toMatchObject({ filedSinceRestructure: 0, lastRestructureAt: 777 })
    expect(state.kinds).toEqual(['place', 'restructure'])
  })
})

describe('filing in batches', () => {
  it('files what the model placed, marks skips and keeps the rest pending', async () => {
    ask('a', '引言第一句', { createdAt: 1 })
    ask('b', '谢谢你的帮助呀', { createdAt: 2 })
    ask('c', '统计检验', { createdAt: 3 })
    const complete = vi.fn().mockResolvedValue(
      JSON.stringify({
        results: [
          { q: 'q1', action: 'place', topic: 't2', title: '引言第一句' },
          { q: 'q2', action: 'skip' },
          { q: 'q3', action: 'place', topic: 't99', title: '统计检验' }
        ]
      })
    )
    const progress = vi.fn()
    const result = await filePendingQuestions({ kind: 'import', onProgress: progress }, { complete })
    expect(result).toEqual({ done: 3, total: 3, placed: 1, skipped: 1 })
    expect(state.questions.get('a').status).toBe('placed')
    expect(state.questions.get('b').status).toBe('skipped')
    expect(state.questions.get('c')).toMatchObject({ status: 'pending', attempts: 1 })
    expect(state.kinds).toEqual(['import'])
    expect(progress).toHaveBeenLastCalledWith({ done: 3, total: 3, placed: 1, skipped: 1 })
  })

  it('stops between batches when cancelled', async () => {
    for (let at = 0; at < 5; at += 1) ask(`q${at}`, `问题 ${at} 怎么办`, { createdAt: at })
    const controller = new AbortController()
    const complete = vi.fn().mockImplementation(async () => {
      controller.abort()
      return '{"results":[]}'
    })
    const result = await filePendingQuestions({ batchSize: 2, signal: controller.signal }, { complete })
    expect(complete).toHaveBeenCalledTimes(1)
    expect(result.done).toBe(2)
    expect(batchCallCount(45)).toBe(3)
  })

  it('describes where a question was asked', () => {
    const question = { source: 'module', moduleKey: 'writing', projectName: 'Thesis' } as MindMapQuestionRecord
    expect(questionOrigin(question)).toBe('writing, project “Thesis”')
    expect(questionOrigin({ ...question, source: 'claw', projectName: undefined })).toBe('Research Claw')
  })
})

describe('restructuring', () => {
  it('is due after 30 filed questions, or after a week with at least one', () => {
    const day = 24 * 60 * 60 * 1000
    expect(restructureDue({ createdAt: 0, filedSinceRestructure: 30 }, 1)).toBe(true)
    expect(restructureDue({ createdAt: 0, filedSinceRestructure: 1, lastRestructureAt: 0 }, 7 * day)).toBe(true)
    expect(restructureDue({ createdAt: 0, filedSinceRestructure: 0, lastRestructureAt: 0 }, 30 * day)).toBe(false)
    expect(restructureDue({ createdAt: 0, filedSinceRestructure: 5, lastRestructureAt: 0 }, 6 * day)).toBe(false)
  })

  it('applies the operations as one change and never touches locked nodes', async () => {
    state.nodes.set('m', topic('m', '', '我的主题', { locked: true, order: 1 }))
    const complete = vi.fn().mockResolvedValue(
      JSON.stringify({
        ops: [
          { op: 'rename', node: 't3', title: '改掉' },
          { op: 'new_root', ref: 'n1', title: '方法' },
          { op: 'move', node: 't2', parent: 'n1' }
        ]
      })
    )
    const outcome = await restructureDailyMap({}, { complete })
    expect(outcome).toEqual({ ok: true, summary: { applied: { new_root: 1, move: 1 }, rejected: 1, pruned: 1 } })
    expect(state.nodes.get('m').title).toBe('我的主题')
    expect(state.nodes.has('w')).toBe(false)
    expect(state.kinds).toEqual(['restructure'])
  })

  it('reports an empty map, a failed call and unusable answers', async () => {
    expect(await restructureDailyMap({}, { complete: vi.fn().mockResolvedValue(null) })).toEqual({
      ok: false,
      reason: 'no-answer'
    })
    const nonsense = vi.fn().mockResolvedValue('{"operations":[]}')
    expect(await restructureDailyMap({}, { complete: nonsense })).toEqual({ ok: false, reason: 'bad-answer' })
    expect(nonsense).toHaveBeenCalledTimes(2)
    state.nodes.clear()
    expect(await restructureDailyMap({}, { complete: nonsense })).toEqual({ ok: false, reason: 'empty' })
  })
})
