/**
 * Characterisation of the message thunks against an in-memory Dexie and a real
 * messages/messageBlocks/openCodeSessionRequests store. The model request is scripted
 * (transformMessagesAndFetch is replaced), so every run is deterministic. Each test pins the
 * action log, the final Redux state and the persisted rows with snapshots recorded from the
 * implementation this suite was written against.
 */
import { configureStore } from '@reduxjs/toolkit'
import { messageBlocksSlice } from '@renderer/store/messageBlock'
import { messagesSlice } from '@renderer/store/newMessage'
import openCodeSessionRequests from '@renderer/store/openCodeSessionRequests'
import type { Assistant, Model, Topic } from '@renderer/types'
import { ChunkType } from '@renderer/types/chunk'
import type { Message, MessageBlock } from '@renderer/types/newMessage'
import { AssistantMessageStatus, MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import { abortCompletion } from '@renderer/utils/abortController'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createMemoryDexie } from '../../../services/__tests__/helpers/memoryDexie'
import * as thunks from '../messageThunk'

const h = vi.hoisted(() => ({
  seq: 0,
  log: [] as unknown[],
  store: null as any,
  db: null as any,
  script: null as null | ((request: any, emit: (chunk: any) => Promise<void>) => Promise<void>),
  diffs: [] as unknown[]
}))

vi.mock('uuid', () => ({ v4: () => `id-${++h.seq}` }))
vi.mock('@renderer/utils/uuid', () => ({ uuid: () => `id-${++h.seq}` }))
vi.mock('@renderer/databases', () => ({
  default: new Proxy({}, { get: (_target, key) => h.db[key] })
}))
vi.mock('@renderer/store', () => ({
  default: {
    getState: () => h.store.getState(),
    dispatch: (action: unknown) => h.store.dispatch(action)
  }
}))
vi.mock('@renderer/store/assistants', () => ({
  updateTopicUpdatedAt: (payload: unknown) => ({ type: 'assistants/updateTopicUpdatedAt', payload })
}))
vi.mock('@renderer/services/ApiService', () => ({
  transformMessagesAndFetch: async (request: any, onChunk: (chunk: any) => Promise<void>) => {
    h.log.push({
      request: {
        messages: request.messages.map((m: Message) => m.id),
        assistant: { model: request.assistant.model?.id, prompt: request.assistant.prompt },
        topicId: request.topicId,
        assistantMsgId: request.assistantMsgId,
        chatMode: request.chatMode,
        surface: request.surface,
        surfaceSessionKey: request.surfaceSessionKey,
        projectId: request.projectId,
        sessionId: request.sessionId,
        timeout: request.options.timeout,
        hasSignal: request.options.signal instanceof AbortSignal
      }
    })
    await (h.script ?? textAnswer('Hi there'))(request, onChunk)
  }
}))
vi.mock('@renderer/services/FileManager', () => ({
  default: { deleteFile: async (id: string, force: boolean) => h.log.push({ deleteFile: id, force }) }
}))
vi.mock('@renderer/services/OpenCodeConversationBridge', () => ({
  openCodeConversationBridge: {
    getSessionDiff: async (input: unknown) => {
      h.log.push({ sessionDiff: input })
      return h.diffs
    }
  }
}))
vi.mock('@renderer/hooks/useTopic', () => ({
  autoRenameTopic: (_assistant: unknown, topicId: string) => h.log.push({ autoRename: topicId })
}))
vi.mock('@renderer/i18n', () => ({ default: { t: (key: string) => key } }))
vi.mock('i18next', () => ({ t: (key: string) => key }))
vi.mock('@renderer/services/EasyIdeaAiQuotaDialogService', () => ({
  showEasyIdeaTrialQuotaExceededDialog: async () => false
}))
vi.mock('@renderer/services/EventService', () => ({
  EVENT_NAMES: { MESSAGE_COMPLETE: 'MESSAGE_COMPLETE' },
  EventEmitter: { emit: (name: string, payload: unknown) => h.log.push({ event: name, payload }) }
}))
vi.mock('@renderer/services/NotificationService', () => ({
  NotificationService: { getInstance: () => ({ send: async () => undefined }) }
}))
vi.mock('@renderer/services/TokenService', () => ({
  estimateMessagesUsage: async () => ({ prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 })
}))
vi.mock('@renderer/utils/window', () => ({ isOnHomePage: () => true, isFocused: () => true }))

const TOPIC = 'topic-1'
const model = (id: string): Model => ({ id, name: id.toUpperCase(), provider: 'openai', group: 'g' }) as Model
const assistant: Assistant = {
  id: 'asst',
  name: 'A',
  prompt: 'Be brief.',
  type: 'assistant',
  model: model('m1'),
  topics: [{ id: TOPIC, assistantId: 'asst', name: 't', prompt: 'Topic rule.', messages: [] } as unknown as Topic]
} as Assistant

const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }

/** A scripted reply: created, text streamed in pieces, completed. */
function textAnswer(text: string, pieces = 3) {
  return async (_request: unknown, emit: (chunk: any) => Promise<void>) => {
    await emit({ type: ChunkType.LLM_RESPONSE_CREATED })
    await emit({ type: ChunkType.TEXT_START })
    for (let i = 1; i <= pieces; i++) {
      await emit({ type: ChunkType.TEXT_DELTA, text: text.slice(0, Math.ceil((text.length * i) / pieces)) })
    }
    await emit({ type: ChunkType.TEXT_COMPLETE, text })
    await emit({ type: ChunkType.BLOCK_COMPLETE, response: { usage, metrics: { completion_tokens: 5 } } })
    await emit({ type: ChunkType.LLM_RESPONSE_COMPLETE, response: { usage } })
  }
}

const scrub = (value: unknown) => {
  const open: object[] = []
  return JSON.parse(
    JSON.stringify(value, function (this: unknown, key, v) {
      while (open.length && open[open.length - 1] !== this) open.pop()
      if (key === 'thinking_millsec' && typeof v === 'number') return v > 0 ? '<elapsed>' : v
      if (key === 'stack' && typeof v === 'string') return '<stack>'
      if (v instanceof AbortSignal) return '<signal>'
      if (v && typeof v === 'object') {
        if (open.includes(v)) return '<cycle>'
        open.push(v)
      }
      return v
    }) ?? 'null'
  )
}

function makeStore() {
  return configureStore({
    reducer: {
      messages: messagesSlice.reducer,
      messageBlocks: messageBlocksSlice.reducer,
      openCodeSessionRequests
    },
    middleware: (defaults) =>
      defaults({ serializableCheck: false, immutableCheck: false }).concat(() => (next) => (action: any) => {
        h.log.push({ action: action.type, payload: scrub(action.payload) })
        return next(action)
      })
  })
}

/** Redux state and persisted rows in a stable, comparable form. */
function snapshotState() {
  const { messages, messageBlocks, openCodeSessionRequests: requests } = h.store.getState()
  return scrub({
    messageIdsByTopic: messages.messageIdsByTopic,
    messages: messages.ids.map((id: string) => messages.entities[id]),
    loading: messages.loadingByTopic,
    fulfilled: messages.fulfilledByTopic,
    currentTopicId: messages.currentTopicId,
    blocks: messageBlocks.ids.map((id: string) => messageBlocks.entities[id]),
    requests,
    db: { topics: h.db.topics.dump(), blocks: h.db.message_blocks.dump(), files: h.db.files.dump() }
  })
}

let frames: Array<{ id: number; run: () => void }> = []
let frameSeq = 0
const flushTimers = async () => {
  for (let round = 0; round < 5; round++) {
    await vi.advanceTimersByTimeAsync(200)
    const due = frames
    frames = []
    due.forEach((frame) => frame.run())
    await Promise.resolve()
  }
}

function userMessage(
  id: string,
  text: string,
  extra: Partial<Message> = {}
): { message: Message; blocks: MessageBlock[] } {
  const blockId = `${id}-text`
  return {
    message: {
      id,
      role: 'user',
      assistantId: 'asst',
      topicId: TOPIC,
      blocks: [blockId],
      status: 'success',
      createdAt: new Date().toISOString(),
      ...extra
    } as Message,
    blocks: [
      {
        id: blockId,
        messageId: id,
        type: MessageBlockType.MAIN_TEXT,
        content: text,
        status: MessageBlockStatus.SUCCESS,
        createdAt: new Date().toISOString()
      } as MessageBlock
    ]
  }
}

async function send(id: string, text: string, extra: Partial<Message> = {}, context?: any) {
  const { message, blocks } = userMessage(id, text, extra)
  await h.store.dispatch(thunks.sendMessage(message, blocks, assistant, TOPIC, context))
  await flushTimers()
  return message
}

const messages = () => h.store.getState().messages.ids.map((id: string) => h.store.getState().messages.entities[id])
const assistantReplies = () => messages().filter((m: Message) => m.role === 'assistant')

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-01-02T03:04:05.000Z') })
  frames = []
  frameSeq = 0
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => {
    const id = ++frameSeq
    frames.push({ id, run })
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    frames = frames.filter((frame) => frame.id !== id)
  })
  h.seq = 0
  h.log = []
  h.script = null
  h.diffs = []
  h.db = createMemoryDexie()
  h.db.topics.rows.set(TOPIC, { id: TOPIC, messages: [] })
  h.store = makeStore()
  Object.assign(window, {
    api: { analytics: { trackTokenUsage: () => undefined } },
    toast: { error: (message: string) => h.log.push({ toast: message }) },
    keyv: { remove: (key: string) => h.log.push({ keyvRemove: key }) }
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('sending', () => {
  it('saves the user message, streams one reply and persists both', async () => {
    await send('u1', 'Hello')
    const [reply] = assistantReplies()
    expect(reply).toMatchObject({ askId: 'u1', status: AssistantMessageStatus.SUCCESS, usage })
    const persisted = h.db.topics.dump()[0].messages
    expect(persisted.map((m: Message) => [m.id, m.status])).toEqual([
      ['u1', 'success'],
      [reply.id, AssistantMessageStatus.SUCCESS]
    ])
    const text = h.db.message_blocks.dump().find((b: any) => b.messageId === reply.id)
    expect(text).toMatchObject({ content: 'Hi there', status: MessageBlockStatus.SUCCESS })
    expect(h.store.getState().messages.loadingByTopic[TOPIC]).toBe(false)
    expect(h.log).toMatchSnapshot('log')
    expect(snapshotState()).toMatchSnapshot('state')
  })

  it('skips a message without blocks but still releases the topic', async () => {
    const { message } = userMessage('u0', 'x')
    await h.store.dispatch(thunks.sendMessage({ ...message, blocks: [] }, [], assistant, TOPIC))
    await flushTimers()
    expect(messages()).toEqual([])
    expect(snapshotState()).toMatchSnapshot()
  })

  it('answers with every mentioned model, one after another', async () => {
    await send('u1', 'Compare', { mentions: [model('m2'), model('m3')] })
    expect(assistantReplies().map((m: Message) => [m.modelId, m.askId, m.status])).toEqual([
      ['m2', 'u1', AssistantMessageStatus.SUCCESS],
      ['m3', 'u1', AssistantMessageStatus.SUCCESS]
    ])
    expect(h.log).toMatchSnapshot('log')
    expect(snapshotState()).toMatchSnapshot('state')
  })

  it('keeps the last streamed text when deltas outrun the throttle', async () => {
    h.script = async (_request, emit) => {
      await emit({ type: ChunkType.LLM_RESPONSE_CREATED })
      await emit({ type: ChunkType.TEXT_START })
      for (const piece of ['a', 'ab', 'abc', 'abcd', 'abcde']) await emit({ type: ChunkType.TEXT_DELTA, text: piece })
      await vi.advanceTimersByTimeAsync(400)
      await emit({ type: ChunkType.TEXT_DELTA, text: 'abcdef' })
      await emit({ type: ChunkType.TEXT_COMPLETE, text: 'abcdefg' })
      await emit({ type: ChunkType.BLOCK_COMPLETE, response: { usage } })
    }
    await send('u1', 'stream')
    const [reply] = assistantReplies()
    const stored = h.db.message_blocks.dump().find((b: any) => b.messageId === reply.id)
    expect(stored).toMatchObject({ content: 'abcdefg', status: MessageBlockStatus.SUCCESS })
    expect(h.store.getState().messageBlocks.entities[stored.id]).toMatchObject({ content: 'abcdefg' })
    expect(h.log).toMatchSnapshot()
  })

  it('pauses when the user stops the reply', async () => {
    h.script = async (request, emit) => {
      await emit({ type: ChunkType.LLM_RESPONSE_CREATED })
      await emit({ type: ChunkType.TEXT_START })
      await emit({ type: ChunkType.TEXT_DELTA, text: 'half' })
      abortCompletion('u1')
      expect(request.options.signal.aborted).toBe(true)
      await emit({ type: ChunkType.ERROR, error: new DOMException('aborted', 'AbortError') })
    }
    await send('u1', 'stop me')
    const [reply] = assistantReplies()
    expect(reply.status).toBe(AssistantMessageStatus.SUCCESS)
    expect(h.store.getState().messageBlocks.entities[reply.blocks[0]].status).toBe(MessageBlockStatus.PAUSED)
    expect(snapshotState()).toMatchSnapshot()
  })

  it('aborts at once when the caller signal is already aborted, and reports a failing request', async () => {
    const controller = new AbortController()
    controller.abort('gone')
    h.script = async (request, emit) => {
      h.log.push({ abortedAtStart: request.options.signal.aborted })
      throw new Error('request failed')
      await emit({})
    }
    await send('u1', 'x', {}, { abortSignal: controller.signal })
    expect(assistantReplies()[0].status).toBe(AssistantMessageStatus.ERROR)
    expect(h.log).toMatchSnapshot()
  })

  it('relays OpenCode parts, session id and requests for a surface, then asks to implement a plan', async () => {
    h.script = async (request, emit) => {
      await emit({ type: ChunkType.LLM_RESPONSE_CREATED })
      request.onOpenCodeEvent({ type: 'started', conversationKey: 'ck', requestId: 'r1', sessionId: 'ses-9' })
      request.onOpenCodeEvent({ type: 'todo', todos: [{ content: 'step', status: 'pending' }] })
      request.onOpenCodeEvent({
        type: 'permission',
        permission: { id: 'p1', sessionID: 'other-session', type: 'edit' }
      })
      request.onOpenCodeChunk({ type: 'text-start', id: 'x1' })
      request.onOpenCodeChunk({ type: 'text-delta', id: 'x1', delta: '1. Do the thing', text: '1. Do the thing' })
      request.onOpenCodeChunk({ type: 'text-end', id: 'x1' })
      request.onOpenCodeChunk({ type: 'ignored-kind' })
      await emit({ type: ChunkType.TEXT_START })
      await emit({ type: ChunkType.TEXT_DELTA, text: '1. Do the thing' })
      await emit({ type: ChunkType.TEXT_COMPLETE, text: '1. Do the thing' })
      request.onOpenCodeEvent({ type: 'complete' })
      await emit({ type: ChunkType.BLOCK_COMPLETE, response: { usage } })
    }
    await send(
      'u1',
      'plan it',
      {},
      { chatMode: 'plan', surface: 'research-claw', surfaceSessionKey: ' surf-1 ', sessionId: 's1' }
    )
    const [reply] = assistantReplies()
    expect(reply.providerMetadata).toBeDefined()
    expect(h.log).toMatchSnapshot('log')
    expect(snapshotState()).toMatchSnapshot('state')
  })

  it('keeps an OpenCode question and syncs the review diff on the assistant surface', async () => {
    h.diffs = [{ file: 'a.ts', before: 'a', after: 'b', additions: 1, deletions: 1 }]
    h.script = async (request, emit) => {
      await emit({ type: ChunkType.LLM_RESPONSE_CREATED })
      request.onOpenCodeEvent({ type: 'started', sessionId: 'ses-1' })
      request.onOpenCodeEvent({
        type: 'question',
        question: { id: 'q1', sessionID: 'surf-2', questions: [{ question: 'Which?', options: [] }] }
      })
      request.onOpenCodeEvent({ type: 'question', question: { id: 'q2' } })
      await emit({ type: ChunkType.TEXT_START })
      await emit({ type: ChunkType.TEXT_DELTA, text: 'asked' })
      await emit({ type: ChunkType.TEXT_COMPLETE, text: 'asked' })
      request.onOpenCodeEvent({ type: 'error' })
      await emit({ type: ChunkType.BLOCK_COMPLETE, response: { usage } })
    }
    await send(
      'u1',
      'go',
      {},
      { chatMode: 'plan', surface: 'assistant', surfaceSessionKey: 'surf-2', workingDirectory: 'D:/w' }
    )
    expect(h.log).toMatchSnapshot('log')
    expect(snapshotState()).toMatchSnapshot('state')
  })
})

describe('regenerating', () => {
  it('resends a user message: resets its replies, drops old blocks, answers again', async () => {
    const user = await send('u1', 'Hello')
    h.log = []
    h.script = textAnswer('Second try', 2)
    await h.store.dispatch(thunks.resendMessageThunk(TOPIC, user, assistant))
    await flushTimers()
    const replies = assistantReplies()
    expect(replies).toHaveLength(1)
    expect(h.store.getState().messageBlocks.entities[replies[0].blocks[0]].content).toBe('Second try')
    expect(h.log).toMatchSnapshot('log')
    expect(snapshotState()).toMatchSnapshot('state')
  })

  it('resends with no reply yet, and adds replies for newly mentioned models', async () => {
    const { message, blocks } = userMessage('u1', 'orphan')
    await thunks.saveMessageAndBlocksToDB(TOPIC, message, blocks)
    h.store.dispatch(messagesSlice.actions.addMessage({ topicId: TOPIC, message }))
    await h.store.dispatch(thunks.resendMessageThunk(TOPIC, message, assistant))
    await flushTimers()
    expect(assistantReplies()).toHaveLength(1)

    const mentioned = { ...message, mentions: [assistantReplies()[0].model, model('m9')] } as Message
    await h.store.dispatch(thunks.resendMessageThunk(TOPIC, mentioned, assistant))
    await flushTimers()
    expect(assistantReplies().map((m: Message) => m.model?.id)).toEqual(['m1', 'm9'])
    expect(snapshotState()).toMatchSnapshot()
  })

  it('resends an edited message through the same path', async () => {
    const user = await send('u1', 'Hello')
    h.log = []
    await h.store.dispatch(thunks.resendUserMessageWithEditThunk(TOPIC, user, assistant))
    await flushTimers()
    expect(h.log.filter((entry: any) => entry.request)).toHaveLength(1)
  })

  it('regenerates one reply with the current model, or the mentioned one for grouped replies', async () => {
    await send('u1', 'Hello')
    const [reply] = assistantReplies()
    h.log = []
    h.script = textAnswer('Again', 1)
    const other = { ...assistant, model: model('m5') }
    await h.store.dispatch(thunks.regenerateAssistantResponseThunk(TOPIC, reply, other))
    await flushTimers()
    expect(assistantReplies()[0].model?.id).toBe('m5')

    const grouped = { ...assistantReplies()[0], modelId: 'm5' }
    await h.store.dispatch(thunks.regenerateAssistantResponseThunk(TOPIC, grouped, assistant))
    await flushTimers()
    expect(assistantReplies()[0].model?.id).toBe('m5')
    expect(h.log).toMatchSnapshot('log')
    expect(snapshotState()).toMatchSnapshot('state')
  })

  it('refuses to regenerate without a user question', async () => {
    await send('u1', 'Hello')
    const [reply] = assistantReplies()
    h.log = []
    await h.store.dispatch(thunks.regenerateAssistantResponseThunk(TOPIC, { ...reply, askId: undefined }, assistant))
    h.store.dispatch(messagesSlice.actions.removeMessage({ topicId: TOPIC, messageId: 'u1' }))
    await h.store.dispatch(thunks.regenerateAssistantResponseThunk(TOPIC, reply, assistant))
    await h.store.dispatch(
      thunks.regenerateAssistantResponseThunk(TOPIC, { ...reply, id: 'ghost', askId: 'u1' }, assistant)
    )
    await flushTimers()
    expect(h.log).toMatchSnapshot()
  })

  it('appends a reply from another model right after the chosen one', async () => {
    await send('u1', 'Hello')
    await send('u2', 'More')
    const [first] = assistantReplies()
    h.log = []
    h.script = textAnswer('From m7', 1)
    await h.store.dispatch(thunks.appendAssistantResponseThunk(TOPIC, first.id, model('m7'), assistant))
    await flushTimers()
    expect(messages().map((m: Message) => [m.role, m.model?.id, m.foldSelected])).toMatchSnapshot('order')
    expect(h.log).toMatchSnapshot('log')
    expect(snapshotState()).toMatchSnapshot('state')
  })

  it('does not append to a missing, non-assistant or orphaned message', async () => {
    await send('u1', 'Hello')
    const [reply] = assistantReplies()
    h.log = []
    await h.store.dispatch(thunks.appendAssistantResponseThunk(TOPIC, 'nope', model('m7'), assistant))
    await h.store.dispatch(thunks.appendAssistantResponseThunk(TOPIC, 'u1', model('m7'), assistant))
    h.store.dispatch(
      messagesSlice.actions.updateMessage({ topicId: TOPIC, messageId: reply.id, updates: { askId: undefined } })
    )
    await h.store.dispatch(thunks.appendAssistantResponseThunk(TOPIC, reply.id, model('m7'), assistant))
    h.store.dispatch(
      messagesSlice.actions.updateMessage({ topicId: TOPIC, messageId: reply.id, updates: { askId: 'x' } })
    )
    await h.store.dispatch(thunks.appendAssistantResponseThunk(TOPIC, reply.id, model('m7'), assistant))
    await flushTimers()
    expect(h.log).toMatchSnapshot()
  })
})

describe('editing and deleting', () => {
  async function withFiles() {
    await send('u1', 'Hello')
    const [reply] = assistantReplies()
    const fileBlock = {
      id: 'file-block',
      messageId: reply.id,
      type: MessageBlockType.FILE,
      status: MessageBlockStatus.SUCCESS,
      createdAt: new Date().toISOString(),
      file: {
        id: 'f1',
        name: 'f1.txt',
        origin_name: 'f1.txt',
        path: '/f1.txt',
        size: 1,
        ext: '.txt',
        type: 'text',
        count: 2
      }
    } as unknown as MessageBlock
    await h.store.dispatch(
      thunks.updateMessageAndBlocksThunk(TOPIC, { id: reply.id, blocks: [...reply.blocks, fileBlock.id] }, [fileBlock])
    )
    await h.db.files.put({ id: 'f1', count: 2 })
    h.log = []
    return { reply, fileBlock }
  }

  it('updates message fields and blocks in Redux and Dexie', async () => {
    const { reply } = await withFiles()
    await h.store.dispatch(thunks.updateMessageAndBlocksThunk(TOPIC, { id: reply.id }, []))
    await h.store.dispatch(thunks.updateMessageAndBlocksThunk(TOPIC, { id: reply.id, useful: true }, []))
    await h.store.dispatch(thunks.updateMessageAndBlocksThunk(TOPIC, null, []))
    await h.store.dispatch(thunks.updateMessageAndBlocksThunk(TOPIC, { id: '' } as any, []))
    expect(h.log).toMatchSnapshot('log')
    expect(snapshotState()).toMatchSnapshot('state')
  })

  it('removes chosen blocks and their files', async () => {
    const { reply, fileBlock } = await withFiles()
    await h.store.dispatch(thunks.removeBlocksThunk(TOPIC, reply.id, [fileBlock.id]))
    await h.store.dispatch(thunks.removeBlocksThunk(TOPIC, reply.id, []))
    await h.store.dispatch(thunks.removeBlocksThunk(TOPIC, 'missing', ['x']))
    await flushTimers()
    expect(h.log).toMatchSnapshot('log')
    expect(snapshotState()).toMatchSnapshot('state')
  })

  it('deletes one message with its blocks and files', async () => {
    const { reply } = await withFiles()
    await h.store.dispatch(thunks.deleteSingleMessageThunk(TOPIC, reply.id))
    await h.store.dispatch(thunks.deleteSingleMessageThunk('other-topic', 'u1'))
    await flushTimers()
    expect(h.log).toMatchSnapshot('log')
    expect(snapshotState()).toMatchSnapshot('state')
  })

  it('deletes the replies of one question', async () => {
    await withFiles()
    await h.store.dispatch(thunks.deleteMessageGroupThunk(TOPIC, 'u1'))
    await h.store.dispatch(thunks.deleteMessageGroupThunk(TOPIC, 'nobody'))
    await flushTimers()
    expect(h.log).toMatchSnapshot('log')
    expect(snapshotState()).toMatchSnapshot('state')
  })

  it('clears a topic', async () => {
    await withFiles()
    await h.store.dispatch(thunks.clearTopicMessagesThunk(TOPIC))
    await flushTimers()
    expect(h.log).toMatchSnapshot('log')
    expect(snapshotState()).toMatchSnapshot('state')
  })

  it('clones messages up to a branch point into a new topic', async () => {
    await withFiles()
    await send('u2', 'Second')
    h.log = []
    const newTopic = { id: 'topic-2', assistantId: 'asst', name: 'branch' } as Topic
    await h.db.topics.add({ id: 'topic-2', messages: [] })
    expect(await h.store.dispatch(thunks.cloneMessagesToNewTopicThunk(TOPIC, 3, newTopic))).toBe(true)
    expect(await h.store.dispatch(thunks.cloneMessagesToNewTopicThunk(TOPIC, 0, newTopic))).toBe(true)
    expect(await h.store.dispatch(thunks.cloneMessagesToNewTopicThunk('empty', 1, newTopic))).toBe(false)
    expect(await h.store.dispatch(thunks.cloneMessagesToNewTopicThunk(TOPIC, 1, {} as Topic))).toBe(false)
    expect(h.log).toMatchSnapshot('log')
    expect(snapshotState()).toMatchSnapshot('state')
  })

  it('adds a translation block and streams its text', async () => {
    await send('u1', 'Hello')
    const [reply] = assistantReplies()
    h.log = []
    const blockId = await h.store.dispatch(thunks.initiateTranslationThunk(reply.id, TOPIC, 'fr', 'src-block', 'en'))
    await h.store.dispatch(thunks.updateTranslationBlockThunk(blockId!, 'Bonjour'))
    await h.store.dispatch(thunks.updateTranslationBlockThunk(blockId!, 'Bonjour à tous', true))
    expect(await h.store.dispatch(thunks.initiateTranslationThunk('missing', TOPIC, 'fr'))).toBeUndefined()
    expect(h.log).toMatchSnapshot('log')
    expect(snapshotState()).toMatchSnapshot('state')
  })
})

describe('loading and persistence helpers', () => {
  it('loads a topic from Dexie once, reloads on request and never replaces messages with nothing', async () => {
    await send('u1', 'Hello')
    const loaded = h.store.getState().messages.messageIdsByTopic[TOPIC]
    h.store = makeStore()
    h.log = []
    await h.store.dispatch(thunks.loadTopicMessagesThunk(TOPIC))
    expect(h.store.getState().messages.messageIdsByTopic[TOPIC]).toEqual(loaded)
    await h.store.dispatch(thunks.loadTopicMessagesThunk(TOPIC))
    await h.store.dispatch(thunks.loadTopicMessagesThunk(TOPIC, true))
    await h.db.topics.update(TOPIC, { messages: [] })
    await h.store.dispatch(thunks.loadTopicMessagesThunk(TOPIC, true))
    expect(h.store.getState().messages.messageIdsByTopic[TOPIC]).toEqual(loaded)
    await h.store.dispatch(thunks.loadTopicMessagesThunk('fresh-topic'))
    expect(await h.db.topics.get('fresh-topic')).toEqual({ id: 'fresh-topic', messages: [] })
    expect(h.log).toMatchSnapshot('log')
    expect(snapshotState()).toMatchSnapshot('state')
  })

  it('stores messages at an index, syncs block ids and wraps the other DB calls', async () => {
    const a = userMessage('a', 'A')
    const b = userMessage('b', 'B')
    const c = userMessage('c', 'C')
    await thunks.saveMessageAndBlocksToDB(TOPIC, a.message, a.blocks)
    await thunks.saveMessageAndBlocksToDB(TOPIC, { ...b.message, blocks: ['stale'] }, b.blocks)
    await thunks.saveMessageAndBlocksToDB(TOPIC, c.message, c.blocks, 1)
    await thunks.saveMessageAndBlocksToDB(TOPIC, { ...c.message, status: 'error' } as Message, [], 0)
    await thunks.saveMessageAndBlocksToDB('new-topic', a.message, [])
    await thunks.updateMessage(TOPIC, 'a', { useful: false })
    await thunks.updateSingleBlock('a-text', { content: 'A!' })
    await thunks.updateBlocks([{ ...b.blocks[0], content: 'B!' } as MessageBlock])
    await thunks.bulkAddBlocks([{ ...b.blocks[0], id: 'copy' }])
    await expect(thunks.bulkAddBlocks([{ ...b.blocks[0], id: 'copy' }])).rejects.toThrow()
    await h.db.files.put({ id: 'f', count: 1 })
    await thunks.updateFileCount('f', 2)
    await thunks.updateFileCount('f', -5, true)
    await thunks.updateFileCount('missing', 1)
    expect(await thunks.getRawTopic(TOPIC)).toMatchObject({ id: TOPIC })
    await thunks.deleteMessageFromDB(TOPIC, 'b')
    await thunks.deleteMessagesFromDB(TOPIC, ['a', 'zzz'])
    await thunks.clearMessagesFromDB('new-topic')
    expect(h.log).toMatchSnapshot('log')
    expect(snapshotState()).toMatchSnapshot('state')
  })

  it('cancels and cleans up throttled block updates', async () => {
    thunks.throttledBlockUpdate('blk', { content: 'x' })
    thunks.throttledBlockUpdate('blk', { content: 'xy' })
    thunks.cancelThrottledBlockUpdate('blk')
    thunks.cancelThrottledBlockUpdate('never')
    await h.db.message_blocks.put({ id: 'img', type: MessageBlockType.IMAGE, file: { id: 'pic' } })
    thunks.cleanupMultipleBlocks(h.store.dispatch, ['img', 'blk'])
    thunks.cleanupMultipleBlocks(h.store.dispatch, [])
    await flushTimers()
    expect(h.log).toMatchSnapshot()
  })
})
