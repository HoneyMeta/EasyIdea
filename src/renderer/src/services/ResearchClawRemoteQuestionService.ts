import { buildResearchClawOpenCodeSurfaceKey } from '@renderer/services/OpenCodeChatModeService'
import {
  type OpenCodeQuestionOption,
  type OpenCodeQuestionPrompt,
  type OpenCodeSessionPermissionRequest,
  type OpenCodeSessionQuestionRequest,
  type OpenCodeSessionRequestsState,
  PLAN_DECISION_CUSTOM_LABEL,
  selectSessionPermissionRequest,
  selectSessionQuestionRequest
} from '@renderer/store/openCodeSessionRequests'

export type ResearchClawPendingTopicQuestion = {
  request: OpenCodeSessionQuestionRequest
  surfaceSessionKey: string
}

export type ResearchClawPendingTopicPermission = {
  request: OpenCodeSessionPermissionRequest
  surfaceSessionKey: string
}

type ParsedRemoteQuestionReply =
  | { type: 'invalid'; message: string }
  | { type: 'reject' }
  | { answers: string[][]; type: 'reply' }

type ParsedRemotePermissionReply = { type: 'allow' } | { type: 'invalid'; message: string } | { type: 'reject' }

const CUSTOM_LABEL_PATTERN = /(自定义|custom|other)/i
const RECOMMENDED_LABEL_PATTERN = /(推荐|recommended)/i
const CANCEL_PATTERN = /^(取消|拒绝|cancel|no)$/i
const CONFIRM_PATTERN = /^(确认|继续|同意|approve|yes|ok)$/i
const QUESTION_PREFIX_PATTERN = /^q(\d+)\s*[:：]\s*(.*)$/i
const CUSTOM_PREFIX_PATTERN = /^(?:自定义|custom|other)\s*[:：]\s*(.+)$/i

function isCustomOption(label?: string) {
  return CUSTOM_LABEL_PATTERN.test(String(label || ''))
}

function sanitizeOptionLabel(label: string) {
  return label
    .replace(RECOMMENDED_LABEL_PATTERN, '')
    .replace(/[()（）]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizeComparableText(value: string) {
  return sanitizeOptionLabel(String(value || ''))
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .trim()
}

function buildDisplayPrompt(prompt: OpenCodeQuestionPrompt): OpenCodeQuestionPrompt {
  const options = prompt.options || []
  if (options.length === 0 || options.some((option) => isCustomOption(option.label))) {
    return prompt
  }

  return {
    ...prompt,
    options: [
      ...options,
      {
        description: '输入你自己的意见或补充说明',
        label: PLAN_DECISION_CUSTOM_LABEL
      }
    ]
  }
}

function buildDisplayPrompts(request: OpenCodeSessionQuestionRequest): OpenCodeQuestionPrompt[] {
  return (request.questions || []).map(buildDisplayPrompt)
}

function formatOption(option: OpenCodeQuestionOption, index: number) {
  const description = option.description?.trim()
  return description ? `${index + 1}. ${option.label} —— ${description}` : `${index + 1}. ${option.label}`
}

function stripQuestionPrefix(value: string, questionIndex: number) {
  const trimmed = value.trim()
  const match = trimmed.match(QUESTION_PREFIX_PATTERN)
  if (!match) {
    return questionIndex === 0 ? trimmed : null
  }

  const parsedIndex = Number.parseInt(match[1], 10)
  if (!Number.isFinite(parsedIndex) || parsedIndex !== questionIndex + 1) {
    return null
  }

  return (match[2] || '').trim()
}

function parseOptionToken(
  prompt: OpenCodeQuestionPrompt,
  token: string
): { customText?: string; option?: OpenCodeQuestionOption } {
  const trimmed = token.trim()
  if (!trimmed) {
    return {}
  }

  const customMatch = trimmed.match(CUSTOM_PREFIX_PATTERN)
  if (customMatch?.[1]?.trim()) {
    return { customText: customMatch[1].trim() }
  }

  const options = prompt.options || []
  const numericMatch = trimmed.match(/^(\d+)[.、)）]?$/)
  if (numericMatch) {
    const index = Number.parseInt(numericMatch[1], 10) - 1
    if (index >= 0 && index < options.length) {
      const option = options[index]
      if (isCustomOption(option.label)) {
        return { customText: '' }
      }
      return { option }
    }
  }

  const normalizedToken = normalizeComparableText(trimmed)
  const matched = options.find((option) => {
    const label = option.label?.trim() || ''
    return (
      label === trimmed ||
      label.toLowerCase() === trimmed.toLowerCase() ||
      normalizeComparableText(label) === normalizedToken
    )
  })

  if (!matched) {
    return {}
  }

  if (isCustomOption(matched.label)) {
    return { customText: '' }
  }

  return { option: matched }
}

function parsePromptAnswer(prompt: OpenCodeQuestionPrompt, rawAnswer: string): { error?: string; values?: string[] } {
  const trimmed = rawAnswer.trim()
  if (!trimmed) {
    return { error: 'empty' }
  }

  if ((prompt.options?.length || 0) === 0) {
    const customMatch = trimmed.match(CUSTOM_PREFIX_PATTERN)
    return { values: [customMatch?.[1]?.trim() || trimmed] }
  }

  const customMatch = trimmed.match(CUSTOM_PREFIX_PATTERN)
  if (customMatch?.[1]?.trim()) {
    return { values: [customMatch[1].trim()] }
  }

  const multiple = Boolean(prompt.multiple)
  const tokens = multiple
    ? trimmed
        .split(/[，,]/)
        .map((token) => token.trim())
        .filter(Boolean)
    : [trimmed]
  if (!multiple && tokens.length > 1) {
    return { error: 'too-many' }
  }

  const values: string[] = []
  for (const token of tokens) {
    const parsed = parseOptionToken(prompt, token)
    if (parsed.customText !== undefined) {
      if (!parsed.customText) {
        return { error: 'custom-missing' }
      }
      values.push(parsed.customText)
      continue
    }
    if (!parsed.option) {
      return { error: 'unknown-option' }
    }
    values.push(parsed.option.label)
  }

  if (values.length === 0) {
    return { error: 'empty' }
  }

  return { values }
}

export function buildResearchClawRemoteQuestionText(request: OpenCodeSessionQuestionRequest): string {
  const prompts = buildDisplayPrompts(request)
  const lines = ['科研Claw 需要你先回答当前问题，再继续处理。', '']

  prompts.forEach((prompt, questionIndex) => {
    lines.push(`Q${questionIndex + 1}${prompt.header ? `（${prompt.header}）` : ''}`)
    lines.push(prompt.question)
    for (const [optionIndex, option] of (prompt.options || []).entries()) {
      lines.push(formatOption(option, optionIndex))
    }
    lines.push('')
  })

  lines.push('回复示例：')
  if (prompts.length === 1) {
    lines.push('- 单题：1')
    lines.push('- 按文案：直接回复选项文案')
    lines.push('- 自定义：自定义: 这里填补充意见')
  } else {
    lines.push('- 多题：Q1: 1')
    lines.push('- 多题：Q1: 1')
    lines.push('Q2: 自定义: 这里填补充意见')
  }
  lines.push('- 取消：取消')

  return lines.join('\n').trim()
}

export function buildResearchClawRemoteQuestionInvalidReplyText(request: OpenCodeSessionQuestionRequest): string {
  return `${buildResearchClawRemoteQuestionText(request)}\n\n请按编号/文案回答当前问题，或发送取消。`
}

export function buildResearchClawRemotePermissionText(request: OpenCodeSessionPermissionRequest): string {
  const patterns = [...(request.patterns || []), ...(request.always || [])]
    .map((item) => String(item || '').trim())
    .filter(Boolean)
  const lines = ['科研Claw 当前正在等待权限确认。', '']
  lines.push(`权限：${request.permission || 'OpenCode 工具权限'}`)
  if (patterns.length > 0) {
    lines.push(`范围：${patterns.slice(0, 6).join('、')}${patterns.length > 6 ? ' 等' : ''}`)
  }
  lines.push('')
  lines.push('可直接回复：')
  lines.push('- 确认 / 同意 / yes：允许本次任务继续执行')
  lines.push('- 取消 / 拒绝 / no：拒绝当前权限请求')
  return lines.join('\n').trim()
}

export function buildResearchClawRemotePermissionInvalidReplyText(request: OpenCodeSessionPermissionRequest): string {
  return `${buildResearchClawRemotePermissionText(request)}\n\n请回复确认或取消。`
}

export function parseResearchClawRemoteQuestionReply(
  request: OpenCodeSessionQuestionRequest,
  text: string
): ParsedRemoteQuestionReply {
  const trimmed = text.trim()
  if (!trimmed) {
    return { message: buildResearchClawRemoteQuestionInvalidReplyText(request), type: 'invalid' }
  }

  if (CANCEL_PATTERN.test(trimmed)) {
    return { type: 'reject' }
  }

  const prompts = buildDisplayPrompts(request)
  const multiPrompt = prompts.length > 1
  const normalizedLines = trimmed
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter(Boolean)

  const answers: string[][] = []
  if (!multiPrompt) {
    const payload = stripQuestionPrefix(trimmed, 0)
    if (payload === null) {
      return { message: buildResearchClawRemoteQuestionInvalidReplyText(request), type: 'invalid' }
    }
    const parsed = parsePromptAnswer(prompts[0], payload)
    if (!parsed.values) {
      return { message: buildResearchClawRemoteQuestionInvalidReplyText(request), type: 'invalid' }
    }
    return { answers: [parsed.values], type: 'reply' }
  }

  for (let questionIndex = 0; questionIndex < prompts.length; questionIndex += 1) {
    const line = normalizedLines[questionIndex]
    const payload = line ? stripQuestionPrefix(line, questionIndex) : null
    if (!payload) {
      return { message: buildResearchClawRemoteQuestionInvalidReplyText(request), type: 'invalid' }
    }

    const parsed = parsePromptAnswer(prompts[questionIndex], payload)
    if (!parsed.values) {
      return { message: buildResearchClawRemoteQuestionInvalidReplyText(request), type: 'invalid' }
    }
    answers.push(parsed.values)
  }

  return { answers, type: 'reply' }
}

export function parseResearchClawRemotePermissionReply(
  request: OpenCodeSessionPermissionRequest,
  text: string
): ParsedRemotePermissionReply {
  const trimmed = text.trim()
  if (!trimmed) {
    return { message: buildResearchClawRemotePermissionInvalidReplyText(request), type: 'invalid' }
  }

  if (CANCEL_PATTERN.test(trimmed)) {
    return { type: 'reject' }
  }

  if (CONFIRM_PATTERN.test(trimmed)) {
    return { type: 'allow' }
  }

  return { message: buildResearchClawRemotePermissionInvalidReplyText(request), type: 'invalid' }
}

export function findResearchClawPendingQuestionForTopic(
  state: OpenCodeSessionRequestsState,
  topicId: string
): ResearchClawPendingTopicQuestion | null {
  const sessionKeys = (['vibe', 'plan'] as const).map((mode) => buildResearchClawOpenCodeSurfaceKey(topicId, mode))
  for (const surfaceSessionKey of sessionKeys) {
    const request = selectSessionQuestionRequest(state, surfaceSessionKey)
    if (request) {
      return { request, surfaceSessionKey }
    }
  }

  return null
}

export function findResearchClawPendingPermissionForTopic(
  state: OpenCodeSessionRequestsState,
  topicId: string
): ResearchClawPendingTopicPermission | null {
  const sessionKeys = (['vibe', 'plan'] as const).map((mode) => buildResearchClawOpenCodeSurfaceKey(topicId, mode))
  for (const surfaceSessionKey of sessionKeys) {
    const request = selectSessionPermissionRequest(state, surfaceSessionKey)
    if (request) {
      return { request, surfaceSessionKey }
    }
  }

  return null
}
