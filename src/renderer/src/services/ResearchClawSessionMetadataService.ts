import { loggerService } from '@logger'

const logger = loggerService.withContext('ResearchClawSessionMetadataService')

export const RESEARCH_CLAW_SESSION_METADATA_STORAGE_KEY = 'researchClaw.sessionMetadata.v1'

export type ResearchClawBoundScope = 'project' | 'global' | 'system'

export type ResearchClawLastMessageContext = {
  label?: string
  projectId?: string
  projectName?: string
  route?: string
  scope: ResearchClawBoundScope
  sentAt: string
  workingDirectory?: string
}

export type ResearchClawSessionMetadata = {
  boundProjectId?: string
  boundProjectName?: string
  boundScope: ResearchClawBoundScope
  boundWorkingDirectory?: string
  currentStayChangeDetectionEnabled: boolean
  ignoreCurrentStay: boolean
  lastMessageContext?: ResearchClawLastMessageContext
  pinned: boolean
  // Whether the AI has renamed this session via the easyidea-domain_session_rename tool.
  // Auto-naming from the first user message does NOT set this, so the "rename before a
  // substantive MCP tool" rule still fires for auto-named sessions.
  renamedByTool?: boolean
  sessionId: string
  skillMode?: 'full_process_research'
  updatedAt: string
}

export type ResearchClawSessionMetadataDefaults = Partial<
  Pick<
    ResearchClawSessionMetadata,
    | 'boundProjectId'
    | 'boundProjectName'
    | 'boundScope'
    | 'boundWorkingDirectory'
    | 'currentStayChangeDetectionEnabled'
    | 'ignoreCurrentStay'
    | 'lastMessageContext'
    | 'pinned'
    | 'skillMode'
  >
>

export type ResearchClawCurrentStayPolicyInput = {
  currentProjectId?: string | null
  currentProjectName?: string | null
  currentRoute?: string | null
  metadata: ResearchClawSessionMetadata
}

export type ResearchClawCurrentStayPolicy =
  | { action: 'inject'; reason: 'same-project' | 'unbound-project'; currentProjectId: string }
  | { action: 'ignore'; reason: 'global' | 'system' | 'ignored' | 'no-current-project' | 'detection-disabled' }
  | {
      action: 'prompt'
      boundProjectId: string
      boundProjectName: string
      currentProjectId: string
      currentProjectName: string
      reason: 'project-mismatch'
    }

type MetadataRecord = Record<string, ResearchClawSessionMetadata>

const now = () => new Date().toISOString()

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const trimString = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined
  }

  const trimmed = value.trim()
  return trimmed || undefined
}

const normalizeDateString = (value: unknown, fallback: string) => {
  const raw = trimString(value)
  if (!raw) {
    return fallback
  }

  return Number.isNaN(Date.parse(raw)) ? fallback : raw
}

const normalizeBoundScope = (value: unknown): ResearchClawBoundScope => {
  if (value === 'global' || value === 'system') {
    return value
  }

  return 'project'
}

const normalizeSkillMode = (value: unknown): ResearchClawSessionMetadata['skillMode'] => {
  return value === 'full_process_research' ? 'full_process_research' : undefined
}

const normalizeLastMessageContext = (value: unknown): ResearchClawLastMessageContext | undefined => {
  if (!isRecord(value)) {
    return undefined
  }

  const scope = normalizeBoundScope(value.scope)
  const sentAt = normalizeDateString(value.sentAt, now())
  return {
    label: trimString(value.label),
    projectId: trimString(value.projectId),
    projectName: trimString(value.projectName),
    route: trimString(value.route),
    scope,
    sentAt,
    workingDirectory: trimString(value.workingDirectory)
  }
}

export function createDefaultResearchClawSessionMetadata(
  sessionId: string,
  defaults: ResearchClawSessionMetadataDefaults = {}
): ResearchClawSessionMetadata {
  const boundScope = normalizeBoundScope(defaults.boundScope)
  return {
    boundProjectId: defaults.boundProjectId,
    boundProjectName: defaults.boundProjectName,
    boundScope,
    boundWorkingDirectory: defaults.boundWorkingDirectory,
    currentStayChangeDetectionEnabled: defaults.currentStayChangeDetectionEnabled ?? true,
    ignoreCurrentStay: defaults.ignoreCurrentStay ?? false,
    lastMessageContext: defaults.lastMessageContext,
    pinned: defaults.pinned ?? false,
    renamedByTool: false,
    sessionId,
    skillMode: normalizeSkillMode(defaults.skillMode),
    // 默认不写时间戳：metadata.updatedAt 仅用于会话排序与绑定变更检测。
    // 若默认成 now()，未改名/未置顶的会话排序时会全部并列到"此刻"，
    // 使「按最后消息时间(session.updatedAt)降序」失效、退化成列举顺序（表现为升序）。
    // 只有真正改名/置顶等元数据变更(patchResearchClawSessionMetadata)才写入真实时间。
    updatedAt: ''
  }
}

export function normalizeResearchClawSessionMetadata(
  value: unknown,
  sessionId: string,
  defaults: ResearchClawSessionMetadataDefaults = {}
): ResearchClawSessionMetadata {
  if (!isRecord(value)) {
    return createDefaultResearchClawSessionMetadata(sessionId, defaults)
  }

  const fallback = createDefaultResearchClawSessionMetadata(sessionId, defaults)
  const boundScope = normalizeBoundScope(value.boundScope ?? fallback.boundScope)
  return {
    boundProjectId: trimString(value.boundProjectId),
    boundProjectName: trimString(value.boundProjectName),
    boundScope,
    boundWorkingDirectory: trimString(value.boundWorkingDirectory),
    currentStayChangeDetectionEnabled:
      typeof value.currentStayChangeDetectionEnabled === 'boolean'
        ? value.currentStayChangeDetectionEnabled
        : fallback.currentStayChangeDetectionEnabled,
    ignoreCurrentStay:
      typeof value.ignoreCurrentStay === 'boolean' ? value.ignoreCurrentStay : fallback.ignoreCurrentStay,
    lastMessageContext: normalizeLastMessageContext(value.lastMessageContext) || fallback.lastMessageContext,
    pinned: typeof value.pinned === 'boolean' ? value.pinned : fallback.pinned,
    renamedByTool: typeof value.renamedByTool === 'boolean' ? value.renamedByTool : fallback.renamedByTool,
    sessionId,
    skillMode: normalizeSkillMode(value.skillMode ?? fallback.skillMode),
    updatedAt: normalizeDateString(value.updatedAt, fallback.updatedAt)
  }
}

export function readResearchClawSessionMetadataMap(): MetadataRecord {
  try {
    const raw = window.localStorage.getItem(RESEARCH_CLAW_SESSION_METADATA_STORAGE_KEY)
    if (!raw) {
      return {}
    }

    const parsed = JSON.parse(raw)
    if (!isRecord(parsed)) {
      return {}
    }

    return Object.entries(parsed).reduce<MetadataRecord>((acc, [sessionId, value]) => {
      const normalizedSessionId = trimString(sessionId)
      if (!normalizedSessionId) {
        return acc
      }

      acc[normalizedSessionId] = normalizeResearchClawSessionMetadata(value, normalizedSessionId)
      return acc
    }, {})
  } catch (error) {
    logger.warn('Failed to read ResearchClaw session metadata', error as Error)
    return {}
  }
}

export function writeResearchClawSessionMetadataMap(metadataMap: MetadataRecord) {
  try {
    const normalized = Object.entries(metadataMap).reduce<MetadataRecord>((acc, [sessionId, metadata]) => {
      const normalizedSessionId = trimString(sessionId) || trimString(metadata?.sessionId)
      if (!normalizedSessionId) {
        return acc
      }

      acc[normalizedSessionId] = normalizeResearchClawSessionMetadata(metadata, normalizedSessionId)
      return acc
    }, {})
    window.localStorage.setItem(RESEARCH_CLAW_SESSION_METADATA_STORAGE_KEY, JSON.stringify(normalized))
  } catch (error) {
    logger.warn('Failed to persist ResearchClaw session metadata', error as Error)
  }
}

export function getResearchClawSessionMetadata(
  sessionId: string,
  defaults: ResearchClawSessionMetadataDefaults = {}
): ResearchClawSessionMetadata {
  const metadataMap = readResearchClawSessionMetadataMap()
  return normalizeResearchClawSessionMetadata(metadataMap[sessionId], sessionId, defaults)
}

export function patchResearchClawSessionMetadata(
  sessionId: string,
  patch: Partial<ResearchClawSessionMetadata>,
  defaults: ResearchClawSessionMetadataDefaults = {}
): ResearchClawSessionMetadata {
  const metadataMap = readResearchClawSessionMetadataMap()
  const current = normalizeResearchClawSessionMetadata(metadataMap[sessionId], sessionId, defaults)
  const next = normalizeResearchClawSessionMetadata(
    {
      ...current,
      ...patch,
      sessionId,
      updatedAt: patch.updatedAt || now()
    },
    sessionId,
    defaults
  )
  metadataMap[sessionId] = next
  writeResearchClawSessionMetadataMap(metadataMap)
  return next
}

export function deleteResearchClawSessionMetadata(sessionId: string) {
  const metadataMap = readResearchClawSessionMetadataMap()
  if (!metadataMap[sessionId]) {
    return
  }

  delete metadataMap[sessionId]
  writeResearchClawSessionMetadataMap(metadataMap)
}

export function toggleResearchClawSessionPinned(sessionId: string): ResearchClawSessionMetadata {
  const current = getResearchClawSessionMetadata(sessionId)
  return patchResearchClawSessionMetadata(sessionId, { pinned: !current.pinned })
}

export function resolveResearchClawCurrentStayPolicy(
  input: ResearchClawCurrentStayPolicyInput
): ResearchClawCurrentStayPolicy {
  const { metadata } = input
  const currentProjectId = trimString(input.currentProjectId)
  const currentProjectName = trimString(input.currentProjectName) || currentProjectId || '当前项目'

  if (metadata.boundScope === 'global') {
    return { action: 'ignore', reason: 'global' }
  }

  if (metadata.boundScope === 'system') {
    return { action: 'ignore', reason: 'system' }
  }

  if (metadata.ignoreCurrentStay) {
    return { action: 'ignore', reason: 'ignored' }
  }

  if (!currentProjectId) {
    return { action: 'ignore', reason: 'no-current-project' }
  }

  const boundProjectId = trimString(metadata.boundProjectId)
  if (!boundProjectId || boundProjectId === currentProjectId) {
    return {
      action: 'inject',
      currentProjectId,
      reason: boundProjectId ? 'same-project' : 'unbound-project'
    }
  }

  if (!metadata.currentStayChangeDetectionEnabled) {
    return { action: 'ignore', reason: 'detection-disabled' }
  }

  return {
    action: 'prompt',
    boundProjectId,
    boundProjectName: trimString(metadata.boundProjectName) || boundProjectId,
    currentProjectId,
    currentProjectName,
    reason: 'project-mismatch'
  }
}
