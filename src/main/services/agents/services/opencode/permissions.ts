import type { PermissionMode } from '@types'

import {
  buildAutoAllowTools,
  isToolAutoAllowed,
  normalizeToolName as normalizeClaudeToolName,
  shouldDangerouslySkipPermissions
} from '../common/permissions'

const toolNameMap: Record<string, string> = {
  apply_patch: 'ApplyPatch',
  bash: 'Bash',
  batch: 'Batch',
  codesearch: 'CodeSearch',
  edit: 'Edit',
  external_directory: 'ExternalDirectory',
  'external-directory': 'ExternalDirectory',
  glob: 'Glob',
  grep: 'Grep',
  list: 'LS',
  ls: 'LS',
  lsp: 'LSP',
  multiedit: 'MultiEdit',
  plan: 'Plan',
  plan_enter: 'PlanEnter',
  'plan-enter': 'PlanEnter',
  plan_exit: 'PlanExit',
  'plan-exit': 'PlanExit',
  question: 'Question',
  read: 'Read',
  skill: 'Skill',
  task: 'Task',
  todo: 'Todo',
  todoread: 'TodoRead',
  todowrite: 'TodoWrite',
  webfetch: 'WebFetch',
  websearch: 'WebSearch',
  write: 'Write'
}

const toolPermissionMap: Record<string, string[]> = {
  ApplyPatch: ['edit'],
  Bash: ['bash'],
  Batch: ['batch'],
  CodeSearch: ['codesearch'],
  Edit: ['edit'],
  ExternalDirectory: ['external_directory'],
  Glob: ['glob'],
  Grep: ['grep'],
  LS: ['list'],
  List: ['list'],
  LSP: ['lsp'],
  MultiEdit: ['multiedit'],
  NotebookEdit: ['edit'],
  NotebookRead: ['read'],
  Plan: ['plan'],
  PlanEnter: ['plan_enter'],
  PlanExit: ['plan_exit'],
  Question: ['question'],
  Read: ['read'],
  Skill: ['skill'],
  Task: ['task'],
  Todo: ['todoread', 'todowrite'],
  TodoRead: ['todoread'],
  TodoWrite: ['todowrite'],
  WebFetch: ['webfetch'],
  WebSearch: ['websearch'],
  Write: ['write']
}

const controlledPermissions = [
  'bash',
  'codesearch',
  'edit',
  'lsp',
  'multiedit',
  'skill',
  'todoread',
  'webfetch',
  'websearch',
  'write'
] as const

export type OpenCodePermissionAction = 'allow' | 'ask' | 'deny'

export type OpenCodeSessionPermissionRule = {
  action: OpenCodePermissionAction
  pattern: string
  permission: string
}

export type OpenCodePermissionRequest = {
  always?: string[]
  id: string
  metadata?: Record<string, unknown>
  patterns?: string[]
  permission: string
  sessionID: string
  tool?: {
    callID?: string
  }
}

export type OpenCodePermissionDecision = {
  autoApprove: boolean
  replyOnAllow: 'always' | 'once'
  toolCallId: string
  toolInput: Record<string, unknown>
  toolName: string
}

function toRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {}
  }

  return value as Record<string, unknown>
}

function toRuleKey(rule: OpenCodeSessionPermissionRule) {
  return `${rule.action}:${rule.permission}:${rule.pattern}`
}

function pushRule(target: OpenCodeSessionPermissionRule[], rule: OpenCodeSessionPermissionRule) {
  const key = toRuleKey(rule)
  if (target.some((item) => toRuleKey(item) === key)) {
    return
  }

  target.push(rule)
}

function hasWildcardAllow(target: OpenCodeSessionPermissionRule[], permission: string) {
  return target.some((item) => item.action === 'allow' && item.permission === permission && item.pattern === '*')
}

function toOpenCodeBashRule(tool: string): OpenCodeSessionPermissionRule[] {
  const match = /^Bash\(([^:()]+):\*\)$/u.exec(tool)
  if (!match) {
    return []
  }

  return [
    {
      action: 'allow',
      pattern: `${match[1].toLowerCase()} *`,
      permission: 'bash'
    }
  ]
}

function toOpenCodePermissionRulesForTool(tool: string): OpenCodeSessionPermissionRule[] {
  const normalizedTool = normalizeClaudeToolName(tool).trim()
  if (!normalizedTool) {
    return []
  }

  const bashRules = toOpenCodeBashRule(normalizedTool)
  if (bashRules.length > 0) {
    return bashRules
  }

  const permissionKey = normalizeOpenCodeToolName(normalizedTool)
  const permissions = toolPermissionMap[permissionKey] ?? []
  return permissions.map((permission) => ({
    action: 'allow' as const,
    pattern: '*',
    permission
  }))
}

function buildPermissionToolInput(request: OpenCodePermissionRequest): Record<string, unknown> {
  const metadata = toRecord(request.metadata)
  if (request.permission.trim().toLowerCase() !== 'bash' || typeof metadata.command === 'string') {
    return metadata
  }

  const command = request.patterns?.find((pattern) => typeof pattern === 'string' && pattern.trim())
  if (!command) {
    return metadata
  }

  return {
    ...metadata,
    command
  }
}

export function normalizeOpenCodeToolName(permission: string): string {
  const normalized = toolNameMap[permission.trim().toLowerCase()]
  if (normalized) {
    return normalized
  }

  return permission
    .split(/[-_]/)
    .filter(Boolean)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
    .join('')
}

export function buildOpenCodePermissionToolCallId(request: OpenCodePermissionRequest): string {
  return `${request.sessionID}:${request.tool?.callID ?? request.id}`
}

export function buildOpenCodeSessionPermissionRules(input: {
  permissionMode?: PermissionMode
  sessionAllowedTools?: string[]
}): OpenCodeSessionPermissionRule[] {
  if (shouldDangerouslySkipPermissions(input.permissionMode)) {
    return [
      {
        action: 'allow',
        pattern: '*',
        permission: '*'
      }
    ]
  }

  const askRules: OpenCodeSessionPermissionRule[] = []
  const allowRules: OpenCodeSessionPermissionRule[] = []
  const autoAllowTools = buildAutoAllowTools({
    permissionMode: input.permissionMode,
    sessionAllowedTools: input.sessionAllowedTools
  })

  autoAllowTools.forEach((tool) => {
    toOpenCodePermissionRulesForTool(tool).forEach((rule) => pushRule(allowRules, rule))
  })

  controlledPermissions.forEach((permission) => {
    if (hasWildcardAllow(allowRules, permission)) {
      return
    }

    pushRule(askRules, {
      action: 'ask',
      pattern: '*',
      permission
    })
  })

  return [...askRules, ...allowRules]
}

export function resolveOpenCodePermissionDecision(input: {
  permissionMode?: PermissionMode
  request: OpenCodePermissionRequest
  sessionAllowedTools?: string[]
}): OpenCodePermissionDecision {
  const toolName = normalizeOpenCodeToolName(input.request.permission)
  const toolInput = buildPermissionToolInput(input.request)
  const toolCallId = buildOpenCodePermissionToolCallId(input.request)
  const bypassAll = shouldDangerouslySkipPermissions(input.permissionMode)
  const autoAllowTools = buildAutoAllowTools({
    permissionMode: input.permissionMode,
    sessionAllowedTools: input.sessionAllowedTools
  })
  const autoApprove =
    bypassAll ||
    isToolAutoAllowed({
      toolName,
      toolInput,
      autoAllowTools
    })

  return {
    autoApprove,
    replyOnAllow: autoApprove ? 'always' : 'once',
    toolCallId,
    toolInput,
    toolName
  }
}
