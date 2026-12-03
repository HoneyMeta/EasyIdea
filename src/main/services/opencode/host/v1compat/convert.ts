/**
 * V2 → V1 data shapes. EasyIdea's services and renderer were written against OpenCode V1
 * (`Session`, `{ info, parts }` messages, typed parts); the V2 engine's records are converted here.
 */
import { toV1ToolInput, toV1ToolMetadata, toV1ToolName } from './names'

type JsonRecord = Record<string, any>

export type V1Session = JsonRecord & { id: string }
export type V1MessageWithParts = { info: JsonRecord; parts: JsonRecord[] }

export type SessionRuntimeStatus = 'running' | 'idle' | 'failed'

const EMPTY_TOKENS = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }

/** Metadata key EasyIdea puts on V2 user messages to remember which prompt text was internal context. */
export const EASYIDEA_PROMPT_METADATA_KEY = 'easyidea'

/** Context EasyIdea puts in front of a user turn for the model only (OpenCodeSurfaceService); the UI hides it. */
const HIDDEN_CONTEXT_PREFIX = '## EasyIdea Hidden Context'

export type V2PromptTexts = { text: string; texts?: Array<{ text: string; synthetic: boolean }> }

/**
 * The text parts of a V1 prompt → the single text a V2 prompt takes, plus, when some part is internal,
 * the per-part record that toV1Messages uses to split the stored text again. EasyIdea's hidden turn
 * context counts as internal even without the synthetic flag: joined into one visible part, it made the
 * whole user message look like hidden context, so the chat dropped the question.
 */
export function toV2PromptTexts(parts: JsonRecord[]): V2PromptTexts {
  const texts = parts
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => ({
      text: part.text as string,
      synthetic: part.synthetic === true || (part.text as string).trimStart().startsWith(HIDDEN_CONTEXT_PREFIX)
    }))
  const text = texts.map((item) => item.text).join('\n\n')
  return texts.some((item) => item.synthetic) ? { text, texts } : { text }
}

export function textPartId(messageId: string, index: number): string {
  return `prt_${messageId.replace(/^msg_/, '')}_${index}`
}

export function stepPartId(messageId: string, kind: 'start' | 'finish'): string {
  return `prt_${messageId.replace(/^msg_/, '')}_step_${kind}`
}

export function toolPartId(messageId: string, callId: string): string {
  return `prt_${messageId.replace(/^msg_/, '')}_tool_${callId}`
}

export function toV1Session(info: JsonRecord, runtime?: { status?: SessionRuntimeStatus }): V1Session {
  const directory = typeof info?.location?.directory === 'string' ? info.location.directory : ''
  const time = info?.time ?? {}
  const status: SessionRuntimeStatus =
    runtime?.status ??
    (typeof time.busy === 'number' && (typeof time.idle !== 'number' || time.busy > time.idle)
      ? 'running'
      : info?.outcome === 'failed'
        ? 'failed'
        : 'idle')
  return {
    id: info.id,
    slug: info.slug ?? info.id,
    projectID: info.projectID,
    directory,
    ...(info.parentID ? { parentID: info.parentID } : {}),
    title: info.title ?? '',
    version: info.version ?? '2',
    time: {
      created: time.created ?? Date.now(),
      updated: time.updated ?? time.created ?? Date.now(),
      ...(typeof time.archived === 'number' ? { archived: time.archived } : {})
    },
    ...(info.revert ? { revert: { messageID: info.revert.messageID, partID: info.revert.partID } } : {}),
    ...(info.metadata ? { metadata: info.metadata } : {}),
    easyidea: {
      status,
      ...(info.agent ? { agent: info.agent } : {}),
      ...(info.model ? { model: info.model } : {}),
      ...(info.outcome ? { outcome: info.outcome } : {}),
      cost: info.cost ?? 0,
      tokens: info.tokens ?? EMPTY_TOKENS
    }
  }
}

export function toV1Error(error: JsonRecord | undefined): JsonRecord | undefined {
  if (!error) return undefined
  const type = String(error.type || 'unknown')
  const name =
    type === 'provider.auth'
      ? 'ProviderAuthError'
      : type === 'aborted' || type === 'interrupted'
        ? 'MessageAbortedError'
        : type === 'provider.content-filter'
          ? 'ContentFilterError'
          : type.startsWith('provider.')
            ? 'APIError'
            : 'UnknownError'
  return {
    name,
    data: {
      message: String(error.message || type),
      ...(typeof error.status === 'number' ? { statusCode: error.status } : {}),
      ...(error.response?.body ? { responseBody: error.response.body } : {}),
      ...(name === 'APIError' ? { isRetryable: false } : {})
    }
  }
}

function toolOutputText(content: unknown): string {
  if (!Array.isArray(content)) return typeof content === 'string' ? content : ''
  return content
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n')
}

function toolAttachments(content: unknown, base: JsonRecord): JsonRecord[] | undefined {
  if (!Array.isArray(content)) return undefined
  const files = content.filter((item) => item && item.type === 'file')
  if (!files.length) return undefined
  return files.map((file, index) => ({
    id: `${base.id}_att${index}`,
    sessionID: base.sessionID,
    messageID: base.messageID,
    type: 'file',
    mime: file.mime,
    url: file.uri ?? file.url ?? (file.data ? `data:${file.mime};base64,${file.data}` : ''),
    ...(file.name ? { filename: file.name } : {})
  }))
}

/** One V2 assistant `tool` content item → V1 ToolPart. */
export function toV1ToolPart(
  item: JsonRecord,
  ctx: { sessionID: string; messageID: string; fallbackTime?: number }
): JsonRecord {
  const name = String(item.name || '')
  const state = item.state ?? {}
  const time = item.time ?? {}
  const base = {
    id: toolPartId(ctx.messageID, item.id),
    sessionID: ctx.sessionID,
    messageID: ctx.messageID,
    type: 'tool',
    callID: item.id,
    tool: toV1ToolName(name)
  }
  const input = toV1ToolInput(name, state.input)
  const metadata = toV1ToolMetadata(name, state.metadata)
  const start = time.ran ?? time.created ?? ctx.fallbackTime ?? Date.now()
  switch (state.status) {
    case 'completed': {
      const attachments = toolAttachments(state.content, base)
      return {
        ...base,
        state: {
          status: 'completed',
          input,
          output: toolOutputText(state.content),
          title: typeof state.title === 'string' ? state.title : (metadata?.title ?? ''),
          metadata: metadata ?? {},
          time: { start, end: time.completed ?? start },
          ...(attachments ? { attachments } : {})
        }
      }
    }
    case 'error':
      return {
        ...base,
        state: {
          status: 'error',
          input,
          error: String(state.error?.message || state.error || 'Tool failed'),
          ...(metadata ? { metadata } : {}),
          time: { start, end: time.completed ?? start }
        }
      }
    case 'running':
      return {
        ...base,
        state: {
          status: 'running',
          input,
          ...(typeof state.title === 'string' ? { title: state.title } : {}),
          ...(metadata ? { metadata } : {}),
          time: { start }
        }
      }
    default:
      return {
        ...base,
        state: { status: 'pending', input, raw: typeof state.raw === 'string' ? state.raw : '' }
      }
  }
}

function v1Tokens(tokens: JsonRecord | undefined) {
  return {
    input: tokens?.input ?? 0,
    output: tokens?.output ?? 0,
    reasoning: tokens?.reasoning ?? 0,
    cache: { read: tokens?.cache?.read ?? 0, write: tokens?.cache?.write ?? 0 }
  }
}

export function toV1AssistantInfo(
  message: JsonRecord,
  ctx: { sessionID: string; parentID?: string; directory?: string }
): JsonRecord {
  const time = message.time ?? {}
  return {
    id: message.id,
    sessionID: ctx.sessionID,
    role: 'assistant',
    time: { created: time.created ?? Date.now(), ...(time.completed ? { completed: time.completed } : {}) },
    parentID: ctx.parentID ?? '',
    modelID: message.model?.id ?? '',
    providerID: message.model?.providerID ?? '',
    ...(message.model?.variant && message.model.variant !== 'default' ? { variant: message.model.variant } : {}),
    mode: message.agent ?? 'build',
    agent: message.agent ?? 'build',
    path: { cwd: ctx.directory ?? '', root: ctx.directory ?? '' },
    cost: message.cost ?? 0,
    tokens: v1Tokens(message.tokens),
    ...(message.finish ? { finish: message.finish } : {}),
    ...(message.error ? { error: toV1Error(message.error) } : {})
  }
}

function userFileParts(message: JsonRecord, base: { sessionID: string; messageID: string }): JsonRecord[] {
  const files = Array.isArray(message.files) ? message.files : []
  return files.map((file: JsonRecord, index: number) => {
    const uri = file.source?.type === 'uri' && file.source.uri ? file.source.uri : undefined
    return {
      id: `prt_${base.messageID.replace(/^msg_/, '')}_file${index}`,
      sessionID: base.sessionID,
      messageID: base.messageID,
      type: 'file',
      mime: file.mime,
      url: uri ?? (file.data ? `data:${file.mime};base64,${file.data}` : ''),
      ...(file.name ? { filename: file.name } : {})
    }
  })
}

/** OpenCode prefixes the task it hands to a sub-agent with this line; it is model-facing only. */
const SUBAGENT_PROMPT_PREFIX = /^You are a subagent spawned by another session\.\s*/

/** Splits the prompt text back into the internal-context parts EasyIdea marked as synthetic. */
function userTextParts(message: JsonRecord, base: { sessionID: string; messageID: string }): JsonRecord[] {
  const meta = message.metadata?.[EASYIDEA_PROMPT_METADATA_KEY]
  const parts: JsonRecord[] = []
  const push = (text: string, synthetic: boolean) => {
    parts.push({
      id: textPartId(base.messageID, parts.length),
      sessionID: base.sessionID,
      messageID: base.messageID,
      type: 'text',
      text,
      ...(synthetic ? { synthetic: true } : {})
    })
  }
  if (meta && Array.isArray(meta.texts)) {
    for (const item of meta.texts) {
      if (item && typeof item.text === 'string') push(item.text, item.synthetic === true)
    }
    if (parts.length) return parts
  }
  push(String(message.text ?? '').replace(SUBAGENT_PROMPT_PREFIX, ''), false)
  return parts
}

function userInfo(message: JsonRecord, ctx: { sessionID: string; model?: JsonRecord; agent?: string }) {
  return {
    id: message.id,
    sessionID: ctx.sessionID,
    role: 'user',
    time: { created: message.time?.created ?? Date.now() },
    agent: ctx.agent ?? 'build',
    model: { providerID: ctx.model?.providerID ?? '', modelID: ctx.model?.id ?? '' }
  }
}

/**
 * Converts a V2 message history (any order) into V1 `{ info, parts }[]`, oldest first.
 * Each V2 assistant message is one model step, exactly like a V1 assistant message.
 */
export function toV1Messages(
  v2Messages: JsonRecord[],
  ctx: { sessionID: string; directory?: string; sessionModel?: JsonRecord; sessionAgent?: string }
): V1MessageWithParts[] {
  const ordered = [...v2Messages].sort(
    (a, b) => (a.time?.created ?? 0) - (b.time?.created ?? 0) || String(a.id).localeCompare(String(b.id))
  )
  const result: V1MessageWithParts[] = []
  let lastUserId: string | undefined
  let currentModel = ctx.sessionModel
  let currentAgent = ctx.sessionAgent

  for (const message of ordered) {
    const sessionID = ctx.sessionID
    switch (message.type) {
      case 'model-switched':
      case 'model-selected':
        if (message.model) currentModel = message.model
        break
      case 'agent-switched':
      case 'agent-selected':
        if (message.agent) currentAgent = message.agent
        break
      case 'user': {
        const base = { sessionID, messageID: message.id }
        result.push({
          info: userInfo(message, { sessionID, model: currentModel, agent: currentAgent }),
          parts: [...userTextParts(message, base), ...userFileParts(message, base)]
        })
        lastUserId = message.id
        break
      }
      case 'synthetic': {
        // Background sub-agent reports and other engine-injected input: visible to the model, hidden
        // by EasyIdea's UI projection exactly like V1 synthetic text parts.
        result.push({
          info: userInfo(message, { sessionID, model: currentModel, agent: currentAgent }),
          parts: [
            {
              id: textPartId(message.id, 0),
              sessionID,
              messageID: message.id,
              type: 'text',
              text: String(message.text ?? ''),
              synthetic: true,
              ...(message.metadata ? { metadata: message.metadata } : {})
            }
          ]
        })
        lastUserId = message.id
        break
      }
      case 'assistant': {
        if (message.model) currentModel = message.model
        if (message.agent) currentAgent = message.agent
        const messageID = message.id
        const parts: JsonRecord[] = [{ id: stepPartId(messageID, 'start'), sessionID, messageID, type: 'step-start' }]
        const content = Array.isArray(message.content) ? message.content : []
        content.forEach((item: JsonRecord, index: number) => {
          if (item.type === 'text') {
            parts.push({ id: textPartId(messageID, index), sessionID, messageID, type: 'text', text: item.text ?? '' })
          } else if (item.type === 'reasoning') {
            parts.push({
              id: textPartId(messageID, index),
              sessionID,
              messageID,
              type: 'reasoning',
              text: item.text ?? '',
              time: { start: item.time?.created ?? message.time?.created ?? 0, end: item.time?.completed }
            })
          } else if (item.type === 'tool') {
            parts.push(toV1ToolPart(item, { sessionID, messageID, fallbackTime: message.time?.created }))
          }
        })
        if (message.time?.completed || message.finish) {
          parts.push({
            id: stepPartId(messageID, 'finish'),
            sessionID,
            messageID,
            type: 'step-finish',
            reason: message.finish ?? 'stop',
            cost: message.cost ?? 0,
            tokens: v1Tokens(message.tokens)
          })
        }
        result.push({
          info: toV1AssistantInfo(message, { sessionID, parentID: lastUserId, directory: ctx.directory }),
          parts
        })
        break
      }
      case 'compaction': {
        if (message.status !== 'completed') break
        // V1 represented a compaction as a user message holding a `compaction` part followed by an
        // assistant `summary` message with the summary text.
        const userId = message.id
        result.push({
          info: userInfo(message, { sessionID, model: currentModel, agent: currentAgent }),
          parts: [
            {
              id: textPartId(userId, 0),
              sessionID,
              messageID: userId,
              type: 'compaction',
              auto: message.reason === 'auto'
            }
          ]
        })
        const summaryId = `${userId}_summary`
        result.push({
          info: {
            ...toV1AssistantInfo(
              {
                id: summaryId,
                time: { created: message.time?.created, completed: message.time?.created },
                model: message.model ?? currentModel,
                agent: 'compaction',
                cost: message.cost,
                tokens: message.tokens,
                finish: 'stop'
              },
              { sessionID, parentID: userId, directory: ctx.directory }
            ),
            summary: true
          },
          parts: [
            {
              id: textPartId(summaryId, 0),
              sessionID,
              messageID: summaryId,
              type: 'text',
              text: String(message.summary ?? '')
            }
          ]
        })
        lastUserId = userId
        break
      }
      default:
        break
    }
  }
  return result
}

export function toV1FileDiffs(diffs: JsonRecord[] | undefined): JsonRecord[] {
  return (diffs ?? []).map((diff) => ({
    file: diff.file,
    before: '',
    after: '',
    patch: diff.patch ?? '',
    additions: diff.additions ?? 0,
    deletions: diff.deletions ?? 0,
    status: diff.status ?? 'modified'
  }))
}

/** V2 form (created by the `question` tool) → V1 `question.asked` payload. */
export function toV1Question(form: JsonRecord): JsonRecord {
  const fields = Array.isArray(form.fields) ? form.fields.filter((field: JsonRecord) => !field.hidden) : []
  return {
    id: form.id,
    sessionID: form.sessionID,
    ...(form.metadata?.tool ? { tool: form.metadata.tool } : {}),
    questions: fields.map((field: JsonRecord) => ({
      question: field.description || field.title || form.title || '',
      header: field.title || form.title || '',
      options: Array.isArray(field.options)
        ? field.options.map((option: JsonRecord) => ({
            label: option.label ?? option.value,
            description: option.description ?? ''
          }))
        : field.type === 'boolean'
          ? [
              { label: 'Yes', description: '' },
              { label: 'No', description: '' }
            ]
          : [],
      multiple: field.type === 'multiselect',
      ...(field.custom === true || !Array.isArray(field.options) ? { custom: true } : {})
    })),
    easyidea: { fieldKeys: fields.map((field: JsonRecord) => field.key) }
  }
}

/** V1 answers (`string[][]`, one array of labels per question) → V2 form answer object. */
export function toV2FormAnswer(form: JsonRecord, answers: unknown): Record<string, string | boolean | string[]> {
  const fields = Array.isArray(form.fields) ? form.fields.filter((field: JsonRecord) => !field.hidden) : []
  const list = Array.isArray(answers) ? answers : []
  const answer: Record<string, string | boolean | string[]> = {}
  fields.forEach((field: JsonRecord, index: number) => {
    const selected = Array.isArray(list[index]) ? (list[index] as unknown[]).map((item) => String(item)) : []
    const toValue = (label: string) => {
      const option = Array.isArray(field.options)
        ? field.options.find((item: JsonRecord) => item.label === label || item.value === label)
        : undefined
      return option ? String(option.value) : label
    }
    if (field.type === 'multiselect') {
      answer[field.key] = selected.map(toValue)
    } else if (field.type === 'boolean') {
      const first = (selected[0] ?? '').toLowerCase()
      answer[field.key] = first === 'yes' || first === 'true' || first === '是'
    } else if (selected.length) {
      answer[field.key] = toValue(selected[0])
    }
  })
  return answer
}
