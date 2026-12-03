/** Characterisation of MessagesService, pinned against the implementation it was written for. */
import type { Assistant, FileMetadata, Model, Topic } from '@renderer/types'
import { FILE_TYPE } from '@renderer/types'
import type { Message } from '@renderer/types/newMessage'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import * as service from '../MessagesService'

const h = vi.hoisted(() => ({
  seq: 0,
  log: [] as unknown[],
  blocks: {} as Record<string, unknown>,
  messages: [] as unknown[],
  provider: undefined as unknown
}))

vi.mock('uuid', () => ({ v4: () => `id-${++h.seq}` }))
vi.mock('@renderer/utils/uuid', () => ({ uuid: () => `id-${++h.seq}` }))
vi.mock('@renderer/store', () => ({
  default: {
    getState: () => ({
      messageBlocks: { entities: h.blocks, ids: Object.keys(h.blocks) }
    }),
    dispatch: (action: unknown) => h.log.push({ dispatch: action })
  }
}))
vi.mock('@renderer/store/newMessage', () => ({ selectMessagesForTopic: () => h.messages }))
vi.mock('@renderer/store/messageBlock', () => ({
  messageBlocksSelectors: { selectById: (_state: unknown, id: string) => h.blocks[id] },
  removeManyBlocks: (ids: string[]) => ({ type: 'removeManyBlocks', payload: ids })
}))
vi.mock('i18next', () => ({ t: (key: string, options?: unknown) => `${key}${options ? JSON.stringify(options) : ''}` }))
vi.mock('../AssistantService', () => ({
  getAssistantProvider: () => h.provider,
  getDefaultModel: () => ({ id: 'default-model', name: 'Default', provider: 'p' })
}))
vi.mock('../FileManager', () => ({
  default: { deleteFiles: (files: FileMetadata[]) => h.log.push({ deleteFiles: files.map((file) => file.id) }) }
}))

const assistant = (model?: Model) =>
  ({ id: 'a1', name: 'A', prompt: '', topics: [{ id: 't1' }], type: 'assistant', model }) as unknown as Assistant
const topic = { id: 't1', assistantId: 'a1', name: 't' } as Topic
const file = (id: string, type: string) =>
  ({ id, name: id, origin_name: id, path: `/${id}`, size: 1, ext: '.x', type, count: 1 }) as FileMetadata

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-01-02T03:04:05.000Z') })
  h.seq = 0
  h.log = []
  h.blocks = {}
  h.messages = []
  h.provider = undefined
  Object.assign(window, { toast: { warning: (text: string) => h.log.push({ warning: text }) } })
})

afterEach(() => vi.useRealTimers())

describe('new messages', () => {
  it('builds a user message with text, image and file blocks', () => {
    const built = service.getUserMessage({
      assistant: assistant({ id: 'm1', name: 'M1', provider: 'p' } as Model),
      topic,
      content: 'Look',
      files: [file('pic', FILE_TYPE.IMAGE), file('doc', 'document')],
      mentions: [{ id: 'm2' } as Model],
      selectedSkills: [{ filename: 's.md', name: 'S' }] as any,
      type: 'text' as any,
      usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 }
    })
    expect(built).toMatchSnapshot()
  })

  it('creates an empty text block for empty content, none without content, and uses the default model', () => {
    expect(service.getUserMessage({ assistant: assistant(), topic, content: '' })).toMatchSnapshot('empty')
    expect(service.getUserMessage({ assistant: assistant(), topic })).toMatchSnapshot('none')
  })

  it('builds an assistant message stub with the model', () => {
    expect(service.getAssistantMessage({ assistant: assistant(), topic })).toMatchSnapshot()
  })
})

describe('files, rate limits and navigation', () => {
  it('deletes the files of image and file blocks', () => {
    h.blocks = {
      b1: { type: 'image', file: file('img', 'image') },
      b2: { type: 'file', file: file('doc', 'document') },
      b3: { type: 'main_text' },
      b4: { type: 'image' }
    }
    service.deleteMessageFiles({ blocks: ['b1', 'b2', 'b3', 'b4', 'missing'] } as Message)
    expect(h.log).toEqual([{ deleteFiles: ['img'] }, { deleteFiles: ['doc'] }])
  })

  it('limits sending by the provider rate limit', () => {
    expect(service.checkRateLimit(assistant())).toBe(false)
    h.provider = { rateLimit: 10 }
    expect(service.checkRateLimit(assistant())).toBe(false)
    h.messages = [{ createdAt: '2026-01-02T03:04:00.000Z' }, { createdAt: '2026-01-02T03:04:02.500Z' }]
    expect(service.checkRateLimit(assistant())).toBe(true)
    h.messages = [{ createdAt: '2026-01-02T03:03:00.000Z' }, { createdAt: '2026-01-02T03:03:50.000Z' }]
    expect(service.checkRateLimit(assistant())).toBe(false)
    expect(h.log).toMatchSnapshot()
  })
})
