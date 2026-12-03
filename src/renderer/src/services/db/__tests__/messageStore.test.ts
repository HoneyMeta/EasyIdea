/**
 * messageStore.load on a topic that has no row yet: it creates the empty row. Two loads of the same
 * new topic can run at once (the chat panel and the topic list both load it), so the second one finds
 * the row already added by the first.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createMemoryDexie } from '../../__tests__/helpers/memoryDexie'
import { messageStore } from '../messageStore'

const h = vi.hoisted(() => ({ db: null as any }))

vi.mock('@renderer/databases', () => ({
  default: new Proxy({}, { get: (_target, key) => h.db[key] })
}))
vi.mock('@renderer/store', () => ({ default: { dispatch: () => undefined, getState: () => ({}) } }))
vi.mock('@renderer/store/assistants', () => ({
  updateTopicUpdatedAt: (payload: unknown) => ({ type: 'assistants/updateTopicUpdatedAt', payload })
}))
vi.mock('@renderer/services/FileManager', () => ({ default: { deleteFile: async () => undefined } }))

beforeEach(() => {
  h.db = createMemoryDexie()
})

describe('messageStore.load of a new topic', () => {
  it('creates the empty topic row', async () => {
    await expect(messageStore.load('topic-new')).resolves.toEqual({ messages: [], blocks: [] })
    expect(h.db.topics.dump()).toEqual([{ id: 'topic-new', messages: [] }])
  })

  it('succeeds for two loads at once and leaves one empty row', async () => {
    const results = await Promise.allSettled([messageStore.load('topic-new'), messageStore.load('topic-new')])

    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled'])
    expect(h.db.topics.dump()).toEqual([{ id: 'topic-new', messages: [] }])
  })

  it('keeps a message saved between its read and its add', async () => {
    const realAdd = h.db.topics.add.bind(h.db.topics)
    h.db.topics.add = async (row: any) => {
      // the chat saves the first message while this load is still on its way to add the row
      await realAdd({ id: row.id, messages: [{ id: 'm1', role: 'user', blocks: [] }] })
      return realAdd(row)
    }

    await expect(messageStore.load('topic-new')).resolves.toEqual({ messages: [], blocks: [] })
    expect(h.db.topics.dump()).toEqual([{ id: 'topic-new', messages: [{ id: 'm1', role: 'user', blocks: [] }] }])
  })

  it('still fails when the row cannot be added for another reason', async () => {
    h.db.topics.add = async () => {
      throw new Error('QuotaExceededError')
    }

    await expect(messageStore.load('topic-new')).rejects.toThrow('QuotaExceededError')
  })
})
