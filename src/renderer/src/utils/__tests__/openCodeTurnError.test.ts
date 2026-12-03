import type { OpenCodeConversationError } from '@renderer/services/OpenCodeConversationBridge'
import { describe, expect, it } from 'vitest'

import {
  buildOpenCodeTurnErrorStatusPart,
  describeOpenCodeTurnError,
  formatOpenCodeTurnErrorToast
} from '../openCodeTurnError'

const PAYLOAD_TOO_LARGE_MESSAGE =
  'Payload Too Large: EasyIdea request body is too large before proxying. Please compact or clear older tool history.'

function buildConversationError(
  message: string,
  extra: Partial<OpenCodeConversationError> = {}
): OpenCodeConversationError {
  const error = new Error(message) as OpenCodeConversationError
  error.name = 'OpenCodeConversationError'
  Object.assign(error, extra)
  return error
}

describe('describeOpenCodeTurnError', () => {
  it('maps the EasyIdea proxy PAYLOAD_TOO_LARGE rejection to a readable Chinese message with sizes', () => {
    const error = buildConversationError(PAYLOAD_TOO_LARGE_MESSAGE, {
      errorCode: 'PAYLOAD_TOO_LARGE',
      responseJson: { bytes: 9606392, error: 'PAYLOAD_TOO_LARGE', limitBytes: 8388608 }
    })

    const description = describeOpenCodeTurnError(error)

    expect(description.kind).toBe('payload_too_large')
    expect(description.title).toContain('对话里累积的图片太多')
    expect(description.title).toContain('9.2 MB')
    expect(description.title).toContain('8.0 MB')
    expect(description.nextStep).toContain('新建会话')
    expect(description.detail).toBe(PAYLOAD_TOO_LARGE_MESSAGE)
  })

  it('detects payload-too-large errors from the raw message alone (session.error text)', () => {
    expect(describeOpenCodeTurnError(new Error(PAYLOAD_TOO_LARGE_MESSAGE)).kind).toBe('payload_too_large')
    expect(describeOpenCodeTurnError(buildConversationError('upstream failed', { statusCode: 413 })).kind).toBe(
      'payload_too_large'
    )
  })

  it('maps context overflow that compaction could not recover', () => {
    const description = describeOpenCodeTurnError(
      new Error('Session too large to compact - context exceeds model limit even after stripping media')
    )

    expect(description.kind).toBe('context_overflow')
    expect(description.title).toContain('对话上下文过长')
    expect(description.nextStep).toContain('新建会话')
  })

  it('prefixes English errors and keeps Chinese errors as-is', () => {
    const english = describeOpenCodeTurnError(new Error('OpenCode conversation failed\nstatus: 500'))
    expect(english.kind).toBe('generic')
    expect(english.title).toBe('本轮对话失败：OpenCode conversation failed')
    expect(english.detail).toBe('OpenCode conversation failed\nstatus: 500')

    const chinese = describeOpenCodeTurnError(new Error('上下文压缩被中断，本轮未产生回复。请重试。'))
    expect(chinese.title).toBe('上下文压缩被中断，本轮未产生回复。请重试。')
    expect(chinese.detail).toBeUndefined()

    expect(describeOpenCodeTurnError(undefined).title).toBe('发送消息失败')
  })

  it('maps upstream quota errors to a short message and keeps the raw JSON as detail', () => {
    const rawQuota =
      '{"error":{"message":"用户额度不足, 剩余额度: ＄0.000000","type":"new_api_error","code":"insufficient_user_quota"}}'
    const error = buildConversationError(`Forbidden\nstatus: 403\nresponse: {"error":"UPSTREAM_ERROR"}`, {
      errorCode: 'UPSTREAM_ERROR',
      userMessage: rawQuota,
      responseBody: JSON.stringify({ error: 'UPSTREAM_ERROR', message: rawQuota })
    })

    const description = describeOpenCodeTurnError(error)
    expect(description.kind).toBe('upstream_quota')
    expect(description.title).toBe('AI 服务暂时不可用（上游额度不足），本轮没有完成。')
    expect(description.title).not.toContain('{')
    expect(description.nextStep).not.toContain('新建会话')
    expect(description.detail).toContain('status: 403')

    const declared = buildConversationError('Forbidden', {
      responseJson: { error: 'UPSTREAM_ERROR', message: 'x', upstreamErrorKind: 'auth' }
    })
    expect(describeOpenCodeTurnError(declared).kind).toBe('upstream_auth')
  })

  it('maps upstream stream failures to a reconnect hint', () => {
    const description = describeOpenCodeTurnError(
      new Error('{"message":"Upstream HTTP/2 stream failed","type":"upstream_error"}')
    )
    expect(description.kind).toBe('upstream_stream')
    expect(description.title).toBe('与 AI 服务的连接中断，本轮没有完成。')
    expect(description.nextStep).toBe('请重试。')
  })

  it('extracts the message from other JSON error bodies instead of dumping them', () => {
    const description = describeOpenCodeTurnError(
      buildConversationError('Bad Request', { userMessage: '{"error":{"message":"Unsupported parameter: foo"}}' })
    )
    expect(description.kind).toBe('generic')
    expect(description.title).toBe('本轮对话失败：Unsupported parameter: foo')
  })
})

describe('buildOpenCodeTurnErrorStatusPart', () => {
  it('builds a visible error status row whose title carries the reason and next step', () => {
    const description = describeOpenCodeTurnError(new Error(PAYLOAD_TOO_LARGE_MESSAGE))
    const part = buildOpenCodeTurnErrorStatusPart(description, 'turn-error-1')

    expect(part).toMatchObject({
      id: 'turn-error-1',
      type: 'status',
      status: 'error',
      title: formatOpenCodeTurnErrorToast(description)
    })
    expect(part.title).toContain('新建会话')
    expect(part.body).toContain(PAYLOAD_TOO_LARGE_MESSAGE)
  })
})
