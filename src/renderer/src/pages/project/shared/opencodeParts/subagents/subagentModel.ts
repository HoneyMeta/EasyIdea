/**
 * Sub-agent ("task" tool part) → card model, child session → panel row.
 *
 * Contract (docs/OPENCODE_V2_INPROCESS.md, "Sub-agents (task parts)"): the parent history holds a tool part
 * `tool: 'task'` with `state.input = { subagent_type, description, prompt }` and
 * `state.metadata.sessionId = <child session id>`. In V2 the tool completes immediately ("working in the
 * background") and the child session keeps running; its live state is `session.easyidea.status`.
 */
import {
  isInternalNoopTaskTool,
  normalizeLegacyToolName,
  type OpenCodeToolMessagePart
} from '../../../plan-mode/openCodeMessageParts'

/** `stopped`: the user stopped the run (the engine's outcome `interrupted`), so the sub-agent did not finish. */
export type SubagentStatus = 'starting' | 'running' | 'done' | 'stopped' | 'failed'

export type SubagentAgentNames = Readonly<Record<string, string>>

export type SubagentTaskCardModel = {
  agentId: string
  agentName: string
  /** The tool output said the sub-agent keeps working in the background (V2). */
  background: boolean
  childSessionId?: string
  description: string
  finishedAt?: number
  prompt: string
  startedAt?: number
  status: SubagentStatus
  toolCallCount?: number
  totalTokens?: number
}

type JsonRecord = Record<string, unknown>

function asRecord(value: unknown): JsonRecord | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : undefined
}

function asNonEmptyString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function asTimestamp(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

export function isSubagentTaskPart(part: Pick<OpenCodeToolMessagePart, 'toolName' | 'input'>): boolean {
  return normalizeLegacyToolName(part.toolName || '') === 'Task' && !isInternalNoopTaskTool('task', part.input)
}

export function resolveSubagentAgentId(input: JsonRecord | undefined): string {
  return asNonEmptyString(input?.subagent_type) || asNonEmptyString(input?.agent)
}

function readSessionIdField(record: JsonRecord | undefined): string {
  return (
    asNonEmptyString(record?.sessionId) || asNonEmptyString(record?.sessionID) || asNonEmptyString(record?.session_id)
  )
}

function outputText(output: unknown): string {
  if (typeof output === 'string') return output
  const record = asRecord(output)
  if (record && typeof record.output === 'string') return record.output
  if (record && typeof record.text === 'string') return record.text
  return ''
}

/**
 * Child session id of a task part. History parts carry `state.metadata` as `providerMetadata`; live
 * stream chunks carry the raw part as `providerMetadata.raw`. The V1 task output (`task_id: ses_...`) is
 * the last resort.
 */
export function resolveSubagentChildSessionId(
  part: Pick<OpenCodeToolMessagePart, 'output' | 'providerMetadata'>
): string | undefined {
  const metadata = asRecord(part.providerMetadata)
  const raw = asRecord(metadata?.raw)
  const rawState = asRecord(raw?.state)
  const fromMetadata =
    readSessionIdField(metadata) ||
    readSessionIdField(asRecord(rawState?.metadata)) ||
    readSessionIdField(asRecord(raw?.metadata))
  if (fromMetadata) {
    return fromMetadata
  }

  const text = outputText(part.output)
  const match =
    /\btask_id:\s*(ses_[A-Za-z0-9]+)/.exec(text) || /\bsession(?:ID|Id|_id)?\s*[=:]\s*"?(ses_[A-Za-z0-9]+)/.exec(text)
  return match?.[1]
}

export function isBackgroundSubagentOutput(output: unknown): boolean {
  return /\bbackground\b/i.test(outputText(output))
}

/**
 * `session.easyidea.status` → card status; undefined when the engine does not report it (V1 sidecar). An
 * idle session whose last run ended with the outcome `interrupted` (Stop) is `stopped`, not `done`.
 */
export function readChildSessionStatus(
  session: JsonRecord | undefined
): 'running' | 'done' | 'stopped' | 'failed' | undefined {
  const engine = asRecord(session?.easyidea)
  const status = asNonEmptyString(engine?.status)
  switch (status) {
    case 'running':
      return 'running'
    case 'idle':
      return asNonEmptyString(engine?.outcome) === 'interrupted' ? 'stopped' : 'done'
    case 'failed':
      return 'failed'
    default:
      return undefined
  }
}

/** V1 child titles look like `Find papers (@literature-search subagent)`. */
const SUBAGENT_TITLE_SUFFIX = /\s*\(@([\w.-]+) subagent\)\s*$/

export function readChildSessionAgentId(session: JsonRecord | undefined): string {
  const fromEngine = asNonEmptyString(asRecord(session?.easyidea)?.agent)
  if (fromEngine) return fromEngine
  return SUBAGENT_TITLE_SUFFIX.exec(asNonEmptyString(session?.title))?.[1] ?? ''
}

export function stripSubagentTitleSuffix(title: unknown): string {
  return asNonEmptyString(title).replace(SUBAGENT_TITLE_SUFFIX, '').trim()
}

export function readChildSessionTimes(session: JsonRecord | undefined): { created?: number; updated?: number } {
  const time = asRecord(session?.time)
  return { created: asTimestamp(time?.created), updated: asTimestamp(time?.updated) }
}

function asCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

/** input + output + reasoning + cache.read + cache.write; undefined when the engine reports no tokens. */
export function sumSessionTokens(tokens: unknown): number | undefined {
  const record = asRecord(tokens)
  if (!record) return undefined
  const cache = asRecord(record.cache)
  return (
    asCount(record.input) +
    asCount(record.output) +
    asCount(record.reasoning) +
    asCount(cache?.read) +
    asCount(cache?.write)
  )
}

/** Total tokens a child session has used so far (`session.easyidea.tokens`). */
export function readChildSessionTokens(session: JsonRecord | undefined): number | undefined {
  return sumSessionTokens(asRecord(session?.easyidea)?.tokens)
}

/** `general` is the default sub-agent; only other agent types are worth a tag. */
export function shouldShowSubagentAgentTag(agentId: string | undefined): boolean {
  const normalized = (agentId || '').trim().toLowerCase()
  return Boolean(normalized) && normalized !== 'general'
}

/** Tool calls the child session has made so far (hidden noop tasks excluded). */
export function countSubagentToolCalls(messages: readonly unknown[] | undefined): number {
  if (!Array.isArray(messages)) return 0
  let count = 0
  for (const message of messages) {
    const parts = asRecord(message)?.parts
    if (!Array.isArray(parts)) continue
    for (const rawPart of parts) {
      const part = asRecord(rawPart)
      if (part?.type !== 'tool') continue
      const input = asRecord(asRecord(part.state)?.input)
      if (isInternalNoopTaskTool(String(part.tool || ''), input)) continue
      count += 1
    }
  }
  return count
}

export function resolveSubagentAgentName(agentId: string, names: SubagentAgentNames | undefined): string {
  if (!agentId) return ''
  return names?.[agentId] || agentId
}

export function buildSubagentTaskCardModel(
  part: OpenCodeToolMessagePart,
  options: {
    agentNames?: SubagentAgentNames
    session?: JsonRecord
    /** The child session could not be loaded (deleted, or engine without the endpoint). */
    sessionUnavailable?: boolean
    toolCallCount?: number
  } = {}
): SubagentTaskCardModel {
  const input = asRecord(part.input)
  const agentId = resolveSubagentAgentId(input)
  const childSessionId = resolveSubagentChildSessionId(part)
  const background = part.status === 'done' && isBackgroundSubagentOutput(part.output)
  const childStatus = options.sessionUnavailable ? undefined : readChildSessionStatus(options.session)

  let status: SubagentStatus
  if (part.status === 'error') {
    status = 'failed'
  } else if (childStatus) {
    status = childStatus
  } else if (part.status === 'running') {
    status = childSessionId ? 'running' : 'starting'
  } else {
    // done: in V2 that only means "launched"; wait for the child session status
    status = background && childSessionId && !options.sessionUnavailable ? 'running' : 'done'
  }

  const times = readChildSessionTimes(options.session)

  return {
    agentId,
    agentName: resolveSubagentAgentName(agentId, options.agentNames),
    background,
    childSessionId,
    description: asNonEmptyString(input?.description),
    finishedAt: status === 'done' || status === 'stopped' || status === 'failed' ? times.updated : undefined,
    prompt: asNonEmptyString(input?.prompt),
    startedAt: times.created,
    status,
    toolCallCount: options.toolCallCount,
    totalTokens: options.sessionUnavailable ? undefined : readChildSessionTokens(options.session)
  }
}

/** Claude Code style: `12s`, `4m 58s`, `1h 2m`. */
export function formatSubagentElapsed(ms: number | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return ''
  const totalSeconds = Math.floor(ms / 1000)
  if (totalSeconds < 60) return `${totalSeconds}s`
  const minutes = Math.floor(totalSeconds / 60)
  if (minutes < 60) return `${minutes}m ${totalSeconds % 60}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

/** `950`, `12.3k`, `528.4k`, `1.2M`. */
export function formatTokenCount(value: number | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return ''
  const trim = (number: number) => number.toFixed(1).replace(/\.0$/, '')
  if (value < 999.5) return String(Math.round(value))
  if (value < 999_950) return `${trim(value / 1000)}k`
  return `${trim(value / 1_000_000)}M`
}

export function resolveSubagentElapsedMs(
  startedAt: number | undefined,
  finishedAt: number | undefined,
  now: number
): number | undefined {
  if (!startedAt) return undefined
  return Math.max(0, (finishedAt ?? now) - startedAt)
}
