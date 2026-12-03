import type { PermissionMode } from '@types'

const DEFAULT_TOOLS = ['Read', 'Glob', 'Grep', 'NotebookRead', 'Task', 'TodoWrite'] as const
const EDIT_TOOLS = ['Edit', 'MultiEdit', 'Write', 'NotebookEdit'] as const
/** Every Claude Code built-in tool; all are allowed in bypassPermissions mode. */
const ALL_BUILTIN_TOOLS = [...DEFAULT_TOOLS, ...EDIT_TOOLS, 'Bash', 'WebFetch', 'WebSearch'] as const
const ACCEPT_EDITS_BASH_RULES = ['Bash(mkdir:*)', 'Bash(touch:*)', 'Bash(rm:*)', 'Bash(mv:*)', 'Bash(cp:*)'] as const

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }

  return value as Record<string, unknown>
}

function extractBashCommand(input: unknown): string | undefined {
  const record = asRecord(input)
  const command = record?.command

  if (typeof command !== 'string') {
    return undefined
  }

  const trimmed = command.trim()
  if (!trimmed) {
    return undefined
  }

  return trimmed.split(/\s+/)[0]
}

function matchesBashRule(tool: string, toolInput?: unknown): boolean {
  const match = /^Bash\(([^:()]+):\*\)$/.exec(normalizeToolName(tool))
  if (!match) {
    return false
  }

  const command = extractBashCommand(toolInput)
  if (!command) {
    return false
  }

  return match[1].toLowerCase() === command.toLowerCase()
}

export function normalizeToolName(name: string): string {
  return name.startsWith('builtin_') ? name.slice('builtin_'.length) : name
}

export function shouldDangerouslySkipPermissions(permissionMode?: PermissionMode): boolean {
  return permissionMode === 'bypassPermissions'
}

export function buildAutoAllowTools(input: {
  permissionMode?: PermissionMode
  sessionAllowedTools?: string[]
}): Set<string> {
  const result = new Set<string>(DEFAULT_TOOLS)

  if (input.permissionMode === 'acceptEdits') {
    EDIT_TOOLS.forEach((tool) => result.add(tool))
    ACCEPT_EDITS_BASH_RULES.forEach((tool) => result.add(tool))
  }

  if (input.permissionMode === 'bypassPermissions') {
    ALL_BUILTIN_TOOLS.forEach((tool) => result.add(tool))
  }

  ;(input.sessionAllowedTools ?? []).forEach((tool) => result.add(tool))

  return new Set(
    Array.from(result).flatMap((tool) => {
      const normalized = normalizeToolName(tool)
      return normalized === tool ? [tool] : [tool, normalized]
    })
  )
}

export function isToolAutoAllowed(input: {
  toolName: string
  toolInput?: unknown
  autoAllowTools: Set<string>
}): boolean {
  const normalizedToolName = normalizeToolName(input.toolName)

  if (input.autoAllowTools.has(input.toolName) || input.autoAllowTools.has(normalizedToolName)) {
    return true
  }

  if (normalizedToolName !== 'Bash') {
    return false
  }

  return Array.from(input.autoAllowTools).some((tool) => matchesBashRule(tool, input.toolInput))
}
