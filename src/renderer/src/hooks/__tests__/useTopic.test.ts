import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const env = vi.hoisted(() => {
  const state = {
    assistants: { assistants: [] as any[] },
    runtime: { chat: { renamingTopics: [] as string[], newlyRenamedTopics: [] as string[] } }
  }
  const rows = new Map<string, any>()
  return {
    state,
    rows,
    naming: true,
    summary: vi.fn(),
    dispatched: [] as any[],
    db: {
      topics: {
        get: vi.fn(async (id: string) => (rows.has(id) ? structuredClone(rows.get(id)) : undefined)),
        delete: vi.fn(async (id: string) => rows.delete(id)),
        update: vi.fn(async (id: string, value: any) => rows.set(id, value)),
        toArray: vi.fn(async () => [...rows.values()])
      },
      message_blocks: { bulkDelete: vi.fn(async () => {}) }
    },
    deleteMessageFiles: vi.fn(async () => {}),
    toastError: vi.fn()
  }
})

vi.mock('@renderer/databases', () => ({ default: env.db }))
vi.mock('@renderer/i18n', () => ({
  default: { t: (key: string) => (key === 'chat.default.topic.name' ? 'New Topic' : key) }
}))
vi.mock('@renderer/services/ApiService', () => ({ fetchMessagesSummary: env.summary }))
vi.mock('@renderer/services/MessagesService', () => ({ deleteMessageFiles: env.deleteMessageFiles }))
vi.mock('@renderer/store/thunk/messageThunk', () => ({
  loadTopicMessagesThunk: (id: string) => ({ type: 'thunk/load', payload: id })
}))
vi.mock('@renderer/store', () => ({
  default: {
    getState: () => env.state,
    dispatch: (action: any) => {
      env.dispatched.push(action)
      if (action.type === 'runtime/setRenamingTopics') env.state.runtime.chat.renamingTopics = action.payload
      if (action.type === 'runtime/setNewlyRenamedTopics') env.state.runtime.chat.newlyRenamedTopics = action.payload
      return action
    }
  }
}))
vi.mock('../useSettings', () => ({
  getStoreSetting: (key: string) => (key === 'enableTopicNaming' ? env.naming : undefined)
}))
vi.mock('@renderer/utils/messageUtils/find', () => ({
  findMainTextBlocks: (message: any) => message.textBlocks ?? []
}))

import { autoRenameTopic, getTopicById, TopicManager } from '../useTopic'

const assistant = { id: 'a1' } as any
const message = (id: string, texts: string[] = [], blocks: string[] = []) => ({
  id,
  blocks,
  textBlocks: texts.map((content) => ({ content }))
})

function seed(topic: Record<string, unknown>, messages: any[]) {
  env.state.assistants.assistants = [
    { id: 'a1', topics: [topic] },
    { id: 'a2', topics: [{ id: 'other', name: 'x' }] }
  ]
  env.rows.set(topic.id as string, { id: topic.id, messages })
}

const renames = () => env.dispatched.filter((action) => action.type === 'assistants/updateTopic').map((a) => a.payload)

beforeEach(() => {
  vi.useFakeTimers()
  env.rows.clear()
  env.dispatched.length = 0
  env.state.runtime.chat.renamingTopics = []
  env.state.runtime.chat.newlyRenamedTopics = []
  env.naming = true
  env.summary.mockReset()
  env.deleteMessageFiles.mockClear()
  env.db.message_blocks.bulkDelete.mockClear()
  window.toast = { error: env.toastError } as any
  env.toastError.mockReset()
})
afterEach(() => vi.useRealTimers())

describe('getTopicById', () => {
  it('joins the stored topic with its messages after loading them into the store', async () => {
    seed({ id: 't1', name: 'Topic' }, [message('m1')])
    const topic = await getTopicById('t1')
    expect(topic).toMatchObject({ id: 't1', name: 'Topic', messages: [{ id: 'm1' }] })
    expect(env.dispatched[0]).toEqual({ type: 'thunk/load', payload: 't1' })
  })

  it('has no messages for a topic without a database row', async () => {
    env.state.assistants.assistants = [{ id: 'a1', topics: [{ id: 't9', name: 'Ghost' }] }]
    expect(await getTopicById('t9')).toEqual({ id: 't9', name: 'Ghost', messages: [] })
    expect(env.dispatched).toEqual([])
  })
})

describe('autoRenameTopic', () => {
  it('names the topic after the summary when naming is on and the name is still the default', async () => {
    seed({ id: 't1', name: 'New Topic' }, [message('m1', ['hi']), message('m2', ['hello'])])
    env.summary.mockResolvedValue('Greetings')
    await autoRenameTopic(assistant, 't1')
    expect(env.summary).toHaveBeenCalledWith({ messages: expect.any(Array), assistant })
    expect(renames()).toEqual([{ assistantId: 'a1', topic: expect.objectContaining({ id: 't1', name: 'Greetings' }) }])
    expect(env.state.runtime.chat.renamingTopics).toEqual([])
    expect(env.state.runtime.chat.newlyRenamedTopics).toEqual(['t1'])
    vi.advanceTimersByTime(700)
    expect(env.state.runtime.chat.newlyRenamedTopics).toEqual([])
  })

  it('marks the topic as renaming while the summary runs', async () => {
    seed({ id: 't1', name: 'New Topic' }, [message('m1'), message('m2')])
    let seen: string[] = []
    env.summary.mockImplementation(async () => {
      seen = [...env.state.runtime.chat.renamingTopics]
      return 'X'
    })
    await autoRenameTopic(assistant, 't1')
    expect(seen).toEqual(['t1'])
  })

  it('leaves renamed, manually named, short or empty topics alone', async () => {
    seed({ id: 't1', name: 'My name' }, [message('m1'), message('m2')])
    await autoRenameTopic(assistant, 't1')
    seed({ id: 't1', name: 'New Topic' }, [message('m1')])
    await autoRenameTopic(assistant, 't1')
    seed({ id: 't1', name: 'New Topic', isNameManuallyEdited: true }, [message('m1'), message('m2')])
    await autoRenameTopic(assistant, 't1')
    seed({ id: 't1', name: 'New Topic' }, [])
    await autoRenameTopic(assistant, 't1')
    expect(env.summary).not.toHaveBeenCalled()
    expect(renames()).toEqual([])
  })

  it('reports an empty summary and a failed one', async () => {
    seed({ id: 't1', name: 'New Topic' }, [message('m1'), message('m2')])
    env.summary.mockResolvedValue('')
    await autoRenameTopic(assistant, 't1')
    expect(env.toastError).toHaveBeenLastCalledWith('message.error.fetchTopicName')
    env.summary.mockRejectedValue(new Error('x'.repeat(300)))
    await autoRenameTopic(assistant, 't1')
    const text = env.toastError.mock.calls[1][0] as string
    expect(text.startsWith('message.error.fetchTopicName: ')).toBe(true)
    expect(text.length).toBeLessThan(140)
    expect(renames()).toEqual([])
    expect(env.state.runtime.chat.renamingTopics).toEqual([])
  })

  it('uses the first message text, cut to 50 characters, when naming is off', async () => {
    env.naming = false
    seed({ id: 't1', name: 'Anything' }, [message('m1', ['a'.repeat(30), 'b'.repeat(30)]), message('m2', ['other'])])
    await autoRenameTopic(assistant, 't1')
    expect(renames()[0].topic.name).toBe(`${'a'.repeat(30)}\n\n${'b'.repeat(18)}`)
    env.dispatched.length = 0
    seed({ id: 't1', name: 'Anything' }, [message('m1', [])])
    await autoRenameTopic(assistant, 't1')
    expect(renames()).toEqual([])
  })

  it('runs one rename per topic at a time', async () => {
    seed({ id: 't1', name: 'New Topic' }, [message('m1'), message('m2')])
    let release: (name: string) => void = () => {}
    env.summary.mockImplementation(() => new Promise((resolve) => (release = resolve)))
    const first = autoRenameTopic(assistant, 't1')
    await vi.waitFor(() => expect(env.summary).toHaveBeenCalledTimes(1))
    await autoRenameTopic(assistant, 't1')
    release('Done')
    await first
    expect(env.summary).toHaveBeenCalledTimes(1)
    env.summary.mockResolvedValue('Again')
    await autoRenameTopic(assistant, 't1')
    expect(env.summary).toHaveBeenCalledTimes(2)
  })
})

describe('TopicManager.removeTopic', () => {
  it('deletes the attached files and blocks, then the topic row', async () => {
    env.rows.set('t1', { id: 't1', messages: [message('m1', [], ['b1', 'b2']), message('m2', [], ['b3'])] })
    await TopicManager.removeTopic('t1')
    expect(env.deleteMessageFiles.mock.calls.map((call: any[]) => call[0].id)).toEqual(['m1', 'm2'])
    expect(env.db.message_blocks.bulkDelete).toHaveBeenCalledWith(['b1', 'b2', 'b3'])
    expect(env.db.topics.update).toHaveBeenCalledWith('t1', expect.objectContaining({ messages: [] }))
    expect(env.rows.has('t1')).toBe(false)
  })

  it('only deletes the row of a topic without messages or blocks', async () => {
    env.rows.set('t2', { id: 't2', messages: [message('m1')] })
    await TopicManager.removeTopic('t2')
    expect(env.db.message_blocks.bulkDelete).not.toHaveBeenCalled()
    expect(env.rows.has('t2')).toBe(false)
    await expect(TopicManager.removeTopic('missing')).resolves.toBeUndefined()
  })
})
