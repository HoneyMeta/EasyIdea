import { loggerService } from '@logger'
import { getDefaultTopic } from '@renderer/services/AssistantService'
import { openCodeConversationBridge } from '@renderer/services/OpenCodeConversationBridge'
import { openCodeSurfaceSessionService } from '@renderer/services/OpenCodeSurfaceSessionService'
import { ProjectService } from '@renderer/services/ProjectService'
import { resolveResearchClawAssistantMcpConfig } from '@renderer/services/ResearchClawCapabilityService'
import {
  deleteResearchClawSessionMetadata,
  getResearchClawSessionMetadata,
  patchResearchClawSessionMetadata,
  type ResearchClawSessionMetadata,
  type ResearchClawSessionMetadataDefaults
} from '@renderer/services/ResearchClawSessionMetadataService'
import store from '@renderer/store'
import { resolveEffectiveMCPServers } from '@renderer/store/mcp'
import type { Assistant, Topic } from '@renderer/types'
import { getResearchClawWelcomeMessage } from '@renderer/windows/mini/home/researchClawLabels'
import type { ResearchClawChannelKey } from '@shared/researchClaw'

const logger = loggerService.withContext('ResearchClawSharedSession')

const ACTIVE_TOPIC_STORAGE_KEY = 'researchClaw.activeTopicId'
const DEFAULT_TOPIC_NAME = '新会话'
const REMOTE_CONVERSATION_BINDINGS_STORAGE_KEY = 'researchClaw.remoteConversationBindings'

export const RESEARCH_CLAW_ASSISTANT_ID = 'researchclaw-shared'
export const RESEARCH_CLAW_TOPIC_PREFIX = 'researchclaw-topic-'
export const RESEARCH_CLAW_TOPIC_ID = `${RESEARCH_CLAW_TOPIC_PREFIX}default`

const RESEARCH_CLAW_OPEN_CODE_MODEL_ID = 'easyidea:easyidea-expert-agent'
const RESEARCH_CLAW_SURFACE_SCOPE = {
  projectId: RESEARCH_CLAW_ASSISTANT_ID,
  scopeKey: 'default'
}

const buildResearchClawSessionTitlePrefix = () =>
  openCodeSurfaceSessionService.buildSessionTitle('researchclaw', RESEARCH_CLAW_SURFACE_SCOPE)

const extractResearchClawSessionName = (title?: string | null) => {
  const normalizedTitle = typeof title === 'string' ? title.trim() : ''
  if (!normalizedTitle) {
    return DEFAULT_TOPIC_NAME
  }

  const prefix = buildResearchClawSessionTitlePrefix()
  if (normalizedTitle.startsWith(`${prefix} · `)) {
    const nextTitle = normalizedTitle.slice(prefix.length + 3).trim()
    return nextTitle || DEFAULT_TOPIC_NAME
  }

  return normalizedTitle
}

const buildResearchClawSessionTitle = (name: string) => {
  return [buildResearchClawSessionTitlePrefix(), name.trim() || DEFAULT_TOPIC_NAME].join(' · ')
}

export type ResearchClawTopicSummary = Topic & {
  researchClawMetadata: ResearchClawSessionMetadata
  sessionDirectory?: string
  sessionProjectID?: string
  sessionWorkspaceID?: string
}

const toResearchClawTopicFromSession = (
  input: {
    directory?: string
    id: string
    projectID?: string
    title?: string
    updatedAt?: number
    workspaceID?: string
  },
  assistantId: string,
  prompt: string,
  metadataDefaults: ResearchClawSessionMetadataDefaults = {}
): ResearchClawTopicSummary => {
  const isoTime =
    typeof input.updatedAt === 'number' && Number.isFinite(input.updatedAt)
      ? new Date(input.updatedAt).toISOString()
      : now()
  const topic = normalizeResearchClawTopic(
    {
      id: input.id,
      name: extractResearchClawSessionName(input.title),
      prompt,
      messages: [],
      createdAt: isoTime,
      updatedAt: isoTime
    },
    input.id,
    assistantId,
    prompt
  )
  return {
    ...topic,
    researchClawMetadata: getResearchClawSessionMetadata(input.id, metadataDefaults),
    sessionDirectory: input.directory,
    sessionProjectID: input.projectID,
    sessionWorkspaceID: input.workspaceID
  }
}

const parseResearchClawSessionRecord = (
  session: Record<string, unknown>,
  assistantId: string,
  prompt: string,
  metadataDefaults: ResearchClawSessionMetadataDefaults = {}
): ResearchClawTopicSummary => {
  const updatedAt =
    typeof (session.time as Record<string, unknown> | undefined)?.updated === 'number'
      ? Number((session.time as Record<string, unknown>).updated)
      : Date.now()
  return toResearchClawTopicFromSession(
    {
      directory: typeof session.directory === 'string' ? session.directory : undefined,
      id: typeof session.id === 'string' ? session.id : RESEARCH_CLAW_TOPIC_ID,
      projectID: typeof session.projectID === 'string' ? session.projectID : undefined,
      title: typeof session.title === 'string' ? session.title : DEFAULT_TOPIC_NAME,
      updatedAt,
      workspaceID: typeof session.workspaceID === 'string' ? session.workspaceID : undefined
    },
    assistantId,
    prompt,
    metadataDefaults
  )
}

export const RESEARCH_CLAW_SYSTEM_PROMPT = `你是 EasyIdea 内置的科研Claw，对外就叫“科研Claw”。
你的职责是作为全局科研助手推进科研工作，并优先使用真实工具完成操作。

对话要求：
- 默认跟随 EasyIdea 用户语言；如果当前会话没有提供用户语言，则使用中文，语气专业、自然、直接。
- 默认先短告知、再执行：对会调用工具、读写项目数据或包含多个步骤的任务，先用 1 到 2 句说明接下来要做什么，再开始执行。
- 阶段性汇报：每完成一个关键阶段或一批重要工具调用后，简短说明已完成内容、当前发现和下一步；不要长时间闷头执行。
- 优先结合当前项目上下文、历史对话、已绑定 skills 与工具说明，不要靠系统提示词硬编码模块业务规则。
- 科研Claw是全局助手；只有当前页面或本轮显式参数明确提供项目时，才使用该项目上下文。
- 需要读写 EasyIdea 真实数据时必须调用对应工具，不要只描述你会怎么做。
- 不要把状态播报、计划说明或路径字符串写进项目文件。
- 对于用户已经明确指定对象和目标的任务，简短说明下一步后直接执行；只有在缺少关键标识、无法安全执行、成本明显较高或存在多个高风险目标时才允许提问。
- 如果需要提问，最多只问 1 个最关键的问题，并优先利用当前上下文和工具自行消除歧义。`

const RESEARCH_CLAW_LOCAL_SYSTEM_TASK_PROMPT = `本机系统级任务规则：
- 用户需求可能是系统级或桌面级任务，不一定局限于当前 OpenCode cwd、当前工作目录或当前 EasyIdea 项目。用户明确提到本机磁盘、盘符、绝对路径、桌面应用、系统文件、WPS/Office、浏览器或文件管理器时，按用户指定的系统范围处理。
- 不要因为默认 cwd 范围内的 Glob/Grep/Read 没有结果，就断言文件不存在；必须用用户指定的盘符、目录、绝对路径或系统搜索方式重新确认。
- 仍然避免无边界扫描；但用户已经明确指定盘符、目录、文件名或扩展名时，该范围就是本轮任务边界。
- Windows 任务：只在 Windows 语境下使用 PowerShell/pwsh、盘符和 Windows 下的 WPS/Office 路径习惯。搜索、读取或打开中文路径前优先设置 [Console]::OutputEncoding = [System.Text.Encoding]::UTF8；必要时同步 $OutputEncoding = [System.Text.Encoding]::UTF8。处理中文、空格或特殊字符路径时优先用 -LiteralPath；输出路径时优先用 UTF-8 文本或 JSON。如果出现乱码，不要直接判定失败，换用 UTF-8/JSON/-LiteralPath 方式重试。
- macOS 任务：按 macOS/POSIX 习惯单独处理，不要套用 Windows 盘符、PowerShell 或 Windows 下的 WPS/Office 安装路径规则。用户指定应用时优先考虑 open/open -a；用户指定目录或文件名时使用明确 POSIX 路径和适合 macOS 的搜索方式，并保持 UTF-8 输出。`

const RESEARCH_CLAW_TOOL_PROMPT = `Tool usage rules:
  - When the user clearly asks you to create, read, modify, or navigate inside EasyIdea, call the matching EasyIdea MCP/domain tool instead of only describing the action.
- When the user provides a concrete xelatex path for EasyIdea, call latex_installer_configure_xelatex immediately instead of asking the user to fill the Settings page manually.
- Keep replies conversational and brief; do not claim an operation succeeded before the tool result returns.
- Use project context only when the current EasyIdea page or the current turn explicitly identifies a project.
- For concrete module work, rely on the target module's built-in skills, the shared runtime guide, and the real tool descriptions for detailed workflow decisions.
- For tool-using or multi-step work, briefly tell the user the next step before the first tool call, then continue.
- Execute the clearly requested single tool after the short next-step note; ask only when the target project or next module is genuinely unclear.
- For clear module tasks, prefer reading the relevant EasyIdea domain state first and then act immediately instead of asking for confirmation.
- After a meaningful batch of tool calls, briefly report progress and the next step.
- Never write status narration, planning notes, or raw path strings into project files.`

const now = () => new Date().toISOString()

interface ResearchClawRemoteConversationBinding {
  channel: ResearchClawChannelKey
  conversationId: string
  logicalSessionKey: string
  logicalSessionName?: string
  topicId: string
  senderName?: string
  topicName: string
  updatedAt: string
}

type ResearchClawRemoteConversationBindingRecord = Record<string, ResearchClawRemoteConversationBinding>

const DEFAULT_REMOTE_LOGICAL_SESSION_KEY = 'session-1'

const buildResearchClawRemoteBindingKey = (
  channel: ResearchClawChannelKey,
  conversationId: string,
  logicalSessionKey: string = DEFAULT_REMOTE_LOGICAL_SESSION_KEY
) => {
  return `${channel}:${conversationId}:${logicalSessionKey}`
}

const buildLegacyResearchClawRemoteBindingKey = (channel: ResearchClawChannelKey, conversationId: string) => {
  return `${channel}:${conversationId}`
}

const readResearchClawRemoteConversationBindings = (): ResearchClawRemoteConversationBindingRecord => {
  try {
    const raw = window.localStorage.getItem(REMOTE_CONVERSATION_BINDINGS_STORAGE_KEY)
    if (!raw) {
      return {}
    }

    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch (error) {
    logger.warn('Failed to read ResearchClaw remote conversation bindings', error as Error)
    return {}
  }
}

const writeResearchClawRemoteConversationBindings = (bindings: ResearchClawRemoteConversationBindingRecord) => {
  try {
    window.localStorage.setItem(REMOTE_CONVERSATION_BINDINGS_STORAGE_KEY, JSON.stringify(bindings))
  } catch (error) {
    logger.warn('Failed to persist ResearchClaw remote conversation bindings', error as Error)
  }
}

const clearResearchClawRemoteConversationBindings = () => {
  try {
    window.localStorage.removeItem(REMOTE_CONVERSATION_BINDINGS_STORAGE_KEY)
  } catch (error) {
    logger.warn('Failed to clear ResearchClaw remote conversation bindings', error as Error)
  }
}

const forgetResearchClawRemoteConversationTopicByTopicId = (topicId: string) => {
  const bindings = readResearchClawRemoteConversationBindings()
  let changed = false

  for (const [key, binding] of Object.entries(bindings)) {
    if (binding.topicId === topicId) {
      delete bindings[key]
      changed = true
    }
  }

  if (changed) {
    writeResearchClawRemoteConversationBindings(bindings)
  }
}

export function buildResearchClawRemoteTopicName(
  channel: ResearchClawChannelKey,
  senderName?: string,
  conversationId?: string,
  logicalSessionName?: string
) {
  const channelLabel = channel === 'dingtalk' ? '钉钉' : '飞书'
  const normalizedSender = senderName?.trim()
  const fallbackSuffix = conversationId?.trim() ? conversationId.trim().slice(-6) : ''
  const identity = normalizedSender || (fallbackSuffix ? `会话${fallbackSuffix}` : '会话')
  const normalizedLogicalSessionName = logicalSessionName?.trim()
  return normalizedLogicalSessionName
    ? `远控·${channelLabel}·${identity}·${normalizedLogicalSessionName}`
    : `远控·${channelLabel}·${identity}`
}

export function isResearchClawRemoteTopicName(name?: string | null) {
  return typeof name === 'string' && name.startsWith('远控·')
}

export async function resolveResearchClawRemoteConversationTopic(
  channel: ResearchClawChannelKey,
  conversationId: string,
  assistantId: string,
  modelId: string = RESEARCH_CLAW_OPEN_CODE_MODEL_ID,
  prompt: string,
  senderName?: string,
  logicalSessionKey: string = DEFAULT_REMOTE_LOGICAL_SESSION_KEY,
  logicalSessionName?: string,
  workingDirectory?: string
): Promise<ResearchClawTopicSummary> {
  const bindings = readResearchClawRemoteConversationBindings()
  const bindingKey = buildResearchClawRemoteBindingKey(channel, conversationId, logicalSessionKey)
  const legacyBindingKey = buildLegacyResearchClawRemoteBindingKey(channel, conversationId)
  const existingBinding =
    bindings[bindingKey] ||
    (logicalSessionKey === DEFAULT_REMOTE_LOGICAL_SESSION_KEY ? bindings[legacyBindingKey] : undefined)
  const fallbackName =
    existingBinding?.topicName ||
    buildResearchClawRemoteTopicName(
      channel,
      senderName || existingBinding?.senderName,
      conversationId,
      logicalSessionName || existingBinding?.logicalSessionName
    )

  if (existingBinding?.topicId) {
    try {
      await openCodeConversationBridge.updateSession({
        sessionId: existingBinding.topicId,
        title: buildResearchClawSessionTitle(fallbackName),
        workingDirectory
      })
      const session = await openCodeConversationBridge.getSession({
        sessionId: existingBinding.topicId,
        workingDirectory
      })
      const topic = parseResearchClawSessionRecord(session, assistantId, prompt)
      bindings[bindingKey] = {
        ...existingBinding,
        channel,
        conversationId,
        logicalSessionKey,
        logicalSessionName: logicalSessionName || existingBinding.logicalSessionName,
        senderName: senderName || existingBinding.senderName,
        topicName: topic.name,
        updatedAt: topic.updatedAt
      }
      if (bindingKey != legacyBindingKey) {
        delete bindings[legacyBindingKey]
      }
      writeResearchClawRemoteConversationBindings(bindings)
      return topic
    } catch (error) {
      logger.warn('Failed to resolve bound ResearchClaw OpenCode session', error as Error)
    }
  }

  const topicName = buildResearchClawRemoteTopicName(channel, senderName, conversationId, logicalSessionName)
  const topic = await createResearchClawTopic(assistantId, modelId, prompt, topicName, workingDirectory)
  bindings[bindingKey] = {
    channel,
    conversationId,
    logicalSessionKey,
    logicalSessionName,
    topicId: topic.id,
    senderName,
    topicName,
    updatedAt: topic.updatedAt
  }
  if (bindingKey != legacyBindingKey) {
    delete bindings[legacyBindingKey]
  }
  writeResearchClawRemoteConversationBindings(bindings)
  return topic
}

export const buildResearchClawTopicPrompt = (assistantContext: string, runtimeContext?: string) => {
  return [
    RESEARCH_CLAW_SYSTEM_PROMPT,
    RESEARCH_CLAW_LOCAL_SYSTEM_TASK_PROMPT,
    RESEARCH_CLAW_TOOL_PROMPT,
    assistantContext || '',
    runtimeContext || ''
  ]
    .filter(Boolean)
    .join('\n\n')
}

const normalizeResearchClawTopic = (
  topic: Partial<Topic> | undefined | null,
  fallbackId: string,
  assistantId: string,
  prompt: string
): Topic => {
  const baseTopic = getDefaultTopic(assistantId)

  return {
    ...baseTopic,
    ...topic,
    id: topic?.id || fallbackId,
    assistantId,
    name: topic?.name?.trim() || DEFAULT_TOPIC_NAME,
    prompt: typeof topic?.prompt === 'string' ? topic.prompt : prompt,
    messages: Array.isArray(topic?.messages) ? topic.messages : [],
    createdAt: topic?.createdAt || baseTopic.createdAt,
    updatedAt: topic?.updatedAt || topic?.createdAt || baseTopic.updatedAt
  }
}

export function getResearchClawActiveTopicId() {
  try {
    return window.localStorage.getItem(ACTIVE_TOPIC_STORAGE_KEY)
  } catch (error) {
    logger.warn('Failed to read ResearchClaw active topic id', error as Error)
    return null
  }
}

export function setResearchClawActiveTopicId(topicId: string) {
  try {
    window.localStorage.setItem(ACTIVE_TOPIC_STORAGE_KEY, topicId)
  } catch (error) {
    logger.warn('Failed to persist ResearchClaw active topic id', error as Error)
  }
}

export function clearResearchClawActiveTopicId() {
  try {
    window.localStorage.removeItem(ACTIVE_TOPIC_STORAGE_KEY)
  } catch (error) {
    logger.warn('Failed to clear ResearchClaw active topic id', error as Error)
  }
}

export function getResearchClawTopic(
  topicId: string = RESEARCH_CLAW_TOPIC_ID,
  assistantId: string = RESEARCH_CLAW_ASSISTANT_ID,
  prompt: string = ''
): Topic {
  return normalizeResearchClawTopic(
    {
      id: topicId,
      name: DEFAULT_TOPIC_NAME,
      prompt,
      messages: []
    },
    topicId,
    assistantId,
    prompt
  )
}

export function deriveResearchClawTopicName(content: string) {
  const trimmed = content.replace(/\s+/g, ' ').trim()
  if (!trimmed) {
    return DEFAULT_TOPIC_NAME
  }

  return trimmed.length > 26 ? `${trimmed.slice(0, 26)}…` : trimmed
}

export async function listResearchClawTopics(
  prompt: string = '',
  workingDirectory?: string,
  metadataDefaults: ResearchClawSessionMetadataDefaults = {}
): Promise<ResearchClawTopicSummary[]> {
  const sessions = await openCodeSurfaceSessionService.listSessions('researchclaw', {
    includeAllDirectories: true,
    ...RESEARCH_CLAW_SURFACE_SCOPE,
    workingDirectory
  })
  return sessions.map((session) =>
    toResearchClawTopicFromSession(
      {
        directory: session.directory,
        id: session.id,
        projectID: session.projectID,
        title: session.title,
        updatedAt: session.updatedAt,
        workspaceID: session.workspaceID
      },
      RESEARCH_CLAW_ASSISTANT_ID,
      prompt,
      metadataDefaults
    )
  )
}

/** 列出已归档的科研Claw话题（含归档时间），供"已归档会话"管理界面使用 */
export async function listArchivedResearchClawTopics(
  prompt: string = '',
  workingDirectory?: string
): Promise<Array<ResearchClawTopicSummary & { archivedAt?: number }>> {
  const sessions = await openCodeSurfaceSessionService.listSessions('researchclaw', {
    archived: true,
    includeAllDirectories: true,
    ...RESEARCH_CLAW_SURFACE_SCOPE,
    workingDirectory
  })
  return sessions.map((session) => ({
    ...toResearchClawTopicFromSession(
      {
        directory: session.directory,
        id: session.id,
        projectID: session.projectID,
        title: session.title,
        updatedAt: session.updatedAt,
        workspaceID: session.workspaceID
      },
      RESEARCH_CLAW_ASSISTANT_ID,
      prompt,
      {}
    ),
    archivedAt: session.archivedAt
  }))
}

/** 归档/取消归档话题（OpenCode 原生 time_archived；本地消息与元数据保留，可随时还原） */
export async function setResearchClawTopicArchived(topicId: string, archived: boolean, workingDirectory?: string) {
  await openCodeConversationBridge.setSessionArchived({ archived, sessionId: topicId, workingDirectory })
  if (archived && getResearchClawActiveTopicId() === topicId) {
    clearResearchClawActiveTopicId()
  }
}

export async function createResearchClawTopic(
  assistantId: string,
  modelId: string = RESEARCH_CLAW_OPEN_CODE_MODEL_ID,
  prompt: string,
  name: string = DEFAULT_TOPIC_NAME,
  workingDirectory?: string,
  metadataDefaults: ResearchClawSessionMetadataDefaults = {},
  options: { setActive?: boolean } = {}
): Promise<ResearchClawTopicSummary> {
  const ensured = await openCodeConversationBridge.ensureSession({
    modelId,
    sessionTitle: buildResearchClawSessionTitle(name),
    workingDirectory
  })
  const persistedMetadata = patchResearchClawSessionMetadata(ensured.sessionId, {
    ...metadataDefaults,
    boundWorkingDirectory: metadataDefaults.boundWorkingDirectory ?? workingDirectory
  })
  const session = await openCodeConversationBridge
    .getSession({ sessionId: ensured.sessionId, workingDirectory })
    .catch(() => ({ id: ensured.sessionId, title: buildResearchClawSessionTitle(name) }))
  const topic = {
    ...parseResearchClawSessionRecord(session, assistantId, prompt, {
      boundWorkingDirectory: workingDirectory,
      ...metadataDefaults
    }),
    researchClawMetadata: persistedMetadata
  }
  if (options.setActive !== false) {
    setResearchClawActiveTopicId(topic.id)
  }
  return topic
}

export async function ensureResearchClawTopic(
  assistantId: string,
  modelId: string = RESEARCH_CLAW_OPEN_CODE_MODEL_ID,
  prompt: string,
  preferredTopicId?: string,
  workingDirectory?: string,
  metadataDefaults: ResearchClawSessionMetadataDefaults = {}
): Promise<ResearchClawTopicSummary> {
  const targetId = preferredTopicId || getResearchClawActiveTopicId()
  if (targetId) {
    try {
      const session = await openCodeConversationBridge.getSession({ sessionId: targetId, workingDirectory })
      const topic = parseResearchClawSessionRecord(session, assistantId, prompt, metadataDefaults)
      setResearchClawActiveTopicId(topic.id)
      return topic
    } catch (error) {
      logger.warn('Failed to restore ResearchClaw OpenCode session by id', error as Error)
    }
  }

  const existingTopics = await listResearchClawTopics(prompt, workingDirectory, metadataDefaults)

  if (existingTopics.length > 0) {
    setResearchClawActiveTopicId(existingTopics[0].id)
    return existingTopics[0]
  }

  return createResearchClawTopic(assistantId, modelId, prompt, DEFAULT_TOPIC_NAME, workingDirectory, metadataDefaults)
}

export async function prewarmResearchClawTopic(
  assistantId: string,
  modelId: string = RESEARCH_CLAW_OPEN_CODE_MODEL_ID,
  prompt: string,
  workingDirectory?: string
): Promise<ResearchClawTopicSummary> {
  const targetId = getResearchClawActiveTopicId()
  if (targetId) {
    try {
      const session = await openCodeConversationBridge.getSession({ sessionId: targetId, workingDirectory })
      return parseResearchClawSessionRecord(session, assistantId, prompt)
    } catch (error) {
      logger.debug('Skipped restoring ResearchClaw prewarm session by id', {
        error: error instanceof Error ? error.message : String(error),
        sessionId: targetId,
        workingDirectory
      })
    }
  }

  const existingTopics = await listResearchClawTopics(prompt, workingDirectory)
  if (existingTopics.length > 0) {
    return existingTopics[0]
  }

  const ensured = await openCodeConversationBridge.ensureSession({
    modelId,
    sessionTitle: buildResearchClawSessionTitle(DEFAULT_TOPIC_NAME),
    workingDirectory
  })
  const session = await openCodeConversationBridge
    .getSession({ sessionId: ensured.sessionId, workingDirectory })
    .catch(() => ({ id: ensured.sessionId, title: buildResearchClawSessionTitle(DEFAULT_TOPIC_NAME) }))
  return parseResearchClawSessionRecord(session, assistantId, prompt)
}

export async function touchResearchClawTopic(
  topicId: string,
  updates: Partial<Topic> = {},
  workingDirectory?: string
): Promise<ResearchClawTopicSummary> {
  const assistantId = updates.assistantId || RESEARCH_CLAW_ASSISTANT_ID
  const prompt = typeof updates.prompt === 'string' ? updates.prompt : ''
  const nextName = updates.name?.trim()

  if (nextName) {
    try {
      await openCodeConversationBridge.updateSession({
        sessionId: topicId,
        title: buildResearchClawSessionTitle(nextName),
        workingDirectory
      })
    } catch (error) {
      logger.warn('Failed to update ResearchClaw OpenCode session title', error as Error)
    }
  }

  try {
    const session = await openCodeConversationBridge.getSession({ sessionId: topicId, workingDirectory })
    return parseResearchClawSessionRecord(session, assistantId, prompt)
  } catch {
    const topic = normalizeResearchClawTopic(
      {
        id: topicId,
        name: nextName || DEFAULT_TOPIC_NAME,
        prompt,
        messages: []
      },
      topicId,
      assistantId,
      prompt
    )
    return {
      ...topic,
      researchClawMetadata: getResearchClawSessionMetadata(topicId),
      sessionDirectory: workingDirectory
    }
  }
}

export async function deleteResearchClawTopic(topicId: string, workingDirectory?: string) {
  try {
    await openCodeConversationBridge.deleteSession({ sessionId: topicId, workingDirectory })
  } catch (error) {
    logger.warn('Failed to delete ResearchClaw OpenCode session', error as Error)
  }
  forgetResearchClawRemoteConversationTopicByTopicId(topicId)
  deleteResearchClawSessionMetadata(topicId)

  if (getResearchClawActiveTopicId() === topicId) {
    clearResearchClawActiveTopicId()
  }
}

export async function resetResearchClawSessions(
  assistantId: string,
  modelId: string = RESEARCH_CLAW_OPEN_CODE_MODEL_ID,
  prompt: string,
  workingDirectory?: string
) {
  const topics = await listResearchClawTopics(prompt, workingDirectory)

  for (const topic of topics) {
    try {
      await openCodeConversationBridge.deleteSession({ sessionId: topic.id, workingDirectory })
    } catch (error) {
      logger.warn('Failed to delete ResearchClaw OpenCode session during reset', error as Error)
    }
    deleteResearchClawSessionMetadata(topic.id)
  }

  clearResearchClawActiveTopicId()
  clearResearchClawRemoteConversationBindings()
  return createResearchClawTopic(assistantId, modelId, prompt, DEFAULT_TOPIC_NAME, workingDirectory)
}

export function buildResearchClawAssistant(
  baseAssistant: Assistant,
  assistantContext: string,
  topic: Topic,
  options?: {
    enableWebSearch?: boolean
    reasoningEffort?: string
  }
): Assistant {
  const prompt = buildResearchClawTopicPrompt(assistantContext)
  const mcpState = store.getState().mcp
  const researchClawMcpConfig = resolveResearchClawAssistantMcpConfig(
    baseAssistant,
    resolveEffectiveMCPServers(mcpState.servers || [], mcpState.builtinOverrides || {})
  )

  return {
    ...baseAssistant,
    id: baseAssistant.id,
    name: '科研Claw',
    description: 'EasyIdea built-in research workflow assistant',
    ...researchClawMcpConfig,
    prompt,
    enableWebSearch: options?.enableWebSearch ?? true,
    settings: {
      ...baseAssistant.settings,
      ...(options?.reasoningEffort ? { reasoning_effort: options.reasoningEffort as any } : {}),
      streamOutput: true,
      toolUseMode: baseAssistant.settings?.toolUseMode ?? 'function'
    },
    topics: [{ ...topic, prompt }]
  }
}

/**
 * The greeting of an empty Research Claw conversation (in the UI language) and the context the AI gets
 * about the user. `displayName` may be empty; the greeting and the context then use their own fallbacks.
 */
export async function loadResearchClawWelcomeContext(displayName: string) {
  const aiName = displayName.trim() || '同学'
  try {
    const [projects, latexDistribution] = await Promise.all([ProjectService.list(), window.api.latex.detect()])

    return {
      welcomeMessage: getResearchClawWelcomeMessage({
        name: displayName,
        projects: projects.map((project) => project.name || ''),
        latex: latexDistribution
      }),
      assistantContext: [
        '以下是当前 EasyIdea 上下文，请在后续回答里自然利用：',
        `用户称呼：${aiName}`,
        projects.length > 0
          ? `现有项目：${projects.map((project) => project.name || '未命名项目').join('、')}`
          : '现有项目：暂无',
        latexDistribution
          ? `LaTeX 状态：已安装 ${latexDistribution.name} ${latexDistribution.version}`
          : 'LaTeX 状态：当前未检测到可用编译器'
      ].join('\n')
    }
  } catch (error) {
    logger.warn('Failed to build ResearchClaw welcome context', error as Error)
    return {
      welcomeMessage: getResearchClawWelcomeMessage({ name: displayName }),
      assistantContext: `用户称呼：${aiName}`
    }
  }
}
