/**
 * Sub-agent definitions shared by main (registry, IPC), preload and renderer (settings page, agent map).
 *
 * Built-in agents are defined in `src/main/services/opencode/builtinAgents.ts`; user agents are Markdown
 * files with V2 frontmatter in `~/.easyidea/opencode-v2/config/agents/<id>.md`, which OpenCode 2 discovers
 * by itself.
 */

export type OpenCodeAgentPermissionEffect = 'allow' | 'ask' | 'deny'

/** One OpenCode 2 permission rule, e.g. `{ action: 'edit', resource: '*', effect: 'deny' }`. */
export interface OpenCodeAgentPermissionRule {
  action: string
  resource: string
  effect: OpenCodeAgentPermissionEffect
}

export interface OpenCodeAgentInfo {
  id: string
  /** Display name (zh-CN for built-ins; user-chosen for custom agents; falls back to the id). */
  name: string
  nameEn?: string
  description: string
  mode: 'subagent'
  system: string
  permissions?: OpenCodeAgentPermissionRule[]
  color?: string
  model?: string
  builtin: boolean
  /** True when the agent denies both `edit` and `shell`. */
  readOnly: boolean
  /** Absolute path of the Markdown file (custom agents only). */
  filePath?: string
}

export interface OpenCodeAgentSaveInput {
  /** `create` fails when the file exists; `update` fails when it does not. */
  mode: 'create' | 'update'
  id: string
  name?: string
  description: string
  system: string
  readOnly: boolean
  model?: string
  color?: string
}

export const OPENCODE_AGENT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,40}$/

/** OpenCode's own agents plus the EasyIdea V1 compatibility agents; user agents may not take these ids. */
export const OPENCODE_RESERVED_AGENT_IDS: readonly string[] = [
  'build',
  'plan',
  'general',
  'explore',
  'noop',
  'code-reviewer',
  'compaction',
  'title',
  'summary'
]

export const OPENCODE_READ_ONLY_PERMISSIONS: readonly OpenCodeAgentPermissionRule[] = [
  { action: 'edit', resource: '*', effect: 'deny' },
  { action: 'shell', resource: '*', effect: 'deny' }
]

export type OpenCodeAgentIdError = 'empty' | 'invalid' | 'reserved' | 'builtin'

export function validateOpenCodeAgentId(id: string, builtinIds: readonly string[] = []): OpenCodeAgentIdError | null {
  const value = String(id ?? '').trim()
  if (!value) return 'empty'
  if (!OPENCODE_AGENT_ID_PATTERN.test(value)) return 'invalid'
  if (OPENCODE_RESERVED_AGENT_IDS.includes(value)) return 'reserved'
  if (builtinIds.includes(value)) return 'builtin'
  return null
}

function isDenyAll(rules: readonly OpenCodeAgentPermissionRule[] | undefined, action: string): boolean {
  return Boolean(
    rules?.some((rule) => rule.action === action && rule.effect === 'deny' && (rule.resource === '*' || !rule.resource))
  )
}

export function isReadOnlyPermissionSet(rules: readonly OpenCodeAgentPermissionRule[] | undefined): boolean {
  return isDenyAll(rules, 'edit') && isDenyAll(rules, 'shell')
}

/**
 * Applies or removes the read-only rules while keeping every other rule the user wrote by hand.
 * Returns undefined when no rule is left.
 */
export function applyReadOnlyPermissions(
  rules: readonly OpenCodeAgentPermissionRule[] | undefined,
  readOnly: boolean
): OpenCodeAgentPermissionRule[] | undefined {
  const isReadOnlyRule = (rule: OpenCodeAgentPermissionRule) =>
    (rule.action === 'edit' || rule.action === 'shell') &&
    rule.effect === 'deny' &&
    (rule.resource === '*' || !rule.resource)
  const rest = (rules ?? []).filter((rule) => !isReadOnlyRule(rule))
  const next = readOnly ? [...OPENCODE_READ_ONLY_PERMISSIONS.map((rule) => ({ ...rule })), ...rest] : rest
  return next.length > 0 ? next : undefined
}

/** How many sub-agents may run at the same time in one conversation (all depths together). */
export const OPENCODE_SUBAGENT_LIMIT_DEFAULT = 4
export const OPENCODE_SUBAGENT_LIMIT_MIN = 1
export const OPENCODE_SUBAGENT_LIMIT_MAX = 16

export function clampSubagentLimit(value: unknown): number {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return OPENCODE_SUBAGENT_LIMIT_DEFAULT
  return Math.min(OPENCODE_SUBAGENT_LIMIT_MAX, Math.max(OPENCODE_SUBAGENT_LIMIT_MIN, n))
}
