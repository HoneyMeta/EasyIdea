/**
 * One assistant reply, from request to saved message: picks the conversation context, wires the
 * stream handlers to the store, relays OpenCode parts, session id, questions, permissions and
 * todos of the run, and makes the reply stoppable (by the question's id, the topic's id or a
 * caller signal).
 */
import { loggerService } from '@logger'
import {
  extractVisibleTextFromOpenCodeParts,
  OpenCodeMessagePartsBuilder
} from '@renderer/pages/project/plan-mode/openCodeMessageParts'
import { transformMessagesAndFetch } from '@renderer/services/ApiService'
import { BlockManager } from '@renderer/services/messageStreaming/BlockManager'
import { createCallbacks } from '@renderer/services/messageStreaming/callbacks'
import {
  openCodeConversationBridge,
  type OpenCodeConversationEvent
} from '@renderer/services/OpenCodeConversationBridge'
import StreamActivityTracker from '@renderer/services/StreamActivityTracker'
import { createStreamProcessor, type StreamProcessorCallbacks } from '@renderer/services/StreamProcessingService'
import store from '@renderer/store'
import {
  createLocalPlanDecisionRequest,
  type OpenCodeSessionPermissionRequest,
  type OpenCodeSessionQuestionRequest,
  openCodeSessionRequestsActions
} from '@renderer/store/openCodeSessionRequests'
import type { Assistant, MCPServer, ProjectModuleKey } from '@renderer/types'
import type { Chunk } from '@renderer/types/chunk'
import type { Message } from '@renderer/types/newMessage'
import { addAbortController, removeAbortController } from '@renderer/utils/abortController'
import {
  getMessageOpenCodeParts,
  mergeMessageOpenCodeParts,
  mergeMessageOpenCodeReview,
  mergeMessageOpenCodeSessionId,
  type OpenCodeReview
} from '@renderer/utils/opencodeMessageParts'
import {
  extractOpenCodeReviewFromParts,
  mergeOpenCodeReviews,
  normalizeOpenCodeReviewDiffs
} from '@renderer/utils/opencodeToolMetadata'
import { waitForTopicQueue } from '@renderer/utils/queue'
import type { OpenCodeMemoryConversationConfig } from '@shared/openCodeMemory'
import { defaultAppHeaders } from '@shared/utils'

import type { AppDispatch, RootState } from '../index'
import { newMessagesActions, selectMessagesForTopic } from '../newMessage'
import { cancelThrottledBlockUpdate, throttledBlockUpdate } from './blockThrottle'
import { saveUpdatedBlockToDB, saveUpdatesToDB } from './messagePersistence'

const log = loggerService.withContext('AssistantReply')

const { setTopicFulfilled, setTopicLoading, updateMessage: patchMessage } = newMessagesActions

type GetState = () => RootState

/** Where and how a reply runs; set by the surfaces that send through OpenCode. */
export type MessageSendRuntimeContext = {
  agentOverride?: string
  abortSignal?: AbortSignal
  chatMode?: 'vibe' | 'plan'
  projectId?: string
  moduleKey?: ProjectModuleKey
  sessionId?: string
  mcpServers?: MCPServer[]
  memory?: OpenCodeMemoryConversationConfig
  workingDirectory?: string
  surface?: 'assistant' | 'research-claw'
  surfaceSessionKey?: string
  remoteChannel?: 'feishu' | 'dingtalk'
  remoteConversationId?: string
}

/** Model request timeout handed to the request layer. */
const REQUEST_TIMEOUT_MS = 30000

/** Marks the topic idle once every queued reply of it has finished. */
export async function finishTopicLoading(topicId: string) {
  const queueDone = waitForTopicQueue(topicId)
  await queueDone
  StreamActivityTracker.markGenerationEnd(topicId)
  store.dispatch(setTopicLoading({ topicId, loading: false }))
  store.dispatch(setTopicFulfilled({ topicId, fulfilled: true }))
}

const isSettled = (message?: Message) => !!message && !message.status?.includes('ing')

/**
 * The messages the model sees: everything up to the question being answered, without messages
 * still in progress. Without the question it falls back to the messages before the reply.
 */
function conversationFor(getState: () => RootState, topicId: string, reply: Message): Message[] {
  const topicMessages = selectMessagesForTopic(getState(), topicId)
  const questionAt = topicMessages.findIndex((message) => message?.id === reply.askId)
  let context: Message[]
  if (questionAt !== -1) {
    context = topicMessages.slice(0, questionAt + 1).filter(isSettled)
  } else {
    log.error(`Question ${reply.askId} of reply ${reply.id} is missing; using the messages before the reply`)
    const replyAt = topicMessages.findIndex((message) => message?.id === reply.id)
    context = (replyAt !== -1 ? topicMessages.slice(0, replyAt) : topicMessages).filter(isSettled)
  }
  if (context.length === 0 && reply.askId) {
    const question = getState().messages.entities[reply.askId]
    if (question) context = [question]
  }
  return context
}

/** Sessions report their own id on questions and permissions; read it when it is a string. */
const sessionIdOf = (request: unknown) => {
  const id = request && typeof request === 'object' ? (request as { sessionID?: unknown }).sessionID : undefined
  return typeof id === 'string' ? id : undefined
}

/** Files a request from another session (a sub-agent) under the surface's own session. */
function underSurface<T extends object>(request: unknown, surfaceKey: string): T | undefined {
  const ownId = sessionIdOf(request)
  if (!request || !ownId) return undefined
  const moved = ownId !== surfaceKey ? { sourceSessionID: ownId, sessionID: surfaceKey } : {}
  return { ...(request as T), ...moved }
}

/**
 * Streams one assistant reply into `reply` (a new or reset assistant message already in the
 * store). The topic's prompt is appended to the assistant's.
 */
export async function streamAssistantReply(
  dispatch: AppDispatch,
  getState: GetState,
  topicId: string,
  baseAssistant: Assistant,
  reply: Message,
  runtimeContext?: MessageSendRuntimeContext
) {
  const topicPrompt = baseAssistant.topics.find((topic) => topic.id === topicId)?.prompt
  const assistant = topicPrompt
    ? { ...baseAssistant, prompt: `${baseAssistant.prompt}\n${topicPrompt}` }
    : baseAssistant
  const replyId = reply.id
  const questionId = reply.askId
  let handlers: StreamProcessorCallbacks = {}

  // stoppable from the moment it is queued, also while the request is being prepared
  const stop = new AbortController()
  const stopReply = () => stop.abort()
  if (questionId) {
    log.silly('Add Abort Controller (early registration)', { id: questionId })
    addAbortController(questionId, stopReply)
  }
  addAbortController(topicId, stopReply)

  const callerSignal = runtimeContext?.abortSignal
  const followCaller = () => stop.abort(callerSignal?.reason ?? 'aborted')
  if (callerSignal?.aborted) followCaller()
  else callerSignal?.addEventListener('abort', followCaller, { once: true })

  const surfaceSessionKey = runtimeContext?.surfaceSessionKey?.trim() || undefined
  const clearOpenCodeSurfaceRequestState = (reason: string) => {
    if (!surfaceSessionKey) return
    dispatch(openCodeSessionRequestsActions.sessionCleared({ sessionId: surfaceSessionKey }))
    log.debug('Cleared OpenCode surface request state', { reason, sessionId: surfaceSessionKey, topicId })
  }
  const releaseOpenCodeSurfaceRequestState = (reason: string, keep: { preserveSessionRequests?: boolean } = {}) => {
    if (!keep.preserveSessionRequests) clearOpenCodeSurfaceRequestState(reason)
    dispatch(setTopicLoading({ topicId, loading: false }))
  }
  const releaseStopHooks = () => {
    callerSignal?.removeEventListener('abort', followCaller)
    if (questionId) removeAbortController(questionId, stopReply)
    removeAbortController(topicId, stopReply)
  }

  /** Applies `providerMetadata` to the reply, and saves it when `persist` is set. */
  const setProviderMetadata = async (
    merge: (current: Message['providerMetadata']) => Message['providerMetadata'],
    persist: boolean
  ) => {
    const current = getState().messages.entities[replyId]
    if (!current) return
    const providerMetadata = merge(current.providerMetadata)
    dispatch(patchMessage({ topicId, messageId: replyId, updates: { providerMetadata } }))
    if (persist) await saveUpdatesToDB(replyId, topicId, { providerMetadata }, [])
  }

  try {
    dispatch(setTopicLoading({ topicId, loading: true }))
    clearOpenCodeSurfaceRequestState('assistant-generation-start')

    const parts = new OpenCodeMessagePartsBuilder()
    let sessionId: string | undefined
    let askedQuestion = false
    let keepRequestsAfterRun = false

    const rememberSessionId = async (candidate: string) => {
      const id = candidate.trim()
      if (!id || id === sessionId) return
      sessionId = id
      await setProviderMetadata((current) => mergeMessageOpenCodeSessionId(current, id), true)
    }

    const syncParts = (persist = false) =>
      setProviderMetadata((current) => mergeMessageOpenCodeParts(current, parts.getParts()), persist)

    /** Stores the run's file changes on the reply (assistant surface only). */
    const syncReview = async () => {
      if (runtimeContext?.surface !== 'assistant') return
      const id = sessionId?.trim()
      const current = id ? getState().messages.entities[replyId] : undefined
      if (!id || !current) return
      const workingDirectory = runtimeContext?.workingDirectory
      const stamp = { sessionId: id, timestamp: Date.now(), workingDirectory }
      const fromParts = extractOpenCodeReviewFromParts(getMessageOpenCodeParts(current), stamp)
      let fromSession: OpenCodeReview | undefined
      try {
        const diffs = normalizeOpenCodeReviewDiffs(
          await openCodeConversationBridge.getSessionDiff({ sessionId: id, workingDirectory })
        )
        if (diffs.length > 0) fromSession = { diffs, sessionId: id, timestamp: Date.now(), workingDirectory }
      } catch (error) {
        log.warn('Failed to sync OpenCode session review diff', error as Error)
      }
      const review = mergeOpenCodeReviews(fromSession, fromParts)
      if (!review) return
      try {
        await setProviderMetadata((latest) => mergeMessageOpenCodeReview(latest, review), true)
      } catch (error) {
        log.warn('Failed to persist OpenCode session review diff', error as Error)
      }
    }

    const onOpenCodeEvent = (event: OpenCodeConversationEvent) => {
      if (!surfaceSessionKey) return
      const reportedId = event.sessionId?.trim()
      if (reportedId) void rememberSessionId(reportedId)
      const { requestId, conversationKey } = event
      const sessionScope = { sessionId: surfaceSessionKey }

      switch (event.type) {
        case 'started':
          dispatch(openCodeSessionRequestsActions.runStarted({ conversationKey, requestId, ...sessionScope }))
          return
        case 'question': {
          const question = underSurface<OpenCodeSessionQuestionRequest>(event.question, surfaceSessionKey)
          if (!question) return
          askedQuestion = true
          dispatch(openCodeSessionRequestsActions.questionAsked(question))
          return
        }
        case 'permission': {
          const permission = underSurface<OpenCodeSessionPermissionRequest>(event.permission, surfaceSessionKey)
          if (permission) dispatch(openCodeSessionRequestsActions.permissionAsked(permission))
          return
        }
        case 'todo':
          dispatch(openCodeSessionRequestsActions.todosUpdated({ ...sessionScope, todos: event.todos || [] }))
          return
        case 'complete':
        case 'cancelled':
        case 'error':
          dispatch(openCodeSessionRequestsActions.runFinished(sessionScope))
          return
        default:
      }
    }

    const writers = { saveUpdatedBlockToDB, saveUpdatesToDB, throttledBlockUpdate, cancelThrottledBlockUpdate }
    const blockManager = new BlockManager({ dispatch, getState, ...writers, assistantMsgId: replyId, topicId })
    const context = conversationFor(getState, topicId, reply)

    handlers = createCallbacks({
      blockManager,
      dispatch,
      getState,
      topicId,
      assistantMsgId: replyId,
      saveUpdatesToDB,
      assistant
    })
    const { onComplete: finishReply, onError: failReply } = handlers
    handlers.onComplete = async (status, response) => {
      void syncParts(true)
      // a plan run that asked nothing gets a local "implement this plan?" question
      let keepRequests = false
      if (runtimeContext?.chatMode === 'plan' && surfaceSessionKey && !askedQuestion) {
        const planText = extractVisibleTextFromOpenCodeParts(parts.getParts())
        if (planText) {
          log.debug('Created local fallback plan question', {
            planTextLength: planText.length,
            sessionId: surfaceSessionKey
          })
          dispatch(
            openCodeSessionRequestsActions.questionAsked(createLocalPlanDecisionRequest(surfaceSessionKey, planText))
          )
          keepRequests = true
          keepRequestsAfterRun = true
        }
      }
      await Promise.resolve(finishReply?.(status, response)).catch((error) =>
        log.error('Error in onComplete callback:', error as Error)
      )
      releaseOpenCodeSurfaceRequestState('assistant-generation-complete', { preserveSessionRequests: keepRequests })
    }
    handlers.onError = (error) => {
      void syncParts(true)
      releaseOpenCodeSurfaceRequestState('assistant-generation-error')
      void Promise.resolve(failReply?.(error)).catch((failure) =>
        log.error('Error in onError callback:', failure as Error)
      )
    }

    const processChunk = createStreamProcessor(handlers)
    // every chunk also feeds the stalled-tool detection (useToolStallWarning)
    const onChunk = async (chunk: Chunk) => {
      StreamActivityTracker.recordChunk(topicId, chunk)
      return processChunk(chunk)
    }

    const request = {
      messages: context,
      assistant,
      agentOverride: runtimeContext?.agentOverride,
      topicId,
      chatMode: runtimeContext?.chatMode,
      onOpenCodeChunk: (chunk) => {
        if (parts.handleChunk(chunk)) void syncParts(false)
      },
      onOpenCodeEvent,
      projectId: runtimeContext?.projectId,
      moduleKey: runtimeContext?.moduleKey,
      sessionId: runtimeContext?.sessionId,
      mcpServers: runtimeContext?.mcpServers,
      memory: runtimeContext?.memory,
      workingDirectory: runtimeContext?.workingDirectory,
      surface: runtimeContext?.surface,
      remoteChannel: runtimeContext?.remoteChannel,
      remoteConversationId: runtimeContext?.remoteConversationId,
      surfaceSessionKey,
      assistantMsgId: replyId,
      options: { signal: stop.signal, timeout: REQUEST_TIMEOUT_MS, headers: defaultAppHeaders() }
    }
    await transformMessagesAndFetch(request, onChunk)
    releaseOpenCodeSurfaceRequestState('assistant-generation-complete', {
      preserveSessionRequests: keepRequestsAfterRun
    })
    await syncReview()
  } catch (error) {
    log.error('Error in streamAssistantReply:', error as Error)
    // the queue must move on: fail the reply and release the topic whatever happens
    try {
      handlers.onError?.(error)
    } catch (failure) {
      log.error('Error in onError callback:', failure as Error)
    } finally {
      releaseOpenCodeSurfaceRequestState('assistant-generation-catch')
    }
  } finally {
    releaseStopHooks()
  }
}
