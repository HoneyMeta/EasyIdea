import type { OpenCodeStatusMessagePart } from '@renderer/pages/project/plan-mode/openCodeMessageParts'
import type { OpenCodeConversationError } from '@renderer/services/OpenCodeConversationBridge'

export type OpenCodeTurnErrorKind =
  | 'payload_too_large'
  | 'context_overflow'
  | 'upstream_quota'
  | 'upstream_auth'
  | 'upstream_stream'
  | 'generic'

export type OpenCodeTurnErrorDescription = {
  kind: OpenCodeTurnErrorKind
  /** 面向用户的一句话原因（中文） */
  title: string
  /** 可执行的下一步 */
  nextStep: string
  /** 原始错误，供展开排查 */
  detail?: string
}

const NEW_SESSION_NEXT_STEP =
  '请点击对话面板顶部的「新建会话」后重新发送；如需保留当前对话，可先点「压缩上下文」再重试。'
const GENERIC_NEXT_STEP = '请稍后重试；若反复出现，可点击对话面板顶部的「新建会话」后再试。'
const PAYLOAD_TOO_LARGE_PATTERN =
  /PAYLOAD_TOO_LARGE|payload too large|request body is too large|request entity too large/i
const CONTEXT_OVERFLOW_PATTERN =
  /too large to compact|context[_ ]length[_ ]exceeded|exceeds the context window|maximum context length|prompt is too long|context window exceeds/i
// 上游中转（new-api 等）自身的额度/鉴权错误；EasyIdea 自己的额度用完（QUOTA_EXCEEDED 等）走购买日卡弹窗，不在这里
const UPSTREAM_QUOTA_PATTERN =
  /insufficient_user_quota|insufficient_quota|insufficient_balance|pre_consume_token_quota_failed|new_api_error|用户额度不足|余额不足|额度已用尽|credit balance is too low|exceeded your current quota/i
const UPSTREAM_AUTH_PATTERN =
  /invalid_api_key|incorrect api key|authentication_error|无效的令牌|令牌已过期|令牌已被禁用/i
const UPSTREAM_STREAM_PATTERN =
  /stream failed|stream was reset|stream error|upstream_error|ECONNRESET|socket hang up|other side closed|premature close|fetch failed|network error|terminated/i
const UPSTREAM_RETRY_NEXT_STEP = '请稍后再试；如果一直出现，请联系管理员。'

function containsCjk(text: string): boolean {
  for (const char of text) {
    const codePoint = char.codePointAt(0) || 0
    if (codePoint >= 0x4e00 && codePoint <= 0x9fff) {
      return true
    }
  }
  return false
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

function formatMb(bytes: number): string {
  return (bytes / 1024 / 1024).toFixed(1)
}

function resolvePayloadSizeHint(responseJson?: Record<string, unknown>): string {
  const bytes = Number(responseJson?.bytes)
  const limitBytes = Number(responseJson?.limitBytes)
  if (!(bytes > 0) || !(limitBytes > 0)) {
    return ''
  }

  return `（本次约 ${formatMb(bytes)} MB，上限 ${formatMb(limitBytes)} MB）`
}

function parseJsonText(text: string): Record<string, unknown> | undefined {
  const trimmed = text.trim()
  if (!trimmed.startsWith('{')) {
    return undefined
  }
  try {
    return asRecord(JSON.parse(trimmed))
  } catch {
    return undefined
  }
}

/** 错误文本本身是一段 JSON 时（上游原样返回的错误体），取出其中的 message，避免把整段 JSON 给用户看。 */
function extractReadableMessage(text: string): string {
  const json = parseJsonText(text)
  if (!json) {
    return text
  }
  const nested = asRecord(json.error)
  const message = nested?.message ?? json.message ?? (typeof json.error === 'string' ? json.error : undefined)
  return typeof message === 'string' && message.trim() ? extractReadableMessage(message.trim()) : text
}

function resolveUpstreamErrorKind(
  typedError: OpenCodeConversationError | undefined,
  searchText: string
): 'upstream_quota' | 'upstream_auth' | 'upstream_stream' | undefined {
  const declaredKind = asRecord(typedError?.responseJson)?.upstreamErrorKind
  if (declaredKind === 'quota' || UPSTREAM_QUOTA_PATTERN.test(searchText)) {
    return 'upstream_quota'
  }
  if (declaredKind === 'auth' || UPSTREAM_AUTH_PATTERN.test(searchText)) {
    return 'upstream_auth'
  }
  if (declaredKind === 'transient' || UPSTREAM_STREAM_PATTERN.test(searchText)) {
    return 'upstream_stream'
  }
  return undefined
}

/** 把 OpenCode 单轮对话失败映射成可读的中文原因 + 下一步操作（不改变原始错误对象）。 */
export function describeOpenCodeTurnError(error: unknown): OpenCodeTurnErrorDescription {
  const typedError = error instanceof Error ? (error as OpenCodeConversationError) : undefined
  const rawMessage = (typedError?.message || (typeof error === 'string' ? error : '') || '').trim()
  const responseJson = asRecord(typedError?.responseJson)
  const searchText = [rawMessage, typedError?.errorCode, typedError?.responseBody].filter(Boolean).join('\n')
  const detail = rawMessage || undefined

  if (
    typedError?.errorCode === 'PAYLOAD_TOO_LARGE' ||
    typedError?.statusCode === 413 ||
    PAYLOAD_TOO_LARGE_PATTERN.test(searchText)
  ) {
    return {
      kind: 'payload_too_large',
      title: `对话里累积的图片太多，请求超过上限${resolvePayloadSizeHint(responseJson)}，本轮没有发送成功。`,
      nextStep: NEW_SESSION_NEXT_STEP,
      detail
    }
  }

  if (CONTEXT_OVERFLOW_PATTERN.test(searchText)) {
    return {
      kind: 'context_overflow',
      title: '对话上下文过长，超出了模型可处理的上限，本轮没有完成。',
      nextStep: NEW_SESSION_NEXT_STEP,
      detail
    }
  }

  const upstreamKind = resolveUpstreamErrorKind(typedError, searchText)
  if (upstreamKind === 'upstream_quota' || upstreamKind === 'upstream_auth') {
    return {
      kind: upstreamKind,
      title:
        upstreamKind === 'upstream_quota'
          ? 'AI 服务暂时不可用（上游额度不足），本轮没有完成。'
          : 'AI 服务暂时不可用（上游授权失效），本轮没有完成。',
      nextStep: UPSTREAM_RETRY_NEXT_STEP,
      detail
    }
  }
  if (upstreamKind === 'upstream_stream') {
    return {
      kind: upstreamKind,
      title: '与 AI 服务的连接中断，本轮没有完成。',
      nextStep: '请重试。',
      detail
    }
  }

  const primaryLine =
    extractReadableMessage((typedError?.userMessage || '').trim() || rawMessage.split(/\r?\n/)[0]?.trim() || '') ||
    '发送消息失败'
  return {
    kind: 'generic',
    // 已是中文的错误（如上下文压缩中断）原样展示；英文底层错误加上前缀，避免用户只看到一串英文
    title: containsCjk(primaryLine) ? primaryLine : `本轮对话失败：${primaryLine}`,
    nextStep: GENERIC_NEXT_STEP,
    detail: detail && detail !== primaryLine ? detail : undefined
  }
}

export function formatOpenCodeTurnErrorToast(description: OpenCodeTurnErrorDescription): string {
  return `${description.title}${description.nextStep}`
}

/** 聊天面板中的错误气泡：一条 error 状态行，标题直接给出原因 + 下一步（默认折叠也可见），展开可看原始错误。 */
export function buildOpenCodeTurnErrorStatusPart(
  description: OpenCodeTurnErrorDescription,
  id = `turn-error-${Date.now()}`
): OpenCodeStatusMessagePart {
  return {
    id,
    type: 'status',
    title: formatOpenCodeTurnErrorToast(description),
    body: description.detail ? `原始错误：${description.detail}` : undefined,
    status: 'error',
    providerMetadata: {
      easyidea: {
        turnError: true,
        kind: description.kind
      }
    }
  }
}
