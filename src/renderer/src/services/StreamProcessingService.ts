/**
 * Turns the chunks of a streamed reply into calls of the reply's handlers. Each chunk type maps
 * to one handler; missing handlers are skipped. A handler that throws is reported through
 * `onError`, so one broken handler ends the reply instead of the stream.
 */
import { loggerService } from '@logger'
import type * as T from '@renderer/types'
import type { Chunk } from '@renderer/types/chunk'
import { ChunkType } from '@renderer/types/chunk'
import type { Response as ReplyResponse } from '@renderer/types/newMessage'
import { AssistantMessageStatus } from '@renderer/types/newMessage'

const log = loggerService.withContext('StreamProcessingService')

type ToolCallUpdate = T.MCPToolResponse | T.NormalToolResponse
type FoundVideo = { type: 'url' | 'path'; content: string }

/** Handlers a reply can provide; every one is optional. */
export interface StreamProcessorCallbacks {
  onLLMResponseCreated?(): void
  onTextStart?(): void
  /** `text` is the whole answer so far. */
  onTextChunk?(text: string): void
  onTextComplete?(finalText: string): void
  onThinkingStart?(): void
  onThinkingChunk?(text: string, elapsedMs?: number): void
  onThinkingComplete?(finalText: string, elapsedMs?: number): void
  onToolCallPending?(update: ToolCallUpdate): void
  onToolCallInProgress?(update: ToolCallUpdate): void
  onToolCallComplete?(update: ToolCallUpdate): void
  /** Partial arguments of a call that is still being written. */
  onToolArgumentStreaming?(update: ToolCallUpdate): void
  onExternalToolInProgress?(): void
  onExternalToolComplete?(result: T.ExternalToolResult): void | Promise<void>
  /** The provider's own web search started / returned results. */
  onLLMWebSearchInProgress?(): void
  onLLMWebSearchComplete?(result: T.WebSearchResponse): void
  getCitationBlockId?(): string | null
  setCitationBlockId?(id: string): void
  onImageCreated?(): void
  onImageDelta?(image: T.GenerateImageResponse): void
  onImageGenerated?(image?: T.GenerateImageResponse): void
  onLLMResponseComplete?(response?: ReplyResponse): void
  onError?(error: any): void
  /** The reply is over (a successful end; failures arrive through onError). Awaited. */
  onComplete?(status: AssistantMessageStatus, response?: ReplyResponse): void | Promise<void>
  onVideoSearched?(video?: FoundVideo, metadata?: Record<string, any>): void
  onBlockCreated?(): void
}

type HandlerName = keyof StreamProcessorCallbacks
type Route = (handlers: StreamProcessorCallbacks, chunk: any) => unknown

/** Calls handler `name` with the arguments `pick` takes from the chunk. */
const to =
  (name: HandlerName, pick: (chunk: any) => unknown[] = () => []): Route =>
  (handlers, chunk) =>
    (handlers[name] as ((...params: unknown[]) => unknown) | undefined)?.(...pick(chunk))

/** Calls handler `name` once for every tool response the chunk carries. */
const toEach =
  (name: 'onToolCallPending' | 'onToolCallInProgress' | 'onToolCallComplete' | 'onToolArgumentStreaming'): Route =>
  (handlers, chunk: { responses: ToolCallUpdate[] }) => {
    const handler = handlers[name]
    if (handler) for (const update of chunk.responses) handler(update)
  }

const ROUTES: Partial<Record<ChunkType, Route>> = {
  [ChunkType.BLOCK_COMPLETE]: (handlers, chunk) =>
    handlers.onComplete?.(AssistantMessageStatus.SUCCESS, chunk?.response),
  [ChunkType.LLM_RESPONSE_CREATED]: to('onLLMResponseCreated'),
  [ChunkType.TEXT_START]: to('onTextStart'),
  [ChunkType.TEXT_DELTA]: to('onTextChunk', (chunk) => [chunk.text]),
  [ChunkType.TEXT_COMPLETE]: to('onTextComplete', (chunk) => [chunk.text]),
  [ChunkType.THINKING_START]: to('onThinkingStart'),
  [ChunkType.THINKING_DELTA]: to('onThinkingChunk', (chunk) => [chunk.text, chunk.thinking_millsec]),
  [ChunkType.THINKING_COMPLETE]: to('onThinkingComplete', (chunk) => [chunk.text, chunk.thinking_millsec]),
  [ChunkType.MCP_TOOL_PENDING]: toEach('onToolCallPending'),
  [ChunkType.MCP_TOOL_IN_PROGRESS]: toEach('onToolCallInProgress'),
  [ChunkType.MCP_TOOL_COMPLETE]: toEach('onToolCallComplete'),
  [ChunkType.MCP_TOOL_STREAMING]: toEach('onToolArgumentStreaming'),
  [ChunkType.EXTERNEL_TOOL_IN_PROGRESS]: to('onExternalToolInProgress'),
  [ChunkType.EXTERNEL_TOOL_COMPLETE]: to('onExternalToolComplete', (chunk) => [chunk.external_tool]),
  [ChunkType.LLM_WEB_SEARCH_IN_PROGRESS]: to('onLLMWebSearchInProgress'),
  [ChunkType.LLM_WEB_SEARCH_COMPLETE]: to('onLLMWebSearchComplete', (chunk) => [chunk.llm_web_search]),
  [ChunkType.IMAGE_CREATED]: to('onImageCreated'),
  [ChunkType.IMAGE_DELTA]: to('onImageDelta', (chunk) => [chunk.image]),
  [ChunkType.IMAGE_COMPLETE]: to('onImageGenerated', (chunk) => [chunk.image]),
  [ChunkType.LLM_RESPONSE_COMPLETE]: to('onLLMResponseComplete', (chunk) => [chunk.response]),
  [ChunkType.ERROR]: to('onError', (chunk) => [chunk.error]),
  [ChunkType.VIDEO_SEARCHED]: to('onVideoSearched', (chunk) => [chunk.video, chunk.metadata]),
  [ChunkType.BLOCK_CREATED]: to('onBlockCreated')
}

/**
 * A function that feeds one chunk to `handlers`. Only the end of the reply (`onComplete`) is
 * awaited; other handlers run to their first await and the next chunk may follow.
 */
export function createStreamProcessor(handlers: StreamProcessorCallbacks = {}) {
  return async (chunk: Chunk) => {
    try {
      const route = ROUTES[chunk.type]
      if (!route) {
        log.warn(`Unknown chunk type: ${chunk.type}`)
        return
      }
      const outcome = route(handlers, chunk)
      if (chunk.type === ChunkType.BLOCK_COMPLETE) await outcome
    } catch (error) {
      log.error('Error processing stream chunk:', error as Error)
      handlers.onError?.(error)
    }
  }
}
