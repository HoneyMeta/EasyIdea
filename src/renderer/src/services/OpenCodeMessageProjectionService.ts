import i18n from '@renderer/i18n'
import { cleanToolCallsFromText } from '@renderer/pages/project/cross-generate/crossGenerateToolCallLoop'
import {
  isInternalNoopTaskTool,
  normalizeLegacyToolName,
  type OpenCodeMessagePart
} from '@renderer/pages/project/plan-mode/openCodeMessageParts'

type OpenCodeSessionPart = Record<string, unknown>
type OpenCodeSessionMessage = Record<string, unknown>

export type OpenCodeProjectedMessage = {
  content: string
  filePaths?: string[]
  finish?: string
  id: string
  images?: string[]
  openCodeParts: OpenCodeMessagePart[]
  role: 'assistant' | 'user'
  timestamp: number
}

type OpenCodeProjectedMessageCandidate = OpenCodeProjectedMessage & {
  parentId?: string
}

function getStringField(record: Record<string, unknown>, fields: string[]) {
  for (const field of fields) {
    const value = record[field]
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  return ''
}

function toLocalFilePath(url: string) {
  if (!url.startsWith('file://')) {
    return url
  }

  try {
    const parsed = new URL(url)
    return decodeURIComponent(parsed.pathname).replace(/^\/([A-Za-z]:)/, '$1')
  } catch {
    return url.replace(/^file:\/\//, '').replace(/^\/([A-Za-z]:)/, '$1')
  }
}

function projectAttachmentsFromParts(parts: OpenCodeSessionPart[]) {
  const images: string[] = []
  const filePaths: string[] = []

  for (const part of parts) {
    const record = part as Record<string, unknown>
    const partType = typeof record.type === 'string' ? record.type : ''

    if (partType === 'image') {
      const image = getStringField(record, ['image', 'url', 'data'])
      if (image) {
        images.push(image)
      }
      continue
    }

    if (partType !== 'file') {
      continue
    }

    const url = getStringField(record, ['url', 'data', 'path'])
    if (!url) {
      continue
    }

    const mime = getStringField(record, ['mime', 'mimeType', 'mediaType']).toLowerCase()
    if (mime.startsWith('image/') || url.startsWith('data:image/')) {
      images.push(url)
      continue
    }

    if (url.startsWith('file://') || /^[a-zA-Z]:[\\/]/.test(url) || url.startsWith('/') || url.startsWith('\\\\')) {
      filePaths.push(toLocalFilePath(url))
    }
  }

  return {
    filePaths: Array.from(new Set(filePaths)),
    images: Array.from(new Set(images))
  }
}

function getPartText(part: OpenCodeSessionPart): string {
  const text =
    typeof part.text === 'string'
      ? part.text
      : typeof part.delta === 'string'
        ? part.delta
        : Array.isArray(part.summary)
          ? part.summary.map((item) => (typeof item === 'string' ? item : '')).join('\n')
          : ''
  return cleanToolCallsFromText(text)
}

function isInternalUserContextText(text: string): boolean {
  const normalized = String(text || '').trim()
  if (!normalized) {
    return false
  }

  const lower = normalized.toLowerCase()
  if (
    // 会话分叉时注入的续接上下文 / 导入会话时注入的隐藏上下文（新数据已带 synthetic 标记，
    // 这里兜住存量消息）
    lower.startsWith('the original opencode session for this ui conversation was not reusable') ||
    normalized.startsWith('【导入的历史会话·内部上下文') ||
    // V2：后台子 Agent 结束后引擎发给父会话的结果消息；子 Agent 卡片已显示其状态
    lower.startsWith('<background-result') ||
    lower.startsWith('### slash-context.md') ||
    lower.startsWith('### slash-context-metadata.md') ||
    lower.startsWith('### docx-context.json') ||
    lower.startsWith('### docx-live-context.json') ||
    lower.startsWith('### docx-selection.json') ||
    lower.startsWith('### docx-anchor.json') ||
    lower.startsWith('### easyidea-docx-context.json') ||
    lower.startsWith('### easyidea-docx-live-context.json') ||
    lower.startsWith('## easyidea hidden context') ||
    lower.startsWith('## 当前选中上下文')
  ) {
    return true
  }

  const looksLikeDocxAnchorContext =
    (normalized.includes('当前 DOCX 上下文') ||
      lower.startsWith('## easyidea hidden context') ||
      normalized.includes('DOCX live') ||
      normalized.includes('DOCX Workbench') ||
      normalized.includes('runtimeSelectionId') ||
      normalized.includes('selectionAnchorId')) &&
    (normalized.includes('contentKind') ||
      normalized.includes('targetId') ||
      normalized.includes('runtimeSelectionId') ||
      normalized.includes('selectionAnchorId'))

  return looksLikeDocxAnchorContext
}

function sanitizeAssistantDocxInternalOutput(text: string): string {
  const normalized = String(text || '')
  const lower = normalized.toLowerCase()
  const markers = [
    'transactionid',
    'manifestpath',
    'backuppath',
    'workingpath',
    'unpackeddir',
    'all validations passed',
    'reloadrequired',
    'reloadrequested',
    'offline docx action',
    'docx offline transaction',
    'skills-main.validate',
    '"status":"success"',
    '"status": "success"',
    'selectionlocator',
    'runtimeselectionid'
  ]
  const markerCount = markers.reduce((count, marker) => count + (lower.includes(marker) ? 1 : 0), 0)
  const looksLikeRawDocxToolDump =
    markerCount >= 2 &&
    (lower.includes('docx') ||
      lower.includes('writing_docx') ||
      lower.includes('offline') ||
      lower.includes('transactionid'))

  if (!looksLikeRawDocxToolDump) {
    return text
  }

  if (
    lower.includes('failed') ||
    lower.includes('error') ||
    lower.includes('"status":"failed"') ||
    lower.includes('"status": "failed"') ||
    lower.includes('rollback') ||
    lower.includes('aborted')
  ) {
    return '未完成，已回滚并解除锁定。'
  }

  if (lower.includes('reloadrequired') || lower.includes('reloadrequested') || lower.includes('committed')) {
    return '已完成并重新加载文档。'
  }

  return '已完成 DOCX 处理。'
}

function getPartMetadata(part: OpenCodeSessionPart): Record<string, unknown> {
  return part.metadata && typeof part.metadata === 'object' && !Array.isArray(part.metadata)
    ? (part.metadata as Record<string, unknown>)
    : {}
}

function isCompactionContinuePart(part: OpenCodeSessionPart): boolean {
  const metadata = getPartMetadata(part)
  return part.type === 'text' && part.synthetic === true && metadata.compaction_continue === true
}

function normalizeContinuationTextForMatch(text: string): string {
  return String(text || '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/gu, ' ')
    .trim()
    .toLowerCase()
}

function isNoopPostCompactionContinuationText(text: string): boolean {
  const normalized = normalizeContinuationTextForMatch(text)
  if (!normalized) {
    return false
  }

  return (
    /^we('ve| have) already completed\b/u.test(normalized) ||
    /^the main objective (is|has been) already completed\b/u.test(normalized) ||
    /^there (is|are) no clearly implied next (change|step|action)\b/u.test(normalized)
  )
}

function isSyntheticCompactionContinueMessage(message: OpenCodeSessionMessage): boolean {
  const info = (message.info && typeof message.info === 'object' ? message.info : {}) as Record<string, unknown>
  if (info.role !== 'user') {
    return false
  }

  const parts = Array.isArray(message.parts) ? (message.parts as OpenCodeSessionPart[]) : []
  return parts.length > 0 && parts.every((part) => isCompactionContinuePart(part))
}

function toToolStatus(status: unknown): 'done' | 'error' | 'running' {
  switch (status) {
    case 'completed':
      return 'done'
    case 'error':
      return 'error'
    default:
      return 'running'
  }
}

function toReasoningStatus(part: OpenCodeSessionPart): 'done' | 'running' {
  const time = (part.time && typeof part.time === 'object' ? part.time : {}) as Record<string, unknown>
  const state = (part.state && typeof part.state === 'object' ? part.state : {}) as Record<string, unknown>

  return typeof time.end === 'number' || state.status === 'completed' ? 'done' : 'running'
}

/** The assistant message ended because the user pressed Stop (OpenCode 2 files that step as finish "error"). */
function isStoppedByUser(info: Record<string, unknown>): boolean {
  const error = info.error && typeof info.error === 'object' ? (info.error as Record<string, unknown>) : undefined
  return error?.name === 'MessageAbortedError'
}

function projectStepFinish(reason: unknown, tokens: Record<string, unknown>, stoppedByUser = false) {
  const normalizedReason = typeof reason === 'string' ? reason.trim().toLowerCase() : ''
  if (stoppedByUser && normalizedReason === 'error') {
    const usage = typeof tokens.total === 'number' ? `总 tokens：${tokens.total}` : undefined
    return { body: usage, status: 'info' as const, title: i18n.t('moduleChat.step.stopped') }
  }
  const lines = [
    typeof reason === 'string' && reason.trim() ? `结束原因：${reason}` : '',
    typeof tokens.total === 'number' ? `总 tokens：${tokens.total}` : '',
    typeof tokens.input === 'number' ? `输入 tokens：${tokens.input}` : '',
    typeof tokens.output === 'number' ? `输出 tokens：${tokens.output}` : ''
  ].filter(Boolean)

  if (normalizedReason === 'tool-calls') {
    return {
      body: lines.join('\n') || undefined,
      status: 'info' as const,
      title: i18n.t('moduleChat.step.toolCalls')
    }
  }

  if (normalizedReason === 'stop') {
    return {
      body: lines.join('\n') || undefined,
      status: 'info' as const,
      title: i18n.t('moduleChat.step.end')
    }
  }

  if (normalizedReason === 'error') {
    return {
      body: lines.join('\n') || undefined,
      status: 'error' as const,
      title: i18n.t('moduleChat.step.failed')
    }
  }

  return {
    body: lines.join('\n') || undefined,
    status: 'done' as const,
    title: i18n.t('moduleChat.step.done')
  }
}

function toOpenCodeParts(
  parts: OpenCodeSessionPart[],
  role?: 'assistant' | 'user',
  stoppedByUser = false
): OpenCodeMessagePart[] {
  return parts.flatMap<OpenCodeMessagePart>((part) => {
    if (part.type === 'text') {
      if (isCompactionContinuePart(part)) {
        return []
      }

      const text = getPartText(part)
      if (!text.trim()) {
        return []
      }
      if (role === 'user' && isInternalUserContextText(text)) {
        return []
      }
      const visibleText = role === 'assistant' ? sanitizeAssistantDocxInternalOutput(text) : text
      return [
        {
          id: String(part.id || `text-${Math.random()}`),
          type: 'text' as const,
          text: visibleText,
          synthetic: part.synthetic === true
        }
      ]
    }

    if (part.type === 'reasoning') {
      const text = getPartText(part)
      const status = toReasoningStatus(part)
      if (!text.trim() && status !== 'running') {
        return []
      }
      return [
        {
          id: String(part.id || `reasoning-${Math.random()}`),
          type: 'reasoning' as const,
          text,
          status
        }
      ]
    }

    if (part.type === 'tool') {
      const state = (part.state && typeof part.state === 'object' ? part.state : {}) as Record<string, unknown>
      const input = ((state.input && typeof state.input === 'object' ? state.input : undefined) ||
        (part.input && typeof part.input === 'object' ? part.input : undefined)) as Record<string, any> | undefined

      if (isInternalNoopTaskTool(String(part.tool || ''), input)) {
        return []
      }

      return [
        {
          id: String(part.id || `tool-${Math.random()}`),
          type: 'tool' as const,
          toolCallId: String(part.callID || part.id || ''),
          toolName: normalizeLegacyToolName(String(part.tool || '')),
          status: toToolStatus(state.status),
          input,
          output: state.output ?? part.output,
          error: state.error ?? part.error,
          providerMetadata: (state.metadata && typeof state.metadata === 'object'
            ? state.metadata
            : part.metadata && typeof part.metadata === 'object'
              ? part.metadata
              : undefined) as Record<string, any> | undefined
        }
      ]
    }

    if (part.type === 'step-start') {
      return [
        {
          id: String(part.id || `status-${Math.random()}`),
          type: 'status' as const,
          title: i18n.t('moduleChat.step.start'),
          body: typeof part.reason === 'string' && part.reason.trim() ? `原因：${part.reason}` : undefined,
          status: 'info' as const
        }
      ]
    }

    if (part.type === 'step-finish') {
      const tokens = (part.tokens && typeof part.tokens === 'object' ? part.tokens : {}) as Record<string, unknown>
      const projected = projectStepFinish(part.reason, tokens, stoppedByUser)

      return [
        {
          id: String(part.id || `status-${Math.random()}`),
          type: 'status' as const,
          title: projected.title,
          body: projected.body,
          status: projected.status
        }
      ]
    }

    if (part.type === 'compaction') {
      const auto = part.auto === true
      const overflow = part.overflow === true
      const body = [
        auto ? '较早的对话内容已自动压缩为摘要。' : '较早的对话内容已压缩为摘要。',
        overflow ? '本次压缩由上下文长度接近或达到模型上限触发。' : '',
        '后续回答会继续基于压缩后的上下文。'
      ]
        .filter(Boolean)
        .join('\n')

      return [
        {
          id: String(part.id || `status-${Math.random()}`),
          type: 'status' as const,
          title: auto ? '已自动压缩上下文' : '已压缩上下文',
          body,
          status: 'info' as const
        }
      ]
    }

    if (part.type === 'error') {
      return [
        {
          id: String(part.id || `status-${Math.random()}`),
          type: 'status' as const,
          title: i18n.t('moduleChat.step.error'),
          body: getPartText(part),
          status: 'error' as const
        }
      ]
    }

    return []
  })
}

function getProjectedContentFromParts(parts: OpenCodeMessagePart[]) {
  return parts
    .filter(
      (part): part is Extract<OpenCodeMessagePart, { type: 'text' }> => part.type === 'text' && part.synthetic !== true
    )
    .map((part) => part.text)
    .join('')
    .trim()
}

function mergeUniqueStrings(left?: string[], right?: string[]) {
  return Array.from(new Set([...(left || []), ...(right || [])].filter(Boolean)))
}

function mergeProjectedAssistantSteps(
  current: OpenCodeProjectedMessageCandidate,
  next: OpenCodeProjectedMessageCandidate
): OpenCodeProjectedMessageCandidate {
  const openCodeParts = [...current.openCodeParts, ...next.openCodeParts]
  const filePaths = mergeUniqueStrings(current.filePaths, next.filePaths)
  const images = mergeUniqueStrings(current.images, next.images)
  const finish = next.finish || current.finish

  return {
    ...current,
    content: getProjectedContentFromParts(openCodeParts),
    ...(filePaths.length > 0 ? { filePaths } : {}),
    ...(finish ? { finish } : {}),
    ...(images.length > 0 ? { images } : {}),
    openCodeParts,
    timestamp: Math.max(current.timestamp, next.timestamp)
  }
}

function collapseAssistantStepsByTurn(messages: OpenCodeProjectedMessageCandidate[]): OpenCodeProjectedMessage[] {
  const collapsed: OpenCodeProjectedMessageCandidate[] = []

  for (const message of messages) {
    const previous = collapsed[collapsed.length - 1]
    const shouldMergeWithPrevious =
      message.role === 'assistant' &&
      previous?.role === 'assistant' &&
      !!message.parentId &&
      previous.parentId === message.parentId

    if (shouldMergeWithPrevious) {
      collapsed[collapsed.length - 1] = mergeProjectedAssistantSteps(previous, message)
      continue
    }

    collapsed.push(message)
  }

  return collapsed.map(({ parentId: _parentId, ...message }) => message)
}

export function projectOpenCodeSessionMessages(messages: OpenCodeSessionMessage[]): OpenCodeProjectedMessage[] {
  const projected = messages
    .map((entry, index) => {
      if (isSyntheticCompactionContinueMessage(entry)) {
        return null
      }

      const info = (entry.info && typeof entry.info === 'object' ? entry.info : {}) as Record<string, unknown>
      const role = info.role === 'assistant' || info.role === 'user' ? info.role : null
      if (!role) {
        return null
      }
      if (role === 'assistant' && info.summary === true && info.finish && !info.error) {
        return null
      }

      const parts = Array.isArray(entry.parts) ? (entry.parts as OpenCodeSessionPart[]) : []
      const projectedParts = toOpenCodeParts(parts, role, role === 'assistant' && isStoppedByUser(info))
      const attachments = projectAttachmentsFromParts(parts)
      const content = getProjectedContentFromParts(projectedParts)
      const hasVisibleParts = projectedParts.some((part) => part.type !== 'text' || part.synthetic !== true)
      const previousMessage = index > 0 ? messages[index - 1] : undefined
      if (
        role === 'assistant' &&
        previousMessage &&
        isSyntheticCompactionContinueMessage(previousMessage) &&
        isNoopPostCompactionContinuationText(content)
      ) {
        return null
      }

      if (
        role === 'user' &&
        !content &&
        !hasVisibleParts &&
        attachments.filePaths.length === 0 &&
        attachments.images.length === 0
      ) {
        return null
      }

      if (!content && !hasVisibleParts && attachments.filePaths.length === 0 && attachments.images.length === 0) {
        return null
      }

      const isStatusOnlyUserBoundary =
        role === 'user' &&
        !content &&
        attachments.filePaths.length === 0 &&
        attachments.images.length === 0 &&
        projectedParts.length > 0 &&
        projectedParts.every((part) => part.type === 'status')

      const time = (info.time && typeof info.time === 'object' ? info.time : {}) as Record<string, unknown>
      const timestamp =
        typeof time.completed === 'number'
          ? time.completed
          : typeof time.created === 'number'
            ? time.created
            : Date.now()
      const parentId = role === 'assistant' ? getStringField(info, ['parentID', 'parentId', 'parent_id']) : ''

      return {
        content,
        ...(attachments.filePaths.length > 0 ? { filePaths: attachments.filePaths } : {}),
        ...(typeof info.finish === 'string' && info.finish.trim() ? { finish: info.finish } : {}),
        id: String(info.id || `message-${Math.random()}`),
        ...(attachments.images.length > 0 ? { images: attachments.images } : {}),
        openCodeParts: projectedParts,
        ...(parentId ? { parentId } : {}),
        role: isStatusOnlyUserBoundary ? 'assistant' : role,
        timestamp
      } satisfies OpenCodeProjectedMessageCandidate
    })
    .filter((entry): entry is OpenCodeProjectedMessageCandidate => !!entry)

  return collapseAssistantStepsByTurn(projected)
}
