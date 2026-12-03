/**
 * The ResearchClaw bridge behind `POST /v1/chat/completions`.
 *
 * In DingTalk's "OpenClaw AI employee" mode the OpenClaw gateway is configured (see OpenClawService)
 * with one OpenAI-compatible provider whose only model is the bridge model, pointing at this server.
 * Each chat completion it sends is turned into a ResearchClaw remote command: the text of the newest
 * user message goes to ResearchClaw as a DingTalk message, and ResearchClaw's answer comes back as the
 * assistant reply, either as one completion object or as an OpenAI-style chunk stream.
 */
import type OpenAI from '@easyidea/openai'
import {
  RESEARCH_CLAW_OPENCLAW_BRIDGE_MODEL_ID,
  RESEARCH_CLAW_OPENCLAW_BRIDGE_PRIMARY_MODEL
} from '@shared/researchClaw'

import { loggerService } from '../../services/LoggerService'
import { researchClawRemoteCommandService } from '../../services/ResearchClawRemoteCommandService'

const log = loggerService.withContext('ResearchClawBridge')

type Completion = OpenAI.Chat.Completions.ChatCompletion
type CompletionChunk = OpenAI.Chat.Completions.ChatCompletionChunk

/** The parts of an OpenAI chat-completion request the bridge looks at. */
export interface BridgeRequest {
  model?: string
  messages?: unknown
  stream?: boolean
  /** OpenClaw puts its conversation id here; it keys the ResearchClaw conversation. */
  user?: unknown
}

/** Shown to the DingTalk user right away while ResearchClaw works. */
const WORKING_NOTICE = 'EasyIdea 正在处理，请稍候…'
const FAILURE_NOTICE = '科研Claw 处理失败，请稍后回到 EasyIdea 查看详情。'
const NO_TEXT_REPLY = '未从本次请求中提取到有效的用户文本。'
const SENDER_NAME = 'OpenClaw AI 员工'
const REPLY_DEADLINE_MS = 10 * 60_000

/** Both the bare model id and OpenClaw's `provider/model` form select the bridge. */
export function isResearchClawBridgeModel(model: unknown): model is string {
  return model === RESEARCH_CLAW_OPENCLAW_BRIDGE_MODEL_ID || model === RESEARCH_CLAW_OPENCLAW_BRIDGE_PRIMARY_MODEL
}

export class BridgeRequestError extends Error {
  constructor(readonly problems: string[]) {
    super(`Request validation failed: ${problems.join('; ')}`)
    this.name = 'BridgeRequestError'
  }
}

/** Every message needs a role and some content. */
function findProblems(messages: unknown): string[] {
  if (!messages) return ['Messages array is required']
  if (!Array.isArray(messages)) return ['Messages must be an array']
  if (messages.length === 0) return ['Messages array cannot be empty']
  return messages.flatMap((message, index) => {
    const entry = (message && typeof message === 'object' ? message : {}) as { role?: unknown; content?: unknown }
    const found: string[] = []
    if (!entry.role) found.push(`Message ${index}: role is required`)
    if (!entry.content) found.push(`Message ${index}: content is required`)
    return found
  })
}

/** Some clients prefix text with a literal "undefined" line; such placeholders count as no text. */
function cleanText(value: string): string {
  const text = value.replace(/^\s*undefined\s*\n?/, '').trim()
  return text === 'undefined' || text === '[undefined]' ? '' : text
}

/** Plain text of one message content: text parts as they are, images and files as short markers. */
function contentToText(content: unknown): string {
  if (typeof content === 'string') return cleanText(content)
  if (!Array.isArray(content)) return ''
  const pieces: string[] = []
  for (const part of content) {
    if (!part || typeof part !== 'object') continue
    const { type, text } = part as { type?: unknown; text?: unknown }
    if ((type === 'text' || type === 'input_text' || type === 'reasoning') && typeof text === 'string') {
      const cleaned = cleanText(text)
      if (cleaned) pieces.push(cleaned)
    } else if (type === 'image' || type === 'image_url') {
      pieces.push('[图片]')
    } else if (type === 'file') {
      pieces.push('[附件]')
    }
  }
  return pieces.join('\n\n').trim()
}

function newestUserText(messages: unknown[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i] as { role?: unknown; content?: unknown } | null
    if (message?.role === 'user') return contentToText(message.content)
  }
  return ''
}

/**
 * Sends the request's newest user text to ResearchClaw and resolves with its answer.
 * Rejects with {@link BridgeRequestError} when the messages are malformed.
 */
export async function askResearchClaw(request: BridgeRequest): Promise<string> {
  const problems = findProblems(request.messages)
  if (problems.length > 0) throw new BridgeRequestError(problems)

  const text = newestUserText(request.messages as unknown[])
  if (!text) return NO_TEXT_REPLY

  const conversationId =
    typeof request.user === 'string' && request.user.trim() ? request.user.trim() : `openclaw-${Date.now()}`
  log.debug('Forwarding an OpenClaw message to ResearchClaw', { conversationId, streamed: Boolean(request.stream) })
  return researchClawRemoteCommandService.processIncomingText(
    'dingtalk',
    text,
    { id: conversationId, senderName: SENDER_NAME },
    { waitForRemoteExecution: true, waitTimeoutMs: REPLY_DEADLINE_MS }
  )
}

/** The most useful human-readable message an error carries. */
export function describeError(error: unknown): string {
  if (!error || typeof error !== 'object') return typeof error === 'string' ? error : ''
  const e = error as {
    message?: unknown
    error?: { message?: unknown }
    cause?: { message?: unknown }
    body?: unknown
    response?: { data?: { error?: { message?: unknown }; message?: unknown }; body?: unknown }
  }
  const options = [
    e.message,
    e.error?.message,
    e.response?.data?.error?.message,
    e.response?.data?.message,
    e.cause?.message,
    e.body,
    e.response?.body
  ]
  const found = options.find((option): option is string => typeof option === 'string' && option.trim() !== '')
  return found ?? ''
}

function identity(model: string) {
  return { id: `chatcmpl-${Date.now()}`, created: Math.floor(Date.now() / 1000), model }
}

/** A complete (non-streamed) chat completion carrying `content`. */
export function toCompletion(content: string, model: string): Completion {
  return {
    object: 'chat.completion' as const,
    ...identity(model),
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
  } as Completion
}

/**
 * The streamed reply: a "working" notice right away, then ResearchClaw's answer (or the failure notice)
 * once `reply` settles, then the stop chunk.
 */
export async function* toChunkStream(reply: Promise<string>, model: string): AsyncGenerator<CompletionChunk> {
  // Observe the outcome now so an early rejection is never reported as unhandled.
  const outcome = reply.then(
    (content) => content,
    (error: unknown) => describeError(error) || FAILURE_NOTICE
  )
  const head = { ...identity(model), object: 'chat.completion.chunk' as const }
  const chunk = (delta: CompletionChunk['choices'][number]['delta'], finish: 'stop' | null) =>
    ({ ...head, choices: [{ index: 0, delta, finish_reason: finish }] }) as CompletionChunk

  yield chunk({ role: 'assistant', content: `${WORKING_NOTICE}\n\n` }, null)
  const answer = cleanText((await outcome) || '')
  if (answer) yield chunk({ content: answer }, null)
  yield chunk({}, 'stop')
}
