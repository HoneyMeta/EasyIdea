/**
 * Characterisation of the chunk -> Redux pipeline: a scripted chunk stream goes through
 * createStreamProcessor(createCallbacks(...)) with a real messages/messageBlocks store. Every
 * dispatched action, persistence call, throttle call and side effect is logged in order; the
 * logs are pinned by snapshots recorded from the implementation this suite was written against.
 */
import { configureStore } from '@reduxjs/toolkit'
import { BlockManager } from '@renderer/services/messageStreaming/BlockManager'
import { createCallbacks } from '@renderer/services/messageStreaming/callbacks'
import { createStreamProcessor } from '@renderer/services/StreamProcessingService'
import { messageBlocksSlice } from '@renderer/store/messageBlock'
import { messagesSlice } from '@renderer/store/newMessage'
import type { Assistant, MCPTool, Model } from '@renderer/types'
import { WebSearchSource } from '@renderer/types'
import type { Chunk } from '@renderer/types/chunk'
import { ChunkType } from '@renderer/types/chunk'
import type { Message } from '@renderer/types/newMessage'
import { AssistantMessageStatus, MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import { NoOutputGeneratedError } from 'ai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  seq: 0,
  log: [] as unknown[],
  store: null as any,
  home: true,
  focused: true,
  usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 } as any
}))

vi.mock('uuid', () => ({ v4: () => `id-${++h.seq}` }))
vi.mock('@renderer/utils/uuid', () => ({ uuid: () => `id-${++h.seq}` }))
vi.mock('@renderer/store', () => ({
  default: {
    getState: () => h.store.getState(),
    dispatch: (action: unknown) => h.store.dispatch(action)
  }
}))
vi.mock('@renderer/hooks/useTopic', () => ({
  autoRenameTopic: (_assistant: unknown, topicId: string) => h.log.push({ autoRename: topicId })
}))
vi.mock('@renderer/i18n', () => ({ default: { t: (key: string) => key } }))
vi.mock('@renderer/services/EasyIdeaAiQuotaDialogService', () => ({
  showEasyIdeaTrialQuotaExceededDialog: async (error: { message?: string }) => {
    h.log.push({ quotaDialog: error?.message })
    return false
  }
}))
vi.mock('@renderer/services/EventService', () => ({
  EVENT_NAMES: { MESSAGE_COMPLETE: 'MESSAGE_COMPLETE' },
  EventEmitter: { emit: (name: string, payload: unknown) => h.log.push({ event: name, payload }) }
}))
vi.mock('@renderer/services/NotificationService', () => ({
  NotificationService: {
    getInstance: () => ({
      send: async (notification: Record<string, unknown>) => {
        const rest = { ...notification }
        delete rest.id
        delete rest.timestamp
        h.log.push({ notify: rest })
      }
    })
  }
}))
vi.mock('@renderer/services/TokenService', () => ({
  estimateMessagesUsage: async ({ messages }: { messages: Message[] }) => {
    h.log.push({ estimateUsage: messages.map((m) => m.id) })
    return h.usage
  }
}))
vi.mock('@renderer/utils/window', () => ({
  isOnHomePage: () => h.home,
  isFocused: () => h.focused
}))

const TOPIC = 'topic-1'
const MSG = 'assistant-1'
const ASK = 'user-1'

const model = (provider = 'openai'): Model => ({ id: 'm1', name: 'M1', provider, group: 'g' }) as Model
const assistantWith = (provider?: string): Assistant =>
  ({ id: 'asst', name: 'A', prompt: '', topics: [], type: 'assistant', model: model(provider) }) as Assistant

const tool = (name: string): MCPTool =>
  ({ id: `srv__${name}`, serverId: 'srv', serverName: 'Server', name, inputSchema: {}, type: 'mcp' }) as MCPTool

/** Replaces values that change between runs (elapsed thinking time, stacks) and marks cycles. */
const scrub = (value: unknown) => {
  const open: object[] = []
  return JSON.parse(
    JSON.stringify(value, function (this: unknown, key, v) {
      while (open.length && open[open.length - 1] !== this) open.pop()
      if (key === 'thinking_millsec' && typeof v === 'number') return v > 0 ? '<elapsed>' : v
      if (key === 'stack' && typeof v === 'string') return '<stack>'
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
    reducer: { messages: messagesSlice.reducer, messageBlocks: messageBlocksSlice.reducer },
    middleware: (defaults) =>
      defaults({ serializableCheck: false, immutableCheck: false }).concat(() => (next) => (action: any) => {
        h.log.push({ action: action.type, payload: scrub(action.payload) })
        return next(action)
      })
  })
}

function seed(extraMessages: Message[] = []) {
  const now = new Date().toISOString()
  const user: Message = {
    id: ASK,
    role: 'user',
    assistantId: 'asst',
    topicId: TOPIC,
    blocks: [],
    status: 'success' as any,
    createdAt: now
  } as Message
  const reply: Message = {
    id: MSG,
    role: 'assistant',
    assistantId: 'asst',
    topicId: TOPIC,
    askId: ASK,
    blocks: [],
    status: AssistantMessageStatus.PENDING,
    createdAt: now
  } as Message
  for (const message of [user, reply, ...extraMessages]) {
    h.store.dispatch(messagesSlice.actions.addMessage({ topicId: TOPIC, message }))
  }
  h.log.length = 0
}

function pipeline(assistant: Assistant = assistantWith()) {
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      h.log.push({ [name]: scrub(args) })
      return Promise.resolve()
    }
  const saveUpdatesToDB = (messageId: string, topicId: string, updates: unknown, blocks: { id: string }[]) => {
    h.log.push({ saveUpdates: scrub({ messageId, topicId, updates, blocks }) })
    return Promise.resolve()
  }
  const blockManager = new BlockManager({
    dispatch: h.store.dispatch,
    getState: h.store.getState,
    saveUpdatedBlockToDB: ((blockId: string | null) => record('saveBlock')(blockId)) as any,
    saveUpdatesToDB,
    assistantMsgId: MSG,
    topicId: TOPIC,
    throttledBlockUpdate: record('throttled'),
    cancelThrottledBlockUpdate: record('cancelThrottle')
  })
  const callbacks = createCallbacks({
    blockManager,
    dispatch: h.store.dispatch,
    getState: h.store.getState,
    topicId: TOPIC,
    assistantMsgId: MSG,
    saveUpdatesToDB,
    assistant
  })
  return { callbacks, blockManager, processor: createStreamProcessor(callbacks) }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

async function feed(processor: (chunk: Chunk) => Promise<void>, chunks: unknown[]) {
  for (const chunk of chunks) {
    await processor(chunk as Chunk)
    await settle()
  }
  await settle()
}

const blocks = () => Object.values(h.store.getState().messageBlocks.entities) as any[]
const blockOf = (type: MessageBlockType) => blocks().find((block) => block.type === type)
const reply = () => h.store.getState().messages.entities[MSG] as Message

/** Chunk constructors for the scripted streams. */
const c = {
  created: () => ({ type: ChunkType.LLM_RESPONSE_CREATED }),
  textStart: () => ({ type: ChunkType.TEXT_START }),
  text: (text: string) => ({ type: ChunkType.TEXT_DELTA, text }),
  textEnd: (text: string) => ({ type: ChunkType.TEXT_COMPLETE, text }),
  thinkStart: () => ({ type: ChunkType.THINKING_START }),
  think: (text: string, ms?: number) =>
    ms === undefined
      ? { type: ChunkType.THINKING_DELTA, text }
      : { type: ChunkType.THINKING_DELTA, text, thinking_millsec: ms },
  thinkEnd: (text: string) => ({ type: ChunkType.THINKING_COMPLETE, text }),
  toolPending: (...responses: unknown[]) => ({ type: ChunkType.MCP_TOOL_PENDING, responses }),
  toolArgs: (...responses: unknown[]) => ({ type: ChunkType.MCP_TOOL_STREAMING, responses }),
  toolDone: (...responses: unknown[]) => ({ type: ChunkType.MCP_TOOL_COMPLETE, responses }),
  imageStart: () => ({ type: ChunkType.IMAGE_CREATED }),
  searching: () => ({ type: ChunkType.LLM_WEB_SEARCH_IN_PROGRESS }),
  externalStart: () => ({ type: ChunkType.EXTERNEL_TOOL_IN_PROGRESS }),
  blockCreated: () => ({ type: ChunkType.BLOCK_CREATED })
}

const done = (response?: unknown) => ({ type: ChunkType.BLOCK_COMPLETE, response })
const usage = { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-01-02T03:04:05.000Z'))
  h.seq = 0
  h.log = []
  h.home = true
  h.focused = true
  h.usage = { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 }
  h.store = makeStore()
  Object.assign(window, { api: { analytics: { trackTokenUsage: (u: unknown) => h.log.push({ trackUsage: u }) } } })
  seed()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('text', () => {
  it('streams one main text block to success and completes the message', async () => {
    const { processor } = pipeline()
    await feed(processor, [
      c.created(),
      c.textStart(),
      c.text('Hello '),
      c.text('Hello world!'),
      c.textEnd('Hello world!'),
      { type: ChunkType.LLM_RESPONSE_COMPLETE, response: { usage } },
      done({ usage, metrics: { completion_tokens: 50, time_completion_millsec: 1000 } })
    ])

    const text = blockOf(MessageBlockType.MAIN_TEXT)
    expect(text).toMatchObject({ content: 'Hello world!', status: MessageBlockStatus.SUCCESS })
    expect(reply()).toMatchObject({ status: AssistantMessageStatus.SUCCESS, usage: { total_tokens: 150 } })
    expect(reply().blocks).toEqual([text.id])
    expect(h.log).toMatchSnapshot()
  })

  it('opens a new main text block for a second text segment', async () => {
    const { processor } = pipeline()
    await feed(processor, [
      c.created(),
      c.textStart(),
      c.text('one'),
      c.textEnd('one'),
      c.textStart(),
      c.text('two'),
      c.textEnd('two'),
      done({ usage })
    ])
    expect(
      blocks()
        .filter((b) => b.type === MessageBlockType.MAIN_TEXT)
        .map((b) => b.content)
    ).toEqual(['one', 'two'])
    expect(h.log).toMatchSnapshot()
  })

  it('ignores a text completion without an open text block', async () => {
    const { processor } = pipeline()
    await feed(processor, [c.textEnd('orphan'), done({ usage })])
    expect(h.log).toMatchSnapshot()
  })
})

describe('thinking', () => {
  it('turns the placeholder into a thinking block with its elapsed time, then text', async () => {
    const { processor } = pipeline()
    await feed(processor, [
      c.created(),
      c.thinkStart(),
      c.think('Let me think...', 1000),
      c.think('Final thoughts', 3000),
      c.thinkEnd('Final thoughts'),
      c.textStart(),
      c.text('Answer'),
      c.textEnd('Answer'),
      done({ usage })
    ])
    const thinking = blockOf(MessageBlockType.THINKING)
    expect(thinking).toMatchObject({ content: 'Final thoughts', status: MessageBlockStatus.SUCCESS })
    expect(typeof thinking.thinking_millsec).toBe('number')
    expect(thinking.thinking_millsec).toBeGreaterThanOrEqual(0)
    expect(h.log).toMatchSnapshot()
  })

  it('adds a friendly fallback text when only thinking came back', async () => {
    const { processor } = pipeline()
    await feed(processor, [
      c.created(),
      c.thinkStart(),
      c.think('让我想想'),
      c.thinkEnd('让我想想'),
      done({ usage: { prompt_tokens: 10, completion_tokens: 0, total_tokens: 10 } })
    ])
    expect(blockOf(MessageBlockType.MAIN_TEXT)?.content).toContain('没有给出最终答复')
    expect(reply().status).toBe(AssistantMessageStatus.SUCCESS)
    expect(h.log).toMatchSnapshot()
  })

  it('keeps the thinking time when the user stops mid-thought', async () => {
    const { processor } = pipeline()
    await feed(processor, [
      c.created(),
      c.thinkStart(),
      c.think('hmm'),
      { type: ChunkType.ERROR, error: new DOMException('stopped', 'AbortError') }
    ])
    const thinking = blockOf(MessageBlockType.THINKING)
    expect(thinking.status).toBe(MessageBlockStatus.PAUSED)
    expect(blockOf(MessageBlockType.ERROR)?.error?.message).toBe('pause_placeholder')
    expect(reply().status).toBe(AssistantMessageStatus.SUCCESS)
    expect(h.log).toMatchSnapshot()
  })
})

describe('tools', () => {
  it('fills the placeholder with a tool block and completes it', async () => {
    const { processor } = pipeline()
    await feed(processor, [
      c.created(),
      c.toolPending({ id: 'call-1', tool: tool('test-tool'), arguments: { a: 1 }, status: 'pending', response: '' }),
      c.toolDone({
        id: 'call-1',
        tool: tool('test-tool'),
        arguments: { a: 1 },
        status: 'done',
        response: 'Tool result'
      }),
      done()
    ])
    expect(blockOf(MessageBlockType.TOOL)).toMatchObject({
      content: 'Tool result',
      status: MessageBlockStatus.SUCCESS,
      toolName: 'test-tool'
    })
    expect(h.log).toMatchSnapshot()
  })

  it('streams arguments, marks failures and cancellations, then explains the silent stop', async () => {
    const { processor } = pipeline()
    const failing = tool('broken')
    await feed(processor, [
      c.created(),
      c.textStart(),
      c.text(''),
      c.textEnd(''),
      c.toolArgs({ id: 'call-2', tool: failing, arguments: { partial: true }, status: 'streaming' }),
      c.toolArgs({ id: 'call-2', tool: failing, arguments: { partial: false }, status: 'streaming' }),
      c.toolDone({ id: 'call-2', tool: failing, arguments: {}, status: 'error', response: { message: 'boom' } }),
      c.toolPending({ id: 'call-3', tool: tool('slow'), arguments: {}, status: 'pending' }),
      c.toolDone({ id: 'call-3', tool: tool('slow'), arguments: {}, status: 'cancelled', response: 'stopped' }),
      c.toolDone({ id: 'never-started', tool: tool('ghost'), arguments: {}, status: 'done' }),
      c.toolPending({ id: 'call-4', tool: tool('odd'), arguments: {}, status: 'invoking' }),
      done({ usage })
    ])
    const tools = blocks().filter((b) => b.type === MessageBlockType.TOOL)
    expect(tools.map((b) => b.status)).toEqual([MessageBlockStatus.ERROR, MessageBlockStatus.SUCCESS])
    expect(tools[0].error).toMatchObject({ message: 'Tool execution failed/error', details: { message: 'boom' } })
    expect(
      blocks()
        .filter((b) => b.type === MessageBlockType.MAIN_TEXT)
        .at(-1)?.content
    ).toContain('存在失败项')
    expect(h.log).toMatchSnapshot()
  })

  it('stores tool payloads as plain data and links search results as citations', async () => {
    const { processor } = pipeline()
    const circular: Record<string, unknown> = { when: new Date('2026-01-01T00:00:00.000Z'), fn: function named() {} }
    circular.self = circular
    const results = { query: 'q', results: [{ title: 'T', url: 'https://x.test', content: 'c' }] }
    await feed(processor, [
      c.created(),
      c.textStart(),
      c.text('intro'),
      c.textEnd('intro'),
      c.toolPending({ id: 'ws', tool: tool('builtin_web_search'), arguments: circular, status: 'pending' }),
      c.toolDone({
        id: 'ws',
        tool: tool('builtin_web_search'),
        arguments: { error: new Error('inner') },
        status: 'done',
        response: results
      }),
      c.textStart(),
      c.text('cited [1]'),
      c.textEnd('cited [1]'),
      done({ usage })
    ])
    const citation = blockOf(MessageBlockType.CITATION)
    expect(citation.response).toEqual({ results, source: WebSearchSource.WEBSEARCH })
    expect(h.log).toMatchSnapshot()
  })
})

describe('images and video', () => {
  it('runs an image from placeholder to its final url without a fallback text', async () => {
    const { processor } = pipeline()
    await feed(processor, [
      c.created(),
      c.imageStart(),
      { type: ChunkType.IMAGE_DELTA, image: { type: 'base64', images: ['data:image/png;base64,AAA'] } },
      { type: ChunkType.IMAGE_COMPLETE, image: { type: 'base64', images: ['data:image/png;base64,BBB'] } },
      done()
    ])
    expect(blockOf(MessageBlockType.IMAGE)).toMatchObject({
      url: 'data:image/png;base64,BBB',
      status: MessageBlockStatus.SUCCESS
    })
    expect(blockOf(MessageBlockType.MAIN_TEXT)).toBeUndefined()
    expect(h.log).toMatchSnapshot()
  })

  it('creates finished image blocks directly and handles empty image results', async () => {
    const { processor } = pipeline()
    await feed(processor, [
      c.created(),
      c.textStart(),
      c.text('see:'),
      c.textEnd('see:'),
      { type: ChunkType.IMAGE_COMPLETE, image: { type: 'url', images: [] } },
      { type: ChunkType.IMAGE_COMPLETE },
      c.imageStart(),
      { type: ChunkType.IMAGE_COMPLETE },
      { type: ChunkType.VIDEO_SEARCHED, video: { type: 'url', content: 'https://v.test/a.mp4' }, metadata: { k: 1 } },
      { type: ChunkType.VIDEO_SEARCHED, video: { type: 'path', content: '/tmp/b.mp4' } },
      { type: ChunkType.VIDEO_SEARCHED },
      done({ usage })
    ])
    expect(
      blocks()
        .filter((b) => b.type === MessageBlockType.VIDEO)
        .map((b) => [b.url, b.filePath])
    ).toEqual([
      ['https://v.test/a.mp4', undefined],
      [undefined, '/tmp/b.mp4']
    ])
    expect(h.log).toMatchSnapshot()
  })
})

describe('search results from the model', () => {
  it('turns the placeholder into a citation block and links it from later text', async () => {
    const { processor } = pipeline()
    const result = { source: WebSearchSource.WEBSEARCH, results: [{ title: 'T', url: 'http://e.test' }] }
    await feed(processor, [
      c.created(),
      c.searching(),
      c.searching(),
      { type: ChunkType.LLM_WEB_SEARCH_COMPLETE, llm_web_search: result },
      c.textStart(),
      c.text('per [1]'),
      c.textEnd('per [1]'),
      done({ usage })
    ])
    expect(blockOf(MessageBlockType.CITATION)).toMatchObject({
      status: MessageBlockStatus.SUCCESS,
      response: { source: result.source }
    })
    expect(h.log).toMatchSnapshot()
  })

  it('adds a citation after existing text and references it from that text', async () => {
    const { processor } = pipeline()
    const result = { source: WebSearchSource.OPENAI, results: [{ url: 'http://o.test' }] }
    await feed(processor, [
      c.created(),
      c.textStart(),
      c.text('answer'),
      c.textEnd('answer'),
      { type: ChunkType.LLM_WEB_SEARCH_COMPLETE, llm_web_search: result },
      done({ usage })
    ])
    expect(h.log).toMatchSnapshot()
  })

  it('records an external tool result in its own citation block', async () => {
    const { processor } = pipeline()
    const webSearch = { source: WebSearchSource.WEBSEARCH, results: [{ title: 'E', url: 'http://x.test' }] }
    await feed(processor, [
      c.created(),
      { type: ChunkType.EXTERNEL_TOOL_COMPLETE, external_tool: { webSearch } },
      c.externalStart(),
      c.externalStart(),
      { type: ChunkType.EXTERNEL_TOOL_COMPLETE, external_tool: { webSearch } },
      done()
    ])
    expect(blockOf(MessageBlockType.CITATION)).toMatchObject({
      response: webSearch,
      status: MessageBlockStatus.SUCCESS
    })
    expect(h.log).toMatchSnapshot()
  })
})

describe('errors and stops', () => {
  it('keeps the partial text, adds an error block and fails the message', async () => {
    const { processor } = pipeline()
    await feed(processor, [
      c.created(),
      c.textStart(),
      c.text('Hello '),
      { type: ChunkType.ERROR, error: Object.assign(new Error('Test error'), { status: 500 }) }
    ])
    const error = blockOf(MessageBlockType.ERROR)
    expect(error.status).toBe(MessageBlockStatus.SUCCESS)
    expect(error.error.message).toBe('Test error')
    expect(reply().status).toBe(AssistantMessageStatus.ERROR)
    expect(h.log).toMatchSnapshot()
  })

  it('treats an abort as a pause and the message as finished', async () => {
    const { processor } = pipeline()
    await feed(processor, [
      c.created(),
      c.textStart(),
      c.text('Partial text...'),
      { type: ChunkType.ERROR, error: new Error('Request was aborted.') }
    ])
    expect(blockOf(MessageBlockType.ERROR)?.status).toBe(MessageBlockStatus.SUCCESS)
    expect(reply().status).toBe(AssistantMessageStatus.SUCCESS)
    expect(h.log).toMatchSnapshot()
  })

  it('handles an error before any block exists, and ignores "no output generated"', async () => {
    const { processor } = pipeline()
    await feed(processor, [
      { type: ChunkType.ERROR, error: new NoOutputGeneratedError() },
      { type: ChunkType.ERROR, error: new Error('auth failed') }
    ])
    expect(reply().status).toBe(AssistantMessageStatus.ERROR)
    expect(h.log).toMatchSnapshot()
  })

  it('reports a failing callback as an error of the stream', async () => {
    const { callbacks } = pipeline()
    const processor = createStreamProcessor({
      ...callbacks,
      onTextStart: () => {
        throw new Error('callback broke')
      }
    })
    await feed(processor, [c.created(), c.textStart()])
    await feed(processor, [{ type: 'no-such-chunk' }, c.blockCreated()])
    expect(reply().status).toBe(AssistantMessageStatus.ERROR)
    expect(h.log).toMatchSnapshot()
  })
})

describe('completion', () => {
  it('notifies after a long run in the background and estimates missing usage', async () => {
    h.focused = false
    const { processor } = pipeline()
    await feed(processor, [
      c.created(),
      c.textStart(),
      c.text('A long answer that keeps going well beyond fifty characters in total.'),
      c.textEnd('A long answer that keeps going well beyond fifty characters in total.')
    ])
    vi.setSystemTime(new Date('2026-01-02T03:05:05.000Z'))
    await feed(processor, [
      done({
        usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
        metrics: { completion_tokens: 0, time_completion_millsec: 1000 }
      })
    ])
    expect(reply()).toMatchObject({ usage: { total_tokens: 150 }, metrics: { completion_tokens: 50 } })
    expect(h.log).toMatchSnapshot()
  })

  it('completes before the usage estimate arrives', async () => {
    let release!: (value: unknown) => void
    h.usage = new Promise((resolve) => (release = resolve))
    const { processor } = pipeline()
    await feed(processor, [
      c.created(),
      c.textStart(),
      c.text('OpenCode finished'),
      c.textEnd('OpenCode finished'),
      done({
        usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
        metrics: { completion_tokens: 0, time_completion_millsec: 1000 }
      })
    ])
    expect(reply()).toMatchObject({ status: AssistantMessageStatus.SUCCESS, usage: { total_tokens: 0 } })
    release({ prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 })
    await settle()
    await settle()
    expect(reply()).toMatchObject({ usage: { total_tokens: 150 }, metrics: { completion_tokens: 50 } })
  })

  it('takes completion tokens from usage and never estimates for OpenRouter', async () => {
    const { processor } = pipeline(assistantWith('openrouter'))
    await feed(processor, [
      c.created(),
      c.textStart(),
      c.text('x'),
      c.textEnd('x'),
      done({
        usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 0 },
        metrics: { completion_tokens: 0, time_completion_millsec: 5 }
      })
    ])
    expect(reply().metrics?.completion_tokens).toBe(3)
    expect(h.log.some((entry: any) => entry.estimateUsage)).toBe(false)
    expect(h.log).toMatchSnapshot()
  })

  it('writes the generic fallback when nothing visible came back, and none after an image', async () => {
    const { processor } = pipeline()
    await feed(processor, [c.created(), done({ usage })])
    expect(blockOf(MessageBlockType.MAIN_TEXT)?.content).toContain('本轮模型未返回可见正文')
    expect(h.log).toMatchSnapshot()
  })

  it('reports an explanation after tools that all succeeded', async () => {
    const { processor } = pipeline()
    await feed(processor, [
      c.created(),
      c.toolPending({ id: 't', tool: tool('ok'), arguments: {}, status: 'pending' }),
      c.toolDone({ id: 't', tool: tool('ok'), arguments: {}, status: 'done', response: 'fine' }),
      done({ usage }),
      { type: ChunkType.LLM_RESPONSE_COMPLETE, response: { usage } }
    ])
    expect(blockOf(MessageBlockType.MAIN_TEXT)?.content).toContain('工具已执行')
    expect(h.log).toMatchSnapshot()
  })

  it('finishes a non-success status without fallback or naming', async () => {
    const { callbacks } = pipeline()
    await callbacks.onLLMResponseCreated()
    await callbacks.onComplete(AssistantMessageStatus.PAUSED, undefined)
    await settle()
    expect(h.log).toMatchSnapshot()
  })
})

describe('block manager', () => {
  it('throttles same-type updates and writes through on type changes and completion', async () => {
    const { blockManager } = pipeline()
    blockManager.smartBlockUpdate('b1', { content: 'a' } as any, MessageBlockType.MAIN_TEXT)
    blockManager.smartBlockUpdate('b1', { content: 'ab' } as any, MessageBlockType.MAIN_TEXT)
    expect(blockManager.lastBlockType).toBeNull()
    blockManager.lastBlockType = MessageBlockType.MAIN_TEXT
    blockManager.smartBlockUpdate('b2', { content: 't' } as any, MessageBlockType.THINKING)
    expect(blockManager.activeBlockInfo).toEqual({ id: 'b2', type: MessageBlockType.THINKING })
    blockManager.smartBlockUpdate('b2', { content: 'tt' } as any, MessageBlockType.THINKING, true)
    expect(blockManager.activeBlockInfo).toBeNull()
    expect(blockManager.hasInitialPlaceholder).toBe(false)
    expect(blockManager.initialPlaceholderBlockId).toBeNull()
    blockManager.activeBlockInfo = { id: 'p', type: MessageBlockType.UNKNOWN }
    expect(blockManager.initialPlaceholderBlockId).toBe('p')
    h.store.dispatch(messagesSlice.actions.removeMessage({ topicId: TOPIC, messageId: MSG }))
    await blockManager.handleBlockTransition(
      { id: 'late', messageId: MSG, type: MessageBlockType.MAIN_TEXT } as any,
      MessageBlockType.MAIN_TEXT
    )
    expect(h.log).toMatchSnapshot()
  })
})
