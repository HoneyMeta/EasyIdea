/**
 * Agent map: the session's whole sub-agent tree (children of children included).
 *
 * Child sessions are V1-shaped: `title` = the dispatching call's description, `parentID`,
 * `time.created/updated` (updated = finish time once idle) and
 * `easyidea: { status, outcome, agent, model: { providerID, id }, cost, tokens }`.
 */
import {
  readChildSessionAgentId,
  readChildSessionStatus,
  readChildSessionTimes,
  readChildSessionTokens,
  stripSubagentTitleSuffix
} from './subagentModel'

export type AgentMapStatus = 'running' | 'done' | 'stopped' | 'failed'

export type AgentMapNode = {
  agentId: string
  children: AgentMapNode[]
  directory?: string
  finishedAt?: number
  id: string
  startedAt?: number
  status: AgentMapStatus
  title: string
  totalTokens?: number
}

export type AgentMapRoot = {
  children: AgentMapNode[]
  /** Tokens in the main session's context: last assistant message input + cache read. */
  contextTokens?: number
  id: string
  modelId?: string
  providerId?: string
  status: AgentMapStatus
  title: string
}

export type AgentMapTree = {
  root: AgentMapRoot
  /** Running sub-agents at any depth. */
  running: number
  /** All sub-agents at any depth (the main session not included). */
  total: number
}

type JsonRecord = Record<string, unknown>

/** Deepest level loaded; the engine allows a nesting depth of 2. */
export const AGENT_MAP_MAX_DEPTH = 4
export const AGENT_MAP_MAX_NODES = 300

function asRecord(value: unknown): JsonRecord | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : undefined
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** Status for the map: sessions that do not report one count as finished. */
export function readAgentMapStatus(session: JsonRecord | undefined): AgentMapStatus {
  return readChildSessionStatus(session) ?? 'done'
}

export function readSessionModel(session: JsonRecord | undefined): { modelId?: string; providerId?: string } {
  const model = asRecord(asRecord(session?.easyidea)?.model)
  const modelId = asString(model?.id) || asString(model?.modelID)
  const providerId = asString(model?.providerID)
  return { ...(modelId ? { modelId } : {}), ...(providerId ? { providerId } : {}) }
}

/** Last assistant message's `tokens.input + tokens.cache.read` (what is in the context window now). */
export function readContextTokens(messages: readonly unknown[] | undefined): number | undefined {
  if (!Array.isArray(messages)) return undefined
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const info = asRecord(asRecord(messages[index])?.info)
    if (info?.role !== 'assistant') continue
    const tokens = asRecord(info.tokens)
    if (!tokens) continue
    const input = typeof tokens.input === 'number' ? tokens.input : 0
    const cacheRead = typeof asRecord(tokens.cache)?.read === 'number' ? (asRecord(tokens.cache)?.read as number) : 0
    if (input + cacheRead > 0) return input + cacheRead
  }
  return undefined
}

/** EasyIdea titles look like `EasyIdea · <surface> · <project> · <scope> · <name>`; keep the name. */
export function cleanRootSessionTitle(title: unknown): string {
  const value = asString(title)
  if (!value.startsWith('EasyIdea · ')) return value
  const segments = value.split(' · ')
  return segments.slice(4).join(' · ').trim() || segments[segments.length - 1] || value
}

function isHiddenSession(session: JsonRecord): boolean {
  return readChildSessionAgentId(session).toLowerCase() === 'noop'
}

function sortByCreated(sessions: JsonRecord[]): JsonRecord[] {
  return [...sessions].sort(
    (left, right) => (readChildSessionTimes(left).created ?? 0) - (readChildSessionTimes(right).created ?? 0)
  )
}

export function buildAgentMapNode(session: JsonRecord, children: AgentMapNode[] = []): AgentMapNode {
  const status = readAgentMapStatus(session)
  const times = readChildSessionTimes(session)
  const directory = asString(session.directory)
  const totalTokens = readChildSessionTokens(session)
  return {
    agentId: readChildSessionAgentId(session),
    children,
    ...(directory ? { directory } : {}),
    ...(status !== 'running' && times.updated ? { finishedAt: times.updated } : {}),
    id: asString(session.id),
    ...(times.created ? { startedAt: times.created } : {}),
    status,
    title: stripSubagentTitleSuffix(session.title),
    ...(typeof totalTokens === 'number' ? { totalTokens } : {})
  }
}

/**
 * Builds the tree from `childrenByParent[sessionId] = listChildSessions(sessionId)`. Hidden `noop`
 * sub-agents are dropped, siblings are in dispatch order, and cycles or runaway depth are cut off.
 */
export function buildAgentMapTree(input: {
  childrenByParent: Readonly<Record<string, readonly JsonRecord[] | undefined>>
  contextTokens?: number
  rootSession?: JsonRecord
  rootSessionId: string
}): AgentMapTree {
  const visited = new Set<string>([input.rootSessionId])
  let total = 0
  let running = 0

  const buildChildren = (parentId: string, depth: number): AgentMapNode[] => {
    if (depth > AGENT_MAP_MAX_DEPTH) return []
    const sessions = (input.childrenByParent[parentId] ?? []).filter(
      (session): session is JsonRecord => Boolean(asRecord(session)) && Boolean(asString(session.id))
    )
    const nodes: AgentMapNode[] = []
    for (const session of sortByCreated(sessions)) {
      const id = asString(session.id)
      if (visited.has(id) || isHiddenSession(session) || total >= AGENT_MAP_MAX_NODES) continue
      visited.add(id)
      total += 1
      const node = buildAgentMapNode(session, buildChildren(id, depth + 1))
      if (node.status === 'running') running += 1
      nodes.push(node)
    }
    return nodes
  }

  const children = buildChildren(input.rootSessionId, 1)
  const model = readSessionModel(input.rootSession)

  return {
    root: {
      children,
      ...(typeof input.contextTokens === 'number' ? { contextTokens: input.contextTokens } : {}),
      id: input.rootSessionId,
      ...model,
      status: input.rootSession ? readAgentMapStatus(input.rootSession) : 'done',
      title: cleanRootSessionTitle(input.rootSession?.title)
    },
    running,
    total
  }
}

/** Every node in the tree, depth first (for counts and lookups). */
export function flattenAgentMap(nodes: readonly AgentMapNode[]): AgentMapNode[] {
  return nodes.flatMap((node) => [node, ...flattenAgentMap(node.children)])
}
