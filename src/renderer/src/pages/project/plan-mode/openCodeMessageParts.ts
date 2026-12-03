import type { OpenCodeConversationChunk } from '@renderer/services/OpenCodeConversationBridge'

export type OpenCodeToolPartStatus = 'running' | 'done' | 'error'
export type OpenCodeReasoningPartStatus = 'running' | 'done'

export interface OpenCodeTextMessagePart {
  id: string
  synthetic?: boolean
  type: 'text'
  text: string
}

export interface OpenCodeReasoningMessagePart {
  id: string
  type: 'reasoning'
  text: string
  status: OpenCodeReasoningPartStatus
}

export interface OpenCodeToolMessagePart {
  id: string
  type: 'tool'
  toolCallId: string
  toolName: string
  status: OpenCodeToolPartStatus
  input?: Record<string, any>
  output?: unknown
  error?: unknown
  providerMetadata?: Record<string, any>
}

export interface OpenCodeStatusMessagePart {
  id: string
  type: 'status'
  title: string
  body?: string
  status: 'done' | 'error' | 'info' | 'running'
  providerMetadata?: Record<string, any>
}

export type OpenCodeMessagePart =
  | OpenCodeTextMessagePart
  | OpenCodeReasoningMessagePart
  | OpenCodeToolMessagePart
  | OpenCodeStatusMessagePart

export type SyntheticOpenCodeToolUpdate = {
  error?: unknown
  input?: Record<string, any>
  output?: unknown
  providerMetadata?: Record<string, any>
  status: OpenCodeToolPartStatus
  toolCallId: string
  toolName: string
}

function cloneTextPart(part: OpenCodeTextMessagePart): OpenCodeTextMessagePart {
  return { ...part }
}

function cloneReasoningPart(part: OpenCodeReasoningMessagePart): OpenCodeReasoningMessagePart {
  return { ...part }
}

function cloneToolPart(part: OpenCodeToolMessagePart): OpenCodeToolMessagePart {
  return {
    ...part,
    input: part.input ? { ...part.input } : undefined,
    providerMetadata: part.providerMetadata ? { ...part.providerMetadata } : undefined
  }
}

function cloneStatusPart(part: OpenCodeStatusMessagePart): OpenCodeStatusMessagePart {
  return {
    ...part,
    providerMetadata: part.providerMetadata ? { ...part.providerMetadata } : undefined
  }
}

export function cloneOpenCodeMessageParts(parts: OpenCodeMessagePart[]): OpenCodeMessagePart[] {
  return parts.map((part) =>
    part.type === 'text'
      ? cloneTextPart(part)
      : part.type === 'reasoning'
        ? cloneReasoningPart(part)
        : part.type === 'tool'
          ? cloneToolPart(part)
          : cloneStatusPart(part)
  )
}

export function extractVisibleTextFromOpenCodeParts(parts: OpenCodeMessagePart[]): string {
  return parts
    .filter((part): part is OpenCodeTextMessagePart => part.type === 'text' && part.synthetic !== true)
    .map((part) => part.text)
    .join('')
    .trim()
}

function isTextChunk(chunk: OpenCodeConversationChunk): chunk is OpenCodeConversationChunk & {
  type: 'text-start' | 'text-delta' | 'text-end'
  id?: string
  text?: string
  delta?: string
} {
  return chunk.type === 'text-start' || chunk.type === 'text-delta' || chunk.type === 'text-end'
}

function isReasoningChunk(chunk: OpenCodeConversationChunk): chunk is OpenCodeConversationChunk & {
  type: 'reasoning-start' | 'reasoning-delta' | 'reasoning-end'
  id?: string
  text?: string
  delta?: string
} {
  return chunk.type === 'reasoning-start' || chunk.type === 'reasoning-delta' || chunk.type === 'reasoning-end'
}

function isToolChunk(
  chunk: OpenCodeConversationChunk
): chunk is OpenCodeConversationChunk & { type: 'tool-call' | 'tool-result' | 'tool-error' } {
  return chunk.type === 'tool-call' || chunk.type === 'tool-result' || chunk.type === 'tool-error'
}

function isStatusChunk(chunk: OpenCodeConversationChunk): chunk is OpenCodeConversationChunk & {
  type: 'status'
  title?: string
  body?: string
  status?: string
} {
  return chunk.type === 'status'
}

function resolveToolStatus(chunk: OpenCodeConversationChunk): OpenCodeToolPartStatus | undefined {
  if (chunk.type === 'tool-call') return 'running'
  if (chunk.type === 'tool-result') return 'done'
  if (chunk.type === 'tool-error') return 'error'
  return undefined
}

function resolveStatusPartStatus(status: string | undefined): OpenCodeStatusMessagePart['status'] {
  if (status === 'done' || status === 'error' || status === 'info' || status === 'running') {
    return status
  }

  return 'info'
}

function toPascalCaseToolName(toolName: string): string {
  return toolName
    .split(/[-_]/)
    .filter(Boolean)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
    .join('')
}

export function isInternalNoopTaskTool(toolName: string, input?: Record<string, any>): boolean {
  if (normalizeLegacyToolName(toolName) !== 'Task') {
    return false
  }

  return typeof input?.subagent_type === 'string' && input.subagent_type.trim().toLowerCase() === 'noop'
}
export function normalizeLegacyToolName(toolName: string): string {
  switch (toolName) {
    case 'file_read':
    case 'file_read_lines':
      return 'Read'
    case 'file_touch':
    case 'file_create':
    case 'file_append':
      return 'Write'
    case 'file_replace':
      return 'Edit'
    case 'file_list':
      return 'List'
    case 'terminal_exec':
    case 'terminal_exec_background':
      return 'Bash'
    case 'terminal_read':
      return 'BashOutput'
    default:
      return toPascalCaseToolName(toolName)
  }
}

export function normalizeLegacyToolInput(
  toolName: string,
  input?: Record<string, any>
): Record<string, any> | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return undefined
  }

  const normalized = { ...input }

  switch (toolName) {
    case 'file_read_lines': {
      const startLine = typeof normalized.startLine === 'number' ? normalized.startLine : undefined
      const endLine = typeof normalized.endLine === 'number' ? normalized.endLine : undefined
      if (typeof normalized.offset !== 'number' && startLine !== undefined) {
        normalized.offset = Math.max(startLine - 1, 0)
      }
      if (
        typeof normalized.limit !== 'number' &&
        startLine !== undefined &&
        endLine !== undefined &&
        endLine >= startLine
      ) {
        normalized.limit = endLine - startLine + 1
      }
      break
    }
    case 'terminal_read': {
      if (normalized.bashId === undefined && normalized.id !== undefined) {
        normalized.bashId = normalized.id
      }
      break
    }
    default:
      break
  }

  return normalized
}

function mergeProviderMetadata(toolName: string, providerMetadata?: Record<string, any>) {
  const metadata = providerMetadata ? { ...providerMetadata } : {}
  const existingEasyidea =
    metadata.easyidea && typeof metadata.easyidea === 'object' && !Array.isArray(metadata.easyidea)
      ? { ...(metadata.easyidea as Record<string, any>) }
      : {}

  metadata.easyidea = {
    ...existingEasyidea,
    legacyToolCall: true,
    legacyToolName: toolName
  }

  return metadata
}

function normalizeFinalTextCandidate(text: string): string {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .trim()
}

function extractTextPartsContent(parts: OpenCodeMessagePart[]): string {
  return parts
    .filter((part): part is OpenCodeTextMessagePart => part.type === 'text')
    .map((part) => part.text)
    .join('')
}

export function resolveMissingOpenCodeFinalTextSuffix(finalText: string, currentText: string): string {
  const normalizedFinalText = normalizeFinalTextCandidate(finalText)
  const normalizedCurrentText = normalizeFinalTextCandidate(currentText)
  if (!normalizedFinalText) {
    return ''
  }

  if (!normalizedCurrentText) {
    return normalizedFinalText
  }

  if (normalizedFinalText === normalizedCurrentText) {
    return ''
  }

  if (normalizedFinalText.startsWith(normalizedCurrentText)) {
    return normalizedFinalText.slice(normalizedCurrentText.length).trim()
  }

  const currentParagraphs = normalizedCurrentText
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
  const currentTail = currentParagraphs.at(-1) || normalizedCurrentText
  const tailIndex = normalizedFinalText.lastIndexOf(currentTail)
  if (tailIndex >= 0) {
    return normalizedFinalText.slice(tailIndex + currentTail.length).trim()
  }

  return ''
}

export function buildSyntheticToolChunk(update: SyntheticOpenCodeToolUpdate): OpenCodeConversationChunk {
  const { status, toolCallId, toolName, input, output, error, providerMetadata } = update
  const chunkType = status === 'running' ? 'tool-call' : status === 'done' ? 'tool-result' : 'tool-error'

  return {
    type: chunkType,
    toolCallId,
    toolName: normalizeLegacyToolName(toolName),
    input: normalizeLegacyToolInput(toolName, input),
    output,
    error,
    providerMetadata: mergeProviderMetadata(toolName, providerMetadata)
  }
}

export class OpenCodeMessagePartsBuilder {
  private readonly parts: OpenCodeMessagePart[] = []
  private readonly textIndices = new Map<string, number>()
  private readonly toolIndices = new Map<string, number>()
  private readonly reasoningIndices = new Map<string, number>()
  private readonly activeReasoningParts = new Set<string>()
  private textSequence = 0
  private reasoningSequence = 0
  private statusSequence = 0
  private lastTextId?: string
  private lastReasoningId?: string

  handleChunk(chunk: OpenCodeConversationChunk): boolean {
    if (isTextChunk(chunk)) {
      return this.handleTextChunk(chunk)
    }

    if (isReasoningChunk(chunk)) {
      return this.handleReasoningChunk(chunk)
    }

    if (isToolChunk(chunk)) {
      return this.handleToolChunk(chunk)
    }

    if (isStatusChunk(chunk)) {
      return this.handleStatusChunk(chunk)
    }

    return false
  }

  handleSyntheticToolUpdate(update: SyntheticOpenCodeToolUpdate): boolean {
    return this.handleChunk(buildSyntheticToolChunk(update))
  }

  markRunningToolsTerminal(status: 'done' | 'error', extra?: { error?: unknown; output?: unknown }): boolean {
    const runningTools = this.parts.filter(
      (part): part is OpenCodeToolMessagePart => part.type === 'tool' && part.status === 'running'
    )

    let changed = false
    for (const toolPart of runningTools) {
      changed =
        this.handleSyntheticToolUpdate({
          error: extra?.error,
          output: extra?.output,
          status,
          toolCallId: toolPart.toolCallId,
          toolName: toolPart.toolName
        }) || changed
    }

    return changed
  }

  appendSyntheticTextBlock(text: string): boolean {
    if (!text) {
      return false
    }

    const partId = `text-${this.textSequence++}`
    const prefix = this.parts.some((part) => part.type === 'text') ? '\n\n' : ''
    this.parts.push({
      id: partId,
      synthetic: true,
      type: 'text',
      text: `${prefix}${text}`
    })
    this.textIndices.set(partId, this.parts.length - 1)
    this.lastTextId = undefined
    return true
  }

  appendMissingSyntheticTextBlock(finalText: string): boolean {
    const suffix = resolveMissingOpenCodeFinalTextSuffix(finalText, extractTextPartsContent(this.parts))
    return suffix ? this.appendSyntheticTextBlock(suffix) : false
  }

  hasParts(): boolean {
    return this.parts.some((part) => part.type !== 'text' || part.text.trim())
  }

  hasRunningTools(): boolean {
    return this.parts.some((part) => part.type === 'tool' && part.status === 'running')
  }

  getParts(): OpenCodeMessagePart[] {
    return cloneOpenCodeMessageParts(this.parts.filter((part) => part.type !== 'text' || part.text.trim()))
  }

  private handleTextChunk(
    chunk: OpenCodeConversationChunk & {
      type: 'text-start' | 'text-delta' | 'text-end'
      id?: string
      text?: string
      delta?: string
    }
  ) {
    const partId = chunk.id || this.lastTextId || `text-${this.textSequence++}`

    if (chunk.type === 'text-start') {
      this.ensureTextPart(partId)
      this.lastTextId = partId
      return true
    }

    if (chunk.type === 'text-delta') {
      const index = this.ensureTextPart(partId)
      const part = this.parts[index] as OpenCodeTextMessagePart
      part.text += chunk.text || chunk.delta || ''
      this.lastTextId = partId
      return true
    }

    if (chunk.type === 'text-end') {
      this.ensureTextPart(partId)
      if (this.lastTextId === partId) {
        this.lastTextId = undefined
      }
      return true
    }

    return false
  }

  private handleReasoningChunk(
    chunk: OpenCodeConversationChunk & {
      type: 'reasoning-start' | 'reasoning-delta' | 'reasoning-end'
      id?: string
      text?: string
      delta?: string
    }
  ) {
    const activeReasoningId =
      this.lastReasoningId ||
      (this.activeReasoningParts.size > 0 ? Array.from(this.activeReasoningParts).at(-1) : undefined)
    const partId = chunk.id || activeReasoningId || `reasoning-${this.reasoningSequence++}`

    if (chunk.type === 'reasoning-start') {
      const index = this.ensureReasoningPart(partId)
      const part = this.parts[index] as OpenCodeReasoningMessagePart
      part.status = 'running'
      this.activeReasoningParts.add(partId)
      this.lastReasoningId = partId
      this.lastTextId = undefined
      return true
    }

    if (chunk.type === 'reasoning-delta') {
      const index = this.ensureReasoningPart(partId)
      const part = this.parts[index] as OpenCodeReasoningMessagePart
      part.text += chunk.text || chunk.delta || ''
      part.status = 'running'
      this.activeReasoningParts.add(partId)
      this.lastReasoningId = partId
      this.lastTextId = undefined
      return true
    }

    if (chunk.type === 'reasoning-end') {
      const index = this.ensureReasoningPart(partId)
      const part = this.parts[index] as OpenCodeReasoningMessagePart
      part.text += chunk.text || chunk.delta || ''
      part.status = 'done'
      this.activeReasoningParts.delete(partId)
      if (this.lastReasoningId === partId) {
        this.lastReasoningId = undefined
      }
      this.lastTextId = undefined
      return true
    }

    return false
  }

  private handleToolChunk(chunk: OpenCodeConversationChunk & { type: 'tool-call' | 'tool-result' | 'tool-error' }) {
    const status = resolveToolStatus(chunk)
    if (!status) {
      return false
    }

    const toolCallId = chunk.toolCallId || `${chunk.toolName || 'tool'}-${this.parts.length}`
    const existingIndex = this.toolIndices.get(toolCallId)
    const normalizedInput =
      chunk.input && typeof chunk.input === 'object' && !Array.isArray(chunk.input) ? { ...chunk.input } : undefined

    if (isInternalNoopTaskTool(chunk.toolName || 'UnknownTool', normalizedInput)) {
      if (existingIndex !== undefined) {
        this.parts.splice(existingIndex, 1)
        this.toolIndices.delete(toolCallId)
      }
      this.lastTextId = undefined
      return true
    }

    const nextPart: OpenCodeToolMessagePart = {
      id: toolCallId,
      type: 'tool',
      toolCallId,
      toolName: chunk.toolName || 'UnknownTool',
      status,
      input:
        chunk.input && typeof chunk.input === 'object' && !Array.isArray(chunk.input) ? { ...chunk.input } : undefined,
      output:
        chunk.type === 'tool-result'
          ? chunk.output
          : existingIndex !== undefined
            ? (this.parts[existingIndex] as OpenCodeToolMessagePart).output
            : undefined,
      error:
        chunk.type === 'tool-error'
          ? chunk.error
          : existingIndex !== undefined
            ? (this.parts[existingIndex] as OpenCodeToolMessagePart).error
            : undefined,
      providerMetadata: chunk.providerMetadata ? { ...chunk.providerMetadata } : undefined
    }

    if (existingIndex !== undefined) {
      const previous = this.parts[existingIndex] as OpenCodeToolMessagePart
      this.parts[existingIndex] = {
        ...previous,
        ...nextPart,
        input: nextPart.input ?? previous.input,
        output: nextPart.output ?? previous.output,
        error: nextPart.error ?? previous.error,
        providerMetadata: nextPart.providerMetadata ?? previous.providerMetadata
      }
    } else {
      this.parts.push(nextPart)
      this.toolIndices.set(toolCallId, this.parts.length - 1)
    }

    this.lastTextId = undefined
    return true
  }

  private handleStatusChunk(
    chunk: OpenCodeConversationChunk & {
      type: 'status'
      title?: string
      body?: string
      status?: string
    }
  ) {
    const title = typeof chunk.title === 'string' ? chunk.title.trim() : ''
    if (!title) {
      return false
    }

    this.parts.push({
      id: chunk.id || `status-${this.statusSequence++}`,
      type: 'status',
      title,
      body: typeof chunk.body === 'string' && chunk.body.trim() ? chunk.body : undefined,
      status: resolveStatusPartStatus(chunk.status),
      providerMetadata: chunk.providerMetadata ? { ...chunk.providerMetadata } : undefined
    })

    this.lastTextId = undefined
    return true
  }

  private ensureTextPart(partId: string) {
    const existingIndex = this.textIndices.get(partId)
    if (existingIndex !== undefined) {
      return existingIndex
    }

    const index = this.parts.length
    this.parts.push({
      id: partId,
      type: 'text',
      text: ''
    })
    this.textIndices.set(partId, index)
    return index
  }

  private ensureReasoningPart(partId: string) {
    const existingIndex = this.reasoningIndices.get(partId)
    if (existingIndex !== undefined) {
      return existingIndex
    }

    const index = this.parts.length
    this.parts.push({
      id: partId,
      type: 'reasoning',
      text: '',
      status: 'running'
    })
    this.reasoningIndices.set(partId, index)
    return index
  }
}

/**
 * A tool step still "running" in a message that is no longer streaming was cut off (stop, abort,
 * failed turn): turn it into an error with `interruptedText` so the UI does not spin forever.
 */
export function settleInterruptedToolParts(
  parts: OpenCodeMessagePart[] | undefined,
  interruptedText: string
): OpenCodeMessagePart[] | undefined {
  if (!parts?.some((part) => part.type === 'tool' && part.status === 'running')) return parts
  return parts.map((part) =>
    part.type === 'tool' && part.status === 'running' ? { ...part, status: 'error', error: interruptedText } : part
  )
}
