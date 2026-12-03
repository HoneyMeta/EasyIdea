/**
 * Tool and permission names differ between OpenCode V1 (what EasyIdea's renderer and services speak)
 * and V2 (what the engine runs). Everything that crosses the compat boundary goes through here.
 */

type JsonRecord = Record<string, any>

/** V2 tool name → V1 tool name shown to EasyIdea. Unlisted names (MCP tools, read, grep, ...) pass through. */
const V2_TO_V1_TOOL: Record<string, string> = {
  shell: 'bash',
  subagent: 'task',
  patch: 'apply_patch'
}

/** V1 permission/tool key → V2 permission action. */
const V1_TO_V2_ACTION: Record<string, string> = {
  bash: 'shell',
  task: 'subagent',
  write: 'edit',
  patch: 'edit',
  apply_patch: 'edit',
  multiedit: 'edit',
  edit: 'edit'
}

/** V2 permission action → V1 permission name for permission.asked events. */
const V2_TO_V1_PERMISSION: Record<string, string> = {
  shell: 'bash',
  subagent: 'task'
}

const PATH_TOOLS = new Set(['read', 'edit', 'write'])

export function toV1ToolName(name: string): string {
  return V2_TO_V1_TOOL[name] ?? name
}

/**
 * V2 tool input → the V1 shape older renderers read. The original keys stay, the V1 aliases are
 * added next to them, so nothing that already understands V2 breaks.
 */
export function toV1ToolInput(name: string, input: unknown): JsonRecord {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? (input as JsonRecord) : {}
  const result: JsonRecord = { ...source }
  if (PATH_TOOLS.has(name) && typeof source.path === 'string' && result.filePath === undefined) {
    result.filePath = source.path
  }
  if (name === 'subagent') {
    if (typeof source.agent === 'string' && result.subagent_type === undefined) {
      result.subagent_type = source.agent
    }
    if (typeof source.sessionID === 'string' && result.task_id === undefined) {
      result.task_id = source.sessionID
    }
  }
  if (name === 'skill' && typeof source.id === 'string' && result.name === undefined) {
    result.name = source.id
  }
  if (name === 'shell' && typeof source.command !== 'string' && typeof source.cmd === 'string') {
    result.command = source.cmd
  }
  return result
}

/** V2 tool metadata → V1 metadata; sub-agent calls expose the child session as `sessionId`. */
export function toV1ToolMetadata(name: string, metadata: unknown): JsonRecord | undefined {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return undefined
  }
  const result: JsonRecord = { ...(metadata as JsonRecord) }
  if (name === 'subagent' && typeof result.sessionID === 'string' && result.sessionId === undefined) {
    result.sessionId = result.sessionID
  }
  return result
}

export function toV2PermissionAction(v1Key: string): string {
  const key = String(v1Key || '').trim()
  const lower = key.toLowerCase()
  return V1_TO_V2_ACTION[lower] ?? (key === '*' ? '*' : key)
}

export function toV1PermissionName(action: string): string {
  return V2_TO_V1_PERMISSION[action] ?? action
}

export type V2PermissionRule = { action: string; resource: string; effect: 'allow' | 'ask' | 'deny' }

/**
 * V1 rules arrive in two shapes: the session ruleset `[{ permission, pattern, action }]` and the
 * per-prompt `tools` map `{ name: boolean }` (true = allow, false = deny/hide).
 */
export function toV2PermissionRules(input: unknown): V2PermissionRule[] {
  const rules: V2PermissionRule[] = []
  if (Array.isArray(input)) {
    for (const item of input) {
      if (!item || typeof item !== 'object') continue
      const rule = item as JsonRecord
      const permission = typeof rule.permission === 'string' ? rule.permission : undefined
      const effect = rule.action === 'deny' ? 'deny' : rule.action === 'ask' ? 'ask' : 'allow'
      if (!permission) continue
      rules.push({
        action: toV2PermissionAction(permission),
        resource: typeof rule.pattern === 'string' && rule.pattern ? rule.pattern : '*',
        effect
      })
    }
    return rules
  }
  if (input && typeof input === 'object') {
    for (const [name, enabled] of Object.entries(input as JsonRecord)) {
      if (typeof enabled !== 'boolean') continue
      rules.push({ action: toV2PermissionAction(name), resource: '*', effect: enabled ? 'allow' : 'deny' })
    }
  }
  return rules
}
