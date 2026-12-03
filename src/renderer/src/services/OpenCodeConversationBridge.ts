import { loggerService } from '@logger'
import type { EasyIdeaDomainSessionContext } from '@shared/easyideaDomainMcp'
import type { OpenCodeMemoryConversationConfig } from '@shared/openCodeMemory'

import type { AiTaskCompletion } from './AiTaskCompletionNotifier'

const logger = loggerService.withContext('OpenCodeConversationBridge')

export type OpenCodeConversationTextPart = { type: 'text'; text: string }
export type OpenCodeConversationImagePart = { type: 'image'; image: string }
export type OpenCodeConversationFilePart = {
  type: 'file'
  filename?: string
  mime: string
  url: string
  metadata?: Record<string, any>
}
export type OpenCodeConversationContentPart =
  | OpenCodeConversationTextPart
  | OpenCodeConversationImagePart
  | OpenCodeConversationFilePart
export type OpenCodeConversationMessageContent = string | OpenCodeConversationContentPart[]

export type OpenCodeConversationMcpServer = {
  args?: string[]
  baseUrl?: string
  command?: string
  env?: Record<string, string>
  headers?: Record<string, string>
  id: string
  name: string
  oauth?: false | Record<string, string>
  timeout?: number
  type?: 'stdio' | 'sse' | 'streamableHttp' | 'inMemory'
}

export type OpenCodeConversationChunk = {
  type: string
  body?: string
  id?: string
  text?: string
  delta?: string
  status?: string
  title?: string
  toolCallId?: string
  toolName?: string
  input?: Record<string, any>
  output?: unknown
  error?: unknown
  providerMetadata?: Record<string, any>
}

export type OpenCodeConversationTodoItem = {
  activeForm?: string
  content?: string
  status?: string
}

type StartInput = {
  agent?: string
  abortSignal?: AbortSignal
  conversationKey?: string
  domainContext?: EasyIdeaDomainSessionContext
  enableWebSearch?: boolean
  memory?: OpenCodeMemoryConversationConfig
  mcpServers?: OpenCodeConversationMcpServer[]
  messages: Array<{ role: 'user' | 'assistant'; content: OpenCodeConversationMessageContent }>
  modelId: string
  onChunk?: (chunk: OpenCodeConversationChunk) => void
  onEvent?: (event: OpenCodeConversationEvent) => void
  onText?: (text: string) => void
  sessionId?: string
  sessionTitle?: string
  systemPrompt: string
  workingDirectory?: string
}

type SendFollowupInput = {
  agent?: string
  conversationKey?: string
  domainContext?: EasyIdeaDomainSessionContext
  enableWebSearch?: boolean
  memory?: OpenCodeMemoryConversationConfig
  mcpServers?: OpenCodeConversationMcpServer[]
  messages: Array<{ role: 'user' | 'assistant'; content: OpenCodeConversationMessageContent }>
  modelId: string
  sessionId: string
  systemPrompt?: string
  workingDirectory?: string
}

type EnsureSessionInput = {
  conversationKey?: string
  memory?: OpenCodeMemoryConversationConfig
  modelId: string
  sessionId?: string
  sessionTitle?: string
  workingDirectory?: string
}

type ListSessionsInput = {
  /** true=需要包含已归档会话；归档态过滤由调用方按 time.archived 进行 */
  archived?: boolean
  includeAllDirectories?: boolean
  limit?: number
  roots?: boolean
  search?: string
  workingDirectory?: string
}

type ListMessagesInput = {
  limit?: number
  sessionId: string
  workingDirectory?: string
}

type ResolveModelLimitsInput = {
  modelId: string
}

type UpdateSessionInput = {
  sessionId: string
  title?: string
  workingDirectory?: string
}

type DeleteSessionInput = {
  sessionId: string
  workingDirectory?: string
}

type CompactSessionInput = {
  modelId: string
  sessionId: string
  workingDirectory?: string
}

type RevertSessionInput = {
  messageId: string
  sessionId: string
  workingDirectory?: string
}

type UnrevertSessionInput = {
  sessionId: string
  workingDirectory?: string
}

type GetSessionDiffInput = {
  sessionId: string
  workingDirectory?: string
}

export type OpenCodeSessionDiff = {
  additions: number
  after?: string
  before?: string
  deletions: number
  file: string
  patch?: string
  status?: 'added' | 'deleted' | 'modified'
}

type ReplyPermissionInput = {
  conversationKey?: string
  message?: string
  reply: 'always' | 'once' | 'reject'
  requestId: string
  sessionId?: string
  workingDirectory?: string
}

type ReplyQuestionInput = {
  answers?: string[][]
  conversationKey?: string
  reject?: boolean
  requestId: string
  sessionId?: string
  workingDirectory?: string
}

export type OpenCodeConversationEvent = {
  requestId: string
  type: 'started' | 'text-delta' | 'chunk' | 'todo' | 'permission' | 'question' | 'complete' | 'cancelled' | 'error'
  chunk?: OpenCodeConversationChunk | Record<string, unknown>
  conversationKey?: string
  delta?: string
  error?: string
  permission?: Record<string, unknown>
  question?: Record<string, unknown>
  sessionId?: string
  text?: string
  todos?: OpenCodeConversationTodoItem[]
}

export type OpenCodeConversationError = Error & {
  errorCode?: string
  metadata?: Record<string, unknown>
  responseBody?: string
  responseJson?: Record<string, unknown>
  retryable?: boolean
  statusCode?: number
  uiHandled?: boolean
  userMessage?: string
}

type PendingRequest = {
  abortCleanup?: () => void
  onChunk?: (chunk: OpenCodeConversationChunk) => void
  onEvent?: (payload: OpenCodeConversationEvent) => void
  onText?: (text: string) => void
  reject: (reason?: unknown) => void
  resolve: (value: { sessionId?: string; text: string }) => void
  lastFlushedText?: string
  sessionId?: string
  text: string
  textFlushTimer?: ReturnType<typeof setTimeout>
}

const START_REQUEST_TIMEOUT_MS = 15_000
const FIRST_EVENT_TIMEOUT_MS = 30_000
const TEXT_EVENT_FLUSH_MS = 16

function createRequestId() {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID()
  }

  return `oc-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function asPlainRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined
  }

  return value as Record<string, unknown>
}

function parseJsonRecord(value: string | undefined): Record<string, unknown> | undefined {
  if (!value) {
    return undefined
  }

  try {
    return asPlainRecord(JSON.parse(value))
  } catch {
    return undefined
  }
}

function extractUserMessage(primaryMessage: string, responseJson?: Record<string, unknown>): string | undefined {
  const responseMessage = responseJson?.message
  if (typeof responseMessage === 'string' && responseMessage.trim()) {
    return responseMessage.trim()
  }

  const paymentRequiredMatch = primaryMessage.match(/^Payment Required:\s*(.+)$/i)
  if (paymentRequiredMatch?.[1]) {
    return paymentRequiredMatch[1].trim()
  }

  return primaryMessage.trim() || undefined
}

function createOpenCodeConversationError(rawMessage: string): OpenCodeConversationError {
  const normalizedMessage = rawMessage?.trim() || 'OpenCode conversation failed'
  const error = new Error(normalizedMessage) as OpenCodeConversationError
  error.name = 'OpenCodeConversationError'

  const lines = normalizedMessage
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  const primaryMessage = lines[0] || normalizedMessage

  for (const line of lines.slice(1)) {
    const statusMatch = line.match(/^status:\s*(\d+)$/i)
    if (statusMatch) {
      error.statusCode = Number(statusMatch[1])
      continue
    }

    const retryableMatch = line.match(/^retryable:\s*(true|false)$/i)
    if (retryableMatch) {
      error.retryable = retryableMatch[1].toLowerCase() === 'true'
      continue
    }

    const responseMatch = line.match(/^response:\s*(.+)$/i)
    if (responseMatch) {
      error.responseBody = responseMatch[1]
      error.responseJson = parseJsonRecord(responseMatch[1])
      continue
    }

    const metadataMatch = line.match(/^metadata:\s*(.+)$/i)
    if (metadataMatch) {
      error.metadata = parseJsonRecord(metadataMatch[1])
    }
  }

  const responseJson = asPlainRecord(error.responseJson)
  if (typeof responseJson?.error === 'string' && responseJson.error.trim()) {
    error.errorCode = responseJson.error.trim()
  }

  error.userMessage = extractUserMessage(primaryMessage, responseJson)
  return error
}

/**
 * 一轮 AI 对话结束：交给 AiTaskCompletionNotifier 判断要不要弹系统通知。
 * 动态导入，避免本模块（被大量服务引用）在加载时就拉进 store 造成循环依赖。
 */
function reportAiTaskFinished(completion: AiTaskCompletion) {
  void import('./AiTaskCompletionNotifier')
    .then(({ notifyAiTaskCompletion }) => notifyAiTaskCompletion(completion))
    .catch((error) => logger.warn('Failed to load AI task completion notifier', error as Error))
}

function isHighFrequencyConversationEvent(payload: OpenCodeConversationEvent): boolean {
  if (payload.type === 'text-delta') {
    return true
  }

  if (payload.type !== 'chunk') {
    return false
  }

  const chunk = asPlainRecord(payload.chunk)
  return chunk?.type === 'text-delta'
}

export function buildOpenCodeModelId(modelId?: string, providerId?: string): string {
  const normalizedModelId = modelId?.trim() || ''
  if (!normalizedModelId) {
    return ''
  }

  if (normalizedModelId.includes(':')) {
    return normalizedModelId
  }

  const normalizedProviderId = providerId?.trim() || ''
  return normalizedProviderId ? `${normalizedProviderId}:${normalizedModelId}` : normalizedModelId
}

export class OpenCodeConversationBridge {
  private readonly pending = new Map<string, PendingRequest>()
  private readonly removeListener?: () => void

  constructor() {
    if (window.api?.openCodeConversation?.onEvent) {
      this.removeListener = window.api.openCodeConversation.onEvent((payload) => {
        this.handleEvent(payload)
      })
    } else {
      logger.warn('OpenCode conversation API is unavailable in preload bridge')
    }
  }

  canUse() {
    return !!window.api?.openCodeConversation?.start
  }

  canSendFollowup() {
    return !!window.api?.openCodeConversation?.sendFollowup
  }

  async ensureSession(input: EnsureSessionInput): Promise<{ conversationKey: string; sessionId: string }> {
    if (!window.api?.openCodeConversation?.ensureSession) {
      throw new Error('OpenCode ensureSession bridge is unavailable')
    }

    return await window.api.openCodeConversation.ensureSession(input)
  }

  async listSessions(input?: ListSessionsInput): Promise<Record<string, unknown>[]> {
    if (!window.api?.openCodeConversation?.listSessions) {
      throw new Error('OpenCode listSessions bridge is unavailable')
    }

    return await window.api.openCodeConversation.listSessions(input)
  }

  async getSession(input: { sessionId: string; workingDirectory?: string }): Promise<Record<string, unknown>> {
    if (!window.api?.openCodeConversation?.getSession) {
      throw new Error('OpenCode getSession bridge is unavailable')
    }

    return await window.api.openCodeConversation.getSession(input)
  }

  async getSessionDiff(input: GetSessionDiffInput): Promise<OpenCodeSessionDiff[]> {
    if (!window.api?.openCodeConversation?.getSessionDiff) {
      throw new Error('OpenCode getSessionDiff bridge is unavailable')
    }

    return (await window.api.openCodeConversation.getSessionDiff(input)) as OpenCodeSessionDiff[]
  }

  async listMessages(input: ListMessagesInput): Promise<Record<string, unknown>[]> {
    if (!window.api?.openCodeConversation?.listMessages) {
      throw new Error('OpenCode listMessages bridge is unavailable')
    }

    return await window.api.openCodeConversation.listMessages(input)
  }

  /** Child sessions (background sub-agents) of a session; `[]` when the bridge is unavailable. */
  async listChildSessions(input: { sessionId: string; workingDirectory?: string }): Promise<Record<string, unknown>[]> {
    if (!window.api?.openCodeConversation?.listChildSessions) {
      return []
    }

    return await window.api.openCodeConversation.listChildSessions(input)
  }

  async resolveModelLimits(input: ResolveModelLimitsInput): Promise<{
    context: number
    input?: number
    modelId: string
    output: number
    providerId: string
  }> {
    if (!window.api?.openCodeConversation?.resolveModelLimits) {
      throw new Error('OpenCode resolveModelLimits bridge is unavailable')
    }

    return await window.api.openCodeConversation.resolveModelLimits(input)
  }

  async updateSession(input: UpdateSessionInput): Promise<Record<string, unknown>> {
    if (!window.api?.openCodeConversation?.updateSession) {
      throw new Error('OpenCode updateSession bridge is unavailable')
    }

    return await window.api.openCodeConversation.updateSession(input)
  }

  async deleteSession(input: DeleteSessionInput): Promise<boolean> {
    if (!window.api?.openCodeConversation?.deleteSession) {
      throw new Error('OpenCode deleteSession bridge is unavailable')
    }

    return await window.api.openCodeConversation.deleteSession(input)
  }

  /** 归档/取消归档会话（OpenCode 原生 time_archived；归档后默认列表由调用方按 time.archived 过滤） */
  async setSessionArchived(input: {
    archived: boolean
    sessionId: string
    workingDirectory?: string
  }): Promise<boolean> {
    if (!window.api?.openCodeConversation?.setSessionArchived) {
      throw new Error('OpenCode setSessionArchived bridge is unavailable')
    }

    return await window.api.openCodeConversation.setSessionArchived(input)
  }

  async compactSession(input: CompactSessionInput): Promise<boolean> {
    if (!window.api?.openCodeConversation?.compactSession) {
      throw new Error('OpenCode compactSession bridge is unavailable')
    }

    return await window.api.openCodeConversation.compactSession(input)
  }

  async revertSession(input: RevertSessionInput): Promise<Record<string, unknown>> {
    if (!window.api?.openCodeConversation?.revertSession) {
      throw new Error('OpenCode revertSession bridge is unavailable')
    }

    return await window.api.openCodeConversation.revertSession(input)
  }

  async unrevertSession(input: UnrevertSessionInput): Promise<Record<string, unknown>> {
    if (!window.api?.openCodeConversation?.unrevertSession) {
      throw new Error('OpenCode unrevertSession bridge is unavailable')
    }

    return await window.api.openCodeConversation.unrevertSession(input)
  }

  async sendTurn(input: StartInput): Promise<{ sessionId?: string; text: string }> {
    return this.generate(input)
  }

  async sendFollowup(input: SendFollowupInput): Promise<{ sessionId: string }> {
    if (!window.api?.openCodeConversation?.sendFollowup) {
      throw new Error('OpenCode follow-up bridge is unavailable')
    }

    return await window.api.openCodeConversation.sendFollowup(input)
  }

  async generate(input: StartInput): Promise<{ sessionId?: string; text: string }> {
    const startedAt = Date.now()
    try {
      const result = await this.runGenerate(input)
      reportAiTaskFinished({
        context: input.domainContext,
        durationMs: Date.now() - startedAt,
        status: 'success',
        text: result.text
      })
      return result
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) {
        reportAiTaskFinished({
          context: input.domainContext,
          durationMs: Date.now() - startedAt,
          status: 'error',
          text:
            (error as OpenCodeConversationError)?.userMessage ||
            (error instanceof Error ? error.message : String(error))
        })
      }
      throw error
    }
  }

  private async runGenerate(input: StartInput): Promise<{ sessionId?: string; text: string }> {
    if (!this.canUse()) {
      throw new Error('OpenCode conversation bridge is unavailable')
    }

    return await new Promise((resolve, reject) => {
      const requestId = createRequestId()
      let finished = false
      let firstEventTimer: ReturnType<typeof setTimeout> | undefined

      const cleanup = () => {
        const pending = this.pending.get(requestId)
        pending?.abortCleanup?.()
        if (pending?.textFlushTimer) {
          clearTimeout(pending.textFlushTimer)
          pending.textFlushTimer = undefined
        }
        if (firstEventTimer) {
          clearTimeout(firstEventTimer)
          firstEventTimer = undefined
        }
        this.pending.delete(requestId)
      }

      const settle = (fn: () => void) => {
        if (finished) {
          return
        }
        finished = true
        cleanup()
        fn()
      }

      const armFirstEventTimeout = () => {
        if (firstEventTimer) {
          clearTimeout(firstEventTimer)
        }
        firstEventTimer = setTimeout(() => {
          logger.error('OpenCode conversation produced no events before timeout', {
            requestId,
            timeoutMs: FIRST_EVENT_TIMEOUT_MS
          })
          void window.api.openCodeConversation.abort(requestId).catch(() => undefined)
          settle(() => reject(new Error('Timed out waiting for OpenCode conversation events')))
        }, FIRST_EVENT_TIMEOUT_MS)
      }

      const pendingRequest: PendingRequest = {
        onChunk: input.onChunk,
        onEvent: (payload) => {
          if (firstEventTimer) {
            clearTimeout(firstEventTimer)
            firstEventTimer = undefined
          }
          input.onEvent?.(payload)
          if (!isHighFrequencyConversationEvent(payload)) {
            logger.info('Received OpenCode conversation event', {
              requestId: payload.requestId,
              type: payload.type
            })
          }
        },
        onText: input.onText,
        reject: (reason) => settle(() => reject(reason)),
        resolve: (value) => settle(() => resolve(value)),
        text: ''
      }

      this.pending.set(requestId, pendingRequest)
      armFirstEventTimeout()

      let startTimeout: ReturnType<typeof setTimeout> | undefined

      void (async () => {
        try {
          logger.info('Starting OpenCode conversation request', {
            conversationKey: input.conversationKey,
            modelId: input.modelId,
            requestId,
            workingDirectory: input.workingDirectory
          })

          await Promise.race([
            window.api.openCodeConversation.start({
              requestId,
              agent: input.agent,
              conversationKey: input.conversationKey,
              domainContext: input.domainContext,
              enableWebSearch: input.enableWebSearch,
              memory: input.memory,
              mcpServers: input.mcpServers,
              messages: input.messages,
              modelId: input.modelId,
              sessionId: input.sessionId,
              sessionTitle: input.sessionTitle,
              systemPrompt: input.systemPrompt,
              workingDirectory: input.workingDirectory
            }),
            new Promise<never>((_, timeoutReject) => {
              startTimeout = setTimeout(() => {
                timeoutReject(new Error('Timed out starting OpenCode conversation request'))
              }, START_REQUEST_TIMEOUT_MS)
            })
          ])
          if (startTimeout) {
            clearTimeout(startTimeout)
          }

          logger.info('OpenCode conversation request acknowledged', { requestId })

          let abortCleanup: (() => void) | undefined
          if (input.abortSignal) {
            const abortListener = () => {
              if (!finished) {
                logger.info('Aborting OpenCode conversation request from renderer abort signal', {
                  conversationKey: input.conversationKey,
                  requestId,
                  reason: input.abortSignal?.reason ? String(input.abortSignal.reason) : undefined,
                  sessionId: input.sessionId
                })
                const error = new Error('OpenCode conversation aborted')
                error.name = 'AbortError'
                settle(() => reject(error))
                void window.api.openCodeConversation.abort(requestId).catch(() => undefined)
              }
            }

            if (input.abortSignal.aborted) {
              abortListener()
            } else {
              input.abortSignal.addEventListener('abort', abortListener, { once: true })
              abortCleanup = () => input.abortSignal?.removeEventListener('abort', abortListener)
            }
          }

          pendingRequest.abortCleanup = abortCleanup
        } catch (error) {
          void window.api.openCodeConversation.abort(requestId).catch(() => undefined)
          settle(() => reject(error))
        } finally {
          if (startTimeout) {
            clearTimeout(startTimeout)
          }
        }
      })()
    })
  }

  /** Ends a run in the main process by its request id, also one this window no longer tracks. */
  async abort(requestId: string): Promise<void> {
    if (!requestId || !window.api?.openCodeConversation?.abort) {
      return
    }

    await window.api.openCodeConversation.abort(requestId)
  }

  async reset(conversationKey: string): Promise<void> {
    if (!conversationKey || !this.canUse()) {
      return
    }

    await window.api.openCodeConversation.reset(conversationKey)
  }

  async replyPermission(input: ReplyPermissionInput): Promise<void> {
    if (!window.api?.openCodeConversation?.replyPermission) {
      throw new Error('OpenCode permission reply bridge is unavailable')
    }

    await window.api.openCodeConversation.replyPermission(input)
  }

  async replyQuestion(input: ReplyQuestionInput): Promise<void> {
    if (!window.api?.openCodeConversation?.replyQuestion) {
      throw new Error('OpenCode question reply bridge is unavailable')
    }

    await window.api.openCodeConversation.replyQuestion(input)
  }

  private flushPendingText(pending: PendingRequest) {
    if (pending.textFlushTimer) {
      clearTimeout(pending.textFlushTimer)
      pending.textFlushTimer = undefined
    }
    if (pending.lastFlushedText === pending.text) {
      return
    }
    pending.lastFlushedText = pending.text
    pending.onText?.(pending.text)
  }

  private schedulePendingTextFlush(pending: PendingRequest) {
    if (!pending.onText || pending.textFlushTimer) {
      return
    }

    pending.textFlushTimer = setTimeout(() => {
      pending.textFlushTimer = undefined
      this.flushPendingText(pending)
    }, TEXT_EVENT_FLUSH_MS)
  }

  private handleEvent(payload: OpenCodeConversationEvent) {
    const pending = this.pending.get(payload.requestId)
    if (!pending) {
      if (payload.type === 'cancelled') {
        logger.info('Ignored late OpenCode cancelled event after request settlement', {
          requestId: payload.requestId,
          type: payload.type
        })
        return
      }

      logger.warn('Dropped OpenCode conversation event without a pending request', {
        requestId: payload.requestId,
        type: payload.type
      })
      return
    }

    pending.onEvent?.(payload)

    if (payload.type === 'started') {
      if (payload.sessionId) {
        pending.sessionId = payload.sessionId
      }
      return
    }

    if (payload.type === 'text-delta') {
      if (typeof payload.text === 'string') {
        pending.text = payload.text
      } else {
        pending.text += payload.delta || ''
      }
      this.schedulePendingTextFlush(pending)
      return
    }

    if (payload.type === 'chunk' && payload.chunk) {
      pending.onChunk?.(payload.chunk as OpenCodeConversationChunk)
      return
    }

    if (payload.type === 'complete') {
      const text = typeof payload.text === 'string' ? payload.text : pending.text
      pending.text = text
      this.flushPendingText(pending)
      pending.resolve({ sessionId: payload.sessionId || pending.sessionId, text })
      return
    }

    if (payload.type === 'cancelled') {
      const error = new Error('OpenCode conversation aborted')
      error.name = 'AbortError'
      pending.reject(error)
      return
    }

    if (payload.type === 'error') {
      pending.reject(createOpenCodeConversationError(payload.error || 'OpenCode conversation failed'))
    }
  }

  dispose() {
    this.removeListener?.()
  }
}

export const openCodeConversationBridge = new OpenCodeConversationBridge()
