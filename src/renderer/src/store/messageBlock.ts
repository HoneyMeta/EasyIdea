/**
 * Message blocks (text, thinking, tool calls, citations, files, …) of the loaded messages, kept
 * in memory only. Every block that enters the store is first turned into plain serializable data.
 */
import type { WebSearchResultBlock } from '@anthropic-ai/sdk/resources'
import type OpenAI from '@easyidea/openai'
import type { GroundingMetadata } from '@google/genai'
import { createEntityAdapter, createSelector, createSlice, type PayloadAction } from '@reduxjs/toolkit'
import type { TodoItem, TodoWriteToolInput } from '@renderer/pages/home/Messages/Tools/MessageAgentTools/types'
import { newMessagesActions } from '@renderer/store/newMessage'
import type { BaseTool, Citation, NormalToolResponse } from '@renderer/types'
import type * as T from '@renderer/types'
import { WebSearchSource } from '@renderer/types'
import type { CitationMessageBlock, MessageBlock, ToolMessageBlock } from '@renderer/types/newMessage'
import { MessageBlockType } from '@renderer/types/newMessage'

import type { RootState } from './index'

// ---------------------------------------------------------------------------------------------
// Plain-data conversion
// ---------------------------------------------------------------------------------------------

/**
 * A serializable copy of `value`: errors become `{ name, message, stack }`, dates ISO strings,
 * maps plain objects, sets arrays and functions a `[Function name]` label. Objects seen before
 * (cycles, shared references) reuse the copy made the first time.
 */
function toPlainData(value: unknown, copies: WeakMap<object, unknown>): unknown {
  if (value instanceof Error) {
    const { name, message, stack } = value
    return { name: name || null, message: message || null, stack: stack || null }
  }
  if (value === null || value === undefined) return value
  switch (typeof value) {
    case 'string':
    case 'number':
    case 'boolean':
      return value
    case 'function':
      return `[Function ${value.name || 'anonymous'}]`
    case 'object':
      break
    default:
      return String(value)
  }
  if (value instanceof Date) return value.toISOString()
  if (Array.isArray(value)) return value.map((item) => toPlainData(item, copies))
  if (copies.has(value)) return copies.get(value)
  if (value instanceof Map) {
    return Object.fromEntries([...value.entries()].map(([key, item]) => [key, toPlainData(item, copies)]))
  }
  if (value instanceof Set) return [...value.values()].map((item) => toPlainData(item, copies))
  const copy: Record<string, unknown> = {}
  copies.set(value, copy)
  for (const [key, item] of Object.entries(value)) copy[key] = toPlainData(item, copies)
  return copy
}

const plain = <V>(value: V): V => toPlainData(value, new WeakMap()) as V

// ---------------------------------------------------------------------------------------------
// Slice
// ---------------------------------------------------------------------------------------------

const adapter = createEntityAdapter<MessageBlock>()

type LoadingState = 'idle' | 'loading' | 'succeeded' | 'failed'

const initialState = adapter.getInitialState({ loadingState: 'idle' as LoadingState, error: null as string | null })

// @ts-ignore the block union is too deep for the slice inference
export const messageBlocksSlice = createSlice({
  name: 'messageBlocks',
  initialState,
  reducers: {
    upsertOneBlock: (state, { payload }: PayloadAction<MessageBlock>) => {
      adapter.upsertOne(state, plain(payload))
    },
    upsertManyBlocks: (state, { payload }: PayloadAction<MessageBlock[]>) => {
      adapter.upsertMany(state, payload.map(plain))
    },
    /** Payload: a block id. */
    removeOneBlock: adapter.removeOne,
    /** Payload: block ids. */
    removeManyBlocks: adapter.removeMany,
    removeAllBlocks: adapter.removeAll,
    setMessageBlocksLoading: (state, { payload }: PayloadAction<'idle' | 'loading'>) => {
      state.loadingState = payload
      state.error = null
    },
    setMessageBlocksError: (state, { payload }: PayloadAction<string>) => {
      Object.assign(state, { loadingState: 'failed', error: payload })
    },
    updateOneBlock: (state, { payload }: PayloadAction<{ id: string; changes: Partial<MessageBlock> }>) => {
      adapter.updateOne(state, { ...payload, changes: plain(payload.changes) })
    }
  },
  extraReducers: (builder) => {
    // Switching topics re-normalises every block held so far.
    builder.addCase(newMessagesActions.setCurrentTopicId, (state) => {
      const blocks = Object.values(state.entities).filter((block): block is MessageBlock => Boolean(block))
      adapter.setAll(state, blocks.map(plain))
    })
  }
})

const { actions } = messageBlocksSlice
export const { upsertOneBlock, upsertManyBlocks, removeOneBlock, removeManyBlocks, removeAllBlocks } = actions
export const { setMessageBlocksLoading, setMessageBlocksError, updateOneBlock } = actions

export const messageBlocksSelectors = adapter.getSelectors<RootState>((root) => root.messageBlocks)

// ---------------------------------------------------------------------------------------------
// Citations
// ---------------------------------------------------------------------------------------------

/** A citation before numbering (sources may add fields of their own). */
type Source = Omit<Citation, 'number'> & { [extra: string]: unknown }

const fromWeb = (
  source: Pick<Citation, 'url'> &
    Partial<Omit<Citation, 'number' | 'showFavicon' | 'type'>> & { [extra: string]: unknown }
): Source => ({
  ...source,
  showFavicon: true,
  type: 'websearch'
})

/** The URL's host name, or undefined when the URL does not parse. */
function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname
  } catch {
    return undefined
  }
}

/** The host name, falling back to the URL itself. */
const hostOrUrl = (url: string) => hostOf(url) ?? url

/** Host name shown only for results that have no title. */
const hostIfUntitled = (url: string, title?: string) => (title ? undefined : hostOrUrl(url))

type SourceReader = (results: any) => Source[] | undefined

/** How each search source's raw results become citations. */
const readers: Partial<Record<WebSearchSource, SourceReader>> = {
  [WebSearchSource.GEMINI]: (results: GroundingMetadata) =>
    results?.groundingChunks?.map((chunk) =>
      fromWeb({ url: chunk?.web?.uri || '', title: chunk?.web?.title, metadata: results.groundingSupports })
    ),
  [WebSearchSource.OPENAI_RESPONSE]: (results: OpenAI.Responses.ResponseOutputText.URLCitation[]) =>
    results?.map(({ url, title }) => fromWeb({ url, title, hostname: hostIfUntitled(url, title) })),
  [WebSearchSource.OPENAI]: (results: OpenAI.Chat.Completions.ChatCompletionMessage.Annotation[]) =>
    results?.map(({ url_citation: { url, title } }) => fromWeb({ url, title, hostname: hostIfUntitled(url, title) })),
  [WebSearchSource.ANTHROPIC]: (results: WebSearchResultBlock[]) =>
    results?.map(({ url, title }) => fromWeb({ url, title, hostname: hostOrUrl(url) })),
  // Older stored results are plain URL strings.
  [WebSearchSource.PERPLEXITY]: (results: any[]) =>
    results?.map((result) => {
      const url = result.url || result
      return fromWeb({ url, title: result.title || hostOrUrl(url) })
    }),
  [WebSearchSource.GROK]: (results: T.AISDKWebSearchResult[]) => results?.map(fromAiSdkProviderSource),
  [WebSearchSource.OPENROUTER]: (results: T.AISDKWebSearchResult[]) => results?.map(fromAiSdkProviderSource),
  [WebSearchSource.ZHIPU]: (results: any[]) => results?.map((r) => fromWeb({ url: r.link || r.url, title: r.title })),
  [WebSearchSource.HUNYUAN]: (results: any[]) => results?.map((r) => fromWeb({ url: r.link || r.url, title: r.title })),
  [WebSearchSource.WEBSEARCH]: (results: T.WebSearchProviderResponse) =>
    results?.results?.map(({ url, title, content }) => fromWeb({ url, title, content })),
  [WebSearchSource.AISDK]: (results: T.AISDKWebSearchResult[]) =>
    results?.map(({ url, title, providerMetadata }) =>
      fromWeb({ url, title: title || hostOrUrl(url), providerMetadata })
    )
}

/** Grok/OpenRouter sources: a URL that does not parse keeps only the URL, shown as its host. */
function fromAiSdkProviderSource({ url, title, providerMetadata }: T.AISDKWebSearchResult): Source {
  const host = hostOf(url)
  if (host === undefined) return fromWeb({ url, hostname: url })
  return fromWeb({ url, title: title || host, content: providerMetadata?.['openrouter']?.content as string })
}

/** A stored memory reference, labelled by the start of its hash. */
const fromMemory = ({ hash, memory: text }: T.MemoryItem): Source => ({
  url: '',
  title: ['Memory', hash?.slice(0, 8)].join(' '),
  content: text,
  showFavicon: false,
  type: 'memory'
})

/**
 * The numbered citations of a citation block: its search results converted per source, then
 * its memory references. Search citations without a URL or with a repeated URL are dropped and
 * the rest numbered from 1.
 */
function citationsOf(block: CitationMessageBlock | undefined): Citation[] {
  const sources: Source[] = []
  const response = block?.response
  const read = response && readers[response.source]
  if (read) sources.push(...(read(response.results) || []))
  if (!block) return []
  if (Array.isArray(block.memories)) sources.push(...block.memories.map(fromMemory))
  const seenUrls = new Set<string>()
  const kept = sources.filter((source) => {
    if (source.type === 'memory') return true
    if (!source.url || seenUrls.has(source.url)) return false
    seenUrls.add(source.url)
    return true
  })
  return kept.map((source, index) => ({ ...source, number: index + 1 }))
}

const blockById = (root: RootState, blockId: string | undefined): MessageBlock | undefined =>
  blockId ? messageBlocksSelectors.selectById(root, blockId) : undefined

/** The numbered citations of a block; empty for blocks that are not citation blocks. */
export const selectFormattedCitationsByBlockId = createSelector([blockById], (block): Citation[] =>
  block?.type === MessageBlockType.CITATION ? citationsOf(block as CitationMessageBlock) : []
)

// ---------------------------------------------------------------------------------------------
// Pinned to-do list
// ---------------------------------------------------------------------------------------------

/** The tool response of a TodoWrite call, with its typed input. */
type TodoWriteCall = Omit<NormalToolResponse, 'tool' | 'arguments'> & {
  tool: BaseTool & { name: 'TodoWrite' }
  arguments: TodoWriteToolInput
}

type TodoWriteBlock = Omit<ToolMessageBlock, 'metadata'> & {
  metadata: Exclude<ToolMessageBlock['metadata'], undefined> & { rawMcpToolResponse: TodoWriteCall }
}

const isTodoWriteBlock = (block: MessageBlock | undefined): block is TodoWriteBlock =>
  block?.type === MessageBlockType.TOOL &&
  (block as ToolMessageBlock).metadata?.rawMcpToolResponse?.tool?.name === 'TodoWrite'

const isOpen = (todo: TodoItem) => todo.status === 'pending' || todo.status === 'in_progress'

/** What the pinned to-do panel above the input shows. */
export type ActiveTodoInfo = Record<'completedCount' | 'totalCount', number> & {
  /** The list of the latest TodoWrite call that still has open items. */
  todos: TodoItem[]
  /** The item in progress, else the first pending one. */
  activeTodo: TodoItem | undefined
  /** Every TodoWrite block of the topic, by message, so they can be deleted together. */
  blockIdsByMessage: { [messageId: string]: string[] }
}

/** The active to-do list of a topic, or undefined when no TodoWrite call has open items. */
export const selectActiveTodoInfo = createSelector(
  [
    (root: RootState) => root.messages.entities,
    (root: RootState) => root.messageBlocks.entities,
    (root: RootState) => root.messages.messageIdsByTopic,
    (_root: RootState, topicId: string) => topicId
  ],
  (messages, blocks, idsByTopic, topicId): ActiveTodoInfo | undefined => {
    const byMessage: ActiveTodoInfo['blockIdsByMessage'] = {}
    let latest: TodoItem[] | undefined
    for (const messageId of idsByTopic[topicId] ?? []) {
      for (const blockId of messages[messageId]?.blocks ?? []) {
        const block = blocks[blockId]
        if (!isTodoWriteBlock(block)) continue
        ;(byMessage[messageId] ??= []).push(blockId)
        const list = block.metadata.rawMcpToolResponse?.arguments?.todos
        if (list?.some(isOpen)) latest = list
      }
    }
    if (!latest) return undefined
    return {
      todos: latest,
      activeTodo:
        latest.find((todo) => todo.status === 'in_progress') ?? latest.find((todo) => todo.status === 'pending'),
      completedCount: latest.filter((todo) => todo.status === 'completed').length,
      totalCount: latest.length,
      blockIdsByMessage: byMessage
    }
  }
)

export default messageBlocksSlice.reducer
