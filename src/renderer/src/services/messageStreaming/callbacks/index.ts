/**
 * The stream handlers of one assistant reply, assembled from the per-concern groups. The
 * result is handed to createStreamProcessor.
 */
import type { Assistant } from '@renderer/types'

import type { StreamProcessorCallbacks } from '../../StreamProcessingService'
import type { BlockManager } from '../BlockManager'
import { createCitationHandlers } from './citations'
import type { ReplyContext, SaveReplyUpdates } from './context'
import { createImageHandlers, createVideoHandlers } from './media'
import { createLifecycleHandlers } from './replyLifecycle'
import { createTextHandlers, createThinkingHandlers } from './textAndThinking'
import { createToolHandlers } from './toolCalls'

interface ReplyStreamDeps {
  readonly blockManager: BlockManager
  readonly dispatch: any
  readonly getState: any
  readonly topicId: string
  /** The assistant message being streamed. */
  readonly assistantMsgId: string
  readonly saveUpdatesToDB: SaveReplyUpdates
  readonly assistant: Assistant
}

export function createCallbacks(deps: ReplyStreamDeps) {
  const ctx: ReplyContext = {
    blocks: deps.blockManager,
    dispatch: deps.dispatch,
    getState: deps.getState,
    topicId: deps.topicId,
    messageId: deps.assistantMsgId,
    saveUpdates: deps.saveUpdatesToDB
  }

  // creation order matters only for the run start time, taken by the lifecycle group
  const thinking = createThinkingHandlers(ctx)
  const lifecycle = createLifecycleHandlers(ctx, { assistant: deps.assistant, thinkingProgress: thinking.progress })
  const tools = createToolHandlers(ctx)
  const images = createImageHandlers(ctx)
  const citations = createCitationHandlers(ctx)
  const videos = createVideoHandlers(ctx)
  const text = createTextHandlers(ctx, {
    citationFromSearch: citations.citationBlockId,
    citationFromTool: tools.citationBlockId
  })

  return {
    ...lifecycle,
    ...text,
    onThinkingStart: thinking.onThinkingStart,
    onThinkingChunk: thinking.onThinkingChunk,
    onThinkingComplete: thinking.onThinkingComplete,
    onToolCallPending: tools.onToolCallPending,
    onToolArgumentStreaming: tools.onToolArgumentStreaming,
    onToolCallComplete: tools.onToolCallComplete,
    ...images,
    ...videos,
    onExternalToolInProgress: citations.onExternalToolInProgress,
    onExternalToolComplete: citations.onExternalToolComplete,
    onLLMWebSearchInProgress: citations.onLLMWebSearchInProgress,
    onLLMWebSearchComplete: citations.onLLMWebSearchComplete,
    getCitationBlockId: citations.citationBlockId,
    setCitationBlockId: citations.setCitationBlockId
  } satisfies StreamProcessorCallbacks
}
