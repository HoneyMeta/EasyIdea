import type { OpenCodeInteractionSurface } from './OpenCodeInteractionDirectiveService'

export const OPEN_CODE_SESSION_NAMING_MARKER = '## EasyIdea Session Naming'
export const OPEN_CODE_SESSION_RENAME_FIRST_MARKER = '## EasyIdea Rename Current Session First'

const SESSION_RENAME_TOOL_NAME = 'easyidea-domain_session_rename'
const SESSION_TITLE_SEPARATOR = ' · '
const DEFAULT_ASSISTANT_SURFACE_LABELS = new Set([
  'assistant',
  'ai assistant',
  'easyidea assistant',
  'researchclaw',
  'research claw',
  'ai助手',
  'ai 助手',
  '通用ai助手',
  '通用 ai 助手',
  '科研claw',
  '科研 claw',
  '科研小窗'
])

type OpenCodeSessionNamingSurface = OpenCodeInteractionSurface | 'module-chat'

function isLikelyOpaqueId(value: string) {
  const normalized = value.trim()
  if (!normalized) {
    return false
  }

  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(normalized)) {
    return true
  }

  if (/^(ses_|topic_|chat_|conv_|uuid-|id[:_-])/i.test(normalized)) {
    return true
  }

  if (/^[0-9a-f]{16,}$/i.test(normalized)) {
    return true
  }

  return normalized.length >= 18 && /^[a-z0-9_-]+$/i.test(normalized) && /\d/.test(normalized)
}

function isDefaultSessionDisplayTitle(value: string) {
  const normalized = value.replace(/\s+/g, ' ').trim()
  if (!normalized) {
    return true
  }

  const lower = normalized.toLowerCase()
  if (
    ['new chat', 'new conversation', 'new session', 'session', 'untitled', '会话', '新会话', '未命名会话'].includes(
      lower
    )
  ) {
    return true
  }

  return /^(会话|新会话|未命名会话|session|new session|untitled)\s*[·,，-]/i.test(normalized)
}

function isDefaultAssistantSurfaceLabel(value: string) {
  const normalized = value.replace(/\s+/g, ' ').trim().toLowerCase()
  if (!normalized) {
    return true
  }

  return DEFAULT_ASSISTANT_SURFACE_LABELS.has(normalized)
}

function isEasyIdeaScopedTitleGeneric(parts: string[]) {
  const surface = parts[1]?.toLowerCase()
  const displayTitle = parts.slice(4).join(SESSION_TITLE_SEPARATOR).trim()

  if (surface === 'module-chat' || surface === 'researchclaw') {
    return isDefaultSessionDisplayTitle(displayTitle) || isDefaultAssistantSurfaceLabel(displayTitle)
  }

  if (
    [
      'assistant',
      'idea',
      'coding',
      'writing',
      'report',
      'datahub',
      'references',
      'journals',
      'git',
      'skills',
      'research'
    ].includes(surface)
  ) {
    return isDefaultSessionDisplayTitle(displayTitle) || isDefaultAssistantSurfaceLabel(displayTitle)
  }

  return parts.length >= 3 && parts.slice(1).every((part) => isLikelyOpaqueId(part) || /^[\w:-]+$/i.test(part))
}

export function isGenericOpenCodeSessionTitle(value?: string) {
  const normalized = String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!normalized) {
    return true
  }

  if (isDefaultSessionDisplayTitle(normalized)) {
    return true
  }

  const parts = normalized
    .split(SESSION_TITLE_SEPARATOR)
    .map((part) => part.trim())
    .filter(Boolean)
  if (parts.length === 0) {
    return true
  }

  if (parts[0].toLowerCase() === 'easyidea') {
    return isEasyIdeaScopedTitleGeneric(parts)
  }

  if (parts.length === 2 && isLikelyOpaqueId(parts[1])) {
    return true
  }

  if (parts[0].toLowerCase() === 'assistant' && parts.length >= 2) {
    return isDefaultSessionDisplayTitle(parts.slice(1).join(SESSION_TITLE_SEPARATOR)) || isLikelyOpaqueId(parts[1])
  }

  return false
}

export function buildOpenCodeSessionNamingPrompt(input: {
  currentTitle?: string
  hasExistingSession?: boolean
  sessionId?: string
  surface?: OpenCodeSessionNamingSurface
  surfaceLabel?: string
  surfaceSessionKey?: string
}) {
  const surfaceLabel =
    input.surfaceLabel?.trim() ||
    (input.surface === 'research-claw'
      ? 'ResearchClaw'
      : input.surface === 'module-chat'
        ? 'EasyIdea module chat'
        : 'EasyIdea assistant')
  const currentTitle = input.currentTitle?.trim()
  const existingSessionHint = input.hasExistingSession
    ? 'If the current session title is already specific and user-facing, keep it.'
    : 'This is a newly created or newly activated OpenCode session.'

  return [
    OPEN_CODE_SESSION_NAMING_MARKER,
    `The EasyIdea Domain MCP tool ${SESSION_RENAME_TOOL_NAME} renames the current OpenCode conversation session.`,
    'This instruction is part of the normal user turn. Do not create or wait for a separate hidden naming-only turn.',
    `${existingSessionHint} After you understand the user's current request, if the title is generic, empty, "New Chat", "Untitled", "新会话", or dominated by EasyIdea/module/surface/model/id text, you MUST call ${SESSION_RENAME_TOOL_NAME} exactly once before the first substantive response or non-trivial tool call.`,
    `When calling ${SESSION_RENAME_TOOL_NAME}, pass only the concise display title; EasyIdea will preserve assistant/module-chat/ResearchClaw scoping automatically.`,
    'Choose the title from the current user request and visible context. Use the current user language. Prefer 4-16 Chinese characters or 3-8 English words.',
    'Do not include EasyIdea, OpenCode, module-chat, ResearchClaw, model names, IDs, timestamps, paths, tool names, or punctuation-only labels.',
    'Do not mention the rename to the user unless the user asks about session naming.',
    `Surface: ${surfaceLabel}.`,
    currentTitle ? `Current session title: ${currentTitle}` : '',
    input.surfaceSessionKey?.trim() ? `Surface session key: ${input.surfaceSessionKey.trim()}` : ''
  ]
    .filter(Boolean)
    .join('\n')
}

export function appendOpenCodeSessionNamingPrompt(
  systemPrompt: string,
  input: Parameters<typeof buildOpenCodeSessionNamingPrompt>[0]
) {
  const normalizedPrompt = systemPrompt.trim()
  if (normalizedPrompt.includes(OPEN_CODE_SESSION_NAMING_MARKER)) {
    return normalizedPrompt
  }

  return [normalizedPrompt, buildOpenCodeSessionNamingPrompt(input)].filter(Boolean).join('\n\n')
}

export function buildOpenCodeSessionRenameFirstPrompt(input: {
  currentTitle?: string
  reason?: string
  sessionId?: string
  surface?: OpenCodeSessionNamingSurface
  surfaceLabel?: string
  surfaceSessionKey?: string
}) {
  const surfaceLabel =
    input.surfaceLabel?.trim() ||
    (input.surface === 'research-claw'
      ? 'ResearchClaw'
      : input.surface === 'module-chat'
        ? 'EasyIdea module chat'
        : 'EasyIdea assistant')

  return [
    OPEN_CODE_SESSION_RENAME_FIRST_MARKER,
    `This is a new or empty EasyIdea OpenCode conversation. Your first action in this normal user turn MUST be to call ${SESSION_RENAME_TOOL_NAME} once.`,
    `Call ${SESSION_RENAME_TOOL_NAME} after understanding the user's request title, but before any other tool call such as DOCX, writing, file, search, shell, TodoWrite, or project tools, and before any substantive reply.`,
    'After the rename tool succeeds, continue the original user task in the same turn.',
    'Choose a concise user-facing title from the current user request and visible context. Use the current user language. Prefer 4-16 Chinese characters or 3-8 English words.',
    'Do not include EasyIdea, OpenCode, module-chat, ResearchClaw, model names, IDs, timestamps, paths, tool names, or punctuation-only labels.',
    'Do not mention the rename to the user unless the user asks about session naming.',
    `Surface: ${surfaceLabel}.`,
    input.currentTitle?.trim() ? `Current session title: ${input.currentTitle.trim()}` : '',
    input.surfaceSessionKey?.trim() ? `Surface session key: ${input.surfaceSessionKey.trim()}` : '',
    input.reason?.trim() ? `Reason: ${input.reason.trim()}` : ''
  ]
    .filter(Boolean)
    .join('\n')
}

export function prependOpenCodeSessionRenameFirstPrompt(
  systemPrompt: string,
  input: Parameters<typeof buildOpenCodeSessionRenameFirstPrompt>[0]
) {
  const normalizedPrompt = systemPrompt.trim()
  if (normalizedPrompt.includes(OPEN_CODE_SESSION_RENAME_FIRST_MARKER)) {
    return normalizedPrompt
  }

  return [buildOpenCodeSessionRenameFirstPrompt(input), normalizedPrompt].filter(Boolean).join('\n\n')
}
