import type { ProviderMetadata, TextStreamPart } from 'ai'

type AgentStatusChunk = {
  type: 'status'
  id: string
  title: string
  body?: string
  status: 'done' | 'error' | 'info' | 'running'
  providerMetadata?: ProviderMetadata
}

type AgentChunk = TextStreamPart<Record<string, any>> | AgentStatusChunk

type JsonRecord = Record<string, any>

type OpenCodeEventPayload = {
  type?: string
  properties?: JsonRecord
}

type OpenCodeEvent =
  | OpenCodeEventPayload
  | {
      payload?: OpenCodeEventPayload
    }

type OpenCodeEventTransformerOptions = {
  requireAssistantMessageRole?: boolean
}

const emptyUsage = {
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0
}

const toolNameMap: Record<string, string> = {
  apply_patch: 'ApplyPatch',
  bash: 'Bash',
  batch: 'Batch',
  codesearch: 'CodeSearch',
  edit: 'Edit',
  'external-directory': 'ExternalDirectory',
  glob: 'Glob',
  grep: 'Grep',
  ls: 'LS',
  lsp: 'LSP',
  multiedit: 'MultiEdit',
  plan: 'Plan',
  'plan-enter': 'PlanEnter',
  'plan-exit': 'PlanExit',
  question: 'Question',
  read: 'Read',
  skill: 'Skill',
  task: 'Task',
  todo: 'Todo',
  todoread: 'TodoRead',
  todowrite: 'TodoWrite',
  webfetch: 'WebFetch',
  websearch: 'WebSearch',
  write: 'Write'
}

function asRecord(value: unknown): JsonRecord | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined
  }

  return value as JsonRecord
}

function formatStructuredError(error: JsonRecord | undefined): string {
  if (!error) {
    return 'OpenCode session error'
  }

  const data = asRecord(error.data)
  const lines: string[] = []
  const primaryMessage =
    (typeof data?.message === 'string' && data.message.trim()) ||
    (typeof error.message === 'string' && error.message.trim()) ||
    (typeof error.name === 'string' && error.name.trim()) ||
    'OpenCode session error'

  lines.push(primaryMessage)

  if (typeof data?.statusCode === 'number') {
    lines.push(`status: ${data.statusCode}`)
  }

  if (typeof data?.isRetryable === 'boolean') {
    lines.push(`retryable: ${data.isRetryable}`)
  }

  if (typeof data?.responseBody === 'string' && data.responseBody.trim()) {
    lines.push(`response: ${data.responseBody.trim()}`)
  }

  const metadata = asRecord(data?.metadata)
  if (metadata && Object.keys(metadata).length > 0) {
    lines.push(`metadata: ${JSON.stringify(metadata)}`)
  }

  return lines.join('\n')
}

function isContextOverflowSessionError(error: JsonRecord | undefined): boolean {
  return error?.name === 'ContextOverflowError'
}

function isPayloadTooLargeSessionError(error: JsonRecord | undefined, message: string): boolean {
  const data = asRecord(error?.data)
  const responseBody = typeof data?.responseBody === 'string' ? data.responseBody : ''
  return /PAYLOAD_TOO_LARGE|payload too large|request body is too large|request entity too large/i.test(
    `${message}\n${responseBody}`
  )
}

function formatPayloadSizeHint(error: JsonRecord | undefined): string {
  const data = asRecord(error?.data)
  const responseBody = typeof data?.responseBody === 'string' ? data.responseBody.trim() : ''
  if (!responseBody.startsWith('{')) {
    return ''
  }

  try {
    const parsed = JSON.parse(responseBody) as JsonRecord
    const bytes = Number(parsed.bytes)
    const limitBytes = Number(parsed.limitBytes)
    if (!(bytes > 0) || !(limitBytes > 0)) {
      return ''
    }
    const toMb = (value: number) => (value / 1024 / 1024).toFixed(1)
    return `（本次约 ${toMb(bytes)} MB，上限 ${toMb(limitBytes)} MB）`
  } catch {
    return ''
  }
}

function isCompactionContinuePart(part: JsonRecord): boolean {
  const metadata = asRecord(part.metadata)
  return part.type === 'text' && part.synthetic === true && metadata?.compaction_continue === true
}

function isCompactionTextPart(part: JsonRecord): boolean {
  const providerMetadata = asRecord(part.providerMetadata)
  const anthropicMetadata = asRecord(providerMetadata?.anthropic)
  return anthropicMetadata?.type === 'compaction'
}

function markPostCompactionContinuation<T extends AgentChunk>(chunk: T, enabled: boolean): T {
  if (!enabled) {
    return chunk
  }

  const providerMetadata = ((chunk as { providerMetadata?: Record<string, any> }).providerMetadata || {}) as Record<
    string,
    any
  >
  const easyidea =
    providerMetadata.easyidea && typeof providerMetadata.easyidea === 'object' ? providerMetadata.easyidea : {}

  return {
    ...chunk,
    providerMetadata: {
      ...providerMetadata,
      easyidea: {
        ...easyidea,
        postCompactionContinuation: true
      }
    }
  } as T
}

function getPayload(event: OpenCodeEvent): OpenCodeEventPayload | undefined {
  const wrapped = asRecord((event as JsonRecord).payload)
  if (wrapped && typeof wrapped.type === 'string') {
    return wrapped as OpenCodeEventPayload
  }

  const direct = asRecord(event)
  if (!direct || typeof direct.type !== 'string') {
    return undefined
  }

  return direct as OpenCodeEventPayload
}

export class OpenCodeEventTransformer {
  private readonly activeTextParts = new Set<string>()
  private readonly emittedToolCalls = new Set<string>()
  private readonly messageRoles = new Map<string, string>()
  private readonly postCompactionContinuationTextParts = new Set<string>()
  private readonly settledToolCalls = new Set<string>()
  private readonly requireAssistantMessageRole: boolean
  private awaitingPostCompactionContinuation = false
  private compactingAuto = false
  private compactingOverflow = false
  private compactionSequence = 0
  private compacting = false
  private started = false
  private finished = false
  /** 本轮已容忍过一次上下文溢出（OpenCode 正在自动压缩恢复）；再次溢出即视为终止错误。 */
  private overflowRecoveryAttempted = false
  /** 已容忍的溢出错误；在 OpenCode 真正开始压缩前若会话转为空闲，说明没有恢复，按该错误结束本轮。 */
  private pendingOverflowError: Error | undefined

  constructor(
    private readonly sessionId: string,
    options: OpenCodeEventTransformerOptions = {}
  ) {
    this.requireAssistantMessageRole = options.requireAssistantMessageRole === true
  }

  /** 当前是否正处于上下文压缩(总结)阶段。若事件流在该状态下中断，说明压缩失败(常见上游 /responses 502)。 */
  get isCompacting(): boolean {
    return this.compacting
  }

  transform(event: OpenCodeEvent): { chunks: AgentChunk[]; done?: boolean; error?: Error } {
    const payload = getPayload(event)
    if (!payload?.type) {
      return { chunks: [] }
    }

    switch (payload.type) {
      case 'message.part.delta':
        return this.handlePartDelta(payload.properties)
      case 'message.part.updated':
        return this.handlePartUpdated(payload.properties)
      case 'message.updated':
        return this.handleMessageUpdated(payload.properties)
      case 'session.compacted':
        return this.handleCompacted(payload.properties)
      case 'session.status':
        return this.handleStatus(payload.properties)
      case 'session.idle':
        return this.handleIdle(payload.properties)
      case 'session.error':
        return this.handleError(payload.properties)
      default:
        return { chunks: [] }
    }
  }

  private handlePartDelta(properties: JsonRecord | undefined) {
    if (!properties || properties.sessionID !== this.sessionId || properties.field !== 'text') {
      return { chunks: [] as AgentChunk[] }
    }

    if (!this.shouldStreamMessage(properties.messageID)) {
      return { chunks: [] as AgentChunk[] }
    }

    if (this.compacting) {
      return { chunks: [] as AgentChunk[] }
    }

    const partId = String(properties.partID ?? '')
    const delta = typeof properties.delta === 'string' ? properties.delta : ''
    if (!partId || !delta) {
      return { chunks: [] as AgentChunk[] }
    }

    const chunks: AgentChunk[] = []
    const postCompactionContinuation =
      this.awaitingPostCompactionContinuation || this.postCompactionContinuationTextParts.has(partId)
    if (postCompactionContinuation) {
      this.postCompactionContinuationTextParts.add(partId)
    }
    this.awaitingPostCompactionContinuation = false

    if (!this.activeTextParts.has(partId)) {
      this.activeTextParts.add(partId)
      this.started = true
      chunks.push(
        markPostCompactionContinuation({ type: 'text-start', id: partId } as AgentChunk, postCompactionContinuation)
      )
    }

    chunks.push(
      markPostCompactionContinuation(
        { type: 'text-delta', id: partId, text: delta } as AgentChunk,
        postCompactionContinuation
      )
    )
    return { chunks }
  }

  private handlePartUpdated(properties: JsonRecord | undefined) {
    const part = asRecord(properties?.part)
    if (!part || part.sessionID !== this.sessionId) {
      return { chunks: [] as AgentChunk[] }
    }

    if (part.type === 'compaction') {
      this.compacting = true
      this.pendingOverflowError = undefined
      this.compactingAuto = part.auto === true
      this.compactingOverflow = part.overflow === true
      return { chunks: [] as AgentChunk[] }
    }

    if (isCompactionContinuePart(part)) {
      this.awaitingPostCompactionContinuation = true
      this.started = true
      return { chunks: [] as AgentChunk[] }
    }

    if (this.compacting || isCompactionTextPart(part)) {
      return { chunks: [] as AgentChunk[] }
    }

    if (!this.shouldStreamMessage(part.messageID)) {
      return { chunks: [] as AgentChunk[] }
    }

    if (part.type === 'text') {
      return this.handleTextPart(part)
    }

    this.awaitingPostCompactionContinuation = false

    if (part.type === 'tool') {
      return this.handleToolPart(part)
    }

    return { chunks: [] as AgentChunk[] }
  }

  private handleMessageUpdated(properties: JsonRecord | undefined) {
    const info = asRecord(properties?.info)
    const eventSessionId = typeof properties?.sessionID === 'string' ? properties.sessionID : info?.sessionID
    if (!info || eventSessionId !== this.sessionId) {
      return { chunks: [] as AgentChunk[] }
    }

    const messageId = typeof info.id === 'string' ? info.id.trim() : ''
    const role = typeof info.role === 'string' ? info.role.trim() : ''
    if (messageId && role) {
      this.messageRoles.set(messageId, role)
    }

    return { chunks: [] as AgentChunk[] }
  }

  private handleCompacted(properties: JsonRecord | undefined) {
    if (!properties || properties.sessionID !== this.sessionId) {
      return { chunks: [] as AgentChunk[] }
    }

    const auto = this.compactingAuto || properties.auto === true
    const overflow = this.compactingOverflow || properties.overflow === true

    this.compacting = false
    this.awaitingPostCompactionContinuation = auto
    this.compactingAuto = false
    this.compactingOverflow = false
    this.started = true
    return { chunks: [this.buildCompactionStatusChunk(auto, overflow)] }
  }

  private handleTextPart(part: JsonRecord) {
    const partId = String(part.id ?? '')
    if (!partId) {
      return { chunks: [] as AgentChunk[] }
    }

    const text = typeof part.text === 'string' ? part.text : ''
    const chunks: AgentChunk[] = []
    const postCompactionContinuation =
      this.awaitingPostCompactionContinuation || this.postCompactionContinuationTextParts.has(partId)
    if (postCompactionContinuation) {
      this.postCompactionContinuationTextParts.add(partId)
    }

    if (!this.activeTextParts.has(partId) && text) {
      this.activeTextParts.add(partId)
      this.awaitingPostCompactionContinuation = false
      this.started = true
      chunks.push(
        markPostCompactionContinuation({ type: 'text-start', id: partId } as AgentChunk, postCompactionContinuation)
      )
      chunks.push(
        markPostCompactionContinuation(
          { type: 'text-delta', id: partId, text } as AgentChunk,
          postCompactionContinuation
        )
      )
    }

    if (part.time?.end && this.activeTextParts.has(partId)) {
      this.activeTextParts.delete(partId)
      this.postCompactionContinuationTextParts.delete(partId)
      chunks.push(
        markPostCompactionContinuation(
          {
            type: 'text-end',
            id: partId,
            providerMetadata: {
              text: {
                value: text
              }
            }
          } as AgentChunk,
          postCompactionContinuation
        )
      )
    }

    if (postCompactionContinuation && !this.activeTextParts.has(partId)) {
      this.awaitingPostCompactionContinuation = false
    }

    return { chunks }
  }

  private handleToolPart(part: JsonRecord) {
    const rawCallId = typeof part.callID === 'string' ? part.callID : ''
    const rawToolName = typeof part.tool === 'string' ? part.tool : ''
    const state = asRecord(part.state)
    if (!rawCallId || !rawToolName || !state) {
      return { chunks: [] as AgentChunk[] }
    }

    const toolCallId = this.buildToolCallId(rawCallId)
    const toolName = this.normalizeToolName(rawToolName)
    const input = state.input
    const providerMetadata = this.buildProviderMetadata(part, state.status)
    const chunks: AgentChunk[] = []

    if (!this.emittedToolCalls.has(toolCallId)) {
      this.emittedToolCalls.add(toolCallId)
      this.awaitingPostCompactionContinuation = false
      this.started = true
      chunks.push({
        type: 'tool-call',
        toolCallId,
        toolName,
        input,
        providerExecuted: true,
        providerMetadata
      } as AgentChunk)
    }

    if (this.settledToolCalls.has(toolCallId)) {
      return { chunks }
    }

    if (state.status === 'completed') {
      this.settledToolCalls.add(toolCallId)
      chunks.push({
        type: 'tool-result',
        toolCallId,
        toolName,
        input,
        output: state.output,
        providerExecuted: true,
        providerMetadata
      } as AgentChunk)
    }

    if (state.status === 'error') {
      this.settledToolCalls.add(toolCallId)
      chunks.push({
        type: 'tool-error',
        toolCallId,
        toolName,
        input,
        error: state.error,
        providerExecuted: true,
        providerMetadata
      } as AgentChunk)
    }

    return { chunks }
  }

  private handleStatus(properties: JsonRecord | undefined) {
    if (!properties || properties.sessionID !== this.sessionId || this.finished) {
      return { chunks: [] as AgentChunk[] }
    }

    if (properties.status?.type !== 'idle') {
      if (properties.status?.type === 'busy' || properties.status?.type === 'retry') {
        this.awaitingPostCompactionContinuation = false
        this.started = true
      }
      return { chunks: [] as AgentChunk[] }
    }

    if (this.pendingOverflowError) {
      return this.failPendingOverflow()
    }

    if (this.compacting || this.awaitingPostCompactionContinuation || !this.started) {
      return { chunks: [] as AgentChunk[] }
    }

    return this.finishSession()
  }

  private handleIdle(properties: JsonRecord | undefined) {
    if (!properties || properties.sessionID !== this.sessionId || this.finished) {
      return { chunks: [] as AgentChunk[] }
    }

    if (this.pendingOverflowError) {
      return this.failPendingOverflow()
    }

    if (this.compacting || this.awaitingPostCompactionContinuation || !this.started) {
      return { chunks: [] as AgentChunk[] }
    }

    return this.finishSession()
  }

  private finishSession() {
    this.finished = true
    return {
      chunks: [
        {
          type: 'finish',
          finishReason: 'stop',
          totalUsage: emptyUsage
        } as AgentChunk
      ],
      done: true
    }
  }

  private handleError(properties: JsonRecord | undefined) {
    const eventSessionId = properties?.sessionID
    if (eventSessionId !== undefined && eventSessionId !== this.sessionId) {
      return { chunks: [] as AgentChunk[] }
    }

    const err = asRecord(properties?.error)
    const message = formatStructuredError(err)

    // OpenCode 遇到上下文溢出（含上游 413 Payload Too Large）时不会结束本轮：它会自动压缩历史
    // （剥离图片）后重放/继续当前请求。若这里当作终止错误，本端就放弃了事件流，而 OpenCode 仍在后台
    // 把这一轮跑完——聊天里"失败且无回复"，任务却被隐形执行（可能重复改图/重复绘制画布）。
    // 因此每轮只容忍一次（且不在压缩过程中）：给出可见状态行并继续跟随事件流。
    if (isContextOverflowSessionError(err) && !this.overflowRecoveryAttempted && !this.compacting) {
      this.overflowRecoveryAttempted = true
      this.pendingOverflowError = new Error(message)
      this.started = true
      return { chunks: [this.buildOverflowRecoveryStatusChunk(err, message)] }
    }

    return {
      chunks: [],
      error: new Error(message)
    }
  }

  private failPendingOverflow() {
    const error = this.pendingOverflowError || new Error('OpenCode context overflow')
    this.pendingOverflowError = undefined
    return { chunks: [] as AgentChunk[], error }
  }

  private buildOverflowRecoveryStatusChunk(error: JsonRecord | undefined, message: string): AgentStatusChunk {
    const payloadTooLarge = isPayloadTooLargeSessionError(error, message)
    const title = payloadTooLarge
      ? '对话里累积的图片太多，请求超过上限，正在自动压缩后继续'
      : '对话上下文超过模型上限，正在自动压缩后继续'
    const body = [
      payloadTooLarge
        ? `本轮请求体超过 EasyIdea 上限${formatPayloadSizeHint(error)}，历史消息中的图片会被一并重新发送。`
        : '本轮请求超过了模型可处理的上下文长度。',
      '正在把较早的对话压缩为摘要并移除历史图片，随后继续执行本轮任务。',
      '若随后仍然失败，请点击对话面板顶部的「新建会话」后重新发送。'
    ].join('\n')

    return {
      type: 'status',
      id: `opencode-overflow-${++this.compactionSequence}`,
      title,
      body,
      status: 'info',
      providerMetadata: {
        easyidea: {
          contextOverflow: true,
          payloadTooLarge
        },
        opencode: {
          event: 'session.error',
          session_id: this.sessionId
        }
      }
    }
  }

  private buildToolCallId(callId: string) {
    return `${this.sessionId}:${callId}`
  }

  private buildCompactionStatusChunk(auto: boolean, overflow: boolean): AgentStatusChunk {
    const body = [
      auto ? '较早的对话内容已自动压缩为摘要。' : '较早的对话内容已压缩为摘要。',
      overflow ? '本次压缩由上下文长度接近或达到模型上限触发。' : '',
      '后续回答会继续基于压缩后的上下文。'
    ]
      .filter(Boolean)
      .join('\n')

    return {
      type: 'status',
      id: `opencode-compaction-${++this.compactionSequence}`,
      title: auto ? '已自动压缩上下文' : '已压缩上下文',
      body,
      status: 'info',
      providerMetadata: {
        easyidea: {
          auto,
          compaction: true,
          overflow
        },
        opencode: {
          event: 'session.compacted',
          session_id: this.sessionId
        }
      }
    }
  }

  private shouldStreamMessage(messageId: unknown) {
    if (!this.requireAssistantMessageRole) {
      const normalizedMessageId = typeof messageId === 'string' ? messageId.trim() : ''
      const role = normalizedMessageId ? this.messageRoles.get(normalizedMessageId) : undefined
      return role !== 'user'
    }

    const normalizedMessageId = typeof messageId === 'string' ? messageId.trim() : ''
    if (!normalizedMessageId) {
      return false
    }

    return this.messageRoles.get(normalizedMessageId) === 'assistant'
  }

  private normalizeToolName(toolName: string) {
    const normalized = toolNameMap[toolName.toLowerCase()]
    if (normalized) {
      return normalized
    }

    return toolName
      .split(/[-_]/)
      .filter(Boolean)
      .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
      .join('')
  }

  private buildProviderMetadata(part: JsonRecord, status: unknown): ProviderMetadata {
    return {
      opencode: {
        part_id: part.id,
        session_id: this.sessionId,
        status: typeof status === 'string' ? status : null,
        tool_call_id: part.callID,
        tool_name: part.tool
      },
      raw: part
    }
  }
}
