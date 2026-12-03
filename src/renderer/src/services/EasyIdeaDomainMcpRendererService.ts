import { loggerService } from '@logger'
import { db } from '@renderer/databases'
import i18n from '@renderer/i18n'
import { executeCrossTool, getCrossToolDefinitions } from '@renderer/pages/project/cross-generate/crossGenerateTools'
import type { ModuleType } from '@renderer/services/CrossModuleService'
import { canExecuteEasyIdeaDomainToolWithoutProject } from '@renderer/services/EasyIdeaDomainProjectScopeService'
import { EVENT_NAMES, EventEmitter } from '@renderer/services/EventService'
import { openCodeConversationBridge } from '@renderer/services/OpenCodeConversationBridge'
import { projectOpenCodeSessionMessages } from '@renderer/services/OpenCodeMessageProjectionService'
import { isGenericOpenCodeSessionTitle } from '@renderer/services/OpenCodeSessionNamingPromptService'
import {
  buildLegacyProjectDescriptionFromResearch,
  buildProjectResearchContext
} from '@renderer/services/ProjectResearchContextService'
import { ProjectService } from '@renderer/services/ProjectService'
import { executeProjectWorkbenchTool } from '@renderer/services/ProjectWorkbenchMcpTools'
import {
  getPendingProjectTodos,
  getProjectStatusLabel,
  ProjectWorkbenchService,
  resolveProjectStatus
} from '@renderer/services/ProjectWorkbenchService'
import {
  getResearchClawCurrentPageProjectId,
  normalizeProjectName
} from '@renderer/services/ResearchClawProjectContextService'
import {
  getResearchClawSessionMetadata,
  patchResearchClawSessionMetadata
} from '@renderer/services/ResearchClawSessionMetadataService'
import { getResearchClawActiveTopicId } from '@renderer/services/ResearchClawSharedSession'
import store from '@renderer/store'
import { setResearchClawContextScope, setResearchClawTaskState } from '@renderer/store/researchClaw'
import type { Project } from '@renderer/types/easyidea'
import type { EasyIdeaDomainMcpExecutionRequest, EasyIdeaDomainMcpExecutionResult } from '@shared/easyideaDomainMcp'
import { EASYIDEA_NO_PROJECT_ID } from '@shared/easyideaDomainMcp'
import { IpcChannel } from '@shared/IpcChannel'

import { runDomainToolWithGuard } from './domainToolExecutionGuard'
import { normalizeEasyIdeaDomainToolArgs } from './EasyIdeaDomainMcpToolArgs'
import {
  EASYIDEA_DOMAIN_PROJECT_MANAGEMENT_TOOLS,
  easyIdeaGlobalMcpRegistryService,
  isEasyIdeaGlobalRegistryToolName,
  listEasyIdeaGlobalRegistryToolDefinitions
} from './EasyIdeaGlobalMcpRegistryService'

const logger = loggerService.withContext('EasyIdeaDomainMcpRendererService')

const ASSISTANT_SELECTION_RESULT_TOOL = {
  name: 'assistant_write_selection_result',
  description:
    'Write the final user-facing Markdown result back to the active EasyIdea selection floating card. Use this for selected-message explanation tasks instead of returning the explanation in normal chat text.',
  parameters: {
    runId: 'string - opaque result card run id provided by EasyIdea',
    content:
      'string - final user-facing result only. Markdown and LaTeX are allowed. Do not include prompt, context, tool transcript, or JSON.'
  }
}

const SESSION_RENAME_TOOL = {
  name: 'session_rename',
  description:
    'Rename the current EasyIdea OpenCode conversation session. When the current EasyIdea assistant, module chat, or ResearchClaw OpenCode session title is generic/internal, use this near the start of the normal user turn after understanding the request and before substantive work. This is the intended MCP for setting a concise user-facing conversation name.',
  parameters: {
    title:
      'string - concise user-facing session title. Use the current user language. Do not include EasyIdea, OpenCode, module-chat, ResearchClaw, model names, IDs, paths, timestamps, or tool names.',
    sessionId:
      'string - optional OpenCode session id. Usually omit this; EasyIdea supplies the current session id automatically.'
  }
}

const GET_CURRENT_STAY_TOOL = {
  name: 'get_current_stay',
  description:
    '获取用户当前停留位置：主窗口正在查看的项目、模块、页面/实体及其上下文摘要。仅当需要判断用户正在看什么，或用户提到"当前/这个页面/这里"时调用。注意：会话有自己绑定的项目，操作目标默认以会话绑定为准，不要仅因当前停留不同而切换操作目标。',
  parameters: {}
}

const MAX_SESSION_RENAME_TITLE_LENGTH = 48
const DOCX_COMMENT_PREVIEW_INTENT_ARG = '__easyideaDocxCommentPreviewIntent'
const DOCX_COMMENT_PREVIEW_INTENT_MESSAGE_LIMIT = 12
const DOCX_COMMENT_PREVIEW_GUARDED_TOOLS = new Set([
  'writing_docx_begin_offline_transaction',
  'writing_docx_offline_execute_action'
])

const PROJECT_MODULE_ROUTE_KEYS = [
  'idea',
  'coding',
  'writing',
  'report',
  'datahub',
  'references',
  'authors',
  'journals',
  'skills'
] as const

type ProjectModuleRouteKey = (typeof PROJECT_MODULE_ROUTE_KEYS)[number]

type EasyIdeaDomainExecutionContext = {
  moduleKey?: string
  projectIdHint?: string
  sessionId?: string
  surface?: string
  surfaceSessionKey?: string
  workingDirectory?: string
}

function normalizeModuleType(moduleKey?: string): ModuleType | undefined {
  switch (moduleKey) {
    case 'idea':
    case 'coding':
    case 'writing':
    case 'report':
    case 'datahub':
    case 'references':
    case 'journals':
    case 'git':
      return moduleKey
    default:
      return undefined
  }
}

/** 某个模块的助手能看到的领域工具（与旧的按模块列工具一致：只读工具 + 本模块的写工具） */
function listVisibleDomainToolNamesForModule(targetModule: ModuleType) {
  return new Set(
    getCrossToolDefinitions({
      includeAllWriteTools: false,
      includeTerminal: targetModule === 'coding',
      targetModule
    }).map((tool) => tool.name)
  )
}

/**
 * 当前模块不该用的领域工具。领域 MCP 现在一次列出全部工具（配置不随模块变，切模块不再触发
 * OpenCode 重载），模块助手每轮把这些工具对模型隐藏；不在某个具体模块（科研全流程、技能、
 * 科研Claw 全局）时不隐藏。
 */
export function listHiddenDomainToolNamesForModule(moduleKey?: string): string[] {
  const targetModule = normalizeModuleType(moduleKey)
  if (!targetModule) {
    return []
  }

  const visible = listVisibleDomainToolNamesForModule(targetModule)
  return getCrossToolDefinitions({ includeAllWriteTools: true, includeTerminal: true })
    .map((tool) => tool.name)
    .filter((name) => !visible.has(name))
}

/**
 * 模块助手只能执行本模块看得到的领域工具：通用转调 mcp_call_tool 也走这里，不能借它绕过模块边界。
 * 科研Claw 本来就跨模块工作，不受此限制。
 */
function assertDomainToolAllowedInModuleChat(toolName: string, context: EasyIdeaDomainExecutionContext) {
  if (context.surface !== 'module-chat') {
    return
  }
  const targetModule = normalizeModuleType(context.moduleKey)
  if (!targetModule || listVisibleDomainToolNamesForModule(targetModule).has(toolName)) {
    return
  }
  const isKnownDomainTool = getCrossToolDefinitions({ includeAllWriteTools: true, includeTerminal: true }).some(
    (tool) => tool.name === toolName
  )
  if (!isKnownDomainTool) {
    return
  }

  throw new Error(
    `工具 ${toolName} 属于其他模块，当前模块（${targetModule}）的助手不能直接执行。` +
      '请告诉用户切换到对应模块后再操作，或在科研Claw 中完成。'
  )
}

function normalizeDomainToolName(toolName: string) {
  const normalized = String(toolName || '').trim()
  if (normalized.startsWith('easyidea-domain_')) {
    return normalized.slice('easyidea-domain_'.length)
  }
  if (normalized.startsWith('easyidea_domain_')) {
    return normalized.slice('easyidea_domain_'.length)
  }

  const mcpNamespaceMatch = /^mcp__easyideaDomain__(.+)$/i.exec(normalized)
  if (mcpNamespaceMatch?.[1]) {
    return camelToSnakeCase(mcpNamespaceMatch[1])
  }

  const displayNameMatch = /^easyideaDomain(.+)$/i.exec(normalized)
  if (displayNameMatch?.[1]) {
    return camelToSnakeCase(displayNameMatch[1])
  }

  return normalized
}

function camelToSnakeCase(value: string) {
  return String(value || '')
    .trim()
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[-\s]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase()
}

function sanitizeSessionRenameTitle(value: unknown) {
  const normalized = String(value || '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  if (!normalized) {
    throw new Error('title is required')
  }

  return normalized.length > MAX_SESSION_RENAME_TITLE_LENGTH
    ? `${normalized.slice(0, MAX_SESSION_RENAME_TITLE_LENGTH).trimEnd()}...`
    : normalized
}

function readOpenCodeSessionMessageText(message: Record<string, unknown>): string {
  const directContent = message.content
  if (typeof directContent === 'string' && directContent.trim()) {
    return directContent
  }

  const parts = Array.isArray(message.parts) ? (message.parts as Record<string, unknown>[]) : []
  return parts
    .map((part) => {
      if (!part || typeof part !== 'object') return ''
      if (typeof part.text === 'string') return part.text
      if (typeof part.delta === 'string') return part.delta
      if (typeof part.body === 'string') return part.body
      return ''
    })
    .join('\n')
    .trim()
}

function normalizeDocxCommentPreviewIntentText(value: string): string {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

function hasDocxCommentPreviewIntent(text: string): boolean {
  const normalized = normalizeDocxCommentPreviewIntentText(text)
  if (!normalized) {
    return false
  }

  const hasCommentIntent = /批注|批註|注释|註釋|评注|評論|评论|comment|comments|annotation|annotations|annotate/.test(
    normalized
  )
  if (!hasCommentIntent) {
    return false
  }

  const hasRewriteOrBatchIntent =
    /润色|潤色|改写|改寫|优化|優化|降重|降重复率|降重率|重复率|重複率|降\s*ai|ai\s*率|aigc|全文|全篇|整篇|全部|所有段落|每段|每一段|all\s+paragraphs|every\s+paragraph|whole\s+document|polish|rewrite|rewritten|reduce|plagiarism|candidate|preview/.test(
      normalized
    )
  return hasRewriteOrBatchIntent
}

function hasDocxCommentPreviewNegationIntent(text: string): boolean {
  const normalized = normalizeDocxCommentPreviewIntentText(text)
  if (!normalized) {
    return false
  }

  return /不要批注|不用批注|别批注|不要生成批注|不生成批注|直接改正文|直接修改正文|no\s+comments|without\s+comments/.test(
    normalized
  )
}

async function getRecentOpenCodeUserMessageTexts(context: EasyIdeaDomainExecutionContext = {}) {
  const sessionId = context.sessionId?.trim()
  if (!sessionId) {
    return []
  }

  const workingDirectory = context.workingDirectory?.trim() || undefined
  const rawMessages = await openCodeConversationBridge
    .listMessages({
      limit: DOCX_COMMENT_PREVIEW_INTENT_MESSAGE_LIMIT,
      sessionId,
      workingDirectory
    })
    .catch((error) => {
      logger.warn('Failed to inspect latest OpenCode user message for DOCX comment preview intent', {
        error,
        sessionId,
        workingDirectory
      })
      return [] as Record<string, unknown>[]
    })

  const projectedUsers = projectOpenCodeSessionMessages(rawMessages)
    .filter((message) => message.role === 'user')
    .map((message) => message.content.trim())
    .filter(Boolean)

  if (projectedUsers.length) {
    return projectedUsers
  }

  const texts: string[] = []
  for (const message of [...rawMessages].reverse()) {
    const info = message.info && typeof message.info === 'object' ? (message.info as Record<string, unknown>) : {}
    if (info.role !== 'user') {
      continue
    }
    const text = readOpenCodeSessionMessageText(message)
    if (text.trim()) {
      texts.unshift(text.trim())
    }
  }

  return texts
}

async function getDocxCommentPreviewIntentForTool(
  toolName: string,
  context: EasyIdeaDomainExecutionContext = {}
): Promise<boolean> {
  if (!DOCX_COMMENT_PREVIEW_GUARDED_TOOLS.has(normalizeDomainToolName(toolName))) {
    return false
  }

  const userTexts = await getRecentOpenCodeUserMessageTexts(context)
  const latestUserText = userTexts.at(-1) || ''
  if (hasDocxCommentPreviewNegationIntent(latestUserText)) {
    return false
  }
  if (hasDocxCommentPreviewIntent(latestUserText)) {
    return true
  }

  const recentUserTexts = userTexts.slice(-DOCX_COMMENT_PREVIEW_INTENT_MESSAGE_LIMIT)
  return recentUserTexts.some((text) => hasDocxCommentPreviewIntent(text))
}

function sanitizeModuleChatScopeModuleKey(value?: string) {
  const normalized = String(value || '')
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '')
  return normalized || ''
}

function buildScopedSessionTitlePrefixFromContext(context: EasyIdeaDomainExecutionContext) {
  const surface = String(context.surface || '').trim()
  if (surface === 'module-chat') {
    const projectId = String(context.projectIdHint || '').trim()
    const moduleKey = sanitizeModuleChatScopeModuleKey(context.moduleKey)
    const moduleScopeKey = moduleKey ? `${moduleKey}::default` : ''
    if (projectId && moduleScopeKey) {
      return ['EasyIdea', 'module-chat', projectId, moduleScopeKey].join(' · ')
    }
  }

  return ''
}

function applyScopedSessionTitlePrefix(
  currentTitle: string,
  nextDisplayTitle: string,
  context: EasyIdeaDomainExecutionContext = {}
) {
  const normalizedCurrentTitle = String(currentTitle || '').trim()
  const separator = ' · '
  const moduleChatMatch = /^(EasyIdea · module-chat · [^·]+ · [^·]+)(?: · .*)?$/.exec(normalizedCurrentTitle)
  if (moduleChatMatch?.[1]) {
    return `${moduleChatMatch[1]}${separator}${nextDisplayTitle}`
  }

  const contextPrefix = buildScopedSessionTitlePrefixFromContext(context)
  if (contextPrefix) {
    return `${contextPrefix}${separator}${nextDisplayTitle}`
  }

  const moduleSurfaceMatch =
    /^(EasyIdea · (?:idea|coding|writing|report|datahub|references|journals|git|skills) · [^·]+)(?: · .*)?$/.exec(
      normalizedCurrentTitle
    )
  if (moduleSurfaceMatch?.[1]) {
    return `${moduleSurfaceMatch[1]}${separator}${nextDisplayTitle}`
  }

  const researchClawMatch = /^(EasyIdea · researchclaw · [^·]+ · [^·]+)(?: · .*)?$/.exec(normalizedCurrentTitle)
  if (researchClawMatch?.[1]) {
    return `${researchClawMatch[1]}${separator}${nextDisplayTitle}`
  }

  return nextDisplayTitle
}

async function executeAssistantSelectionResultTool(args: Record<string, unknown>) {
  const runId = typeof args.runId === 'string' ? args.runId.trim() : ''
  const content = typeof args.content === 'string' ? args.content.trim() : ''

  if (!runId) {
    throw new Error('runId is required')
  }
  if (!content) {
    throw new Error('content is required')
  }

  await EventEmitter.emit(EVENT_NAMES.MESSAGE_SELECTION_ASSISTANT_RESULT, {
    content,
    runId
  })

  return {
    success: true,
    runId,
    received: true
  }
}

/**
 * 用户手动重命名一个 OpenCode 会话（科研Claw 小窗 / 通用助手都可用）。
 * 走与工具相同的落地：更新 OpenCode 会话标题 + 标记已命名(renamedByTool) + 广播事件，
 * 这样「调用 session_rename 工具前先改名」的门槛被满足——AI 不会因未改名而卡住。
 */
export async function renameOpenCodeSessionManually(params: {
  sessionId: string
  title: string
  workingDirectory?: string
}): Promise<{ storedTitle: string }> {
  const sessionId = params.sessionId?.trim()
  if (!sessionId) {
    throw new Error('缺少会话 id')
  }
  const title = sanitizeSessionRenameTitle(params.title)
  if (!title || isGenericOpenCodeSessionTitle(title)) {
    throw new Error('标题需具体、面向用户，且不能是「新会话/会话/Untitled」或纯 id。')
  }
  const workingDirectory = params.workingDirectory?.trim() || undefined
  const updatedSession = await openCodeConversationBridge.updateSession({ sessionId, title, workingDirectory })
  const storedTitle = typeof updatedSession.title === 'string' ? updatedSession.title : title

  // 关键：手动改名即满足门槛（持久化，跨重载有效）
  patchResearchClawSessionMetadata(sessionId, { renamedByTool: true })

  const renamedPayload = { sessionId, storedTitle, title, workingDirectory }
  await EventEmitter.emit(EVENT_NAMES.OPEN_CODE_SESSION_RENAMED, renamedPayload)
  try {
    window.electron?.ipcRenderer?.send(IpcChannel.ResearchClaw_SessionRenamed, renamedPayload)
  } catch (error) {
    logger.warn('Failed to broadcast manual ResearchClaw session rename', { error })
  }
  return { storedTitle }
}

async function executeSessionRenameTool(args: Record<string, unknown>, context: EasyIdeaDomainExecutionContext = {}) {
  const requestedSessionId = typeof args.sessionId === 'string' ? args.sessionId.trim() : ''
  const sessionId = requestedSessionId || context.sessionId?.trim() || ''
  if (!sessionId) {
    throw new Error('Missing current OpenCode session id for session_rename')
  }

  const title = sanitizeSessionRenameTitle(args.title)
  if (isGenericOpenCodeSessionTitle(title)) {
    throw new Error('session_rename title must be specific and user-facing; do not use 新会话, 会话, Untitled, or IDs.')
  }

  const workingDirectory = context.workingDirectory?.trim() || undefined
  const currentSession = await openCodeConversationBridge.getSession({ sessionId, workingDirectory })
  const currentTitle = typeof currentSession.title === 'string' ? currentSession.title : ''
  const finalTitle = applyScopedSessionTitlePrefix(currentTitle, title, context)
  const updatedSession = await openCodeConversationBridge.updateSession({
    sessionId,
    title: finalTitle,
    workingDirectory
  })
  const storedTitle = typeof updatedSession.title === 'string' ? updatedSession.title : finalTitle

  // Mark the session as properly renamed via the tool so the "rename before a substantive
  // tool" gate is satisfied for the rest of the session (persisted across reloads).
  patchResearchClawSessionMetadata(sessionId, { renamedByTool: true })

  const renamedPayload = {
    sessionId,
    storedTitle,
    surface: context.surface,
    surfaceSessionKey: context.surfaceSessionKey,
    title,
    workingDirectory
  }
  await EventEmitter.emit(EVENT_NAMES.OPEN_CODE_SESSION_RENAMED, renamedPayload)
  // Domain MCP tools execute in the MAIN window's renderer, so the in-renderer Emittery
  // event never reaches the ResearchClaw mini window (separate renderer). Broadcast it via
  // main so the mini window's session list/title update without switching sessions.
  try {
    window.electron?.ipcRenderer?.send(IpcChannel.ResearchClaw_SessionRenamed, renamedPayload)
  } catch (error) {
    logger.warn('Failed to broadcast ResearchClaw session rename', { error })
  }

  return {
    success: true,
    sessionId,
    title,
    storedTitle
  }
}

/** 只读的工具发现/上下文类元工具：不做任何实质操作，不应被命名门禁拦截 */
const SESSION_RENAME_GATE_EXEMPT_TOOLS = new Set([
  'mcp_list_groups',
  'mcp_list_tools',
  'mcp_get_tool_details',
  GET_CURRENT_STAY_TOOL.name
])

/** 读取用户当前停留位置（主窗口渲染进程的路由/工作区上下文状态） */
function executeGetCurrentStayTool() {
  const state = store.getState() as {
    workspaceContext?: {
      route?: string | null
      moduleKey?: string | null
      projectId?: string | null
      projectLabel?: string | null
      entityType?: string | null
      entityId?: string | null
      entityLabel?: string | null
      label?: string | null
      promptContext?: string | null
    }
    researchClaw?: {
      currentProjectId?: string | null
      currentStayRoute?: string | null
      currentStayLabel?: string | null
      currentStayContext?: string | null
    }
  }
  const workspace = state.workspaceContext || {}
  const task = state.researchClaw || {}
  const projectId = workspace.projectId || task.currentProjectId || null
  return {
    route: workspace.route || task.currentStayRoute || null,
    label: workspace.label || task.currentStayLabel || null,
    moduleKey: workspace.moduleKey || null,
    projectId,
    projectName: workspace.projectLabel || null,
    entityType: workspace.entityType || null,
    entityId: workspace.entityId || null,
    entityLabel: workspace.entityLabel || null,
    contextSummary: workspace.promptContext || task.currentStayContext || null,
    note: projectId
      ? '这是用户当前停留的位置；会话操作目标默认以会话自身绑定的项目为准，除非用户明确要求操作当前停留位置。'
      : '用户当前不在任何项目页面内。'
  }
}

async function ensureSessionRenameBeforeSubstantiveTool(
  toolName: string,
  context: EasyIdeaDomainExecutionContext = {}
) {
  const normalizedToolName = normalizeDomainToolName(toolName)
  if (normalizedToolName === SESSION_RENAME_TOOL.name || normalizedToolName === ASSISTANT_SELECTION_RESULT_TOOL.name) {
    return
  }
  if (SESSION_RENAME_GATE_EXEMPT_TOOLS.has(normalizedToolName)) {
    return
  }

  const sessionId = context.sessionId?.trim()
  if (!sessionId) {
    return
  }

  // The rule is only satisfied by an explicit session_rename via the tool. Auto-naming the
  // session from the first user message sets a non-generic title but must NOT count, or the
  // gate would silently skip (the bug being fixed here).
  if (getResearchClawSessionMetadata(sessionId).renamedByTool) {
    return
  }

  const workingDirectory = context.workingDirectory?.trim() || undefined
  const currentSession = await openCodeConversationBridge.getSession({ sessionId, workingDirectory }).catch(() => null)
  const currentTitle = typeof currentSession?.title === 'string' ? currentSession.title.trim() : ''

  throw new Error(
    [
      `This EasyIdea OpenCode session has not been named yet for the current task (current title: "${currentTitle || '新会话'}", which is auto-generated/generic and does not count).`,
      `Before calling ${toolName}, call easyidea-domain_session_rename once with a concise user-facing title based on the current user request.`,
      'If easyidea-domain_session_rename is not in your tool list, call it through easyidea-domain_mcp_call_tool with toolId "session_rename".',
      'After session_rename succeeds, retry the original tool call in the same user turn.'
    ].join(' ')
  )
}

function isNoProjectContext(projectIdHint?: string): boolean {
  return String(projectIdHint || '').trim() === EASYIDEA_NO_PROJECT_ID
}

function getCurrentProjectIdHint(options?: { projectIdHint?: string }): string {
  if (isNoProjectContext(options?.projectIdHint)) {
    return ''
  }
  return getResearchClawCurrentPageProjectId(store.getState())
}

function normalizeProjectModule(value?: unknown): ProjectModuleRouteKey {
  const normalized = typeof value === 'string' ? value.trim() : ''
  if (PROJECT_MODULE_ROUTE_KEYS.some((item) => item === normalized)) {
    return normalized as ProjectModuleRouteKey
  }
  return 'idea'
}

function buildProjectModuleRoute(projectId: string, module: ProjectModuleRouteKey): string {
  return `/project/${projectId}/${module}`
}

async function ensureResearchProjectBasePath() {
  const runtimeFilesPath = store.getState().runtime.filesPath
  const resolvedFilesPath = runtimeFilesPath || (await window.api.getAppInfo()).filesPath
  const separator = resolvedFilesPath.includes('\\') ? '\\' : '/'
  const basePath = `${resolvedFilesPath}${separator}research-projects`
  await window.api.file.mkdir(basePath)
  return basePath
}

// 归一化文件系统路径用于比较（统一分隔符、去尾斜杠、Windows 大小写不敏感）
function normalizeFsPathForCompare(input: string): string {
  return (input || '')
    .trim()
    .replace(/[\\/]+/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase()
}

async function resolveProjectForManagementTool(projectId?: string, projectName?: string, projectIdHint?: string) {
  const requestedProjectId = typeof projectId === 'string' ? projectId.trim() : ''
  const requestedProjectName = typeof projectName === 'string' ? projectName.trim() : ''

  if (requestedProjectId) {
    const direct = await ProjectService.getById(requestedProjectId)
    if (direct) {
      return direct
    }
  }

  const projects = await ProjectService.list()

  if (requestedProjectName) {
    const normalizedRequestedName = normalizeProjectName(requestedProjectName)
    const matched = projects.find((project) => normalizeProjectName(project.name) === normalizedRequestedName)
    if (matched) {
      return matched
    }
  }

  const currentProjectId = getCurrentProjectIdHint({ projectIdHint })
  if (currentProjectId) {
    const matched = projects.find((project) => project.id === currentProjectId)
    if (matched) {
      return matched
    }
  }

  if (isNoProjectContext(projectIdHint)) {
    throw new Error('未找到目标项目，请显式指定项目名或项目ID')
  }

  if (projects.length === 1) {
    return projects[0]
  }

  throw new Error('未找到目标项目，请先指定项目名或先创建项目')
}

async function navigateToProjectRoute(route: string) {
  await window.api.researchClaw.navigateMainWindow(route, { focus: true })
}

function resolveResearchClawTopicIdForDomainContext(context: EasyIdeaDomainExecutionContext) {
  const parseSurfaceSessionKey = (value?: string) => {
    const trimmed = String(value || '').trim()
    if (!trimmed) {
      return ''
    }

    const surfaceMatch = /^researchclaw:([^:]+):(vibe|plan)$/.exec(trimmed)
    if (surfaceMatch?.[1]) {
      return surfaceMatch[1]
    }

    return trimmed.includes(':') ? '' : trimmed
  }

  const surfaceTopicId = parseSurfaceSessionKey(context.surfaceSessionKey)
  if (surfaceTopicId) {
    return surfaceTopicId
  }

  const directSessionId = parseSurfaceSessionKey(context.sessionId)
  if (directSessionId && (context.surface === 'research-claw' || directSessionId.startsWith('ses_'))) {
    return directSessionId
  }

  if (context.surface !== 'research-claw') {
    return ''
  }

  return getResearchClawActiveTopicId()
}

async function bindResearchClawSessionToProject(
  project: Project,
  module: ProjectModuleRouteKey,
  route: string,
  context: EasyIdeaDomainExecutionContext
) {
  const topicId = resolveResearchClawTopicIdForDomainContext(context)
  if (!topicId) {
    return
  }

  const metadata = patchResearchClawSessionMetadata(topicId, {
    boundProjectId: project.id,
    boundProjectName: project.name?.trim() || undefined,
    boundScope: 'project',
    boundWorkingDirectory: project.dataPath || undefined,
    lastMessageContext: {
      label: project.name?.trim() || undefined,
      projectId: project.id,
      projectName: project.name?.trim() || undefined,
      route: route || undefined,
      scope: 'project',
      sentAt: new Date().toISOString(),
      workingDirectory: project.dataPath || undefined
    }
  })
  logger.info('Bound ResearchClaw session to project from domain MCP', {
    module,
    projectId: project.id,
    route,
    sessionId: topicId
  })
  store.dispatch(setResearchClawContextScope('currentStay'))
  store.dispatch(
    setResearchClawTaskState({
      activeModule: module,
      boundProjectName: project.name?.trim() || null,
      currentProjectId: project.id,
      currentRoute: route || null,
      currentStayRoute: route || null,
      ...(module === 'idea' ? { phase: 'building_idea_map' as const } : {})
    })
  )
  await EventEmitter.emit(EVENT_NAMES.RESEARCH_CLAW_SESSION_METADATA_CHANGED, {
    metadata,
    module,
    projectId: project.id,
    projectName: project.name,
    route,
    sessionId: topicId
  })
}

async function executeProjectManagementTool(
  toolName: string,
  args: Record<string, unknown>,
  context: EasyIdeaDomainExecutionContext = {}
) {
  switch (toolName) {
    case 'project_list': {
      const projects = await ProjectService.list()
      const statusDefinitions = await ProjectWorkbenchService.getStatusDefinitions()
      return {
        currentProjectId: getCurrentProjectIdHint({ projectIdHint: context.projectIdHint }) || null,
        projects: projects
          .sort((left, right) => new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime())
          .map((project) => ({
            id: project.id,
            name: project.name,
            description: project.description,
            major: project.major || '',
            researchDirection: project.researchDirection || '',
            researchContext: buildProjectResearchContext(project),
            status: (() => {
              const status = resolveProjectStatus(project, statusDefinitions)
              return status
                ? getProjectStatusLabel(status, (key, fallback) => i18n.t(key, { defaultValue: fallback }))
                : null
            })(),
            progress: typeof project.progress === 'number' ? project.progress : null,
            pendingTodoCount: getPendingProjectTodos(project).length,
            updatedAt: project.updatedAt
          }))
      }
    }
    case 'project_create': {
      const projectName = typeof args.projectName === 'string' ? args.projectName.trim() : ''
      if (!projectName) {
        throw new Error('projectName is required')
      }

      const description = typeof args.description === 'string' ? args.description.trim() : ''
      const major = typeof args.major === 'string' ? args.major.trim() : ''
      const researchDirection = typeof args.researchDirection === 'string' ? args.researchDirection.trim() : ''
      const language = typeof args.language === 'string' ? args.language.trim() : ''
      const template = typeof args.template === 'string' ? args.template.trim() : ''
      const forceDuplicate = Boolean(args.forceDuplicate)
      const openAfterCreate = args.openAfterCreate === undefined ? true : Boolean(args.openAfterCreate)
      const targetModule = normalizeProjectModule(args.module)
      // 就地登记：AI 已把某个现有文件夹整理成规范结构，直接把该文件夹作为项目根目录登记，
      // 不再在 research-projects 下新建空项目（否则会打开一个空壳项目）。
      const existingProjectPath =
        typeof args.existingProjectPath === 'string' && args.existingProjectPath.trim()
          ? args.existingProjectPath.trim()
          : ''
      const deferInitialArchive = existingProjectPath
        ? args.deferInitialArchive === undefined
          ? true
          : Boolean(args.deferInitialArchive)
        : Boolean(args.deferInitialArchive)

      const basePath = await ensureResearchProjectBasePath()
      const existingProjects = await ProjectService.list()
      const normalized = projectName.toLowerCase()

      // 若已有项目指向同一个文件夹（重复整理同一目录），直接复用并打开，避免重复登记
      if (existingProjectPath) {
        const normalizedTargetPath = normalizeFsPathForCompare(existingProjectPath)
        const sameFolderProject = existingProjects.find(
          (project) => normalizeFsPathForCompare(project.dataPath || '') === normalizedTargetPath
        )
        if (sameFolderProject && !forceDuplicate) {
          const route = buildProjectModuleRoute(sameFolderProject.id, targetModule)
          if (openAfterCreate) {
            await navigateToProjectRoute(route)
          }
          await bindResearchClawSessionToProject(sameFolderProject, targetModule, route, context)
          return {
            success: true,
            reusedExisting: true,
            adoptedExistingFolder: true,
            projectId: sameFolderProject.id,
            projectName: sameFolderProject.name,
            dataPath: sameFolderProject.dataPath,
            route: openAfterCreate ? route : null,
            module: targetModule
          }
        }
      }

      // 就地登记同名项目时不复用（那是不同文件夹的项目），仍新建一条指向该文件夹的记录
      const exactMatch = existingProjectPath
        ? undefined
        : existingProjects.find((project) => project.name?.trim().toLowerCase() === normalized)

      if (exactMatch && !forceDuplicate) {
        const route = buildProjectModuleRoute(exactMatch.id, targetModule)
        if (openAfterCreate) {
          await navigateToProjectRoute(route)
        }
        await bindResearchClawSessionToProject(exactMatch, targetModule, route, context)
        return {
          success: true,
          reusedExisting: true,
          projectId: exactMatch.id,
          projectName: exactMatch.name,
          route: openAfterCreate ? route : null,
          module: targetModule
        }
      }

      let nextName = projectName
      if (exactMatch && forceDuplicate) {
        let suffix = 2
        while (existingProjects.some((project) => project.name?.trim().toLowerCase() === `${normalized}-${suffix}`)) {
          suffix += 1
        }
        nextName = `${projectName}-${suffix}`
      }

      const project = await ProjectService.create({
        name: nextName,
        description:
          description ||
          buildLegacyProjectDescriptionFromResearch({ name: nextName, major, researchDirection }) ||
          'Created by EasyIdea Domain MCP',
        major,
        researchDirection,
        // 就地登记：直接采用已整理好的现有文件夹作为项目根；否则在 research-projects 下新建
        dataPath: existingProjectPath || basePath,
        adoptExisting: Boolean(existingProjectPath),
        deferInitialArchive,
        template: template || 'custom',
        language: language || 'zh',
        targetJournal: ''
      })

      const route = buildProjectModuleRoute(project.id, targetModule)
      if (openAfterCreate) {
        await navigateToProjectRoute(route)
      }
      await bindResearchClawSessionToProject(project, targetModule, route, context)

      return {
        success: true,
        reusedExisting: false,
        adoptedExistingFolder: Boolean(existingProjectPath),
        projectId: project.id,
        projectName: project.name,
        dataPath: project.dataPath,
        deferredInitialArchive: deferInitialArchive,
        route: openAfterCreate ? route : null,
        module: targetModule
      }
    }
    case 'project_open': {
      const project = await resolveProjectForManagementTool(
        typeof args.projectId === 'string' ? args.projectId : undefined,
        typeof args.projectName === 'string' ? args.projectName : undefined,
        context.projectIdHint
      )
      const targetModule = normalizeProjectModule(args.module)
      const route = buildProjectModuleRoute(project.id, targetModule)
      await navigateToProjectRoute(route)
      await bindResearchClawSessionToProject(project, targetModule, route, context)
      return {
        success: true,
        projectId: project.id,
        projectName: project.name,
        module: targetModule,
        route
      }
    }
    case 'browser_open_research': {
      const query = typeof args.query === 'string' ? args.query.trim() : ''
      const url = typeof args.url === 'string' ? args.url.trim() : ''
      const finalUrl = url || `https://scholar.google.com/scholar?q=${encodeURIComponent(query || 'research ideas')}`
      await window.api.openWebsite(finalUrl)
      return {
        success: true,
        url: finalUrl
      }
    }
    default:
      // 课题工作台：未显式指定项目时，优先用当前会话绑定的项目（模块助手），其次当前页面的项目
      return executeProjectWorkbenchTool(toolName, args, (projectId, projectName) =>
        resolveProjectForManagementTool(
          projectId || (projectName ? undefined : resolveRealProjectIdHint(context.projectIdHint)),
          projectName,
          context.projectIdHint
        )
      )
  }
}

function resolveRealProjectIdHint(projectIdHint?: string): string | undefined {
  const trimmed = String(projectIdHint || '').trim()
  return trimmed && !isNoProjectContext(trimmed) ? trimmed : undefined
}

async function executeEasyIdeaDomainTool(
  toolName: string,
  toolArgs: Record<string, unknown>,
  context: EasyIdeaDomainExecutionContext = {}
) {
  const managementResult = await executeProjectManagementTool(toolName, toolArgs, context)
  if (managementResult !== null) {
    return managementResult
  }

  assertDomainToolAllowedInModuleChat(toolName, context)

  const normalizedToolArgs = normalizeEasyIdeaDomainToolArgs(toolName, toolArgs)
  const finalToolArgs: Record<string, unknown> = (await getDocxCommentPreviewIntentForTool(toolName, context))
    ? { ...normalizedToolArgs, [DOCX_COMMENT_PREVIEW_INTENT_ARG]: true }
    : normalizedToolArgs

  const projectId =
    context.projectIdHint?.trim() ||
    getCurrentProjectIdHint({ projectIdHint: context.projectIdHint }) ||
    EASYIDEA_NO_PROJECT_ID
  const projectAgnostic = canExecuteEasyIdeaDomainToolWithoutProject(toolName, finalToolArgs)
  const hasRealProjectId = Boolean(projectId) && projectId !== EASYIDEA_NO_PROJECT_ID
  if (!hasRealProjectId && !projectAgnostic) {
    throw new Error('Missing projectId for EasyIdea domain tool execution')
  }

  let projectDataPath = ''
  let resolvedProjectId = projectId || EASYIDEA_NO_PROJECT_ID
  if (hasRealProjectId) {
    const project = await db.projects.get(projectId)
    if (!project?.dataPath) {
      throw new Error(`Project not found or missing dataPath: ${projectId}`)
    }
    projectDataPath = project.dataPath
    resolvedProjectId = projectId
  }

  const startedAt = Date.now()
  logger.info('Executing EasyIdea domain tool in renderer', {
    requestId: null,
    toolName,
    projectId: resolvedProjectId,
    projectAgnostic,
    mapId: typeof normalizedToolArgs.mapId === 'string' ? normalizedToolArgs.mapId : undefined,
    nodeId: typeof normalizedToolArgs.nodeId === 'string' ? normalizedToolArgs.nodeId : undefined,
    parentId: typeof normalizedToolArgs.parentId === 'string' ? normalizedToolArgs.parentId : undefined,
    label: typeof normalizedToolArgs.label === 'string' ? normalizedToolArgs.label : undefined
  })

  const result = await executeCrossTool(toolName, finalToolArgs as Record<string, any>, {
    projectId: resolvedProjectId,
    projectDataPath,
    conversationSessionId: context.sessionId
  })
  logger.info('Executed EasyIdea domain tool in renderer', {
    requestId: null,
    toolName,
    projectId: resolvedProjectId,
    durationMs: Date.now() - startedAt
  })

  try {
    return JSON.parse(result)
  } catch {
    return result
  }
}

class EasyIdeaDomainMcpRendererService {
  private initialized = false

  initialize() {
    if (this.initialized || !window.electron?.ipcRenderer) {
      return
    }

    this.initialized = true
    window.electron.ipcRenderer.on(
      IpcChannel.EasyIdeaDomainMcp_Execute,
      (_event, payload: EasyIdeaDomainMcpExecutionRequest) => {
        void this.handle(payload)
      }
    )
  }

  private async handle(payload: EasyIdeaDomainMcpExecutionRequest) {
    try {
      if (payload.kind === 'list_tools') {
        const targetModule = normalizeModuleType(payload.moduleKey)
        const hasScopedEasyIdeaContext =
          payload.surface === 'research-claw' ||
          Boolean(targetModule) ||
          (Boolean(payload.projectId?.trim()) && !isNoProjectContext(payload.projectId))
        if (!hasScopedEasyIdeaContext) {
          this.respond({
            requestId: payload.requestId,
            success: true,
            payload: [ASSISTANT_SELECTION_RESULT_TOOL, SESSION_RENAME_TOOL, GET_CURRENT_STAY_TOOL]
          })
          return
        }

        // 没有具体模块（现在的常态：模块不再随 MCP 请求头传来）时列出全部领域工具，由每轮 prompt 按模块隐藏
        const tools = getCrossToolDefinitions({
          includeAllWriteTools: !targetModule,
          includeTerminal: !targetModule || targetModule === 'coding',
          targetModule
        })
        this.respond({
          requestId: payload.requestId,
          success: true,
          payload: [
            ASSISTANT_SELECTION_RESULT_TOOL,
            SESSION_RENAME_TOOL,
            GET_CURRENT_STAY_TOOL,
            ...EASYIDEA_DOMAIN_PROJECT_MANAGEMENT_TOOLS,
            ...listEasyIdeaGlobalRegistryToolDefinitions(),
            ...tools.map((tool) => ({
              name: tool.name,
              description: tool.description,
              parameters: tool.parameters
            }))
          ]
        })
        return
      }

      if (payload.kind === 'invoke_tool') {
        const toolName = payload.toolName || ''
        const normalizedToolName = normalizeDomainToolName(toolName)
        const toolArgs = (payload.toolArgs as Record<string, unknown>) || {}
        const executionContext: EasyIdeaDomainExecutionContext = {
          moduleKey: payload.moduleKey,
          projectIdHint: payload.projectId,
          sessionId: payload.sessionId,
          surface: payload.surface,
          surfaceSessionKey: payload.surfaceSessionKey,
          workingDirectory: payload.workingDirectory
        }
        // 通用转调按"内层目标工具"过门禁：AI 直接工具列表缺 session_rename 时，
        // 仍可通过 mcp_call_tool(session_rename) 完成命名，否则会形成"要求先改名、
        // 但改名的所有路径都被改名门禁拦截"的死锁（内层实质工具照常受门禁约束）。
        const gateToolName =
          normalizedToolName === 'mcp_call_tool'
            ? normalizeDomainToolName(String(toolArgs.toolId || '')) || normalizedToolName
            : normalizedToolName
        // 每次调用都有时限：到点给模型回一条说清原因的错误，而不是无限挂起
        const result = await runDomainToolWithGuard({
          toolName: normalizedToolName,
          toolArgs,
          run: async () => {
            await ensureSessionRenameBeforeSubstantiveTool(gateToolName, executionContext)

            if (normalizedToolName === ASSISTANT_SELECTION_RESULT_TOOL.name) {
              return await executeAssistantSelectionResultTool(toolArgs)
            }

            if (normalizedToolName === SESSION_RENAME_TOOL.name) {
              return await executeSessionRenameTool(toolArgs, executionContext)
            }

            if (normalizedToolName === GET_CURRENT_STAY_TOOL.name) {
              return executeGetCurrentStayTool()
            }

            if (isEasyIdeaGlobalRegistryToolName(normalizedToolName)) {
              return await this.executeGlobalRegistryTool(normalizedToolName, toolArgs, executionContext)
            }

            return await executeEasyIdeaDomainTool(normalizedToolName, toolArgs, executionContext)
          }
        })
        this.respond({
          requestId: payload.requestId,
          success: true,
          payload: result
        })
      }
    } catch (error) {
      logger.error('Failed to execute EasyIdea domain MCP renderer request', error as Error, payload)
      this.respond({
        requestId: payload.requestId,
        success: false,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  private async executeGlobalRegistryTool(
    toolName: string,
    toolArgs: Record<string, unknown>,
    context: EasyIdeaDomainExecutionContext = {}
  ) {
    const mode =
      String(toolArgs.mode || '')
        .trim()
        .toLowerCase() === 'skills'
        ? 'skills'
        : 'mcp'

    switch (toolName) {
      case 'mcp_list_groups':
        return easyIdeaGlobalMcpRegistryService.listGroups(mode, context.projectIdHint)
      case 'mcp_list_tools':
        return easyIdeaGlobalMcpRegistryService.listTools(
          Array.isArray(toolArgs.groupIds)
            ? toolArgs.groupIds.map((groupId) => String(groupId || '').trim()).filter(Boolean)
            : [],
          mode,
          context.projectIdHint
        )
      case 'mcp_get_tool_details':
        return easyIdeaGlobalMcpRegistryService.getToolDetails(
          Array.isArray(toolArgs.toolIds)
            ? toolArgs.toolIds.map((toolId) => String(toolId || '').trim()).filter(Boolean)
            : [],
          mode,
          context.projectIdHint
        )
      case 'mcp_call_tool': {
        const toolId = String(toolArgs.toolId || '').trim()
        const args =
          toolArgs.arguments && typeof toolArgs.arguments === 'object' && !Array.isArray(toolArgs.arguments)
            ? (toolArgs.arguments as Record<string, unknown>)
            : {}
        return easyIdeaGlobalMcpRegistryService.callTool({
          args,
          callBuiltinTool: (server, name, builtinArgs) =>
            window.api.mcp.callTool({
              server,
              name,
              args: builtinArgs
            }),
          callDomainTool: (name, domainArgs) => {
            // 转调路径同样支持特殊工具（通用域执行器不认识它们）
            const normalizedInner = normalizeDomainToolName(name)
            if (normalizedInner === SESSION_RENAME_TOOL.name) {
              return executeSessionRenameTool(domainArgs, context)
            }
            if (normalizedInner === GET_CURRENT_STAY_TOOL.name) {
              return Promise.resolve(executeGetCurrentStayTool())
            }
            return executeEasyIdeaDomainTool(name, domainArgs, context)
          },
          mode,
          toolId
        })
      }
      default:
        throw new Error(`Unknown EasyIdea global registry tool: ${toolName}`)
    }
  }

  private respond(payload: EasyIdeaDomainMcpExecutionResult) {
    window.electron.ipcRenderer.send(IpcChannel.EasyIdeaDomainMcp_Result, payload)
  }
}

export const easyIdeaDomainMcpRendererService = new EasyIdeaDomainMcpRendererService()
