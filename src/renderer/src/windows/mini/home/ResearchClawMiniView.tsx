import { loggerService } from '@logger'
import {
  Brain,
  CaretDown,
  Check,
  CornersIn,
  CornersOut,
  Database,
  Export,
  EyeSlash,
  FolderOpen,
  Minus,
  PaperPlaneTilt,
  Plus,
  SidebarSimple,
  SpinnerGap,
  Square,
  SquaresFour,
  X
} from '@phosphor-icons/react'
import { ActionIconButton } from '@renderer/components/Buttons'
import ContextCompactionStatus, {
  CONTEXT_COMPACTION_DISABLED_TOOLTIP,
  CONTEXT_COMPACTION_SUCCESS_TOAST,
  CONTEXT_COMPACTION_TOOLTIP,
  getContextCompactionErrorToast
} from '@renderer/components/ContextCompactionStatus'
import ContextUsageRing from '@renderer/components/ContextUsageRing'
import InputOptimizationButton from '@renderer/components/InputOptimizationButton'
import OpenCodeContextTray from '@renderer/components/OpenCodeSession/OpenCodeContextTray'
import OpenCodePermissionDock from '@renderer/components/OpenCodeSession/OpenCodePermissionDock'
import OpenCodeQuestionDock from '@renderer/components/OpenCodeSession/OpenCodeQuestionDock'
import ConversationPermissionModeToggle from '@renderer/components/Permissions/ConversationPermissionModeToggle'
import {
  type QuickPanelListItem,
  QuickPanelReservedSymbol,
  type QuickPanelTriggerInfo,
  QuickPanelView,
  useQuickPanel
} from '@renderer/components/QuickPanel'
import {
  hasImageAttachment,
  PictureQuickAsks,
  ScreenshotAskButton,
  useScreenshotAsk,
  VisionModelHint
} from '@renderer/components/ScreenshotAsk'
import ToolStallWarningBanner from '@renderer/components/ToolStallWarningBanner'
import { TURN_ERROR_TOAST_DURATION_MS } from '@renderer/components/TopView/toast'
import { isMac, RESEARCH_CLAW_SHORTCUT_LABEL } from '@renderer/config/constant'
import { getModelSupportedReasoningEffortOptions, isValidModel } from '@renderer/config/models'
import db from '@renderer/databases'
import { useDefaultModel, useSafeAssistant } from '@renderer/hooks/useAssistant'
import { useInputOptimization } from '@renderer/hooks/useInputOptimization'
import { useTopicMessages } from '@renderer/hooks/useMessageOperations'
import { snoozeToolStallWarning, useToolStallWarning } from '@renderer/hooks/useToolStallWarning'
import i18n from '@renderer/i18n'
import AttachmentPreview from '@renderer/pages/home/Inputbar/AttachmentPreview'
import { PinnedTodoPanel } from '@renderer/pages/home/Inputbar/components/PinnedTodoPanel'
import { usePasteHandler } from '@renderer/pages/home/Inputbar/hooks/usePasteHandler'
import AttachmentButton from '@renderer/pages/home/Inputbar/tools/components/AttachmentButton'
import {
  buildDatahubImageAssistantContextPrompt,
  DATAHUB_IMAGE_WORKFLOW_SKILL
} from '@renderer/pages/project/datahub/datahubImageMode'
import DataHubImageModeToggle from '@renderer/pages/project/datahub/DataHubImageModeToggle'
import AgentMapButton from '@renderer/pages/project/shared/opencodeParts/subagents/AgentMapButton'
import { withOpenCodeSessionScope } from '@renderer/pages/project/shared/opencodeParts/subagents/OpenCodeSessionScope'
import {
  BUILTIN_DOCX_WORKBENCH_LIVE_SKILL_FILENAME,
  BUILTIN_RESEARCHCLAW_FULL_PROCESS_SKILL,
  BUILTIN_RESEARCHCLAW_REMOTE_NOTIFY_SKILL_FILENAME,
  ensureBuiltInModuleSkills,
  resolveOfficeSkillsForAttachments
} from '@renderer/services/BuiltInSkillService'
import { abortAskExecutions } from '@renderer/services/ChatExecutionAbortService'
import { CodingWorkspaceGateway } from '@renderer/services/CodingWorkspaceGateway'
import { CrossModuleService } from '@renderer/services/CrossModuleService'
import EasyIdeaAiService from '@renderer/services/EasyIdeaAiService'
import { renameOpenCodeSessionManually } from '@renderer/services/EasyIdeaDomainMcpRendererService'
import { buildEasyIdeaDomainToolsMarkdown } from '@renderer/services/EasyIdeaDomainToolCatalogService'
import { buildEasyIdeaUserLanguageInstruction } from '@renderer/services/EasyIdeaLanguagePromptService'
import { EVENT_NAMES, EventEmitter, type OpenCodeSessionRenamedEvent } from '@renderer/services/EventService'
import FileManager from '@renderer/services/FileManager'
import { checkRateLimit, getAssistantMessage, getUserMessage } from '@renderer/services/MessagesService'
import { useClawTopicRequests } from '@renderer/services/mindMap/navigation'
import { recordResearchClawQuestion } from '@renderer/services/mindMap/recorder'
import {
  buildResearchClawOpenCodeSurfaceKey,
  type OpenCodeChatMode,
  resolveOpenCodeAgentForChatMode
} from '@renderer/services/OpenCodeChatModeService'
import {
  compactOpenCodeSession,
  refreshLatestOpenCodeAssistantMessage,
  resolveLatestOpenCodeSessionIdFromMessages
} from '@renderer/services/OpenCodeCompactionService'
import {
  applyOpenCodeResolvedContextLimit,
  areOpenCodeContextMetricsEqual,
  getOpenCodeContextMetrics,
  getOpenCodeContextMetricsModelId,
  resolveOpenCodeContextLimit
} from '@renderer/services/OpenCodeContextMetricsService'
import { buildOpenCodeModelId, openCodeConversationBridge } from '@renderer/services/OpenCodeConversationBridge'
import { appendOpenCodeInteractionDirective } from '@renderer/services/OpenCodeInteractionDirectiveService'
import type { OpenCodeProjectedMessage } from '@renderer/services/OpenCodeMessageProjectionService'
import { handleOpenCodePlanDecisionHandoff } from '@renderer/services/OpenCodePlanHandoffService'
import {
  mergeOpenCodeSurfaceMcpServers,
  type OpenCodeSurfaceContextItem,
  type OpenCodeSurfaceSupplementalFile,
  resolveOpenCodeSurfaceWorkingDirectory
} from '@renderer/services/OpenCodeSurfaceService'
import { ProjectService } from '@renderer/services/ProjectService'
import { resolveResearchClawModuleKey } from '@renderer/services/ResearchClawCapabilityService'
import {
  getResearchClawConversationPermissionMode,
  setResearchClawConversationPermissionMode
} from '@renderer/services/ResearchClawConversationPermissionService'
import { getResearchClawCurrentPageProjectId } from '@renderer/services/ResearchClawProjectContextService'
import {
  buildResearchClawRemotePermissionText,
  buildResearchClawRemoteQuestionText,
  findResearchClawPendingPermissionForTopic,
  findResearchClawPendingQuestionForTopic,
  parseResearchClawRemotePermissionReply,
  parseResearchClawRemoteQuestionReply
} from '@renderer/services/ResearchClawRemoteQuestionService'
import {
  buildResearchClawSessionHistoryGroups,
  type ResearchClawSessionHistoryGroup
} from '@renderer/services/ResearchClawSessionHistoryService'
import {
  patchResearchClawSessionMetadata,
  type ResearchClawBoundScope,
  type ResearchClawSessionMetadata
} from '@renderer/services/ResearchClawSessionMetadataService'
import {
  buildResearchClawAssistant,
  buildResearchClawTopicPrompt,
  clearResearchClawActiveTopicId,
  createResearchClawTopic,
  deriveResearchClawTopicName,
  ensureResearchClawTopic,
  isResearchClawRemoteTopicName,
  listResearchClawTopics,
  loadResearchClawWelcomeContext,
  type ResearchClawTopicSummary,
  resolveResearchClawRemoteConversationTopic,
  setResearchClawActiveTopicId,
  setResearchClawTopicArchived,
  touchResearchClawTopic
} from '@renderer/services/ResearchClawSharedSession'
import {
  buildImportedSessionHiddenContext,
  buildImportedSessionTranscript,
  buildImportedStoreMessages,
  exportOpenCodeSessionToFile,
  pickSessionImportFile,
  writeImportedTranscriptFile
} from '@renderer/services/SessionTransferService'
import { SkillRuntimeService } from '@renderer/services/SkillRuntimeService'
import {
  buildSlashReferenceContext,
  getSlashReferenceModuleLabel,
  loadSlashReferenceIndex,
  type SlashReferenceIndexItem,
  type SlashReferenceModule
} from '@renderer/services/SlashReferenceService'
import { estimateUserPromptUsage } from '@renderer/services/TokenService'
import { getResearchClawMiniTourSteps } from '@renderer/services/tour'
import { tourService } from '@renderer/services/TourService'
import { ensureProjectMainWritingItem } from '@renderer/services/WritingItemService'
import store, { useAppDispatch, useAppSelector } from '@renderer/store'
import { updateOneBlock, upsertManyBlocks, upsertOneBlock } from '@renderer/store/messageBlock'
import { newMessagesActions, selectMessagesForTopic } from '@renderer/store/newMessage'
import {
  isLocalPlanDecisionRequest,
  type OpenCodeSessionPermissionRequest,
  type OpenCodeSessionQuestionRequest,
  openCodeSessionRequestsActions,
  resolvePlanDecisionResponse,
  selectSessionPermissionQueueCount,
  selectSessionPermissionRequest,
  selectSessionQuestionQueueCount,
  selectSessionQuestionRequest,
  selectSessionRunState
} from '@renderer/store/openCodeSessionRequests'
import {
  clearResearchClawConsoleMessages,
  type ResearchClawContextScope,
  setResearchClawContextScope,
  setResearchClawSilentModeEnabled,
  setResearchClawTaskState
} from '@renderer/store/researchClaw'
import {
  loadTopicMessagesThunk,
  saveMessageAndBlocksToDB,
  sendMessage as sendMessageThunk
} from '@renderer/store/thunk/messageThunk'
import type { Assistant, FileMetadata, Model, NormalToolResponse, ProjectModuleKey, Topic } from '@renderer/types'
import type { Project, ReportItem, WritingItem } from '@renderer/types/easyidea'
import {
  AssistantMessageStatus,
  type MessageBlock,
  MessageBlockStatus,
  MessageBlockType
} from '@renderer/types/newMessage'
import { joinUserVisibleTextBlocks } from '@renderer/utils/assistantVisibleText'
import {
  type ConversationPermissionChoice,
  DEFAULT_CONVERSATION_PERMISSION_CHOICE,
  SHOW_CONVERSATION_PERMISSION_UI
} from '@renderer/utils/conversationPermissionMode'
import { createMainTextBlock, createThinkingBlock, createToolBlock } from '@renderer/utils/messageUtils/create'
import { getMessageOpenCodeSessionId } from '@renderer/utils/opencodeMessageParts'
import {
  findSlashQuery,
  insertSlashTrigger,
  normalizeTypedSlashTrigger,
  replaceSlashQueryWithText,
  type SlashQueryMatch
} from '@renderer/utils/slashTrigger'
import { uuid } from '@renderer/utils/uuid'
import { documentExts, imageExts, textExts } from '@shared/config/constant'
import { EASYIDEA_NO_PROJECT_ID } from '@shared/easyideaDomainMcp'
import { IpcChannel } from '@shared/IpcChannel'
import {
  DEFAULT_OPENCODE_MEMORY_GLOBAL_CONFIG,
  normalizeOpenCodeMemoryProjectConfig,
  type OpenCodeMemoryConversationConfig
} from '@shared/openCodeMemory'
import type {
  ResearchClawLocalTaskPayload,
  ResearchClawRemoteCommandPayload,
  ResearchClawRemoteCommandResultPayload,
  ResearchClawRemoteQuestionStatePayload
} from '@shared/researchClaw'
import { Button, Input, type InputRef, Segmented, Tooltip } from 'antd'
import type { ChangeEvent, FC, KeyboardEvent, MouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { shallowEqual } from 'react-redux'
import styled, { keyframes } from 'styled-components'

import ChatWindow from '../chat/ChatWindow'
import MiniDefaultModelButton from './components/MiniDefaultModelButton'
import ResearchClawSessionSidebar from './components/ResearchClawSessionSidebar'
import { shouldBootstrapResearchClawTopic } from './researchClawBootstrap'
import {
  getResearchClawModeText,
  getResearchClawQuickNavModules,
  getResearchClawScopeLabel,
  getResearchClawSkillModeLabel,
  getResearchClawSkillModeOptions,
  getResearchClawStayTooltip,
  RESEARCH_CLAW_MODES
} from './researchClawLabels'
import {
  getResearchClawModeState,
  type ResearchClawMode,
  type ResearchClawSkillMode,
  resolveResearchClawMode
} from './researchClawMode'
import { isResearchClawTurnBusy, isResearchClawTurnStoppable } from './researchClawTurnState'

const logger = loggerService.withContext('ResearchClawMiniView')
const RESEARCH_CLAW_FIRST_INIT_HINT_KEY = 'openclaw.miniview.first_init_hint'
const RESEARCH_CLAW_SESSION_SIDEBAR_DEFAULT_WIDTH = 320
const RESEARCH_CLAW_SESSION_SIDEBAR_MIN_WIDTH = 260
const RESEARCH_CLAW_SESSION_SIDEBAR_MAX_WIDTH = 520
const RESEARCH_CLAW_CONVERSATION_MIN_WIDTH = 520

const clampResearchClawSessionSidebarWidth = (width: number, viewportWidth?: number) => {
  const viewportMax =
    typeof viewportWidth === 'number'
      ? Math.max(RESEARCH_CLAW_SESSION_SIDEBAR_MIN_WIDTH, viewportWidth - RESEARCH_CLAW_CONVERSATION_MIN_WIDTH)
      : RESEARCH_CLAW_SESSION_SIDEBAR_MAX_WIDTH
  const maxWidth = Math.min(RESEARCH_CLAW_SESSION_SIDEBAR_MAX_WIDTH, viewportMax)
  return Math.min(maxWidth, Math.max(RESEARCH_CLAW_SESSION_SIDEBAR_MIN_WIDTH, Math.round(width)))
}

const resolveResearchClawBoundScopeFromContextScope = (scope: ResearchClawContextScope): ResearchClawBoundScope => {
  if (scope === 'global' || scope === 'system') {
    return scope
  }

  return 'project'
}

const getResearchClawBoundScopeLabel = (scope: ResearchClawBoundScope) => {
  if (scope === 'global') {
    return '全局'
  }
  if (scope === 'system') {
    return '系统'
  }
  return '当前停留'
}

type QueuedRemoteCommand = {
  topic: ResearchClawTopicSummary
  payload: ResearchClawRemoteCommandPayload
}

type QueuedLocalTask = {
  topic: ResearchClawTopicSummary
  text: string
  autoSubmit?: boolean
  contextLabel?: string
  hiddenContext?: string
  projectId?: string
  projectName?: string
  projectDataPath?: string
  route?: string
  skillMode?: ResearchClawSkillMode
  workflowMode?: 'managed_research' | 'ai_project_import'
}

type PendingRemoteCommandResponse = {
  channel: ResearchClawRemoteCommandPayload['channel']
  conversationId: string
  requestId: string
  logicalSessionKey: string
  logicalSessionName?: string
  topicId: string
  userAskId: string
  createdAt: number
  surfaceSessionKey: string
}

type ResearchClawSendOptions = {
  agentOverride?: string
  beforeTurnDispatch?: () => void | Promise<void>
  forceChatMode?: OpenCodeChatMode
  localTaskProjectDataPath?: string
  localTaskWorkflowMode?: QueuedLocalTask['workflowMode']
  preserveComposerDraft?: boolean
  queuedDraftOverride?: QueuedResearchClawFollowup
  skillModeOverride?: ResearchClawSkillMode
}

const normalizeLocalTaskSkillMode = (state: {
  skillMode?: ResearchClawSkillMode
  workflowMode?: QueuedLocalTask['workflowMode']
}): ResearchClawSkillMode => {
  if (state.skillMode === 'full_process_research' || state.workflowMode === 'managed_research') {
    return 'full_process_research'
  }

  return 'none'
}

type QueuedResearchClawFollowup = {
  id: string
  agentOverride?: string
  chatMode: OpenCodeChatMode
  files: FileMetadata[]
  folderReferences: ResearchClawFolderReference[]
  preview: string
  selectedSlashProject: SelectedSlashProject | null
  selectedSlashReferences: SlashReferenceIndexItem[]
  skillModeOverride?: ResearchClawSkillMode
  text: string
}

function createResearchClawFollowupId() {
  if (globalThis.crypto?.randomUUID) {
    return `researchclaw-followup-${globalThis.crypto.randomUUID()}`
  }

  return `researchclaw-followup-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function buildResearchClawFollowupPreview(text: string, fallback = '附件或引用') {
  const firstLine = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean)
  const preview = firstLine || fallback
  return preview.length > 96 ? `${preview.slice(0, 94).trimEnd()}...` : preview
}

type RemoteQuestionBinding = ResearchClawRemoteQuestionStatePayload

type ResearchClawFolderReference = {
  id: string
  name: string
  path: string
}

/** Module names for the AI context; the quick navigation shows getResearchClawQuickNavModules. */
const RESEARCH_CLAW_QUICK_NAV_MODULES: Array<{
  description: string
  label: string
  moduleKey: ProjectModuleKey
}> = [
  { description: '打开项目的灵感导图与研究思路', label: '一秒灵感', moduleKey: 'idea' },
  { description: '进入代码与实验工作区', label: '一秒编程', moduleKey: 'coding' },
  { description: '进入论文写作工作区', label: '一秒写作', moduleKey: 'writing' },
  { description: '进入汇报和幻灯片工作区', label: '一秒报告', moduleKey: 'report' },
  { description: '管理、检索和精读项目文献', label: '参考文献', moduleKey: 'references' },
  { description: '进入数据图表与可视化工作区', label: '数据图表', moduleKey: 'datahub' }
]

const RESEARCH_CLAW_REMOTE_NOTIFY_SELECTED_SKILL = {
  filename: BUILTIN_RESEARCHCLAW_REMOTE_NOTIFY_SKILL_FILENAME,
  name: 'Builtin Skill - Mobile Remote Notify',
  description: 'Helps OpenCode decide when to send concise mobile updates for phone-originated remote tasks.'
}

const RESEARCH_CLAW_DOCX_LIVE_SELECTED_SKILL = {
  filename: BUILTIN_DOCX_WORKBENCH_LIVE_SKILL_FILENAME,
  name: '内置 Skill · DOCX Workbench',
  description: '当前停留是已打开 Word/DOCX 时，使用 live writing_docx_* 工具修改运行中的文档。'
}

function isResearchClawCurrentStayLiveDocx(workspaceContext: {
  entityId?: string | null
  entityLabel?: string | null
  entityType?: string | null
  promptContext?: string | null
}) {
  return (
    workspaceContext.entityType === 'writing-docx-live-file' ||
    /\.docx$/i.test(String(workspaceContext.entityId || '')) ||
    /\.docx$/i.test(String(workspaceContext.entityLabel || '')) ||
    /live DOCX|writing_docx_get_live_sessions|EasyIdea Word 编辑器/.test(String(workspaceContext.promptContext || ''))
  )
}

const extractRemoteAssistantReplyByAskId = (topicId: string, askId: string) => {
  const state = store.getState()
  const topicMessages = selectMessagesForTopic(state, topicId)
    .filter((message) => message.role === 'assistant' && message.askId === askId)
    .sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime())

  for (const message of topicMessages) {
    const blocks = (message.blocks || [])
      .map((blockId) => state.messageBlocks.entities[blockId])
      .filter((block): block is MessageBlock => !!block)
    const content = joinUserVisibleTextBlocks(blocks, {
      includeBlockTypes: [MessageBlockType.MAIN_TEXT, MessageBlockType.TRANSLATION, MessageBlockType.ERROR],
      sanitizeProtocolText: true
    })

    if (content) {
      return content
    }
  }

  return ''
}

const getOpenCodeSessionRunStateById = (sessionId: string) => {
  return selectSessionRunState(store.getState().openCodeSessionRequests, sessionId)
}
const SLASH_MODULE_ORDER: SlashReferenceModule[] = [
  'idea',
  'coding',
  'writing',
  'report',
  'datahub',
  'references',
  'skills'
]
const WORKFLOW_SEQUENCE = ['idea', 'coding', 'writing', 'report'] as const
const RESEARCH_CLAW_DEEP_THINK_KEY = 'researchClaw.deepThinkEnabled'
// 全流程模式保持在当前 OpenCode 会话内推进，避免应用层替 AI 决策或弹本地启动表单。
const RESEARCH_CLAW_WORKFLOW_UI_ENABLED = false
const RESEARCH_CLAW_LOCAL_STEP_ROUTING_ENABLED = false
const RESEARCH_CLAW_EXPERIMENTAL_ROUTING_ENABLED = false
const RESEARCH_CLAW_SURFACE_REFRESH_DELAY_MS = 60

function scheduleResearchClawSurfaceRefresh(delay = RESEARCH_CLAW_SURFACE_REFRESH_DELAY_MS) {
  window.setTimeout(() => {
    const refreshTarget = (document.getElementById('root') as HTMLElement | null) ?? document.body
    document.documentElement.style.width = '100%'
    document.documentElement.style.height = '100%'
    document.documentElement.style.overflow = 'hidden'
    document.body.style.width = '100%'
    document.body.style.height = '100%'
    document.body.style.overflow = 'hidden'
    refreshTarget.style.width = '100%'
    refreshTarget.style.height = '100%'
    refreshTarget.style.minWidth = '0'
    document.body.getBoundingClientRect()
    window.dispatchEvent(new Event('resize'))
    window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event('resize'))
    })
  }, delay)
}

type ResearchWorkflowStep = (typeof WORKFLOW_SEQUENCE)[number]

/** The skill's name in the context the window hands to the AI; the UI shows getResearchClawSkillModeLabel. */
const RESEARCH_CLAW_SKILL_MODE_LABEL: Record<ResearchClawSkillMode, string> = {
  none: '无',
  full_process_research: '全流程研究'
}

const RESEARCH_CLAW_LOCAL_TOOL_NAME: Record<ResearchWorkflowStep, string> = {
  idea: 'easyidea-domain_idea_create_map',
  coding: 'easyidea-domain_coding_create_file',
  writing: 'easyidea-domain_file_replace',
  report: 'easyidea-domain_report_get_styles'
}

/** The mode's name in the context the window hands to the AI; the switch shows getResearchClawModeText. */
const RESEARCH_CLAW_MODE_CONTEXT_LABEL: Record<ResearchClawMode, string> = {
  chat: '直聊',
  plan: '计划',
  full_process: '全流程'
}

function truncateCurrentStayLabel(label: string, maxLength = 42, tailLength = 10) {
  const normalizedLabel = label.trim()
  if (!normalizedLabel) return ''
  if (normalizedLabel.length <= maxLength) return normalizedLabel

  const safeTailLength = Math.min(tailLength, Math.max(0, maxLength - 2))
  const headLength = Math.max(1, maxLength - safeTailLength - 1)
  return `${normalizedLabel.slice(0, headLength)}…${normalizedLabel.slice(-safeTailLength)}`
}

const CURRENT_STAY_PROJECT_MATCH_PREFIX = '项目《'
const CURRENT_STAY_PROJECT_DISPLAY_PREFIX = '《'
const CURRENT_STAY_PROJECT_SUFFIX = '》'
const CURRENT_STAY_PROJECT_MAX_LENGTH = 7

function truncateCurrentStayProjectName(projectName: string, maxLength = CURRENT_STAY_PROJECT_MAX_LENGTH) {
  const normalizedProjectName = projectName.trim()
  if (!normalizedProjectName) return ''
  if (normalizedProjectName.length <= maxLength) return normalizedProjectName
  return `${normalizedProjectName.slice(0, maxLength)}…`
}

function truncateProjectNameInCurrentStayLabel(
  label: string,
  projectName?: string | null,
  maxLength = CURRENT_STAY_PROJECT_MAX_LENGTH
) {
  const normalizedLabel = label.trim()
  if (!normalizedLabel) return ''

  const normalizedProjectName = projectName?.trim() || ''
  if (normalizedProjectName) {
    const projectToken = `${CURRENT_STAY_PROJECT_MATCH_PREFIX}${normalizedProjectName}${CURRENT_STAY_PROJECT_SUFFIX}`
    if (normalizedLabel.includes(projectToken)) {
      return normalizedLabel.replace(
        projectToken,
        `${CURRENT_STAY_PROJECT_DISPLAY_PREFIX}${truncateCurrentStayProjectName(normalizedProjectName, maxLength)}${CURRENT_STAY_PROJECT_SUFFIX}`
      )
    }
    // other interface languages write the project differently; the name itself is the same
    if (normalizedLabel.includes(normalizedProjectName)) {
      return normalizedLabel.replace(normalizedProjectName, () =>
        truncateCurrentStayProjectName(normalizedProjectName, maxLength)
      )
    }
  }

  const projectMatch = normalizedLabel.match(/项目《([^》]+)》/)
  if (!projectMatch) {
    return normalizedLabel
  }

  const [, matchedProjectName] = projectMatch
  return normalizedLabel.replace(
    projectMatch[0],
    `${CURRENT_STAY_PROJECT_DISPLAY_PREFIX}${truncateCurrentStayProjectName(matchedProjectName, maxLength)}${CURRENT_STAY_PROJECT_SUFFIX}`
  )
}

function formatCurrentStayDisplayLabel(label: string, projectName?: string | null) {
  return truncateCurrentStayLabel(truncateProjectNameInCurrentStayLabel(label, projectName))
}

const readResearchClawDeepThinkPreference = () => {
  try {
    const raw = window.localStorage.getItem(RESEARCH_CLAW_DEEP_THINK_KEY)
    if (raw === null) return null
    return raw === 'true'
  } catch {
    return null
  }
}

const persistResearchClawDeepThinkPreference = (enabled: boolean) => {
  try {
    window.localStorage.setItem(RESEARCH_CLAW_DEEP_THINK_KEY, String(enabled))
  } catch {
    // noop
  }
}

const pickResearchClawReasoningEffort = (model: Assistant['model'], enabled: boolean) => {
  const supported = getModelSupportedReasoningEffortOptions(model)
  if (!supported?.length) {
    return enabled ? 'high' : undefined
  }

  if (!enabled) {
    return supported.includes('none' as never) ? 'none' : 'default'
  }

  const preferredOrder = ['high', 'medium', 'low', 'minimal', 'auto', 'xhigh']
  for (const option of preferredOrder) {
    if (supported.includes(option as never)) {
      return option
    }
  }

  return supported.find((option) => option !== 'default' && option !== 'none') || 'high'
}

type ResearchClawActionType = 'chat' | 'create_project' | 'workflow_step' | 'request_project_name'

interface ResearchClawActionPlan {
  action: ResearchClawActionType
  projectName?: string
  workflowStep?: ResearchWorkflowStep
  autoContinue?: boolean
  reply?: string
}

interface IdeaMapDraft {
  mainBranchTitle?: string
  mainBranchDescription?: string
  children?: Array<{ label?: string; description?: string }>
  reply?: string
}

interface CodingDraft {
  fileName?: string
  code?: string
  reply?: string
}

interface WritingDraft {
  content?: string
  reply?: string
  error?: string
  rawPreview?: string
}

interface ReportDraft {
  slidesHtml?: string
  reply?: string
}

const extractJsonPayload = (value: string) => {
  const trimmed = value.trim()
  if (!trimmed) return ''
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fencedMatch?.[1]) return fencedMatch[1].trim()
  const firstBraceIndex = trimmed.indexOf('{')
  const lastBraceIndex = trimmed.lastIndexOf('}')
  if (firstBraceIndex >= 0 && lastBraceIndex > firstBraceIndex) {
    return trimmed.slice(firstBraceIndex, lastBraceIndex + 1)
  }
  return trimmed
}

const parseJsonPayload = <T,>(value: string): T | null => {
  const payload = extractJsonPayload(value)
  if (!payload) return null
  try {
    return JSON.parse(payload) as T
  } catch {
    return null
  }
}

const normalizeWorkflowStepValue = (value?: string | null): ResearchWorkflowStep | null => {
  if (value === 'idea' || value === 'coding' || value === 'writing' || value === 'report') return value
  return null
}

const sanitizeCodeFileName = (value?: string | null) => {
  const normalized = (value || '')
    .trim()
    .replace(/[\\/]+/g, '_')
    .replace(/[^a-zA-Z0-9_.-]+/g, '_')
  if (!normalized) return 'baseline_experiment.py'
  return normalized.endsWith('.py') ? normalized : `${normalized}.py`
}

const WORKFLOW_CONFIRMATION: Record<ResearchWorkflowStep, string> = {
  idea: 'researchclaw:confirm:idea',
  coding: 'researchclaw:confirm:coding',
  writing: 'researchclaw:confirm:writing',
  report: 'researchclaw:confirm:report'
}

const WORKFLOW_LABEL: Record<ResearchWorkflowStep, string> = {
  idea: '一秒灵感',
  coding: '一秒编程',
  writing: '一秒写作',
  report: '一秒报告'
}
const CREATE_PROJECT_INTENT_PATTERN =
  /(?:开始|新建|创建|开一个|做个|做一个).*(?:项目|课题)|(?:项目|课题).*(?:开始|新建|创建)/i
const AUTO_WORKFLOW_PATTERN = /(全程|全自动|自动继续|全部继续|一条龙|一步到位|都做完)/i
const AFFIRMATIVE_PATTERN = /^(继续|好|好的|可以|开始执行|确认|来吧|行|是|继续下一步|没问题|yes|ok)/i
const OPEN_PROJECT_PATTERN = /(打开|切换到|进入).*(项目|课题)|项目.*(打开|切换|进入)/i
const ACADEMIC_SEARCH_PATTERN =
  /(研究现状|学术检索|文献|前沿|综述|相关工作|最新工作|state\s*of\s*the\s*art|sota|检索一下|搜一下|选题探索)/i
const BROWSER_RESEARCH_PATTERN = /(浏览器|网页|web|打开网页|浏览一下|上网查|联网查)/i
const CHART_MODULE_PATTERN =
  /(图表|绘图|画图|箱线图|折线图|柱状图|热力图|混淆矩阵|散点图|饼图|直方图|roc|pr曲线|流程图|框架图|示意图|plotly|draw\.?io)/i
const JOURNAL_MODULE_PATTERN = /(期刊|投稿|目标期刊|jcr|中科院分区|选刊)/i
const AUTHORS_MODULE_PATTERN = /(作者|通讯作者|单位|邮箱)/i
const SKILLS_MODULE_PATTERN = /(技能|skill)/i
const REFERENCES_MODULE_PATTERN = /(参考文献|bibtex|引用库)/i
const SCRIPT_ONLY_PATTERN = /(脚本|代码|code|python)/i

const getNextWorkflowStep = (step: ResearchWorkflowStep): ResearchWorkflowStep | null => {
  const index = WORKFLOW_SEQUENCE.indexOf(step)
  return index >= 0 && index < WORKFLOW_SEQUENCE.length - 1 ? WORKFLOW_SEQUENCE[index + 1] : null
}

const getPendingWorkflowStep = (pendingConfirmation?: string | null): ResearchWorkflowStep | null => {
  const entry = Object.entries(WORKFLOW_CONFIRMATION).find(([, value]) => value === pendingConfirmation)
  return (entry?.[0] as ResearchWorkflowStep | undefined) || null
}

const resolveSessionSkillMode = (metadata?: ResearchClawSessionMetadata | null): ResearchClawSkillMode =>
  metadata?.skillMode === 'full_process_research' ? 'full_process_research' : 'none'

const getRequestedWorkflowStep = (input: string): ResearchWorkflowStep | null => {
  const trimmed = input.trim()
  if (/灵感|导图|主支路|思路|论文创造|发掘创新点|创新点|深入研究|研究方向|头脑风暴/.test(trimmed)) return 'idea'
  if (/编程|代码|baseline|脚本|训练脚本|推理脚本|复现|实验代码|数据处理/.test(trimmed)) return 'coding'
  if (/写作|论文|文稿|摘要|引言|草稿|结构|大纲|提纲|目录|章节|相关工作|方法|实验|结果|结论|润色/.test(trimmed))
    return 'writing'
  if (/报告|汇报|答辩|ppt|开题|周报|演示稿/.test(trimmed)) return 'report'
  return null
}

const buildResearchClawTurnDirective = (options: {
  rawInput: string
  explicitProjectName?: string | null
  requestedStep?: ResearchWorkflowStep | null
  pendingStep?: ResearchWorkflowStep | null
  boundProjectName?: string | null
  autoWorkflow?: boolean
  selectedSkillMode?: ResearchClawSkillMode
}) => {
  const rawInput = options.rawInput.trim()
  if (!rawInput) return ''

  const lines: string[] = []
  const selectedSkillLabel = RESEARCH_CLAW_SKILL_MODE_LABEL[options.selectedSkillMode || 'none']

  lines.push(`- 当前科研Claw能力：${selectedSkillLabel}。`)
  if ((options.selectedSkillMode || 'none') === 'full_process_research') {
    lines.push(
      '- 当前已加载「全流程研究」Skill；主页全流程入口和小窗全流程按钮共用同一个 full_process_research Skill 与同一套阶段规则。'
    )
    lines.push(
      '- 全流程研究不是 EasyIdea Plan 模式，也不是本地 workflow；不要展示固定启动模板，不要要求用户先审批启动计划。'
    )
    lines.push(
      '- 每轮先粗粒度定位阶段：用户消息、入口隐藏上下文、plans/researchclaw-full-process.md、当前模块、导图、文献、写作、代码、图表和期刊状态都可作为依据；不确定就问用户。'
    )
    lines.push(
      '- 如果隐藏上下文标记来自主页“全流程”并说明开启全新任务，应从阶段 1 互动确定方向开始；不要先创建项目，不要复述隐藏上下文。'
    )
    lines.push(
      '- 如果用户是在小窗手动切到全流程，不要自动假设新任务；先根据当前项目、当前消息和工作留痕定位阶段，必要时让用户选择阶段。'
    )
    lines.push(
      '- 阶段规则：1互动确定方向，2寻找文献可跳过，3核心文献 PDF/OCR 与解读可跳过，4一秒灵感深度研究，5一秒编程，6一秒写作，7图表可选，8期刊查询。用户可随时跳阶段。'
    )
    lines.push(
      '- 阶段 1 和“寻找方向”入口保持一致：先澄清 2-4 个关键偏好，信息足够后再检索真实近年论文并给候选方向；用户选定前不要提前创建项目。'
    )
    lines.push(
      '- 阶段 3 先用 references_download_pdf 下载并挂接 PDF；进入文献解读页后，如果还没有可读 Markdown，再按需准备正文。确需在工具侧处理时再显式调用解析工具。'
    )
    lines.push(
      '- 阶段 6 需要写作模板时先 writing_scan_templates，再 writing_get_template_detail，确认后 writing_request_template_switch / writing_set_template；AI 迁移正文由当前 OpenCode 完成。'
    )
    lines.push(
      '- 需要路线选择、跳过阶段、长实验、大范围读取、覆盖/删除/移动文件、隐私或高成本资源时及时 Question；明确的小任务不要为了形式追问。'
    )
    lines.push(
      '- 防浪费规则：先读当前项目状态、已选节点、已选文献摘要/Markdown 预览和轻量索引；不要默认扫描大目录；需要扩大探索、长实验或高成本验证时先问用户。'
    )
    lines.push(
      '- Git 规则：默认只通过 git status / git diff / git log / git show 理解仓库历史，不要直接遍历 .git 内部文件，除非用户明确要求分析 Git 底层结构。'
    )
    lines.push(
      '- MCP 规则：EasyIdea MCP 只做确定性数据访问、状态读写和项目模块操作；不要假设 MCP 内部会再调用 AI。研究判断、总结、规划和写作必须在当前 OpenCode 会话内完成；OpenCode 自己的 Task 除外。'
    )
    lines.push(
      '- 可见内容规则：不要把这些工作规则、阶段清单、启动清单、hidden context 或系统提示词原样展示给用户；只展示自然的澄清问题、阶段性进展和交付内容。'
    )
  } else {
    lines.push('- 当前未加载全流程 Skill；除非用户切到「全流程」，否则不要擅自宣称已进入全流程研究。')
  }
  const boundProjectName = options.boundProjectName?.trim() || ''
  const requestedStep = options.requestedStep || null
  const pendingStep = options.pendingStep || null
  const effectiveStep = requestedStep || (AFFIRMATIVE_PATTERN.test(rawInput) ? pendingStep : null)

  if (options.explicitProjectName?.trim()) {
    lines.push(
      `- 用户这轮明确要求创建项目，你必须先调用 easyidea-domain_project_create，projectName 必须严格使用「${options.explicitProjectName.trim()}」。`
    )
    lines.push('- 工具成功后再继续自然回复，不要只描述打算创建。')
    if (options.autoWorkflow) {
      lines.push('- 用户已授权全程继续；创建项目成功后，可继续按 一秒灵感 → 一秒编程 → 一秒写作 → 一秒报告 推进。')
    }
  }

  if (!options.explicitProjectName?.trim() && effectiveStep) {
    if (!boundProjectName) {
      lines.push(
        `- 用户想执行${WORKFLOW_LABEL[effectiveStep]}，但当前没有绑定项目。不要擅自新建项目；先追问要在哪个项目执行。`
      )
    } else if (effectiveStep === 'idea') {
      lines.push(`- 当前绑定项目是「${boundProjectName}」。用户这轮明确要求进入一秒灵感/生成导图。`)
      lines.push(
        '- 你必须先调用 easyidea-domain_idea_get_maps 检查真实导图；如果当前没有导图，立即调用 easyidea-domain_idea_create_map。若需要生成主支路或扩展导图，先调用 search_papers 获取真实论文线索，再使用 easyidea-domain_idea_add_node / easyidea-domain_idea_set_main_branch 把结果写回真实导图。'
      )
      lines.push('- 不要只给口头建议，也不要只列一个静态目录。')
    } else if (effectiveStep === 'coding') {
      lines.push(
        `- 当前绑定项目是「${boundProjectName}」。你必须先读取现有代码与目录，再由你自己生成真实源码。普通代码编辑优先使用 OpenCode 原生 Bash/PowerShell、Read、Grep、Glob、Edit、MultiEdit、Write、ApplyPatch；只有需要 EasyIdea 编程兼容工具时才使用 easyidea-domain_coding_create_file / easyidea-domain_coding_edit_file，且 coding_edit_file 必须用 oldContent/newContent 做局部替换。最后用 Bash/PowerShell 或 terminal_* 工具验证。`
      )
    } else if (effectiveStep === 'writing') {
      lines.push(
        `- 当前绑定项目是「${boundProjectName}」。你必须先调用 easyidea-domain_writing_get_items 定位 mainTexPath，再使用 easyidea-domain_file_replace / easyidea-domain_file_append 分段写入，最后调用 easyidea-domain_writing_compile_latex。`
      )
    } else if (effectiveStep === 'report') {
      lines.push(
        `- 当前绑定项目是「${boundProjectName}」。你必须先调用 easyidea-domain_report_get_styles 读取报告风格与 HTML-first 约束；整套生成优先使用 easyidea-domain_report_save_html_slide：第一页使用 mode=replace，后续页面使用 mode=append。保存后调用 easyidea-domain_report_get_slides 或 easyidea-domain_report_get_slide_details 校验真实入库结果；需要导出时再调用 easyidea-domain_report_validate_html_deck 与 easyidea-domain_report_export_deck。`
      )
      lines.push(
        '- 不要使用 easyidea-domain_file_create / easyidea-domain_file_append / easyidea-domain_file_replace 去伪造报告或 PPT 文件；不要把新报告引导到 legacy slidesJson 的 report_get_template / report_save_ai_slides / report_insert_slide。'
      )
    }
  }

  if (ACADEMIC_SEARCH_PATTERN.test(rawInput)) {
    lines.push('- 这轮问题涉及研究现状/文献/前沿判断；在给出结论前，必须先调用 search_papers。')
  }

  if (BROWSER_RESEARCH_PATTERN.test(rawInput)) {
    lines.push(
      '- 如果用户明确要求打开浏览器辅助研究，你必须调用 easyidea-domain_browser_open_research，而不是只描述会去搜索。'
    )
  }

  if (
    OPEN_PROJECT_PATTERN.test(rawInput) &&
    !JOURNAL_MODULE_PATTERN.test(rawInput) &&
    !REFERENCES_MODULE_PATTERN.test(rawInput)
  ) {
    lines.push(
      '- 如果用户明确要求打开或切换到某个 EasyIdea 项目，必须调用 easyidea-domain_project_open；不要只在正文里声称“已切换项目”。'
    )
  }

  if (JOURNAL_MODULE_PATTERN.test(rawInput)) {
    if (!boundProjectName) {
      lines.push('- 用户这轮想看期刊查询，但当前没有绑定项目。先追问要在哪个项目里打开期刊模块。')
    } else {
      lines.push(
        `- 当前绑定项目是「${boundProjectName}」。你必须调用 easyidea-domain_project_open，并把 projectName 严格设为「${boundProjectName}」、module='journals'。`
      )
    }
  }

  if (AUTHORS_MODULE_PATTERN.test(rawInput)) {
    if (!boundProjectName) {
      lines.push('- 用户这轮想看作者信息，但当前没有绑定项目。先追问要在哪个项目里打开作者模块。')
    } else {
      lines.push(
        `- 当前绑定项目是「${boundProjectName}」。你必须调用 easyidea-domain_project_open，并把 projectName 严格设为「${boundProjectName}」、module='authors'。`
      )
    }
  }

  if (SKILLS_MODULE_PATTERN.test(rawInput)) {
    if (!boundProjectName) {
      lines.push('- 用户这轮想看技能，但当前没有绑定项目。先追问要在哪个项目里打开技能模块。')
    } else {
      lines.push(
        `- 当前绑定项目是「${boundProjectName}」。你必须调用 easyidea-domain_project_open，并把 projectName 严格设为「${boundProjectName}」、module='skills'。`
      )
    }
  }

  if (REFERENCES_MODULE_PATTERN.test(rawInput)) {
    if (!boundProjectName) {
      lines.push('- 用户这轮想看参考文献，但当前没有绑定项目。先追问要在哪个项目里打开参考文献模块。')
    } else {
      lines.push(
        `- 当前绑定项目是「${boundProjectName}」。你必须调用 easyidea-domain_project_open，并把 projectName 严格设为「${boundProjectName}」、module='references'。`
      )
    }
  }

  if (CHART_MODULE_PATTERN.test(rawInput) && !SCRIPT_ONLY_PATTERN.test(rawInput)) {
    if (!boundProjectName) {
      lines.push(
        '- 用户这轮要求绘制图表或示意图，但当前没有绑定项目。不要改成写脚本；先追问要把图落到哪个项目的图表模块。'
      )
    } else {
      lines.push(
        `- 当前绑定项目是「${boundProjectName}」。用户这轮要求绘制图表/示意图。你必须优先调用 easyidea-domain_datahub_add_item 创建真实图表条目，必要时再调用 easyidea-domain_datahub_update_item 补充 plotlySpec 或 draw.io 内容。`
      )
      lines.push('- 统计图优先使用 Plotly，最终图要写入 draw.io 画布与图表模块，而不是只返回绘图脚本。')
    }
  }

  if (lines.length === 0) return ''

  return ['以下是本轮额外执行约束，你必须优先遵守：', ...lines].join('\n')
}

const escapeLatex = (value: string) =>
  value
    .replace(/([#$%&_{}])/g, '\\$1')
    .replace(/~/g, '\\textasciitilde{}')
    .replace(/\^/g, '\\textasciicircum{}')

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

const createStarterWritingDraft = (projectName: string) => `\\documentclass[12pt]{article}
\\usepackage[UTF8]{ctex}
\\usepackage{amsmath,amssymb,graphicx,booktabs}

\\title{${escapeLatex(projectName)}}
\\author{EasyIdea ResearchClaw}
\\date{\\today}

\\begin{document}
\\maketitle

\\begin{abstract}
本文围绕“${escapeLatex(projectName)}”建立第一版研究草稿，后续可继续补充研究现状、方法细节与实验结果。
\\end{abstract}

\\section{Introduction}
介绍研究背景、问题定义与研究意义。

\\section{Related Work}
整理相关工作与当前研究现状。

\\section{Method}
描述核心方法、模型设计与创新点。

\\section{Experiments}
说明数据集、评价指标、对比方法与实验设置。

\\section{Conclusion}
总结当前方案，并说明下一步工作。

\\end{document}
`

const createStarterCode = (projectName: string) => `"""Baseline experiment scaffold for ${projectName}."""

import argparse


def main() -> None:
    parser = argparse.ArgumentParser(description='Baseline experiment for ${projectName}')
    parser.add_argument('--epochs', type=int, default=20)
    parser.add_argument('--batch-size', type=int, default=32)
    args = parser.parse_args()

    print(f'Initialize baseline for ${projectName}')
    print(f'epochs={args.epochs}, batch_size={args.batch_size}')
    print('TODO: load dataset, build model, train, evaluate')


if __name__ == '__main__':
    main()
`

const isLikelyLatexDraft = (value?: string | null) => {
  const normalized = value?.trim() || ''
  if (!normalized) return false
  return /\\documentclass|\\begin\{document\}|\\maketitle|\\begin\{abstract\}|\\section\{/.test(normalized)
}

const unwrapMarkdownCodeFence = (value?: string | null) => {
  const normalized = String(value || '').trim()
  if (!normalized) return ''
  const fencedMatch = normalized.match(/^```(?:latex|tex)?\s*([\s\S]*?)```$/i)
  if (fencedMatch?.[1]) {
    return fencedMatch[1].trim()
  }
  return normalized
}

const extractLikelyLatexDraft = (value?: string | null) => {
  const normalized = unwrapMarkdownCodeFence(value)
  if (isLikelyLatexDraft(normalized)) {
    return normalized
  }

  const raw = String(value || '')
  if (!raw.trim()) return ''

  const fencedMatches = raw.matchAll(/```(?:latex|tex)?\s*([\s\S]*?)```/gi)
  for (const match of fencedMatches) {
    const candidate = String(match[1] || '').trim()
    if (isLikelyLatexDraft(candidate)) {
      return candidate
    }
  }

  const documentClassIndex = raw.indexOf('\\documentclass')
  if (documentClassIndex >= 0) {
    const documentEndIndex = raw.lastIndexOf('\\end{document}')
    const candidate =
      documentEndIndex > documentClassIndex
        ? raw.slice(documentClassIndex, documentEndIndex + '\\end{document}'.length)
        : raw.slice(documentClassIndex)
    if (isLikelyLatexDraft(candidate)) {
      return candidate.trim()
    }
  }

  return ''
}

const isLikelySourceCode = (value?: string | null) => {
  const normalized = value?.trim() || ''
  if (!normalized) return false
  return /```|^\s*(import |from |def |class |function |const |let |var |#include|public class|if __name__ == ['"]__main__['"])/m.test(
    normalized
  )
}

const isLikelySlidesHtml = (value?: string | null) => {
  const normalized = value?.trim() || ''
  if (!normalized) return false
  return /<div[^>]+class="slide|<section|<h1|<h2/i.test(normalized)
}

const createStarterSlidesHtml = (projectName: string) => {
  const safeProjectName = escapeHtml(projectName)
  return [
    `<div class="slide title-slide" data-slide-id="slide-0" data-slide-type="title"><h1>${safeProjectName}</h1><p>项目启动简报</p></div>`,
    `<div class="slide content-slide" data-slide-id="slide-1" data-slide-type="content"><h2>研究目标</h2><ul><li>明确研究问题与应用场景</li><li>梳理方法路线与实验计划</li><li>搭建可迭代的论文与代码骨架</li></ul></div>`,
    `<div class="slide content-slide" data-slide-id="slide-2" data-slide-type="content"><h2>当前计划</h2><ul><li>一秒灵感：搭建主支路</li><li>一秒编程：生成 baseline</li><li>一秒写作：起草主文稿</li><li>一秒报告：整理汇报结构</li></ul></div>`
  ].join('\n')
}

type SelectedSlashProject = { id: string; name: string }

interface ResearchClawMiniViewProps {
  embedded?: boolean
  showHeader?: boolean
  showCloseButton?: boolean
}

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))

const splitStreamingReply = (value: string) => {
  const normalized = value.replace(/\r\n/g, '\n').trim()
  if (!normalized) return []

  const segments: string[] = []
  let buffer = ''

  for (const char of normalized) {
    buffer += char
    if (/[,\uFF0C\u3002\uFF01!\uFF1F?\uFF1B;\uFF1A:\n]/.test(char) || buffer.length >= 6) {
      segments.push(buffer)
      buffer = ''
    }
  }

  if (buffer) {
    segments.push(buffer)
  }

  return segments.length > 0 ? segments : [normalized]
}
const normalizeProjectName = (value: string) =>
  value
    .trim()
    .replace(/^[\s:\uFF1A"']+|[\s:\uFF1A"']+$/g, '')
    .replace(/[\r\n]+/g, ' ')
    .replace(
      /(?:[，,。；;：:]|\s)+(?:并且|并|然后|再|接着|顺便|同时)\s*(?:开始|继续|再|去|帮我|给我)?(?:做|写|生成|创建|新建|打开|推进)?(?:一秒)?(?:灵感|导图|思路|代码|编程|写作|论文|报告|PPT|ppt|幻灯片|图表|数据|文献).+$/i,
      ''
    )
    .replace(
      /(?:[，,。；;：:]|\s)+(?:开始|继续|去|帮我|给我)\s*(?:做|写|生成|创建|新建|打开|推进)?(?:一秒)?(?:灵感|导图|思路|代码|编程|写作|论文|报告|PPT|ppt|幻灯片|图表|数据|文献).+$/i,
      ''
    )
    .replace(/\s+(?:\u5e76\u4e14|\u5e76|\u7136\u540e|\u518d|\u63a5\u7740).+$/i, '')
    .replace(/[,\uFF0C\u3002\uFF1B;：:]+$/g, '')
    .trim()

const extractCreateProjectName = (input: string) => {
  const trimmed = input.trim()
  if (
    !trimmed ||
    /(?:\u600e\u4e48|\u5982\u4f55|\u4e3a\u4ec0\u4e48).*(?:\u521b\u5efa|\u65b0\u5efa)\u9879\u76ee/i.test(trimmed)
  ) {
    return null
  }

  const prefix =
    '(?:\\u8bf7\\s*)?(?:\\u5e2e\\u6211\\s*)?(?:\\u76f4\\u63a5\\s*)?(?:\\u9a6c\\u4e0a\\s*)?(?:\\u7acb\\u523b\\s*)?'
  const patterns = [
    new RegExp(
      `^${prefix}(?:\\u521b\\u5efa|\\u65b0\\u5efa)(?:\\u4e00\\u4e2a|\\u4e2a)?\\u9879\\u76ee(?:\\u53eb|\\u540d\\u4e3a|\\u4e3a|\\uFF1A|:)?\\s*(.+)$`,
      'i'
    ),
    new RegExp(
      `^${prefix}(?:\\u5f00\\u59cb|\\u542f\\u52a8)(?:\\u4e00\\u4e2a|\\u4e2a)?(?:\\u65b0\\u7684?|\\u65b0)?\\u9879\\u76ee(?:\\u53eb|\\u540d\\u4e3a|\\u4e3a|\\uFF1A|:)?\\s*(.+)$`,
      'i'
    ),
    new RegExp(`^${prefix}(?:\\u521b\\u5efa|\\u65b0\\u5efa)(?:\\u4e00\\u4e2a|\\u4e2a)?\\s*(.+?)\\u9879\\u76ee$`, 'i'),
    new RegExp(
      `^${prefix}(?:\\u628a|\\u5c06)?\\s*(.+?)\\s*(?:\\u8fd9\\u4e2a)?\\u9879\\u76ee(?:\\u521b\\u5efa|\\u65b0\\u5efa)(?:\\u51fa\\u6765|\\u4e00\\u4e0b)?$`,
      'i'
    ),
    new RegExp(
      `^${prefix}(?:\\u6211\\u60f3|\\u6211\\u8981)?(?:\\u505a|\\u5f00)(?:\\u4e00\\u4e2a|\\u4e2a)?(?:\\u65b0\\u7684?|\\u65b0)?\\u9879\\u76ee(?:\\u53eb|\\u540d\\u4e3a|\\u4e3a|\\uFF1A|:)?\\s*(.+)$`,
      'i'
    )
  ]

  for (const pattern of patterns) {
    const match = trimmed.match(pattern)
    const candidate = normalizeProjectName(match?.[1] || '')
    if (candidate) {
      return candidate
    }
  }

  return null
}
const buildAttachmentDispatchContext = (pendingFiles: FileMetadata[]) => {
  if (pendingFiles.length === 0) return ''

  const lines = ['以下附件已随本条消息一起发送，请务必结合附件内容回答，不要忽略附件：']
  pendingFiles.forEach((file, index) => {
    const rawExt = String(file.ext || '')
      .trim()
      .toLowerCase()
    const ext = rawExt && rawExt.startsWith('.') ? rawExt : rawExt ? `.${rawExt}` : ''
    const typeLabel = imageExts.includes(ext) ? '图片' : '附件'
    const name = file.origin_name || file.name || `${typeLabel}${index + 1}`
    lines.push(`- ${typeLabel}${index + 1}：${name}`)
  })

  if (
    pendingFiles.some((file) => {
      const rawExt = String(file.ext || '')
        .trim()
        .toLowerCase()
      const ext = rawExt && rawExt.startsWith('.') ? rawExt : rawExt ? `.${rawExt}` : ''
      return imageExts.includes(ext)
    })
  ) {
    lines.push('如果附件里有图片，请直接查看图片内容后再回答。')
  }

  return lines.join('\n')
}

const normalizeFolderReferencePath = (value: string) =>
  value
    .replace(/[\\/]+$/g, '')
    .replace(/\\/g, '/')
    .toLowerCase()

const getFolderReferenceName = (value: string) => {
  const normalized = value.replace(/[\\/]+$/g, '')
  const parts = normalized.split(/[\\/]/).filter(Boolean)
  return parts.at(-1) || normalized || '文件夹'
}

const normalizeAiImportProjectPath = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/g, '').toLowerCase()

const deriveAiImportProjectName = (projectPath: string) => {
  const normalized = projectPath.replace(/[\\/]+$/g, '')
  const folderName = normalized.split(/[\\/]/).filter(Boolean).at(-1)?.trim() || normalized.trim()
  const withoutTimestamp = folderName
    .replace(/[_-](?:19|20)\d{12,14}$/u, '')
    .replace(/[_-]\d{14}$/u, '')
    .trim()

  return withoutTimestamp || folderName || 'AI导入项目'
}

const buildFolderReferenceDispatchContext = (folderReferences: ResearchClawFolderReference[]) => {
  if (folderReferences.length === 0) return ''

  const paths = folderReferences.map((item) => item.path).filter(Boolean)
  if (paths.length === 1) {
    return `用户附加了文件夹：${paths[0]}`
  }

  return ['用户附加了文件夹：', ...paths.map((path) => `- ${path}`)].join('\n')
}

const SlashResourceButton: FC<{ onClick: () => void; disabled?: boolean }> = ({ onClick, disabled }) => (
  <Tooltip placement="top" title={i18n.t('openclaw.miniview.reference_resource')} mouseLeaveDelay={0} arrow>
    <SlashActionButton
      onClick={onClick}
      disabled={disabled}
      aria-label={i18n.t('openclaw.miniview.reference_resource')}>
      <SlashGlyph>/</SlashGlyph>
    </SlashActionButton>
  </Tooltip>
)

const QuickNavigationButton: FC<{ onClick: () => void }> = ({ onClick }) => (
  <Tooltip placement="top" title={i18n.t('openclaw.miniview.quick_nav')} mouseLeaveDelay={0} arrow>
    <QuickNavigationTextButton
      type="text"
      size="small"
      onClick={onClick}
      aria-label={i18n.t('openclaw.miniview.quick_nav')}>
      {i18n.t('openclaw.miniview.quick_nav')}
    </QuickNavigationTextButton>
  </Tooltip>
)

const FolderReferenceButton: FC<{ disabled?: boolean; onClick: () => void; active?: boolean }> = ({
  active,
  disabled,
  onClick
}) => (
  <Tooltip placement="top" title={i18n.t('openclaw.miniview.reference_folder_path')} mouseLeaveDelay={0} arrow>
    <SlashActionButton
      onClick={onClick}
      active={active}
      disabled={disabled}
      aria-label={i18n.t('openclaw.miniview.reference_folder_path')}>
      <FolderOpen size={18} />
    </SlashActionButton>
  </Tooltip>
)

const ResearchClawModeToggle: FC<{
  disabled?: boolean
  mode: ResearchClawMode
  onChange: (mode: ResearchClawMode) => void
}> = ({ disabled, mode, onChange }) => (
  <ResearchClawModeToggleContainer>
    <Segmented
      size="small"
      disabled={disabled}
      value={mode}
      onChange={(value) => onChange(value as ResearchClawMode)}
      options={RESEARCH_CLAW_MODES.map((key) => {
        const copy = getResearchClawModeText(key)
        return {
          value: key,
          label: (
            <Tooltip placement="top" mouseLeaveDelay={0} arrow title={copy.description}>
              <ResearchClawModeLabel>{copy.label}</ResearchClawModeLabel>
            </Tooltip>
          )
        }
      })}
    />
  </ResearchClawModeToggleContainer>
)

const ResearchClawMiniView: FC<ResearchClawMiniViewProps> = ({
  embedded = false,
  showHeader = true,
  showCloseButton = true
}) => {
  const dispatch = useAppDispatch()
  const quickPanelController = useQuickPanel()
  const quickAssistantId = useAppSelector((state) => state.llm.quickAssistantId)
  const { defaultModel, setDefaultModel, setQuickModel } = useDefaultModel()
  const imageModeEnabled = useAppSelector((state) => state.datahubAi.imageModeEnabled)
  const imageModeSettings = useAppSelector((state) => state.datahubAi.imageModeSettings)
  const imageModel = useAppSelector((state) => state.llm.imageModel)
  const isLoggedIn = useAppSelector((state) => state.auth.isLoggedIn)
  const researchClawTask = useAppSelector((state) => state.researchClaw.task)
  const contextScope = useAppSelector((state) => state.researchClaw.contextScope)
  const workspaceContext = useAppSelector((state) => state.workspaceContext)
  const activeProjectId = useAppSelector((state) => state.project.activeProjectId)
  const silentModeEnabled = useAppSelector((state) => state.researchClaw.silentModeEnabled)
  const currentStayProjectId = useMemo(
    () =>
      getResearchClawCurrentPageProjectId({
        project: { activeProjectId },
        researchClaw: { task: { currentStayRoute: researchClawTask.currentStayRoute } },
        workspaceContext
      }) || null,
    [activeProjectId, workspaceContext, researchClawTask.currentStayRoute]
  )
  const filesPath = useAppSelector((state) => state.runtime.filesPath)
  const userName = useAppSelector((state) => state.settings.userName)
  const globalOpenCodeMemoryConfig = useAppSelector(
    (state) => state.settings.openCodeMemory || DEFAULT_OPENCODE_MEMORY_GLOBAL_CONFIG
  )
  const authUser = useAppSelector((state) => state.auth.user)
  const {
    assistant: sharedAssistant,
    ready: sharedAssistantReady,
    model: safeAssistantModel
  } = useSafeAssistant(quickAssistantId)
  const [chatMode, setChatMode] = useState<OpenCodeChatMode>('vibe')
  const [pendingPlanHandoff, setPendingPlanHandoff] = useState<{
    agent: 'build' | 'plan'
    forceChatMode: OpenCodeChatMode
    prompt: string
    reason: 'custom-feedback' | 'implement'
  } | null>(null)
  const queueResearchClawAgentHandoff = useCallback(
    (input: {
      agent: 'build' | 'plan'
      prompt: string
      reason: 'custom-feedback' | 'implement'
      targetMode: OpenCodeChatMode
    }) => {
      setChatMode(input.targetMode)
      setPendingPlanHandoff({
        agent: input.agent,
        forceChatMode: input.targetMode,
        prompt: input.prompt,
        reason: input.reason
      })
    },
    []
  )
  const effectiveResearchClawModel = useMemo(
    () => (isValidModel(defaultModel) ? defaultModel : safeAssistantModel),
    [defaultModel, safeAssistantModel]
  )
  const researchClawOpenCodeModelId = useMemo(
    () =>
      isValidModel(effectiveResearchClawModel)
        ? buildOpenCodeModelId(effectiveResearchClawModel.id, effectiveResearchClawModel.provider)
        : '',
    [effectiveResearchClawModel]
  )
  const isImageModelReady = EasyIdeaAiService.isImageGenerationReady(imageModel)
  const isManagedImageModel = EasyIdeaAiService.isManagedImageModel(imageModel)
  const effectiveImageModeEnabled = imageModeEnabled && isImageModelReady && (!isManagedImageModel || isLoggedIn)

  const [activeTopic, setActiveTopic] = useState<ResearchClawTopicSummary | null>(null)
  const [sessionList, setSessionList] = useState<ResearchClawTopicSummary[]>([])
  const [isCreatingSession, setIsCreatingSession] = useState(false)
  const activeSessionMetadata = activeTopic?.researchClawMetadata || null
  const activeBoundScope =
    activeSessionMetadata?.boundScope || resolveResearchClawBoundScopeFromContextScope(contextScope)
  const isGlobalContextScope = activeBoundScope === 'global'
  const isSystemContextScope = activeBoundScope === 'system'
  const isProjectContextScope = activeBoundScope === 'project'
  const currentProjectId = isProjectContextScope ? activeSessionMetadata?.boundProjectId || currentStayProjectId : null
  const [isSessionReady, setIsSessionReady] = useState(false)
  const [input, setInput] = useState('')
  const [pendingUserPreview, setPendingUserPreview] = useState<string | null>(null)
  const [researchClawRevertedMessageId, setResearchClawRevertedMessageId] = useState<string | null>(null)
  const [revertingOpenCodeMessageId, setRevertingOpenCodeMessageId] = useState<string | null>(null)
  const [files, setFiles] = useState<FileMetadata[]>([])
  const [folderReferences, setFolderReferences] = useState<ResearchClawFolderReference[]>([])
  const [queuedFollowups, setQueuedFollowups] = useState<QueuedResearchClawFollowup[]>([])
  const [steeringFollowupIds, setSteeringFollowupIds] = useState<Set<string>>(() => new Set())
  const [assistantContext, setAssistantContext] = useState('')
  const [welcomeMessage, setWelcomeMessage] = useState('')
  const [isOutputted, setIsOutputted] = useState(true)
  const [isMiniWindowMaximized, setIsMiniWindowMaximized] = useState(false)
  const [availableProjects, setAvailableProjects] = useState<Project[]>([])
  const [availableProjectsLoaded, setAvailableProjectsLoaded] = useState(false)
  const [selectedSlashProject, setSelectedSlashProject] = useState<SelectedSlashProject | null>(null)
  const [selectedSlashReferences, setSelectedSlashReferences] = useState<SlashReferenceIndexItem[]>([])
  const [isSessionMenuOpen, setIsSessionMenuOpen] = useState(true)
  const [sessionSidebarWidth, setSessionSidebarWidth] = useState(RESEARCH_CLAW_SESSION_SIDEBAR_DEFAULT_WIDTH)
  const [isWorkflowMenuOpen, setIsWorkflowMenuOpen] = useState(false)
  const [selectedSkillMode, setSelectedSkillMode] = useState<ResearchClawSkillMode>('none')
  const [isLocalActionRunning, setIsLocalActionRunning] = useState(false)
  const [pendingDeleteTopicId, setPendingDeleteTopicId] = useState<string | null>(null)
  const [composerInstanceKey, setComposerInstanceKey] = useState(0)
  const storedDeepThinkPreference = useMemo(() => readResearchClawDeepThinkPreference(), [])
  const [deepThinkEnabled, setDeepThinkEnabled] = useState<boolean>(storedDeepThinkPreference ?? false)
  const researchClawDefaultFullAccessEnabled = useAppSelector((state) => state.researchClaw.fullAccessEnabled)
  const [conversationPermissionMode, setConversationPermissionMode] = useState<ConversationPermissionChoice>(
    DEFAULT_CONVERSATION_PERMISSION_CHOICE
  )
  const initialResearchPromptRef = useRef('')
  const deepThinkInitializedRef = useRef(false)
  const isComposingRef = useRef(false)
  const queuedFollowupsRef = useRef<QueuedResearchClawFollowup[]>([])
  const queuedAutoSendInFlightRef = useRef(false)
  const remoteCommandQueueRef = useRef<QueuedRemoteCommand[]>([])
  const localTaskQueueRef = useRef<QueuedLocalTask[]>([])
  // 用户手动选中的会话：排队任务不得把视图从用户当前手动选中的会话上抢走（避免点 A 又被切回 B）
  const userSelectedTopicIdRef = useRef<string | null>(null)
  const localTaskHiddenContextRef = useRef<Record<string, string>>({})
  const localTaskWorkingDirectoryRef = useRef<Record<string, string>>({})
  const remotePermissionBindingsRef = useRef<Record<string, RemoteQuestionBinding>>({})
  const remoteQuestionBindingsRef = useRef<Record<string, RemoteQuestionBinding>>({})
  const pendingRemoteCommandResponseRef = useRef<PendingRemoteCommandResponse | null>(null)
  const pendingRemoteCommandResponseTimerRef = useRef<number | null>(null)

  const sendRemoteCommandResult = useCallback((payload: ResearchClawRemoteCommandResultPayload) => {
    window.electron.ipcRenderer.send(IpcChannel.ResearchClaw_RemoteCommandResult, payload)
  }, [])

  const sendRemoteQuestionState = useCallback((payload: RemoteQuestionBinding) => {
    window.electron.ipcRenderer.send(IpcChannel.ResearchClaw_RemoteQuestionState, payload)
  }, [])

  const clearRemoteQuestionBinding = useCallback(
    (requestId: string) => {
      const binding = remoteQuestionBindingsRef.current[requestId]
      if (!binding) {
        return
      }

      sendRemoteQuestionState({
        ...binding,
        pendingPermission: null,
        pendingQuestion: null
      })
      delete remoteQuestionBindingsRef.current[requestId]
    },
    [sendRemoteQuestionState]
  )

  const clearRemotePermissionBinding = useCallback(
    (requestId: string) => {
      const binding = remotePermissionBindingsRef.current[requestId]
      if (!binding) {
        return
      }

      sendRemoteQuestionState({
        ...binding,
        pendingPermission: null,
        pendingQuestion: null
      })
      delete remotePermissionBindingsRef.current[requestId]
    },
    [sendRemoteQuestionState]
  )

  const clearPendingRemoteCommandResponseWatcher = useCallback(() => {
    if (pendingRemoteCommandResponseTimerRef.current !== null) {
      window.clearInterval(pendingRemoteCommandResponseTimerRef.current)
      pendingRemoteCommandResponseTimerRef.current = null
    }
  }, [])

  const flushPendingRemoteCommandResponse = useCallback(() => {
    const pending = pendingRemoteCommandResponseRef.current
    if (!pending) {
      clearPendingRemoteCommandResponseWatcher()
      return
    }

    const pendingQuestionRequest = selectSessionQuestionRequest(
      store.getState().openCodeSessionRequests,
      pending.surfaceSessionKey
    )
    if (pendingQuestionRequest) {
      const protocolText = buildResearchClawRemoteQuestionText(pendingQuestionRequest)
      if (pending.logicalSessionKey) {
        const binding: RemoteQuestionBinding = {
          channel: pending.channel,
          conversationId: pending.conversationId,
          logicalSessionKey: pending.logicalSessionKey,
          logicalSessionName: pending.logicalSessionName,
          pendingPermission: null,
          pendingQuestion: {
            protocolText,
            requestId: pendingQuestionRequest.id
          }
        }
        remoteQuestionBindingsRef.current[pendingQuestionRequest.id] = binding
        sendRemoteQuestionState(binding)
      }

      pendingRemoteCommandResponseRef.current = null
      clearPendingRemoteCommandResponseWatcher()
      sendRemoteCommandResult({
        requestId: pending.requestId,
        success: true,
        message: protocolText
      })
      return
    }

    const pendingPermissionRequest = selectSessionPermissionRequest(
      store.getState().openCodeSessionRequests,
      pending.surfaceSessionKey
    )
    if (pendingPermissionRequest) {
      const protocolText = buildResearchClawRemotePermissionText(pendingPermissionRequest)
      if (pending.logicalSessionKey) {
        const binding: RemoteQuestionBinding = {
          channel: pending.channel,
          conversationId: pending.conversationId,
          logicalSessionKey: pending.logicalSessionKey,
          logicalSessionName: pending.logicalSessionName,
          pendingPermission: {
            protocolText,
            requestId: pendingPermissionRequest.id
          },
          pendingQuestion: null
        }
        remotePermissionBindingsRef.current[pendingPermissionRequest.id] = binding
        sendRemoteQuestionState(binding)
      }

      pendingRemoteCommandResponseRef.current = null
      clearPendingRemoteCommandResponseWatcher()
      sendRemoteCommandResult({
        requestId: pending.requestId,
        success: true,
        message: protocolText
      })
      return
    }

    if (getOpenCodeSessionRunStateById(pending.surfaceSessionKey)) {
      return
    }

    const reply = extractRemoteAssistantReplyByAskId(pending.topicId, pending.userAskId)
    if (!reply && Date.now() - pending.createdAt < 1200) {
      return
    }

    pendingRemoteCommandResponseRef.current = null
    clearPendingRemoteCommandResponseWatcher()
    sendRemoteCommandResult({
      requestId: pending.requestId,
      success: true,
      message: reply || i18n.t('openclaw.miniview.remote_done')
    })
  }, [clearPendingRemoteCommandResponseWatcher, sendRemoteCommandResult, sendRemoteQuestionState])

  const ensurePendingRemoteCommandResponseWatcher = useCallback(() => {
    if (pendingRemoteCommandResponseTimerRef.current !== null) {
      return
    }

    pendingRemoteCommandResponseTimerRef.current = window.setInterval(() => {
      flushPendingRemoteCommandResponse()
    }, 250)
  }, [flushPendingRemoteCommandResponse])

  useEffect(() => {
    return () => {
      clearPendingRemoteCommandResponseWatcher()
    }
  }, [clearPendingRemoteCommandResponseWatcher])

  const sharedAssistantId = sharedAssistant?.id || 'default'
  const currentBoundProject = useMemo(() => {
    if (currentProjectId) {
      const projectById = availableProjects.find((project) => project.id === currentProjectId)
      if (projectById) {
        return projectById
      }
    }
    return null
  }, [availableProjects, currentProjectId])
  const currentStayProject = useMemo(() => {
    if (!currentStayProjectId) {
      return null
    }

    return availableProjects.find((project) => project.id === currentStayProjectId) || null
  }, [availableProjects, currentStayProjectId])
  const buildResearchClawMemoryConfig = useCallback(
    (project?: Project | null): OpenCodeMemoryConversationConfig => {
      const projectConfig = normalizeOpenCodeMemoryProjectConfig(project?.memoryConfig)
      return {
        globalConfig: globalOpenCodeMemoryConfig,
        projectConfig,
        projectId: project?.id,
        projectName: project?.name
      }
    },
    [globalOpenCodeMemoryConfig]
  )
  const applyActiveSessionMetadataPatch = useCallback(
    (patch: Partial<ResearchClawSessionMetadata>) => {
      if (!activeTopic?.id) {
        return null
      }

      const nextMetadata = patchResearchClawSessionMetadata(activeTopic.id, patch)
      setActiveTopic((current) =>
        current?.id === activeTopic.id ? { ...current, researchClawMetadata: nextMetadata } : current
      )
      setSessionList((current) =>
        current.map((topic) => (topic.id === activeTopic.id ? { ...topic, researchClawMetadata: nextMetadata } : topic))
      )
      return nextMetadata
    },
    [activeTopic?.id]
  )

  useEffect(() => {
    const nextSkillMode = resolveSessionSkillMode(activeSessionMetadata)
    setSelectedSkillMode((current) => (current === nextSkillMode ? current : nextSkillMode))
    if (nextSkillMode === 'full_process_research') {
      setChatMode('vibe')
    }
  }, [activeSessionMetadata, activeTopic?.id])

  useEffect(() => {
    const nextProjectId = currentProjectId || null
    const nextBoundProjectName = currentBoundProject?.name || activeSessionMetadata?.boundProjectName || null
    if (
      researchClawTask.currentProjectId === nextProjectId &&
      researchClawTask.boundProjectName === nextBoundProjectName
    ) {
      return
    }

    dispatch(
      setResearchClawTaskState({
        currentProjectId: nextProjectId,
        boundProjectName: nextBoundProjectName
      })
    )
  }, [
    activeSessionMetadata?.boundProjectName,
    currentBoundProject?.name,
    currentProjectId,
    dispatch,
    researchClawTask.boundProjectName,
    researchClawTask.currentProjectId
  ])
  const [currentProjectWorkingDirectory, setCurrentProjectWorkingDirectory] = useState<string | undefined>(undefined)
  const [currentProjectWorkingDirectoryResolved, setCurrentProjectWorkingDirectoryResolved] = useState(false)
  const showWorkflowFeature = RESEARCH_CLAW_WORKFLOW_UI_ENABLED
  const showDefaultModelSwitch = Boolean(defaultModel?.id && defaultModel?.provider)
  const effectiveResearchClawAssistantBase = useMemo(() => {
    if (!sharedAssistant || !isValidModel(effectiveResearchClawModel)) {
      return sharedAssistant
    }

    return {
      ...sharedAssistant,
      model: effectiveResearchClawModel
    }
  }, [effectiveResearchClawModel, sharedAssistant])
  const extensions = useMemo(() => Array.from(new Set([...documentExts, ...textExts, ...imageExts])), [])
  const { handlePaste } = usePasteHandler({
    draft: input,
    setDraft: setInput,
    accepts: extensions,
    addFiles: setFiles,
    longTextAsFile: true,
    longTextThreshold: 5000,
    translate: i18n.t.bind(i18n)
  })
  const effectiveReasoningEffort = useMemo(
    () => pickResearchClawReasoningEffort(effectiveResearchClawModel ?? undefined, deepThinkEnabled),
    [deepThinkEnabled, effectiveResearchClawModel]
  )
  const handleSelectResearchClawModel = useCallback(
    (model: Model) => {
      setDefaultModel(model)
      setQuickModel(model)
    },
    [setDefaultModel, setQuickModel]
  )
  const enableReasoning = Boolean(
    effectiveReasoningEffort && effectiveReasoningEffort !== 'none' && effectiveReasoningEffort !== 'default'
  )
  const enableWebSearch = true
  const currentStayLabel = workspaceContext.label || researchClawTask.currentStayLabel || ''
  const currentStayDisplayLabel = useMemo(
    () => formatCurrentStayDisplayLabel(currentStayLabel, workspaceContext.projectLabel),
    [currentStayLabel, workspaceContext.projectLabel]
  )
  const effectiveCurrentStayDisplayLabel = isProjectContextScope
    ? currentStayDisplayLabel
    : getResearchClawBoundScopeLabel(activeBoundScope)
  const effectiveCurrentRouteForContext = isProjectContextScope
    ? workspaceContext.route || researchClawTask.currentStayRoute || researchClawTask.currentRoute || ''
    : ''
  const effectiveBoundProjectName = isProjectContextScope
    ? currentBoundProject?.name || activeSessionMetadata?.boundProjectName || ''
    : ''

  useEffect(() => {
    if (!isProjectContextScope) {
      setCurrentProjectWorkingDirectory(undefined)
      setCurrentProjectWorkingDirectoryResolved(true)
      return
    }

    let cancelled = false
    setCurrentProjectWorkingDirectoryResolved(false)
    void resolveOpenCodeSurfaceWorkingDirectory({
      projectId: currentProjectId || currentBoundProject?.id || undefined,
      workingDirectory: activeSessionMetadata?.boundWorkingDirectory || currentBoundProject?.dataPath || undefined
    })
      .then((workspaceRoot) => {
        if (!cancelled) {
          setCurrentProjectWorkingDirectory(workspaceRoot)
          setCurrentProjectWorkingDirectoryResolved(true)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCurrentProjectWorkingDirectory(undefined)
          setCurrentProjectWorkingDirectoryResolved(true)
        }
      })

    return () => {
      cancelled = true
    }
  }, [
    activeSessionMetadata?.boundWorkingDirectory,
    currentBoundProject?.dataPath,
    currentBoundProject?.id,
    currentProjectId,
    isProjectContextScope
  ])
  const activeTopicWorkingDirectory = useMemo(() => {
    if (!isProjectContextScope) {
      return undefined
    }

    return (
      activeSessionMetadata?.boundWorkingDirectory?.trim() ||
      activeTopic?.sessionDirectory?.trim() ||
      currentProjectWorkingDirectory
    )
  }, [
    activeSessionMetadata?.boundWorkingDirectory,
    activeTopic?.sessionDirectory,
    currentProjectWorkingDirectory,
    isProjectContextScope
  ])

  const easyIdeaUserLanguageInstruction = buildEasyIdeaUserLanguageInstruction(i18n.resolvedLanguage || i18n.language)
  const runtimePromptContext = useMemo(() => {
    const lines = [
      '以下是当前科研Claw会话状态，请继续保持连续性：',
      easyIdeaUserLanguageInstruction,
      `当前会话ID：${activeTopic?.id || '未初始化'}`,
      `当前会话范围：${getResearchClawBoundScopeLabel(activeBoundScope)}`,
      `当前绑定项目：${effectiveBoundProjectName || '无'}`,
      `当前停留：${effectiveCurrentStayDisplayLabel || '无'}`,
      `当前路由：${effectiveCurrentRouteForContext || '无'}`,
      `待确认事项：${researchClawTask.pendingConfirmation || '无'}`,
      `静默模式：${silentModeEnabled ? '开启' : '关闭'}`,
      `深度思考：${enableReasoning ? '开启' : '关闭'}`,
      `联网：${enableWebSearch ? '开启' : '关闭'}`,
      `已引用资源：${selectedSlashReferences.length > 0 ? selectedSlashReferences.map((item) => item.title).join('、') : '无'}`
    ]
    if (RESEARCH_CLAW_EXPERIMENTAL_ROUTING_ENABLED) {
      lines.splice(3, 0, `当前全流程 Skill：${RESEARCH_CLAW_SKILL_MODE_LABEL[selectedSkillMode]}`)
    }
    return lines.join('\n')
  }, [
    activeTopic?.id,
    activeBoundScope,
    easyIdeaUserLanguageInstruction,
    effectiveBoundProjectName,
    effectiveCurrentRouteForContext,
    effectiveCurrentStayDisplayLabel,
    enableReasoning,
    enableWebSearch,
    selectedSkillMode,
    researchClawTask.pendingConfirmation,
    silentModeEnabled,
    selectedSlashReferences
  ])
  const researchPrompt = useMemo(
    () => buildResearchClawTopicPrompt(assistantContext, runtimePromptContext),
    [assistantContext, runtimePromptContext]
  )
  if (!initialResearchPromptRef.current) {
    initialResearchPromptRef.current = researchPrompt
  }
  const topic = activeTopic
  const combinedAssistantContext = useMemo(
    () => [assistantContext, runtimePromptContext].filter(Boolean).join('\n\n'),
    [assistantContext, runtimePromptContext]
  )
  const researchAssistant = useMemo(() => {
    if (!effectiveResearchClawAssistantBase) return null
    if (!topic) return null
    return buildResearchClawAssistant(effectiveResearchClawAssistantBase, combinedAssistantContext, topic, {
      enableWebSearch: true,
      reasoningEffort: effectiveReasoningEffort
    })
  }, [combinedAssistantContext, effectiveReasoningEffort, effectiveResearchClawAssistantBase, topic])
  const assistantForConversation = researchAssistant || effectiveResearchClawAssistantBase
  const sharedAssistantModel = assistantForConversation?.model
  const requireConversationAssistant = useCallback(() => {
    if (!assistantForConversation) {
      throw new Error('ResearchClaw assistant is unavailable')
    }
    return assistantForConversation
  }, [assistantForConversation])
  const activeTopicId = activeTopic?.id ?? null
  const activeTopicSurfaceKey = useMemo(
    () => (activeTopic?.id ? buildResearchClawOpenCodeSurfaceKey(activeTopic.id, chatMode) : null),
    [activeTopic?.id, chatMode]
  )
  const activeResearchClawOpenCodeSessionId = useAppSelector((state) =>
    activeTopicId ? resolveLatestOpenCodeSessionIdFromMessages(selectMessagesForTopic(state, activeTopicId)) : undefined
  )
  // 话题最初绑定的 OpenCode 会话可能因目录不匹配被主进程拒绝复用并分叉出新会话（真实落点
  // 会话已随每条消息记录在元数据里）。后续发送/追问/回退必须跟随最新真实会话，否则每轮都会
  // 再次分叉：上下文丢失、压缩压错会话、压缩后下一轮上下文大小也不会变化。
  const resolveEffectiveOpenCodeSessionId = useCallback((topicId: string) => {
    return resolveLatestOpenCodeSessionIdFromMessages(selectMessagesForTopic(store.getState(), topicId)) || topicId
  }, [])
  // 科研Claw 小窗：本轮失败时以 toast 提示（像通用 AI 助手一样），而不是只在消息历史里一闪而过。
  // 选择器只在「最新一条助手消息已出错且错误正文已就绪」时返回它的 id（原语值，避免重渲染抖动），
  // 这样也能避开「status 先变 ERROR、error 正文稍后才写入」的竞态。
  const erroredAssistantMessageId = useAppSelector((state) => {
    if (!activeTopicId) {
      return null
    }
    const messages = selectMessagesForTopic(state, activeTopicId)
    let latestAssistant: (typeof messages)[number] | null = null
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'assistant') {
        latestAssistant = messages[i]
        break
      }
    }
    if (!latestAssistant || latestAssistant.status !== AssistantMessageStatus.ERROR) {
      return null
    }
    for (const blockId of latestAssistant.blocks || []) {
      const block = state.messageBlocks.entities[blockId]
      if (
        block?.type === MessageBlockType.ERROR &&
        typeof block.error?.message === 'string' &&
        block.error.message.trim()
      ) {
        return latestAssistant.id
      }
    }
    return null
  })
  const lastToastedTurnErrorIdRef = useRef<string | null>(null)
  useEffect(() => {
    if (
      !erroredAssistantMessageId ||
      lastToastedTurnErrorIdRef.current === erroredAssistantMessageId ||
      !activeTopicId
    ) {
      return
    }
    const state = store.getState()
    const message = selectMessagesForTopic(state, activeTopicId).find((item) => item.id === erroredAssistantMessageId)
    if (!message) {
      return
    }
    let errorText = ''
    for (const blockId of message.blocks || []) {
      const block = state.messageBlocks.entities[blockId]
      if (block?.type === MessageBlockType.ERROR && typeof block.error?.message === 'string') {
        errorText = block.error.message.trim()
        if (errorText) {
          break
        }
      }
    }
    // 用户主动中断不算失败，不弹 toast。
    if (!errorText || /abort/iu.test(errorText)) {
      return
    }
    lastToastedTurnErrorIdRef.current = erroredAssistantMessageId
    window.toast.error({ description: errorText, timeout: TURN_ERROR_TOAST_DURATION_MS })
  }, [erroredAssistantMessageId, activeTopicId])
  const getLatestPlanText = useCallback(() => {
    if (!activeTopicId) {
      return ''
    }

    const state = store.getState()
    const latestAssistant = [...selectMessagesForTopic(state, activeTopicId)]
      .reverse()
      .find((message) => message.role === 'assistant')
    if (!latestAssistant) {
      return ''
    }

    const blocks = (latestAssistant.blocks || [])
      .map((blockId) => state.messageBlocks.entities[blockId])
      .filter((block): block is MessageBlock => !!block)
    return joinUserVisibleTextBlocks(blocks, {
      includeBlockTypes: [MessageBlockType.MAIN_TEXT, MessageBlockType.TRANSLATION, MessageBlockType.ERROR],
      sanitizeProtocolText: true
    })
  }, [activeTopicId])

  const handleResearchClawReplyQuestion = useCallback(
    async (request: OpenCodeSessionQuestionRequest, answers: string[][]) => {
      const decision = resolvePlanDecisionResponse(request, answers)
      const planText = request.easyidea?.planText || getLatestPlanText()

      if (decision || isLocalPlanDecisionRequest(request)) {
        try {
          const { handled } = await handleOpenCodePlanDecisionHandoff({
            callbacks: {
              markQuestionAsked: () => {
                dispatch(openCodeSessionRequestsActions.questionAsked(request))
              },
              markQuestionResolved: () => {
                dispatch(
                  openCodeSessionRequestsActions.questionResolved({
                    questionId: request.id,
                    sessionId: request.sessionID
                  })
                )
              },
              markRunFinished: () => {
                dispatch(
                  openCodeSessionRequestsActions.runFinished({
                    sessionId: request.sessionID
                  })
                )
              },
              markRunning: () => {
                dispatch(
                  openCodeSessionRequestsActions.runPhaseUpdated({
                    phase: 'running',
                    requestId: request.id,
                    sessionId: request.sessionID
                  })
                )
              },
              onLocalCustomFeedback: (feedback) => {
                queueResearchClawAgentHandoff({
                  agent: 'plan',
                  prompt: feedback,
                  reason: 'custom-feedback',
                  targetMode: 'plan'
                })
              },
              onLocalResolved: () => {
                logger.debug('Resolved local fallback plan question', {
                  decision: decision?.kind || 'unknown',
                  requestId: request.id,
                  sessionId: request.sessionID
                })
                clearRemoteQuestionBinding(request.id)
              },
              onRemoteReplySucceeded: () => {
                clearRemoteQuestionBinding(request.id)
              },
              queueBuildHandoff: (prompt) => {
                queueResearchClawAgentHandoff({
                  agent: 'build',
                  prompt,
                  reason: 'implement',
                  targetMode: 'vibe'
                })
              },
              replyQuestion: async () => {
                await window.api.openCodeConversation.replyQuestion({
                  answers,
                  requestId: request.id,
                  sessionId: request.sourceSessionID || request.sessionID,
                  workingDirectory: currentProjectWorkingDirectory
                })
              }
            },
            decision,
            planText,
            request
          })
          if (handled) {
            return
          }
        } catch (error) {
          window.toast.error(error instanceof Error ? error.message : i18n.t('openclaw.miniview.reply_question_failed'))
          return
        }
      }

      try {
        dispatch(
          openCodeSessionRequestsActions.questionResolved({
            questionId: request.id,
            sessionId: request.sessionID
          })
        )
        await window.api.openCodeConversation.replyQuestion({
          answers,
          requestId: request.id,
          sessionId: request.sourceSessionID || request.sessionID,
          workingDirectory: currentProjectWorkingDirectory
        })
        clearRemoteQuestionBinding(request.id)
      } catch (error) {
        dispatch(openCodeSessionRequestsActions.questionAsked(request))
        window.toast.error(error instanceof Error ? error.message : i18n.t('openclaw.miniview.reply_question_failed'))
      }
    },
    [
      clearRemoteQuestionBinding,
      currentProjectWorkingDirectory,
      dispatch,
      getLatestPlanText,
      queueResearchClawAgentHandoff
    ]
  )

  const handleResearchClawRejectQuestion = useCallback(
    async (request: OpenCodeSessionQuestionRequest) => {
      if (isLocalPlanDecisionRequest(request)) {
        dispatch(
          openCodeSessionRequestsActions.questionResolved({
            questionId: request.id,
            sessionId: request.sessionID
          })
        )
        clearRemoteQuestionBinding(request.id)
        return
      }

      try {
        dispatch(
          openCodeSessionRequestsActions.questionResolved({
            questionId: request.id,
            sessionId: request.sessionID
          })
        )
        await window.api.openCodeConversation.replyQuestion({
          reject: true,
          requestId: request.id,
          sessionId: request.sourceSessionID || request.sessionID,
          workingDirectory: currentProjectWorkingDirectory
        })
        clearRemoteQuestionBinding(request.id)
      } catch (error) {
        dispatch(openCodeSessionRequestsActions.questionAsked(request))
        window.toast.error(error instanceof Error ? error.message : i18n.t('openclaw.miniview.reject_question_failed'))
      }
    },
    [clearRemoteQuestionBinding, currentProjectWorkingDirectory, dispatch]
  )

  const handleRemoteQuestionCommand = useCallback(
    async (payload: ResearchClawRemoteCommandPayload, request: OpenCodeSessionQuestionRequest) => {
      const parsed = parseResearchClawRemoteQuestionReply(request, payload.text || '')
      if (parsed.type === 'invalid') {
        if (payload.requestId) {
          sendRemoteCommandResult({
            requestId: payload.requestId,
            success: true,
            message: parsed.message
          })
        }
        return
      }

      try {
        if (parsed.type === 'reject') {
          await handleResearchClawRejectQuestion(request)
          if (payload.requestId) {
            sendRemoteCommandResult({
              requestId: payload.requestId,
              success: true,
              message: i18n.t('openclaw.miniview.question_cancelled')
            })
          }
          return
        }

        await handleResearchClawReplyQuestion(request, parsed.answers)
        if (payload.requestId) {
          sendRemoteCommandResult({
            requestId: payload.requestId,
            success: true,
            message: i18n.t('openclaw.miniview.answer_received')
          })
        }
      } catch (error) {
        if (payload.requestId) {
          sendRemoteCommandResult({
            requestId: payload.requestId,
            success: false,
            message: error instanceof Error ? error.message : i18n.t('openclaw.miniview.handle_question_failed')
          })
        }
      }
    },
    [handleResearchClawRejectQuestion, handleResearchClawReplyQuestion, sendRemoteCommandResult]
  )

  const handleResearchClawReplyPermission = useCallback(
    async (request: OpenCodeSessionPermissionRequest, reply: 'always' | 'once' | 'reject') => {
      try {
        dispatch(
          openCodeSessionRequestsActions.permissionResolved({
            permissionId: request.id,
            sessionId: activeTopicSurfaceKey || request.sessionID
          })
        )
        await window.api.openCodeConversation.replyPermission({
          reply,
          requestId: request.id,
          sessionId: request.sourceSessionID || request.sessionID,
          workingDirectory: currentProjectWorkingDirectory
        })
        clearRemotePermissionBinding(request.id)
      } catch (error) {
        dispatch(openCodeSessionRequestsActions.permissionAsked(request))
        window.toast.error(error instanceof Error ? error.message : i18n.t('openclaw.miniview.reply_permission_failed'))
      }
    },
    [activeTopicSurfaceKey, clearRemotePermissionBinding, currentProjectWorkingDirectory, dispatch]
  )

  const handleRemotePermissionCommand = useCallback(
    async (payload: ResearchClawRemoteCommandPayload, request: OpenCodeSessionPermissionRequest) => {
      const parsed = parseResearchClawRemotePermissionReply(request, payload.text || '')
      if (parsed.type === 'invalid') {
        if (payload.requestId) {
          sendRemoteCommandResult({
            requestId: payload.requestId,
            success: true,
            message: parsed.message
          })
        }
        return
      }

      try {
        const reply = parsed.type === 'allow' ? 'always' : 'reject'
        await handleResearchClawReplyPermission(request, reply)
        if (payload.requestId) {
          sendRemoteCommandResult({
            requestId: payload.requestId,
            success: true,
            message:
              parsed.type === 'allow'
                ? i18n.t('openclaw.miniview.permission_allowed')
                : i18n.t('openclaw.miniview.permission_rejected')
          })
        }
      } catch (error) {
        if (payload.requestId) {
          sendRemoteCommandResult({
            requestId: payload.requestId,
            success: false,
            message: error instanceof Error ? error.message : i18n.t('openclaw.miniview.handle_permission_failed')
          })
        }
      }
    },
    [handleResearchClawReplyPermission, sendRemoteCommandResult]
  )

  const researchClawFullAccessEnabled = conversationPermissionMode === 'fullAccess'

  useEffect(() => {
    setConversationPermissionMode(
      getResearchClawConversationPermissionMode(activeTopicId, researchClawDefaultFullAccessEnabled)
    )
  }, [activeTopicId, researchClawDefaultFullAccessEnabled])

  const applyConversationPermissionMode = useCallback(
    (nextMode: ConversationPermissionChoice) => {
      setConversationPermissionMode(nextMode)
      if (activeTopicId) {
        setResearchClawConversationPermissionMode(activeTopicId, nextMode)
      }
    },
    [activeTopicId]
  )

  const handleConversationPermissionModeChange = useCallback(
    (nextMode: ConversationPermissionChoice) => {
      if (nextMode === conversationPermissionMode) {
        return
      }

      if (nextMode === 'fullAccess') {
        window.modal.confirm({
          title: i18n.t(
            'agent.conversationPermission.confirmFullAccess.title',
            'Enable Full Access for this conversation?'
          ),
          content: i18n.t(
            'agent.conversationPermission.confirmFullAccess.description',
            'Full Access lets this conversation continue without approval prompts. Use it only when you trust the current workspace and tools.'
          ),
          okText: i18n.t('agent.conversationPermission.confirmFullAccess.ok', 'Enable Full Access'),
          cancelText: i18n.t('common.cancel', 'Cancel'),
          centered: true,
          onOk: () => applyConversationPermissionMode(nextMode)
        })
        return
      }

      applyConversationPermissionMode(nextMode)
    },
    [applyConversationPermissionMode, conversationPermissionMode]
  )

  const selectedSkillLabel = getResearchClawSkillModeLabel(selectedSkillMode)
  const workflowStatusHint = i18n.t('openclaw.miniview.full_workflow_research', { name: selectedSkillLabel })
  const handleOpenCurrentStay = useCallback(() => {
    const targetRoute = workspaceContext.route || researchClawTask.currentStayRoute
    if (!targetRoute) {
      return
    }

    if (!embedded) {
      void window.api.miniWindow.hide()
    }

    void window.api.researchClaw.navigateMainWindow(targetRoute, { focus: true })
  }, [embedded, researchClawTask.currentStayRoute, workspaceContext.route])
  const deactivateManagedWorkflow = useCallback(async () => {
    setSelectedSkillMode('none')
    setIsWorkflowMenuOpen(false)
    applyActiveSessionMetadataPatch({ skillMode: undefined })

    dispatch(
      setResearchClawTaskState({
        status: 'idle',
        phase: 'idle',
        currentProjectId: null,
        boundProjectName: null,
        pendingConfirmation: null,
        autoRunEnabled: false,
        foregroundTakeoverActive: false
      })
    )
  }, [applyActiveSessionMetadataPatch, dispatch])
  const topicMessageId = topic?.id || ''
  const messages = useTopicMessages(topicMessageId)
  const loading = useAppSelector((state) =>
    topicMessageId ? (state.messages.loadingByTopic[topicMessageId] ?? false) : false
  )
  const pendingTopicQuestion = useAppSelector((state) => {
    if (!activeTopic?.id) {
      return null
    }

    const pending = findResearchClawPendingQuestionForTopic(state.openCodeSessionRequests, activeTopic.id)
    if (!pending) {
      return null
    }

    return {
      ...pending,
      queueCount: selectSessionQuestionQueueCount(state.openCodeSessionRequests, pending.surfaceSessionKey)
    }
  }, shallowEqual)
  const sessionQuestionRequest = pendingTopicQuestion?.request
  const sessionQuestionQueueCount = pendingTopicQuestion?.queueCount ?? 0
  const pendingTopicPermission = useAppSelector((state) => {
    if (!activeTopic?.id) {
      return null
    }

    const pending = findResearchClawPendingPermissionForTopic(state.openCodeSessionRequests, activeTopic.id)
    if (!pending) {
      return null
    }

    return {
      ...pending,
      queueCount: selectSessionPermissionQueueCount(state.openCodeSessionRequests, pending.surfaceSessionKey)
    }
  }, shallowEqual)
  const sessionPermissionRequest = pendingTopicPermission?.request
  const sessionPermissionQueueCount = pendingTopicPermission?.queueCount ?? 0
  const sessionRunState = useAppSelector((state) =>
    selectSessionRunState(state.openCodeSessionRequests, activeTopicSurfaceKey)
  )
  const openCodeSessionRequestState = useAppSelector((state) => state.openCodeSessionRequests)
  const getResearchClawHistoryStatus = useCallback(
    (targetTopic: ResearchClawTopicSummary) => {
      const surfaceKeys = (['vibe', 'plan'] as OpenCodeChatMode[]).map((mode) =>
        buildResearchClawOpenCodeSurfaceKey(targetTopic.id, mode)
      )

      for (const surfaceKey of surfaceKeys) {
        const questionCount = selectSessionQuestionQueueCount(openCodeSessionRequestState, surfaceKey)
        if (questionCount > 0) {
          return { label: i18n.t('openclaw.miniview.status_waiting_answer'), tone: 'question' as const }
        }

        const permissionCount = selectSessionPermissionQueueCount(openCodeSessionRequestState, surfaceKey)
        if (permissionCount > 0) {
          return { label: i18n.t('openclaw.miniview.status_waiting_permission'), tone: 'permission' as const }
        }
      }

      for (const surfaceKey of surfaceKeys) {
        const runState = selectSessionRunState(openCodeSessionRequestState, surfaceKey)
        if (runState) {
          return {
            label:
              runState.phase === 'cancelling'
                ? i18n.t('openclaw.miniview.status_stopping')
                : i18n.t('openclaw.miniview.status_running'),
            tone: 'running' as const
          }
        }
      }

      return undefined
    },
    [openCodeSessionRequestState]
  )
  const historySessionList = useMemo(() => {
    if (!activeTopic || sessionList.some((item) => item.id === activeTopic.id)) {
      return sessionList
    }

    return [activeTopic, ...sessionList]
  }, [activeTopic, sessionList])
  const historyGroups = useMemo(
    () =>
      buildResearchClawSessionHistoryGroups(historySessionList, getResearchClawHistoryStatus, {
        activeTopicId: activeTopicId || undefined,
        projects: availableProjects,
        projectsLoaded: availableProjectsLoaded
      }),
    [activeTopicId, availableProjects, availableProjectsLoaded, getResearchClawHistoryStatus, historySessionList]
  )
  const [contextMetrics, setContextMetrics] = useState(() => getOpenCodeContextMetrics([], researchClawOpenCodeModelId))
  const [researchClawCompacting, setResearchClawCompacting] = useState(false)
  const canCompactResearchClawSession =
    Boolean(activeResearchClawOpenCodeSessionId) &&
    isValidModel(effectiveResearchClawModel) &&
    Boolean(researchClawOpenCodeModelId) &&
    contextMetrics.source !== 'unavailable' &&
    !loading &&
    !isLocalActionRunning &&
    !sessionRunState

  const handleCompactResearchClawSession = useCallback(async () => {
    const sessionId = activeResearchClawOpenCodeSessionId?.trim()
    if (!sessionId || !researchClawOpenCodeModelId || researchClawCompacting) {
      return
    }

    setResearchClawCompacting(true)
    try {
      await compactOpenCodeSession({
        modelId: researchClawOpenCodeModelId,
        sessionId,
        workingDirectory: activeTopicWorkingDirectory
      })
      if (activeTopicId) {
        await refreshLatestOpenCodeAssistantMessage({
          sessionId,
          topicId: activeTopicId,
          workingDirectory: activeTopicWorkingDirectory
        }).catch(() => undefined)
      }
      window.toast.success(i18n.t(CONTEXT_COMPACTION_SUCCESS_TOAST))
    } catch (error) {
      logger.error('Failed to compact ResearchClaw OpenCode session', error as Error)
      window.toast.error(getContextCompactionErrorToast(error))
    } finally {
      setResearchClawCompacting(false)
    }
  }, [
    activeResearchClawOpenCodeSessionId,
    activeTopicId,
    activeTopicWorkingDirectory,
    researchClawOpenCodeModelId,
    researchClawCompacting
  ])

  useEffect(() => {
    let cancelled = false

    const syncFallbackContextMetrics = async () => {
      const baseContextMetrics = getOpenCodeContextMetrics([], researchClawOpenCodeModelId)
      const resolvedContextLimit = await resolveOpenCodeContextLimit(
        getOpenCodeContextMetricsModelId(baseContextMetrics, researchClawOpenCodeModelId)
      )
      const fallbackContextMetrics = applyOpenCodeResolvedContextLimit(baseContextMetrics, resolvedContextLimit)

      if (cancelled) {
        return
      }

      setContextMetrics((currentMetrics) => {
        const nextMetrics =
          currentMetrics.source === 'unavailable'
            ? fallbackContextMetrics
            : applyOpenCodeResolvedContextLimit(
                {
                  ...currentMetrics,
                  limitModelLabel: fallbackContextMetrics.limitModelLabel,
                  limitProviderLabel: fallbackContextMetrics.limitProviderLabel
                },
                resolvedContextLimit
              )

        return areOpenCodeContextMetricsEqual(currentMetrics, nextMetrics) ? currentMetrics : nextMetrics
      })
    }

    void syncFallbackContextMetrics()

    return () => {
      cancelled = true
    }
  }, [researchClawOpenCodeModelId])

  const handleOpenCodeContextMetricsChange = useCallback(
    (nextMetrics: ReturnType<typeof getOpenCodeContextMetrics>) => {
      setContextMetrics((currentMetrics) =>
        areOpenCodeContextMetricsEqual(currentMetrics, nextMetrics) ? currentMetrics : nextMetrics
      )
    },
    []
  )

  const contextUsagePercent = contextMetrics.usagePercent ?? 0
  const contextUsageTooltipTitle = useMemo(() => {
    if (
      contextMetrics.source === 'unavailable' ||
      contextMetrics.usagePercent === null ||
      contextMetrics.totalTokens === null
    ) {
      return i18n.t(
        'moduleChat.contextUsage.pending',
        'Waiting for the first completed reply to update real session context usage.'
      )
    }

    const lines = [
      i18n.t('moduleChat.contextUsage.summary', {
        count: contextMetrics.usagePercent,
        defaultValue: `Current session context usage ${contextMetrics.usagePercent}%`
      }),
      i18n.t('moduleChat.contextUsage.tokens', {
        limit: contextMetrics.contextLimit.toLocaleString(),
        total: contextMetrics.totalTokens.toLocaleString(),
        defaultValue: `Approx. ${contextMetrics.totalTokens.toLocaleString()} / ${contextMetrics.contextLimit.toLocaleString()} tokens`
      })
    ]

    if (contextMetrics.modelLabel) {
      const modelDisplay = contextMetrics.providerLabel
        ? `${contextMetrics.providerLabel} / ${contextMetrics.modelLabel}`
        : contextMetrics.modelLabel
      lines.push(
        i18n.t('moduleChat.contextUsage.model', {
          model: modelDisplay,
          defaultValue: `Model: ${modelDisplay}`
        })
      )

      const limitModelDisplay = contextMetrics.limitModelLabel
        ? contextMetrics.limitProviderLabel
          ? `${contextMetrics.limitProviderLabel} / ${contextMetrics.limitModelLabel}`
          : contextMetrics.limitModelLabel
        : undefined
      if (limitModelDisplay && limitModelDisplay !== modelDisplay) {
        lines.push(
          i18n.t('moduleChat.contextUsage.limitModel', {
            model: limitModelDisplay,
            defaultValue: `Context limit: ${limitModelDisplay}`
          })
        )
      }
    }

    return (
      <div>
        {lines.map((line) => (
          <div key={line}>{line}</div>
        ))}
      </div>
    )
  }, [contextMetrics])
  const streamingAskIds = useMemo(() => {
    const askIdSet = new Set<string>()
    for (const message of messages) {
      if (!message) continue
      if (message.status === 'processing' || message.status === 'pending') {
        if (message.askId) {
          askIdSet.add(message.askId)
        } else if (message.id) {
          askIdSet.add(message.id)
        }
      }
    }
    return Array.from(askIdSet)
  }, [messages])
  const hasComposerContent =
    input.trim().length > 0 || files.length > 0 || folderReferences.length > 0 || selectedSlashReferences.length > 0
  const canStopCurrentTurn = isResearchClawTurnStoppable({
    hasActiveOpenCodeRun: Boolean(sessionRunState),
    hasPendingPermission: Boolean(sessionPermissionRequest),
    hasPendingQuestion: Boolean(sessionQuestionRequest),
    isLocalActionRunning,
    loading,
    streamingAskCount: streamingAskIds.length
  })
  const todoPanelRunActive = loading || isLocalActionRunning || Boolean(sessionRunState) || streamingAskIds.length > 0
  const turnBusy = isResearchClawTurnBusy({
    hasActiveOpenCodeRun: Boolean(sessionRunState),
    isLocalActionRunning,
    loading,
    streamingAskCount: streamingAskIds.length
  })
  const [messageRenderBusy, setMessageRenderBusy] = useState(false)
  const handleMessageRenderBusyChange = useCallback((busy: boolean) => {
    setMessageRenderBusy((current) => (current === busy ? current : busy))
  }, [])
  const effectiveTurnBusy = turnBusy || messageRenderBusy

  // 小窗引导：不在打开时弹（用户一打开就要打字，引导会抢走焦点、字发不出去），
  // 等第一轮对话结束、输入框空着时再弹；引导期间一点输入框或开始打字就自动收起
  const miniTourStartedRef = useRef(false)
  const miniTourSawTurnRef = useRef(false)
  useEffect(() => {
    if (effectiveTurnBusy) {
      miniTourSawTurnRef.current = true
      return
    }
    if (miniTourStartedRef.current || !isSessionReady || !miniTourSawTurnRef.current || input.trim()) return
    const timer = window.setTimeout(() => {
      miniTourStartedRef.current = true
      void tourService.startTourWhenReady(
        'researchclaw-mini',
        getResearchClawMiniTourSteps(i18n.t),
        { allowClose: true, disableActiveInteraction: false },
        { dismissOnInputIn: '[data-tour="researchclaw-mini-composer"]' }
      )
    }, 1500)
    return () => window.clearTimeout(timer)
  }, [effectiveTurnBusy, input, isSessionReady])
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  useEffect(() => {
    if (!effectiveTurnBusy) {
      setElapsedSeconds(0)
      return
    }
    setElapsedSeconds(0)
    const timer = window.setInterval(() => setElapsedSeconds((seconds) => seconds + 1), 1000)
    return () => window.clearInterval(timer)
  }, [effectiveTurnBusy])

  const inputRef = useRef<InputRef | null>(null)
  // 截图问 AI：截图作为附件放进输入框并聚焦，不自动发送
  const screenshotAsk = useScreenshotAsk({
    surface: 'claw',
    draft: input,
    attachmentCount: files.length,
    onImage: async (image) => {
      const file = await window.api.file.get(image.path)
      if (file) setFiles((current) => [...current, file])
      inputRef.current?.focus()
    }
  })

  useEffect(() => {
    queuedFollowupsRef.current = queuedFollowups
  }, [queuedFollowups])

  useEffect(() => {
    setMessageRenderBusy(false)
  }, [activeTopicId])

  useEffect(() => {
    setResearchClawRevertedMessageId(null)
    setRevertingOpenCodeMessageId(null)
  }, [activeTopicId])

  const workflowMenuRef = useRef<HTMLDivElement | null>(null)
  const slashIndexCacheRef = useRef<Record<string, SlashReferenceIndexItem[]>>({})
  const lastLoadedTopicIdRef = useRef<string | null>(null)
  const suppressTopicBootstrapRef = useRef(false)
  const workflowInstructionRef = useRef('')
  const pendingComposerFocusTopicIdRef = useRef<string | null>(null)
  const pendingPreviewMessageIdRef = useRef<string | null>(null)
  const localAbortedAskIdsRef = useRef<Set<string>>(new Set())
  const localActionStopRequestedRef = useRef(false)
  const activeSlashQueryRef = useRef<SlashQueryMatch | null>(null)
  const currentStreamingAskIdRef = useRef('')
  const openCodeAbortControllersRef = useRef<Record<string, AbortController | undefined>>({})
  const getProjectLabel = useCallback((project: Project) => project.name?.trim() || '未命名项目', [])

  useEffect(() => {
    if (!loading && !isLocalActionRunning && streamingAskIds.length === 0 && !sessionRunState) {
      currentStreamingAskIdRef.current = ''
      if (activeTopicSurfaceKey) {
        delete openCodeAbortControllersRef.current[activeTopicSurfaceKey]
      }
    }
  }, [activeTopicSurfaceKey, isLocalActionRunning, loading, sessionRunState, streamingAskIds.length])

  useEffect(() => {
    const pendingPreviewMessageId = pendingPreviewMessageIdRef.current
    if (!pendingPreviewMessageId) {
      return
    }

    // Keep the sent-message preview bubble visible until the assistant actually starts
    // replying. On a NEW conversation the projected message list lags behind the optimistic
    // user message, so clearing the instant the id landed in redux left a gap where only the
    // empty "AI 正在生成中…" placeholder showed. Clearing on assistant-start bridges that gap —
    // by then the projected user message has rendered, so there is no duplicate bubble.
    const previewIndex = messages.findIndex((message) => message.id === pendingPreviewMessageId)
    const assistantStarted =
      previewIndex >= 0 && messages.slice(previewIndex + 1).some((message) => message.role === 'assistant')
    if (assistantStarted) {
      pendingPreviewMessageIdRef.current = null
      setPendingUserPreview(null)
    }
  }, [messages])

  useEffect(() => {
    requestAnimationFrame(() => {
      const textArea = (
        inputRef.current as (InputRef & { resizableTextArea?: { textArea?: HTMLTextAreaElement } }) | null
      )?.resizableTextArea?.textArea
      if (!textArea) return

      const wrapper = textArea.closest('.ant-input-textarea') as HTMLElement | null
      const computedStyle = window.getComputedStyle(textArea)
      const lineHeight = Number.parseFloat(computedStyle.lineHeight) || 27
      const minRows = 3
      const maxRows = isMiniWindowMaximized ? 10 : 6
      const minHeight = lineHeight * minRows
      const maxHeight = lineHeight * maxRows

      textArea.style.height = 'auto'
      textArea.style.width = '100%'
      textArea.style.minWidth = '0'
      const nextHeight = Math.max(minHeight, Math.min(textArea.scrollHeight, maxHeight))
      textArea.style.height = `${nextHeight}px`
      textArea.style.overflowY = textArea.scrollHeight > maxHeight ? 'auto' : 'hidden'

      if (wrapper) {
        wrapper.style.height = `${nextHeight}px`
        wrapper.style.width = '100%'
        wrapper.style.minWidth = '0'
      }
    })
  }, [composerInstanceKey, input, isMiniWindowMaximized])

  useEffect(() => {
    if (!embedded) {
      scheduleResearchClawSurfaceRefresh(0)
    }
  }, [embedded])

  useEffect(() => {
    if (!embedded) {
      scheduleResearchClawSurfaceRefresh(0)
    }
  }, [embedded, loading, isLocalActionRunning, streamingAskIds.length, isOutputted, messages.length])

  const focusComposerInput = useCallback((caretPosition?: number) => {
    requestAnimationFrame(() => {
      const textArea = (
        inputRef.current as (InputRef & { resizableTextArea?: { textArea?: HTMLTextAreaElement } }) | null
      )?.resizableTextArea?.textArea
      if (!textArea) return
      const nextCaret =
        typeof caretPosition === 'number' ? Math.min(caretPosition, textArea.value.length) : textArea.value.length
      textArea.focus()
      textArea.setSelectionRange(nextCaret, nextCaret)
    })
  }, [])

  const clearComposerDraft = useCallback(() => {
    setInput('')
    setFiles([])
    setFolderReferences([])
    setSelectedSlashReferences([])
    activeSlashQueryRef.current = null
  }, [])

  const handleResearchClawRevertResolved = useCallback(() => {
    setResearchClawRevertedMessageId(null)
  }, [])

  const enqueueFollowup = useCallback((followup: QueuedResearchClawFollowup) => {
    setQueuedFollowups((current) => [...current, followup])
  }, [])

  const removeQueuedFollowup = useCallback((id: string) => {
    setQueuedFollowups((current) => current.filter((item) => item.id !== id))
    setSteeringFollowupIds((current) => {
      if (!current.has(id)) return current
      const next = new Set(current)
      next.delete(id)
      return next
    })
  }, [])

  const editQueuedFollowup = useCallback(
    (id: string) => {
      const target = queuedFollowupsRef.current.find((item) => item.id === id)
      if (!target) return
      removeQueuedFollowup(id)
      setInput((current) => {
        const trimmed = current.trim()
        return trimmed ? `${current}${current.endsWith('\n') ? '' : '\n\n'}${target.text}` : target.text
      })
      setFiles((current) => [...current, ...target.files])
      setFolderReferences((current) => [...current, ...target.folderReferences])
      setSelectedSlashReferences((current) => [...current, ...target.selectedSlashReferences])
      if (target.selectedSlashProject) {
        setSelectedSlashProject(target.selectedSlashProject)
      }
      focusComposerInput()
    },
    [focusComposerInput, removeQueuedFollowup]
  )

  const createQueuedFollowupFromComposer = useCallback(
    (preset?: string, options?: ResearchClawSendOptions): QueuedResearchClawFollowup | null => {
      const normalizedInput = (preset ?? input).trim()
      const hasSlashReferences = selectedSlashReferences.length > 0 && !!selectedSlashProject?.id
      const hasFolderReferences = folderReferences.length > 0
      const hasFileAttachments = files.length > 0
      const fallbackMessage = hasSlashReferences
        ? '我已经收到你引用的项目资源，请基于这些资源继续推进。'
        : hasFolderReferences
          ? '我已经收到你引用的文件夹路径，请围绕这些位置继续推进。'
          : ''
      const nextInput = normalizedInput || fallbackMessage
      if (!nextInput && !hasSlashReferences && !hasFolderReferences && !hasFileAttachments) {
        return null
      }

      return {
        id: createResearchClawFollowupId(),
        agentOverride: options?.agentOverride,
        chatMode: options?.forceChatMode || chatMode,
        files: [...files],
        folderReferences: [...folderReferences],
        preview: buildResearchClawFollowupPreview(nextInput),
        selectedSlashProject,
        selectedSlashReferences: [...selectedSlashReferences],
        skillModeOverride: options?.skillModeOverride,
        text: nextInput
      }
    },
    [chatMode, files, folderReferences, input, selectedSlashProject, selectedSlashReferences]
  )

  const resetComposerForTopic = useCallback(
    (topicId?: string | null) => {
      const activeElement = document.activeElement as HTMLElement | null
      activeElement?.blur?.()
      clearComposerDraft()
      setComposerInstanceKey((current) => current + 1)
      pendingComposerFocusTopicIdRef.current = topicId || null
    },
    [clearComposerDraft]
  )

  const restoreComposerInteraction = useCallback(() => {
    quickPanelController.close()
    setIsWorkflowMenuOpen(false)

    const focusNow = () => {
      window.focus()
      focusComposerInput()
    }

    requestAnimationFrame(focusNow)
    window.setTimeout(focusNow, 80)
    window.setTimeout(focusNow, 260)
    window.setTimeout(focusNow, 1000)
  }, [focusComposerInput, quickPanelController])

  const refreshSessionList = useCallback(async () => {
    try {
      const topics = await listResearchClawTopics('', currentProjectWorkingDirectory)
      setSessionList(topics)
      return topics
    } catch (error) {
      logger.warn('Failed to refresh ResearchClaw session list', error as Error)
      return [] as ResearchClawTopicSummary[]
    }
  }, [currentProjectWorkingDirectory])

  const refreshAvailableProjects = useCallback(
    async (preferredProjectId?: string | null) => {
      const highlightedProjectId = preferredProjectId?.trim() || currentProjectId
      try {
        const projects = await ProjectService.list()
        const sorted = [...projects].sort((left, right) => {
          if (highlightedProjectId && left.id === highlightedProjectId) return -1
          if (highlightedProjectId && right.id === highlightedProjectId) return 1
          return new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime()
        })
        setAvailableProjects(sorted)
        setAvailableProjectsLoaded(true)
        return sorted
      } catch (error) {
        setAvailableProjectsLoaded(true)
        logger.warn('Failed to refresh ResearchClaw projects', error as Error)
        return [] as Project[]
      }
    },
    [currentProjectId]
  )

  useEffect(() => {
    const unsubscribe = EventEmitter.on(EVENT_NAMES.RESEARCH_CLAW_SESSION_METADATA_CHANGED, (payload: unknown) => {
      const event = payload as { metadata?: ResearchClawSessionMetadata; projectId?: string; sessionId?: string }
      const sessionId = typeof event.sessionId === 'string' ? event.sessionId.trim() : ''
      if (!sessionId) {
        return
      }

      const metadata = event.metadata
      if (metadata) {
        setActiveTopic((current) =>
          current?.id === sessionId ? { ...current, researchClawMetadata: metadata } : current
        )
        setSessionList((current) =>
          current.map((topic) => (topic.id === sessionId ? { ...topic, researchClawMetadata: metadata } : topic))
        )
      }

      const projectId = typeof event.projectId === 'string' ? event.projectId.trim() : ''
      void refreshAvailableProjects(projectId).then((projects) => {
        if (!projectId) {
          return
        }

        const project = projects.find((item) => item.id === projectId)
        if (project) {
          setSelectedSlashProject({ id: project.id, name: getProjectLabel(project) })
          setSelectedSlashReferences([])
        }
      })
      void refreshSessionList()
    })
    return () => unsubscribe()
  }, [getProjectLabel, refreshAvailableProjects, refreshSessionList])

  useEffect(() => {
    // EasyideaDomainSessionRename renames the OpenCode session (= topic.id) but only the
    // conversation surface that performed it (module-chat) was refreshing its list. The
    // ResearchClaw mini list/title stayed stale until the window was reopened. Update the
    // matching topic name immediately (optimistic) and reconcile from the backend.
    const unsubscribe = EventEmitter.on(EVENT_NAMES.OPEN_CODE_SESSION_RENAMED, (payload: unknown) => {
      const event = payload as OpenCodeSessionRenamedEvent
      const sessionId = typeof event.sessionId === 'string' ? event.sessionId.trim() : ''
      if (!sessionId) {
        return
      }

      const optimisticName = (event.title || event.storedTitle || '').trim()
      if (optimisticName) {
        setActiveTopic((current) => (current?.id === sessionId ? { ...current, name: optimisticName } : current))
        setSessionList((current) =>
          current.map((topic) => (topic.id === sessionId ? { ...topic, name: optimisticName } : topic))
        )
      }

      void refreshSessionList().then((topics) => {
        const refreshed = topics.find((topic) => topic.id === sessionId)
        if (refreshed) {
          setActiveTopic((current) => (current?.id === sessionId ? refreshed : current))
        }
      })
    })
    return () => unsubscribe()
  }, [refreshSessionList])

  useEffect(() => {
    // session_rename runs in the MAIN window's renderer, so its in-renderer Emittery event
    // never reaches this (mini) window. Main rebroadcasts it over IPC — feed it into the
    // local Emittery so the listener above refreshes the list without switching sessions.
    const remove = window.electron.ipcRenderer.on(IpcChannel.ResearchClaw_SessionRenamed, (_event, payload) => {
      void EventEmitter.emit(EVENT_NAMES.OPEN_CODE_SESSION_RENAMED, payload)
    })
    return () => remove?.()
  }, [])

  useEffect(() => {
    // 设置页里还原/彻底删除归档会话后（主窗口），自动刷新小窗会话列表
    const remove = window.electron.ipcRenderer.on(IpcChannel.OpenCodeConversation_SessionArchiveChanged, () => {
      void refreshSessionList()
    })
    return () => remove?.()
  }, [refreshSessionList])

  const switchToTopic = useCallback(
    async (nextTopic: ResearchClawTopicSummary, options: { force?: boolean } = {}) => {
      if (!options.force && nextTopic.id === activeTopic?.id) {
        setPendingDeleteTopicId(null)
        setIsWorkflowMenuOpen(false)
        setSelectedSkillMode(resolveSessionSkillMode(nextTopic.researchClawMetadata))
        setIsSessionMenuOpen(true)
        focusComposerInput()
        return
      }

      suppressTopicBootstrapRef.current = true
      setResearchClawActiveTopicId(nextTopic.id)
      lastLoadedTopicIdRef.current = null
      setIsSessionReady(false)
      await dispatch(loadTopicMessagesThunk(nextTopic.id, true))
      setActiveTopic(nextTopic)
      setPendingDeleteTopicId(null)
      setIsWorkflowMenuOpen(false)
      setSelectedSkillMode(resolveSessionSkillMode(nextTopic.researchClawMetadata))
      dispatch(
        setResearchClawTaskState({
          status: 'idle',
          phase: 'idle',
          currentProjectId: null,
          boundProjectName: null,
          pendingConfirmation: null,
          autoRunEnabled: false,
          foregroundTakeoverActive: false
        })
      )
      resetComposerForTopic(nextTopic.id)
      setTimeout(() => {
        suppressTopicBootstrapRef.current = false
      }, 0)
    },
    [activeTopic?.id, dispatch, focusComposerInput, resetComposerForTopic]
  )

  // "open the conversation" on a question of the daily mind map
  useClawTopicRequests(async (topicId) => {
    const known = sessionList.find((topic) => topic.id === topicId)
    const topic = known ?? (await refreshSessionList()).find((item) => item.id === topicId)
    if (topic) await switchToTopic(topic)
  })

  const handleCreateSession = useCallback(
    async (group?: ResearchClawSessionHistoryGroup<ResearchClawTopicSummary>) => {
      if (isCreatingSession) {
        return
      }

      const activeSessionHasMessages = messages.length > 0
      const hasDraftContent =
        !!input.trim() ||
        files.length > 0 ||
        folderReferences.length > 0 ||
        selectedSlashReferences.length > 0 ||
        !!pendingUserPreview
      const currentStayDefaultProject = contextScope === 'currentStay' ? currentStayProject : currentBoundProject
      const activeGroupMatchesRequest =
        group === undefined
          ? (contextScope === 'global' && activeSessionMetadata?.boundScope === 'global') ||
            (contextScope === 'system' && activeSessionMetadata?.boundScope === 'system') ||
            (contextScope === 'currentStay' &&
              (currentStayDefaultProject
                ? activeSessionMetadata?.boundScope === 'project' &&
                  (activeSessionMetadata?.boundProjectId || currentProjectId) === currentStayDefaultProject.id
                : activeSessionMetadata?.boundScope === 'global'))
          : (group.scope === 'global' && isGlobalContextScope) ||
            (group.scope === 'system' && isSystemContextScope) ||
            (group.scope === 'project' &&
              !!group.projectId &&
              group.projectId === (activeSessionMetadata?.boundProjectId || currentProjectId))

      if (
        activeTopic &&
        !activeSessionHasMessages &&
        !hasDraftContent &&
        activeGroupMatchesRequest &&
        !isLocalActionRunning
      ) {
        setIsSessionMenuOpen(true)
        focusComposerInput()
        return
      }

      const groupProject =
        group?.scope === 'project' && group.projectId
          ? availableProjects.find((project) => project.id === group.projectId) || null
          : null
      const createAsGlobal = group
        ? group.scope === 'global'
        : contextScope === 'global' || (contextScope === 'currentStay' && !currentStayDefaultProject)
      const createAsSystem = group ? group.scope === 'system' : contextScope === 'system'
      const createAsUnbound = createAsGlobal || createAsSystem
      const defaultProject = createAsUnbound ? null : groupProject || currentStayDefaultProject
      const nextWorkingDirectory = createAsUnbound
        ? undefined
        : group?.workingDirectory || currentProjectWorkingDirectory || defaultProject?.dataPath || undefined
      const nextMetadataDefaults = createAsGlobal
        ? { boundScope: 'global' as const }
        : createAsSystem
          ? { boundScope: 'system' as const }
          : {
              boundProjectId: group?.projectId || defaultProject?.id,
              boundProjectName: group?.label || defaultProject?.name?.trim() || undefined,
              boundScope: 'project' as const,
              boundWorkingDirectory: nextWorkingDirectory
            }
      setIsCreatingSession(true)
      try {
        const nextTopic = await createResearchClawTopic(
          sharedAssistantId,
          researchClawOpenCodeModelId,
          researchPrompt,
          undefined,
          nextWorkingDirectory,
          nextMetadataDefaults
        )
        await refreshSessionList()
        await switchToTopic(nextTopic)
        setIsSessionMenuOpen(true)
      } finally {
        setIsCreatingSession(false)
      }
    },
    [
      activeSessionMetadata?.boundProjectId,
      activeSessionMetadata?.boundScope,
      activeTopic,
      availableProjects,
      contextScope,
      currentBoundProject,
      currentProjectWorkingDirectory,
      currentProjectId,
      currentStayProject,
      files.length,
      focusComposerInput,
      folderReferences.length,
      input,
      isGlobalContextScope,
      isSystemContextScope,
      isLocalActionRunning,
      isCreatingSession,
      messages.length,
      pendingUserPreview,
      refreshSessionList,
      researchClawOpenCodeModelId,
      researchPrompt,
      selectedSlashReferences.length,
      sharedAssistantId,
      switchToTopic
    ]
  )

  const performDeleteTopic = useCallback(
    async (topicId: string) => {
      const deletingActiveTopic = activeTopic?.id === topicId
      const deletingTopic = sessionList.find((item) => item.id === topicId)
      const deletingTopicWorkingDirectory = deletingTopic?.sessionDirectory || currentProjectWorkingDirectory

      suppressTopicBootstrapRef.current = true
      quickPanelController.close()
      setPendingDeleteTopicId(null)
      setSessionList((current) => current.filter((item) => item.id !== topicId))
      dispatch(newMessagesActions.clearTopicMessages(topicId))

      if (deletingActiveTopic) {
        clearResearchClawActiveTopicId()
        lastLoadedTopicIdRef.current = null
        setIsSessionReady(false)
        setActiveTopic(null)
        resetComposerForTopic(null)
      }

      // "删除"语义改为归档：OpenCode 会话打 time_archived 标记，本地消息与元数据全部保留，
      // 可在设置的"已归档会话"里查看/导出/还原/彻底删除
      try {
        await setResearchClawTopicArchived(topicId, true, deletingTopicWorkingDirectory)
        window.toast.success(i18n.t('openclaw.miniview.session_archived', '会话已归档，可在设置的"已归档会话"中还原'))
      } catch (error) {
        logger.warn('Failed to archive ResearchClaw topic', error as Error)
        window.toast.error(
          error instanceof Error ? error.message : i18n.t('openclaw.miniview.session_archive_failed', '归档失败')
        )
      }

      let topics = await listResearchClawTopics('', currentProjectWorkingDirectory)
      let nextTopic = topics[0] || null
      if (!nextTopic) {
        nextTopic = await createResearchClawTopic(
          sharedAssistantId,
          researchClawOpenCodeModelId,
          researchPrompt,
          undefined,
          currentProjectWorkingDirectory
        )
        topics = await listResearchClawTopics('', currentProjectWorkingDirectory)
      }

      setSessionList(topics)

      if (deletingActiveTopic && nextTopic) {
        await switchToTopic(nextTopic)
        return
      }

      suppressTopicBootstrapRef.current = false
      restoreComposerInteraction()
    },
    [
      activeTopic?.id,
      currentProjectWorkingDirectory,
      dispatch,
      quickPanelController,
      researchClawOpenCodeModelId,
      researchPrompt,
      resetComposerForTopic,
      restoreComposerInteraction,
      sessionList,
      sharedAssistantId,
      switchToTopic
    ]
  )

  const requestDeleteSession = useCallback((targetTopic?: Topic | null) => {
    if (!targetTopic) return
    setPendingDeleteTopicId(targetTopic.id)
  }, [])

  const cancelDeleteSession = useCallback(() => {
    setPendingDeleteTopicId(null)
  }, [])

  const confirmDeleteSession = useCallback(
    async (targetTopic?: ResearchClawTopicSummary | null) => {
      if (!targetTopic) return
      setPendingDeleteTopicId(null)
      quickPanelController.close()
      await performDeleteTopic(targetTopic.id)
      restoreComposerInteraction()
      window.setTimeout(() => {
        window.focus()
        restoreComposerInteraction()
      }, 1000)
    },
    [performDeleteTopic, quickPanelController, restoreComposerInteraction]
  )

  const toggleSessionMenu = useCallback(() => {
    setIsWorkflowMenuOpen(false)
    setIsSessionMenuOpen((current) => {
      const next = !current
      if (!embedded) {
        void window.api.miniWindow.setResearchClawHistoryExpanded(next)
      }
      return next
    })
  }, [embedded])

  const handleSessionSidebarResizePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!isSessionMenuOpen) {
        return
      }

      event.preventDefault()
      event.stopPropagation()

      const startX = event.clientX
      const startWidth = sessionSidebarWidth
      const previousCursor = document.body.style.cursor
      const previousUserSelect = document.body.style.userSelect
      document.body.style.cursor = 'col-resize'
      document.body.style.userSelect = 'none'

      const handlePointerMove = (pointerEvent: PointerEvent) => {
        const viewportWidth = window.innerWidth || undefined
        setSessionSidebarWidth(
          clampResearchClawSessionSidebarWidth(startWidth + pointerEvent.clientX - startX, viewportWidth)
        )
      }

      const stopResize = () => {
        document.body.style.cursor = previousCursor
        document.body.style.userSelect = previousUserSelect
        window.removeEventListener('pointermove', handlePointerMove)
        window.removeEventListener('pointerup', stopResize)
        window.removeEventListener('pointercancel', stopResize)
      }

      window.addEventListener('pointermove', handlePointerMove)
      window.addEventListener('pointerup', stopResize)
      window.addEventListener('pointercancel', stopResize)
    },
    [isSessionMenuOpen, sessionSidebarWidth]
  )

  useEffect(() => {
    const handleResize = () => {
      setSessionSidebarWidth((current) => clampResearchClawSessionSidebarWidth(current, window.innerWidth || undefined))
    }

    handleResize()
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  const handleToggleSessionPin = useCallback((targetTopic: ResearchClawTopicSummary) => {
    const nextMetadata = patchResearchClawSessionMetadata(targetTopic.id, {
      pinned: !targetTopic.researchClawMetadata?.pinned
    })
    setSessionList((current) =>
      current.map((topic) => (topic.id === targetTopic.id ? { ...topic, researchClawMetadata: nextMetadata } : topic))
    )
    setActiveTopic((current) =>
      current?.id === targetTopic.id ? { ...current, researchClawMetadata: nextMetadata } : current
    )
  }, [])

  // 导出会话到用户指定位置（自包含 JSON）
  const handleExportSessionTopic = useCallback(
    async (topic: ResearchClawTopicSummary) => {
      try {
        // 话题的对话可能因目录变化分叉散落在多个 OpenCode 会话里（真实会话 id 随每条
        // 消息记录在元数据中），按时间顺序收集整条会话链，导出才是完整历史
        const sessionIds: string[] = [topic.id]
        let chainMessages = selectMessagesForTopic(store.getState(), topic.id)
        if (chainMessages.length === 0) {
          // 非活动/已归档话题的消息不在 store 里，从本地库读取
          chainMessages = ((await db.topics.get(topic.id))?.messages as typeof chainMessages | undefined) ?? []
        }
        for (const message of chainMessages) {
          const messageSessionId = getMessageOpenCodeSessionId(message)
          if (messageSessionId && !sessionIds.includes(messageSessionId)) {
            sessionIds.push(messageSessionId)
          }
        }
        const savePath = await exportOpenCodeSessionToFile({
          sessionId: topic.id,
          sessionIds,
          workingDirectory:
            topic.researchClawMetadata?.boundWorkingDirectory || currentProjectWorkingDirectory || undefined,
          title: topic.name || '科研Claw会话',
          surface: 'research-claw'
        })
        if (savePath) {
          window.toast.success(
            i18n.t('openclaw.miniview.session_exported', { defaultValue: '会话已导出：{{path}}', path: savePath })
          )
        }
      } catch (error) {
        window.toast.error(
          error instanceof Error ? error.message : i18n.t('openclaw.miniview.session_export_failed', '导出会话失败')
        )
      }
    },
    [currentProjectWorkingDirectory]
  )

  // 导入会话：新建话题接续；全量转写稿落盘，首条消息只注入有界摘录+文件指引（复用 localTask 隐藏上下文机制）
  const [isImportingSession, setIsImportingSession] = useState(false)
  const handleImportSessionTopic = useCallback(
    async (group?: ResearchClawSessionHistoryGroup<ResearchClawTopicSummary>) => {
      if (isImportingSession) return
      // 建话题（含 OpenCode 会话准备）可能耗时较久：按钮转圈 + 持久 toast（同 key 在结束时被结果替换）
      const importToastKey = `research-claw-import-session-${Date.now()}`
      try {
        const file = await pickSessionImportFile()
        if (!file) return
        setIsImportingSession(true)
        // 动态进度：同一个 key 持续原位更新（转圈图标 + 分阶段描述），结束时被成功/失败结果替换
        const showImportProgress = (description: string) =>
          window.toast.info({
            key: importToastKey,
            timeout: 0,
            icon: <SpinnerGap className="anticon-spin" size={16} weight="bold" />,
            title: i18n.t('openclaw.miniview.session_importing', {
              defaultValue: '正在导入「{{title}}」…',
              title: file.title
            }),
            description
          })
        showImportProgress(
          i18n.t('openclaw.miniview.session_import_step_parse', {
            defaultValue: '正在解析会话文件（共 {{count}} 条消息）…',
            count: file.messages.length
          })
        )
        // 目标归属：从某个项目组的导入按钮进入则绑定该组（项目/全局/系统），否则沿用当前项目
        const groupProject =
          group?.scope === 'project' && group.projectId
            ? availableProjects.find((project) => project.id === group.projectId) || null
            : null
        const importUnbound = group ? group.scope === 'global' || group.scope === 'system' : false
        const importWorkingDirectory = importUnbound
          ? undefined
          : group
            ? group.workingDirectory || groupProject?.dataPath || undefined
            : currentProjectWorkingDirectory || undefined
        const importMetadataDefaults = group
          ? group.scope === 'global'
            ? { boundScope: 'global' as const }
            : group.scope === 'system'
              ? { boundScope: 'system' as const }
              : {
                  boundProjectId: group.projectId || groupProject?.id,
                  boundProjectName: group.label || groupProject?.name?.trim() || undefined,
                  boundScope: 'project' as const,
                  boundWorkingDirectory: importWorkingDirectory
                }
          : undefined
        const transcript = buildImportedSessionTranscript(file)
        showImportProgress(i18n.t('openclaw.miniview.session_import_step_transcript', '正在写入转写稿…'))
        const transcriptFilePath = await writeImportedTranscriptFile({
          transcript,
          title: file.title,
          workingDirectory: importWorkingDirectory
        })
        const importedName = `导入 · ${file.title}`.slice(0, 40)
        showImportProgress(
          i18n.t('openclaw.miniview.session_import_step_session', '正在创建新会话（首次可能需要十几秒）…')
        )
        const topic = await createResearchClawTopic(
          sharedAssistantId,
          researchClawOpenCodeModelId,
          researchPrompt,
          importedName,
          importWorkingDirectory,
          importMetadataDefaults
        )
        localTaskHiddenContextRef.current[topic.id] = buildImportedSessionHiddenContext({
          transcript,
          transcriptFilePath,
          sourceTitle: file.title,
          messageCount: file.messages.length
        })
        // 把导入的历史物化为本地消息，切过去就能直接看到聊天记录
        const importedRecords = buildImportedStoreMessages(file, {
          assistantId: sharedAssistantId,
          topicId: topic.id
        })
        for (let index = 0; index < importedRecords.length; index += 1) {
          if (index % 20 === 0) {
            showImportProgress(
              i18n.t('openclaw.miniview.session_import_step_materialize', {
                defaultValue: '正在写入历史记录 {{done}}/{{total}}…',
                done: index,
                total: importedRecords.length
              })
            )
          }
          const record = importedRecords[index]
          await saveMessageAndBlocksToDB(topic.id, record.message, record.blocks)
        }
        showImportProgress(i18n.t('openclaw.miniview.session_import_step_finish', '正在打开会话…'))
        await refreshSessionList()
        await switchToTopic(topic)
        window.toast.success({
          key: importToastKey,
          title: i18n.t('openclaw.miniview.session_imported', {
            defaultValue: '已导入「{{title}}」并开启新会话，直接发送消息即可接续对话',
            title: file.title
          })
        })
      } catch (error) {
        window.toast.error({
          key: importToastKey,
          title:
            error instanceof Error ? error.message : i18n.t('openclaw.miniview.session_import_failed', '导入会话失败')
        })
      } finally {
        setIsImportingSession(false)
      }
    },
    [
      availableProjects,
      currentProjectWorkingDirectory,
      isImportingSession,
      researchClawOpenCodeModelId,
      researchPrompt,
      refreshSessionList,
      sharedAssistantId,
      switchToTopic
    ]
  )

  const handleRenameSession = useCallback(
    async (targetTopic: ResearchClawTopicSummary, title: string) => {
      const next = title.trim()
      if (!next || next === targetTopic.name) {
        return
      }
      const workingDirectory =
        targetTopic.sessionDirectory?.trim() ||
        targetTopic.researchClawMetadata?.boundWorkingDirectory ||
        currentProjectWorkingDirectory ||
        undefined
      try {
        // 手动改名走与工具相同的落地（更新 OpenCode 标题 + 标记已命名 + 广播），解除「AI 不调用就卡住」的限制
        const { storedTitle } = await renameOpenCodeSessionManually({
          sessionId: targetTopic.id,
          title: next,
          workingDirectory
        })
        setSessionList((current) =>
          current.map((topic) => (topic.id === targetTopic.id ? { ...topic, name: storedTitle } : topic))
        )
        setActiveTopic((current) => (current?.id === targetTopic.id ? { ...current, name: storedTitle } : current))
        window.toast?.success?.(i18n.t('common.saved'))
      } catch (error) {
        window.toast?.error?.(error instanceof Error ? error.message : i18n.t('openclaw.sidebar.rename_failed'))
      }
    },
    [currentProjectWorkingDirectory]
  )

  useEffect(() => {
    if (!isMiniWindowMaximized) {
      return
    }

    setIsSessionMenuOpen(true)
  }, [isMiniWindowMaximized])

  useEffect(() => {
    if (embedded) {
      return
    }

    void window.api.miniWindow.setResearchClawHistoryExpanded(isSessionMenuOpen)
  }, [embedded, isSessionMenuOpen])

  const toggleWorkflowMenu = useCallback(() => {
    setIsSessionMenuOpen(false)
    setIsWorkflowMenuOpen((current) => !current)
  }, [])

  const handleSelectWorkflowMode = useCallback(
    (mode: ResearchClawSkillMode) => {
      if (mode === 'none') {
        void deactivateManagedWorkflow()
        return
      }

      setChatMode('vibe')
      setSelectedSkillMode(mode)
      setIsWorkflowMenuOpen(false)
      applyActiveSessionMetadataPatch({ skillMode: mode })

      window.toast.success(i18n.t('openclaw.miniview.switched_to_full_workflow'))
    },
    [applyActiveSessionMetadataPatch, deactivateManagedWorkflow]
  )

  const researchClawMode = useMemo(
    () => resolveResearchClawMode({ chatMode, skillMode: selectedSkillMode }),
    [chatMode, selectedSkillMode]
  )
  const handleResearchClawModeChange = useCallback(
    (nextMode: ResearchClawMode) => {
      const nextState = getResearchClawModeState(nextMode)
      setChatMode(nextState.chatMode)

      if (nextState.skillMode === 'full_process_research') {
        handleSelectWorkflowMode('full_process_research')
        return
      }

      if (selectedSkillMode !== 'none') {
        void deactivateManagedWorkflow()
        return
      }

      setSelectedSkillMode('none')
      setIsWorkflowMenuOpen(false)
    },
    [deactivateManagedWorkflow, handleSelectWorkflowMode, selectedSkillMode]
  )

  const researchClawInputOptimization = useInputOptimization({
    text: input,
    setText: setInput,
    resetKey: activeTopicId || 'none',
    onTextUpdated: useCallback(() => focusComposerInput(), [focusComposerInput]),
    getContext: useCallback(
      () => ({
        surface: 'research-claw' as const,
        projectName: effectiveBoundProjectName || undefined,
        currentStay: effectiveCurrentStayDisplayLabel || undefined,
        contextScope:
          activeBoundScope === 'global' ? 'global' : activeBoundScope === 'system' ? 'system' : 'currentStay',
        researchClawMode: RESEARCH_CLAW_MODE_CONTEXT_LABEL[researchClawMode],
        slashReferenceTitles: selectedSlashReferences.map((item) => item.title),
        slashReferences: selectedSlashReferences.map((item) => ({
          title: item.title,
          moduleName: getSlashReferenceModuleLabel(item.moduleType),
          subtitle: item.subtitle,
          description: item.description,
          contextText: item.contextText
        })),
        attachments: files.map((file) => ({
          name: file.origin_name || file.name,
          ext: file.ext,
          type: file.type
        }))
      }),
      [
        effectiveBoundProjectName,
        effectiveCurrentStayDisplayLabel,
        activeBoundScope,
        files,
        researchClawMode,
        selectedSlashReferences
      ]
    )
  })

  const loadProjectSlashIndex = useCallback(async (projectId: string) => {
    const cached = slashIndexCacheRef.current[projectId]
    if (cached) return cached
    const items = await loadSlashReferenceIndex(projectId)
    slashIndexCacheRef.current[projectId] = items
    return items
  }, [])

  const updateActiveSlashQuery = useCallback((value: string, caret: number) => {
    activeSlashQueryRef.current = findSlashQuery(value, caret)
  }, [])

  const removeActiveSlashTriggerFromInput = useCallback(() => {
    const activeSlashQuery = activeSlashQueryRef.current
    if (!activeSlashQuery) {
      return false
    }

    const { text, caret } = replaceSlashQueryWithText(input, activeSlashQuery.start, activeSlashQuery.end)
    setInput(text)
    activeSlashQueryRef.current = null
    focusComposerInput(caret)
    return true
  }, [focusComposerInput, input])

  const openSlashReferencePicker = useCallback(
    async (project: Project, triggerInfo?: QuickPanelTriggerInfo) => {
      const projectName = getProjectLabel(project)
      const items = await loadProjectSlashIndex(project.id)
      const list: QuickPanelListItem[] = []

      for (const moduleType of SLASH_MODULE_ORDER) {
        const moduleItems = items.filter((item) => item.moduleType === moduleType)
        if (moduleItems.length === 0) continue
        list.push({
          label: getSlashReferenceModuleLabel(moduleType),
          description: `(${moduleItems.length})`,
          icon: '/',
          disabled: true
        })
        list.push(
          ...moduleItems.map((item) => ({
            label: item.title,
            description: item.subtitle || item.description || getSlashReferenceModuleLabel(item.moduleType),
            filterText: [item.title, item.subtitle, item.description, getSlashReferenceModuleLabel(item.moduleType)]
              .filter(Boolean)
              .join(' '),
            icon: '/',
            isSelected:
              selectedSlashProject?.id === project.id &&
              selectedSlashReferences.some((current) => current.key === item.key),
            action: () => {
              setSelectedSlashProject({ id: project.id, name: projectName })
              setSelectedSlashReferences((current) => {
                const base = selectedSlashProject?.id === project.id ? current : []
                if (base.some((currentItem) => currentItem.key === item.key)) return base
                return [...base, item]
              })
              removeActiveSlashTriggerFromInput()
            }
          }))
        )
      }

      quickPanelController.open({
        title: i18n.t('openclaw.miniview.slash_reference_title', { name: projectName }),
        list:
          list.length > 0
            ? list
            : [
                {
                  label: i18n.t('openclaw.miniview.no_reference_resource'),
                  description: i18n.t('openclaw.miniview.no_reference_content'),
                  icon: '/',
                  disabled: true
                }
              ],
        symbol: QuickPanelReservedSymbol.Root,
        triggerInfo,
        defaultIndex: Math.max(
          0,
          list.findIndex((item) => !item.disabled)
        ),
        pageSize: 9
      })
      focusComposerInput()
    },
    [
      focusComposerInput,
      getProjectLabel,
      loadProjectSlashIndex,
      quickPanelController,
      removeActiveSlashTriggerFromInput,
      selectedSlashProject?.id,
      selectedSlashReferences
    ]
  )

  const openSlashProjectPicker = useCallback(
    (triggerInfo: QuickPanelTriggerInfo) => {
      if (availableProjects.length === 0) {
        window.toast.info(i18n.t('openclaw.miniview.no_referenceable_project'))
        return
      }

      const projectItems: QuickPanelListItem[] = availableProjects.map((project) => {
        const projectName = getProjectLabel(project)
        return {
          label: projectName,
          description: project.dataPath || i18n.t('openclaw.miniview.no_project_dir'),
          filterText: [projectName, project.description, project.dataPath].filter(Boolean).join(' '),
          icon: '/',
          suffix: selectedSlashProject?.id === project.id ? i18n.t('openclaw.miniview.suffix_current') : undefined,
          isMenu: true,
          action: (options) => void openSlashReferencePicker(project, options.context.triggerInfo)
        }
      })

      quickPanelController.open({
        title: i18n.t('openclaw.miniview.pick_project_first'),
        list: projectItems,
        symbol: QuickPanelReservedSymbol.Root,
        triggerInfo,
        defaultIndex: Math.max(
          0,
          availableProjects.findIndex((project) => project.id === (selectedSlashProject?.id || currentProjectId))
        ),
        pageSize: 8,
        manageListExternally: true
      })
      focusComposerInput(typeof triggerInfo.position === 'number' ? triggerInfo.position + 1 : undefined)
    },
    [
      availableProjects,
      currentProjectId,
      focusComposerInput,
      getProjectLabel,
      openSlashReferencePicker,
      quickPanelController,
      selectedSlashProject?.id
    ]
  )

  const openSlashPickerFromButton = useCallback(() => {
    if (availableProjects.length === 0) {
      window.toast.info(i18n.t('openclaw.miniview.no_referenceable_project'))
      return
    }
    const textArea = (
      inputRef.current as (InputRef & { resizableTextArea?: { textArea?: HTMLTextAreaElement } }) | null
    )?.resizableTextArea?.textArea
    const selectionStart = textArea?.selectionStart ?? input.length
    const selectionEnd = textArea?.selectionEnd ?? selectionStart
    const result = insertSlashTrigger(input, selectionStart, selectionEnd)
    setInput(result.text)
    updateActiveSlashQuery(result.text, result.caret)
    openSlashProjectPicker({ type: 'input', position: result.slashIndex, originalText: result.text })
    focusComposerInput(result.caret)
  }, [availableProjects.length, focusComposerInput, input, openSlashProjectPicker, updateActiveSlashQuery])

  const openFolderReferencePicker = useCallback(async () => {
    try {
      const folderPath = await window.api.file.selectFolder()
      const normalizedPath = String(folderPath || '').trim()
      if (!normalizedPath) {
        return
      }

      setFolderReferences((current) => {
        const normalizedNext = normalizeFolderReferencePath(normalizedPath)
        if (current.some((item) => normalizeFolderReferencePath(item.path) === normalizedNext)) {
          window.toast.info(i18n.t('openclaw.miniview.folder_already_referenced'))
          return current
        }

        return [
          ...current,
          {
            id: uuid(),
            name: getFolderReferenceName(normalizedPath),
            path: normalizedPath
          }
        ]
      })
      focusComposerInput()
    } catch (error) {
      logger.warn('Failed to select folder reference for ResearchClaw', error as Error)
      window.toast.error(i18n.t('openclaw.miniview.select_folder_failed'))
    }
  }, [focusComposerInput])

  useEffect(() => {
    void ensureBuiltInModuleSkills().catch((error) => {
      logger.warn('Failed to ensure built-in module skills for ResearchClaw', error as Error)
    })
  }, [])

  useEffect(() => {
    // 只做初始引导：已有活跃会话时绝不重新 ensure/重载。依赖里的 currentStayProject/
    // currentBoundProject 是对象，停留刷新、全流程中 AI 建项目都会让身份变化触发本 effect，
    // 若此时对进行中的会话再跑 loadTopicMessagesThunk(force) 会把整段历史清掉。
    // 没有模型（未登录）时也不引导，等模型就绪后本 effect 会再次运行。
    if (
      !shouldBootstrapResearchClawTopic({
        workingDirectoryResolved: currentProjectWorkingDirectoryResolved,
        suppressed: suppressTopicBootstrapRef.current,
        hasActiveTopic: Boolean(activeTopic),
        modelId: researchClawOpenCodeModelId
      })
    ) {
      return
    }

    let active = true
    const init = async () => {
      const nextTopic = await ensureResearchClawTopic(
        sharedAssistantId,
        researchClawOpenCodeModelId,
        initialResearchPromptRef.current,
        undefined,
        currentProjectWorkingDirectory,
        contextScope === 'global'
          ? { boundScope: 'global' }
          : contextScope === 'system'
            ? { boundScope: 'system' }
            : {
                boundProjectId: currentStayProject?.id || currentBoundProject?.id || undefined,
                boundProjectName: currentStayProject?.name?.trim() || currentBoundProject?.name?.trim() || undefined,
                boundScope: 'project',
                boundWorkingDirectory:
                  currentProjectWorkingDirectory ||
                  currentStayProject?.dataPath ||
                  currentBoundProject?.dataPath ||
                  undefined
              }
      )
      if (!active || suppressTopicBootstrapRef.current) return
      await dispatch(loadTopicMessagesThunk(nextTopic.id, true))
      setActiveTopic(nextTopic)
      setSessionList((current) => (current.length > 0 ? current : [nextTopic]))
      void refreshSessionList()
    }
    void init().catch((error) => {
      if (!active) {
        return
      }
      logger.warn('Failed to initialize ResearchClaw topic', error as Error)
    })
    return () => {
      active = false
    }
  }, [
    activeTopic,
    contextScope,
    currentBoundProject,
    currentProjectWorkingDirectory,
    currentProjectWorkingDirectoryResolved,
    currentStayProject,
    dispatch,
    refreshSessionList,
    researchClawOpenCodeModelId,
    sharedAssistantId
  ])

  useEffect(() => {
    if (!activeTopic) return
    const shouldSyncAssistantId = activeTopic.assistantId !== sharedAssistantId
    const shouldSyncPrompt = !(activeTopic.prompt || '').trim()
    if (!shouldSyncAssistantId && !shouldSyncPrompt) return
    let canceled = false
    void touchResearchClawTopic(
      activeTopic.id,
      {
        assistantId: sharedAssistantId,
        prompt: shouldSyncPrompt ? researchPrompt : activeTopic.prompt
      },
      currentProjectWorkingDirectory
    ).then((nextTopic) => {
      if (canceled) return
      // Only swap in the new topic object when something this sync cares about actually
      // changed. touchResearchClawTopic always returns a fresh object, and activeTopic is
      // in this effect's deps, so an unconditional setActiveTopic re-arms the effect every
      // time — an infinite update loop whenever the synced fields are already settled
      // (e.g. researchPrompt is still empty during early init).
      setActiveTopic((current) => {
        if (
          current &&
          current.id === nextTopic.id &&
          current.assistantId === nextTopic.assistantId &&
          (current.prompt || '') === (nextTopic.prompt || '')
        ) {
          return current
        }
        return nextTopic
      })
      void refreshSessionList()
    })
    return () => {
      canceled = true
    }
  }, [
    activeTopic,
    currentProjectWorkingDirectory,
    activeTopic?.id,
    activeTopic?.assistantId,
    activeTopic?.prompt,
    refreshSessionList,
    researchPrompt,
    sharedAssistantId
  ])

  useEffect(() => {
    if (!activeTopicId) {
      setIsSessionReady(false)
      return
    }
    lastLoadedTopicIdRef.current = activeTopicId
    setIsSessionReady(true)
  }, [activeTopicId])

  useEffect(() => {
    if (!activeTopicId || !isSessionReady) return
    if (pendingComposerFocusTopicIdRef.current !== activeTopicId) return
    pendingComposerFocusTopicIdRef.current = null
    restoreComposerInteraction()
    window.setTimeout(() => {
      window.focus()
      restoreComposerInteraction()
    }, 1000)
  }, [isSessionReady, activeTopicId, restoreComposerInteraction])

  useEffect(() => {
    if (!isWorkflowMenuOpen) return

    const handleOutsideClick = (event: globalThis.MouseEvent) => {
      if (!workflowMenuRef.current?.contains(event.target as Node)) {
        setIsWorkflowMenuOpen(false)
      }
    }

    document.addEventListener('mousedown', handleOutsideClick)
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick)
    }
  }, [isWorkflowMenuOpen])

  useEffect(() => {
    if (embedded) return
    let active = true
    void window.api.miniWindow.isMaximized().then((maximized) => {
      if (active) setIsMiniWindowMaximized(maximized)
    })
    const dispose = window.api.miniWindow.onMaximizedChange((maximized) => setIsMiniWindowMaximized(maximized))
    return () => {
      active = false
      dispose()
    }
  }, [embedded])

  useEffect(() => {
    if (deepThinkInitializedRef.current) return
    if (storedDeepThinkPreference !== null) {
      deepThinkInitializedRef.current = true
      return
    }

    if (!sharedAssistant) return

    const derived = Boolean(
      sharedAssistant.settings?.reasoning_effort &&
        sharedAssistant.settings.reasoning_effort !== 'none' &&
        sharedAssistant.settings.reasoning_effort !== 'default'
    )
    setDeepThinkEnabled(derived)
    persistResearchClawDeepThinkPreference(derived)
    deepThinkInitializedRef.current = true
  }, [sharedAssistant, storedDeepThinkPreference])

  const handleToggleDeepThink = useCallback(
    (checked: boolean) => {
      persistResearchClawDeepThinkPreference(checked)
      setDeepThinkEnabled(checked)
      dispatch(setResearchClawTaskState({ deepThinkEnabled: checked }))
    },
    [dispatch]
  )

  const handleToggleSilentMode = useCallback(
    (checked: boolean) => {
      dispatch(setResearchClawSilentModeEnabled(checked))
    },
    [dispatch]
  )

  useEffect(() => {
    let active = true
    setAvailableProjectsLoaded(false)
    void ProjectService.list()
      .then((projects) => {
        if (!active) return
        const sorted = [...projects].sort((left, right) => {
          if (left.id === currentProjectId) return -1
          if (right.id === currentProjectId) return 1
          return new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime()
        })
        setAvailableProjects(sorted)
        setAvailableProjectsLoaded(true)
      })
      .catch((error) => {
        if (active) {
          setAvailableProjectsLoaded(true)
        }
        logger.warn('Failed to load ResearchClaw projects for slash reference', error as Error)
      })
    return () => {
      active = false
    }
  }, [currentProjectId])

  useEffect(() => {
    if (selectedSlashProject || !currentProjectId) return
    const currentProject = availableProjects.find((project) => project.id === currentProjectId)
    if (!currentProject) return
    setSelectedSlashProject({ id: currentProject.id, name: getProjectLabel(currentProject) })
  }, [availableProjects, currentProjectId, getProjectLabel, selectedSlashProject])

  useEffect(() => {
    dispatch(
      setResearchClawTaskState({
        deepThinkEnabled: deepThinkEnabled,
        selectedResourceIds: selectedSlashReferences.map((item) => item.key)
      })
    )
  }, [deepThinkEnabled, dispatch, selectedSlashReferences])

  useEffect(() => {
    let active = true
    const init = async () => {
      const displayName = userName?.trim() || authUser?.username?.trim() || ''
      const payload = await loadResearchClawWelcomeContext(displayName)
      if (!active) return
      setAssistantContext(payload.assistantContext)
      setWelcomeMessage(payload.welcomeMessage)
    }
    void init()
    return () => {
      active = false
    }
  }, [authUser?.username, userName])

  useEffect(() => {
    return
  }, [activeTopic, assistantForConversation, isSessionReady, messages.length, welcomeMessage])

  useEffect(() => {
    if (!loading) {
      setIsOutputted(true)
      return
    }
    const latestAssistantMessage = [...messages].reverse().find((message) => message.role === 'assistant')
    if (latestAssistantMessage && (latestAssistantMessage.blocks?.length ?? 0) > 0) {
      setIsOutputted(true)
    }
  }, [loading, messages])

  const appendTextAttachment = useCallback(async (file: FileMetadata, event: MouseEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.stopPropagation()
    try {
      const content = await window.api.file.readExternal(file.path, true)
      setInput((current) => (current.trim() ? `${current}${current.endsWith('\n') ? '' : '\n'}${content}` : content))
      setFiles((current) => current.filter((currentFile) => currentFile.id !== file.id))
    } catch (error) {
      logger.warn('Failed to append ResearchClaw attachment content', error as Error)
      window.toast.error(i18n.t('openclaw.miniview.read_file_failed'))
    }
  }, [])

  const appendLocalAssistantReply = useCallback(
    async (targetTopic: Topic, content: string, askId?: string) => {
      const assistantMessage = getAssistantMessage({ assistant: requireConversationAssistant(), topic: targetTopic })
      if (askId) {
        assistantMessage.askId = askId
      }

      const block = createMainTextBlock(assistantMessage.id, content, {
        status: MessageBlockStatus.SUCCESS
      })

      const persistedMessage = {
        ...assistantMessage,
        blocks: [block.id],
        status: AssistantMessageStatus.SUCCESS
      }

      dispatch(newMessagesActions.addMessage({ topicId: targetTopic.id, message: persistedMessage }))
      dispatch(upsertOneBlock(block))
    },
    [dispatch, requireConversationAssistant]
  )

  const appendStreamingAssistantReply = useCallback(
    async (targetTopic: Topic, content: string, askId?: string) => {
      const finalContent = content.trim()
      if (!finalContent) return null

      const assistantMessage = getAssistantMessage({ assistant: requireConversationAssistant(), topic: targetTopic })
      const effectiveAskId = askId || assistantMessage.id
      assistantMessage.askId = effectiveAskId
      localAbortedAskIdsRef.current.delete(effectiveAskId)

      const block = createMainTextBlock(assistantMessage.id, '', {
        status: MessageBlockStatus.STREAMING
      })

      const persistedMessage = {
        ...assistantMessage,
        blocks: [block.id],
        status: AssistantMessageStatus.PROCESSING
      }

      dispatch(newMessagesActions.addMessage({ topicId: targetTopic.id, message: persistedMessage }))
      dispatch(upsertOneBlock(block))

      let streamedContent = ''
      let wasAborted = false
      for (const segment of splitStreamingReply(finalContent)) {
        if (localAbortedAskIdsRef.current.has(effectiveAskId) || localActionStopRequestedRef.current) {
          wasAborted = true
          break
        }

        streamedContent += segment
        dispatch(
          updateOneBlock({
            id: block.id,
            changes: {
              content: streamedContent,
              status: MessageBlockStatus.STREAMING
            }
          })
        )
        setIsOutputted(true)
        await wait(streamedContent.length < 48 ? 22 : 14)

        if (localAbortedAskIdsRef.current.has(effectiveAskId) || localActionStopRequestedRef.current) {
          wasAborted = true
          break
        }
      }

      localAbortedAskIdsRef.current.delete(effectiveAskId)
      const settledContent = wasAborted
        ? streamedContent.trim() || i18n.t('openclaw.miniview.output_stopped')
        : finalContent

      dispatch(
        updateOneBlock({
          id: block.id,
          changes: {
            content: settledContent,
            status: MessageBlockStatus.SUCCESS
          }
        })
      )
      dispatch(
        newMessagesActions.updateMessage({
          topicId: targetTopic.id,
          messageId: persistedMessage.id,
          updates: {
            status: AssistantMessageStatus.SUCCESS,
            blocks: [block.id]
          }
        })
      )

      return assistantMessage
    },
    [dispatch, requireConversationAssistant]
  )

  const appendLocalWorkflowAssistantReply = useCallback(
    async (
      targetTopic: Topic,
      project: Project,
      step: ResearchWorkflowStep,
      executor: () => Promise<string>,
      askId?: string
    ) => {
      const assistantMessage = getAssistantMessage({ assistant: requireConversationAssistant(), topic: targetTopic })
      const effectiveAskId = askId || assistantMessage.id
      assistantMessage.askId = effectiveAskId

      const thinkingBlock = createThinkingBlock(
        assistantMessage.id,
        `正在分析你的请求，并准备执行${WORKFLOW_LABEL[step]}。`,
        {
          status: MessageBlockStatus.STREAMING,
          thinking_millsec: 0
        }
      )

      const toolResponse: NormalToolResponse = {
        id: uuid(),
        toolCallId: `researchclaw-local-${step}-${uuid()}`,
        tool: {
          id: `researchclaw-local-${step}`,
          name: RESEARCH_CLAW_LOCAL_TOOL_NAME[step],
          description: `科研Claw 本地${WORKFLOW_LABEL[step]}动作`,
          type: 'builtin'
        },
        arguments: {
          projectId: project.id,
          projectName: project.name,
          route: `/project/${project.id}/${step}`
        },
        status: 'invoking'
      }

      const toolBlock = createToolBlock(assistantMessage.id, toolResponse.id, {
        status: MessageBlockStatus.PROCESSING,
        toolName: toolResponse.tool.name,
        arguments: toolResponse.arguments as Record<string, unknown>,
        metadata: {
          rawMcpToolResponse: toolResponse as any
        }
      })

      const textBlock = createMainTextBlock(assistantMessage.id, '', {
        status: MessageBlockStatus.STREAMING
      })

      const persistedMessage = {
        ...assistantMessage,
        blocks: [thinkingBlock.id, toolBlock.id, textBlock.id],
        status: AssistantMessageStatus.PROCESSING
      }

      dispatch(newMessagesActions.addMessage({ topicId: targetTopic.id, message: persistedMessage }))
      dispatch(upsertManyBlocks([thinkingBlock, toolBlock, textBlock]))
      setIsOutputted(true)

      let finalReply = ''
      try {
        finalReply = (await executor()).trim()
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error)
        dispatch(
          updateOneBlock({
            id: thinkingBlock.id,
            changes: {
              content: `执行${WORKFLOW_LABEL[step]}时失败：${errorMessage}`,
              status: MessageBlockStatus.ERROR
            }
          })
        )
        dispatch(
          updateOneBlock({
            id: toolBlock.id,
            changes: {
              status: MessageBlockStatus.ERROR,
              metadata: {
                rawMcpToolResponse: {
                  ...toolResponse,
                  status: 'error',
                  response: { error: errorMessage }
                } as any
              }
            }
          })
        )
        dispatch(
          updateOneBlock({
            id: textBlock.id,
            changes: {
              content: `抱歉，执行${WORKFLOW_LABEL[step]}时失败了：${errorMessage}`,
              status: MessageBlockStatus.ERROR
            }
          })
        )
        dispatch(
          newMessagesActions.updateMessage({
            topicId: targetTopic.id,
            messageId: persistedMessage.id,
            updates: { status: AssistantMessageStatus.ERROR }
          })
        )
        throw error
      }

      dispatch(
        updateOneBlock({
          id: thinkingBlock.id,
          changes: {
            content: `我已经完成分析，并开始执行${WORKFLOW_LABEL[step]}。`,
            status: MessageBlockStatus.SUCCESS,
            thinking_millsec: 800
          }
        })
      )
      dispatch(
        updateOneBlock({
          id: toolBlock.id,
          changes: {
            status: MessageBlockStatus.SUCCESS,
            metadata: {
              rawMcpToolResponse: {
                ...toolResponse,
                status: 'done',
                response: { message: `已完成${WORKFLOW_LABEL[step]}` }
              } as any
            }
          }
        })
      )

      let streamedContent = ''
      for (const segment of splitStreamingReply(finalReply)) {
        streamedContent += segment
        dispatch(
          updateOneBlock({
            id: textBlock.id,
            changes: {
              content: streamedContent,
              status: MessageBlockStatus.STREAMING
            }
          })
        )
        await wait(streamedContent.length < 48 ? 22 : 14)
      }

      dispatch(
        updateOneBlock({
          id: textBlock.id,
          changes: {
            content: finalReply,
            status: MessageBlockStatus.SUCCESS
          }
        })
      )
      dispatch(
        newMessagesActions.updateMessage({
          topicId: targetTopic.id,
          messageId: persistedMessage.id,
          updates: {
            status: AssistantMessageStatus.SUCCESS,
            blocks: [thinkingBlock.id, toolBlock.id, textBlock.id]
          }
        })
      )

      return finalReply
    },
    [dispatch, requireConversationAssistant]
  )

  const runResearchClawAiText = useCallback(
    async (options: {
      systemPrompt: string
      userPrompt: string
      fallback: string
      projectId?: string
      moduleKey?: ProjectModuleKey
    }) => {
      const result = await EasyIdeaAiService.generate({
        systemPrompt: options.systemPrompt,
        userPrompt: options.userPrompt,
        stream: false,
        model: sharedAssistantModel,
        enableReasoning,
        enableWebSearch,
        projectId: options.projectId,
        moduleKey: options.moduleKey,
        allowLegacyFallback: false
      })

      return result.text.trim() || options.fallback
    },
    [enableReasoning, enableWebSearch, sharedAssistantModel]
  )

  const planLocalAction = useCallback(
    async (rawInput: string) => {
      const explicitProjectName = extractCreateProjectName(rawInput)

      const explicitStep = getRequestedWorkflowStep(rawInput)
      if (explicitStep && currentProjectId) {
        return {
          action: 'workflow_step',
          workflowStep: explicitStep,
          autoContinue: AUTO_WORKFLOW_PATTERN.test(rawInput)
        } satisfies ResearchClawActionPlan
      }

      const shouldAskPlanner =
        Boolean(explicitProjectName) ||
        CREATE_PROJECT_INTENT_PATTERN.test(rawInput) ||
        Boolean(researchClawTask.pendingConfirmation) ||
        Boolean(
          currentProjectId &&
            (AFFIRMATIVE_PATTERN.test(rawInput) || /继续|导图|灵感|代码|编程|写作|论文|报告|ppt|主支路/i.test(rawInput))
        )

      if (!shouldAskPlanner) {
        return null
      }

      const currentProject = availableProjects.find((project) => project.id === currentProjectId)
      const pendingStep = getPendingWorkflowStep(researchClawTask.pendingConfirmation)
      const result = await EasyIdeaAiService.generate({
        systemPrompt: [
          '你是 EasyIdea 科研Claw 的本地动作规划器。',
          easyIdeaUserLanguageInstruction,
          '你只负责判断当前用户输入是否应该触发 EasyIdea 内置动作。',
          '可选 action 只有：chat、create_project、workflow_step、request_project_name。',
          '当 action 不是 chat 时，reply 必须是一段符合当前 EasyIdea 用户语言的自然短句，先理解用户意图，再告诉用户你接下来会在 EasyIdea 里做什么。',
          '用户明确要求开始新建/创建项目且能确认项目名时，返回 create_project。',
          'projectName 只能填写简洁的项目题目本身，不要把“然后继续做导图/写代码/写作/报告”等后续动作写进项目名。',
          '用户表达继续、下一步、生成导图、代码、写作或报告，且当前已有项目时，返回 workflow_step。',
          '用户只说要创建项目但没有项目名时，返回 request_project_name。',
          '如果不该走本地动作，返回 chat，并把 reply 置空。',
          '不要输出模板腔，不要列点，不要输出“阶段一/步骤一”等字样。',
          '只输出严格 JSON，不要 Markdown，不要解释。',
          'JSON 格式：{"action":"chat|create_project|workflow_step|request_project_name","projectName":"","workflowStep":"idea|coding|writing|report","autoContinue":false,"reply":""}'
        ].join('\n'),
        userPrompt: [
          `当前项目：${currentProject?.name || '无'}`,
          `待确认步骤：${pendingStep || '无'}`,
          `显式项目名线索：${explicitProjectName || '无'}`,
          `当前输入：${rawInput}`
        ].join('\n'),
        stream: false,
        model: sharedAssistantModel,
        enableReasoning,
        enableWebSearch,
        allowLegacyFallback: false
      })

      const parsed = parseJsonPayload<ResearchClawActionPlan>(result.text)
      if (parsed?.action) {
        return {
          action: parsed.action,
          projectName: normalizeProjectName(explicitProjectName || parsed.projectName || ''),
          workflowStep: normalizeWorkflowStepValue(parsed.workflowStep) || undefined,
          autoContinue: Boolean(parsed.autoContinue),
          reply: typeof parsed.reply === 'string' ? parsed.reply.trim() : ''
        } satisfies ResearchClawActionPlan
      }

      if (explicitProjectName) {
        return {
          action: 'create_project',
          projectName: explicitProjectName,
          autoContinue: AUTO_WORKFLOW_PATTERN.test(rawInput),
          reply: ''
        } satisfies ResearchClawActionPlan
      }

      if (CREATE_PROJECT_INTENT_PATTERN.test(rawInput)) {
        return {
          action: 'request_project_name',
          autoContinue: false,
          reply: ''
        } satisfies ResearchClawActionPlan
      }

      return null
    },
    [
      availableProjects,
      currentProjectId,
      easyIdeaUserLanguageInstruction,
      enableReasoning,
      enableWebSearch,
      researchClawTask.pendingConfirmation,
      sharedAssistantModel
    ]
  )
  void planLocalAction

  const generateIdeaMapDraft = useCallback(
    async (project: Project) => {
      const fallback: IdeaMapDraft = {
        mainBranchTitle: `${project.name} 研究主线`,
        mainBranchDescription: '围绕当前项目建立第一版研究主支路。',
        children: [
          { label: '研究问题', description: '明确当前项目要解决的核心问题与应用场景。' },
          { label: '方法路线', description: '拆解 baseline、改进点和验证路径。' },
          { label: '实验设计', description: '列出数据、评价指标、对比实验与消融实验。' },
          { label: '写作切入点', description: '提前规划摘要、引言、方法与实验章节重点。' }
        ],
        reply: `我已经把 ${project.name} 的第一版研究主支路写进一秒灵感里了。`
      }

      const result = await EasyIdeaAiService.generate({
        systemPrompt:
          '你是科研选题与方案拆解助手，正在为 EasyIdea 的一秒灵感生成主支路。只输出严格 JSON：{"mainBranchTitle":"","mainBranchDescription":"","children":[{"label":"","description":""}],"reply":""}。',
        userPrompt: `项目名称：${project.name}\n用户意图：${workflowInstructionRef.current || project.name}`,
        stream: false,
        model: sharedAssistantModel,
        enableReasoning,
        enableWebSearch,
        projectId: project.id,
        moduleKey: 'idea',
        allowLegacyFallback: false
      })

      const parsed = parseJsonPayload<IdeaMapDraft>(result.text)
      if (!parsed) return fallback
      const children = Array.isArray(parsed.children)
        ? parsed.children
            .map((item) => ({ label: item?.label?.trim() || '', description: item?.description?.trim() || '' }))
            .filter((item) => item.label)
            .slice(0, 6)
        : []

      return {
        mainBranchTitle: parsed.mainBranchTitle?.trim() || fallback.mainBranchTitle,
        mainBranchDescription: parsed.mainBranchDescription?.trim() || fallback.mainBranchDescription,
        children: children.length > 0 ? children : fallback.children,
        reply: parsed.reply?.trim() || fallback.reply
      }
    },
    [enableReasoning, enableWebSearch, sharedAssistantModel]
  )

  const generateCodingDraft = useCallback(
    async (project: Project) => {
      const fallback: CodingDraft = {
        fileName: 'baseline_experiment.py',
        code: createStarterCode(project.name),
        reply: `我已经先为 ${project.name} 生成了一版 baseline 实验代码。`
      }

      const result = await EasyIdeaAiService.generate({
        systemPrompt:
          '你是科研实验代码助手，正在为 EasyIdea 的一秒编程生成 baseline。只输出严格 JSON：{"fileName":"baseline_experiment.py","code":"完整 Python 代码","reply":""}。',
        userPrompt: `项目名称：${project.name}\n用户意图：${workflowInstructionRef.current || project.name}`,
        stream: false,
        model: sharedAssistantModel,
        enableReasoning,
        enableWebSearch,
        projectId: project.id,
        moduleKey: 'coding',
        allowLegacyFallback: false
      })

      const parsed = parseJsonPayload<CodingDraft>(result.text)
      const normalizedCode = parsed?.code?.trim() || ''
      return {
        fileName: sanitizeCodeFileName(parsed?.fileName || fallback.fileName),
        code: isLikelySourceCode(normalizedCode) ? normalizedCode : fallback.code,
        reply: parsed?.reply?.trim() || fallback.reply
      }
    },
    [enableReasoning, enableWebSearch, sharedAssistantModel]
  )

  const generateWritingDraftByAi = useCallback(
    async (project: Project) => {
      const fallback: WritingDraft = {
        content: createStarterWritingDraft(project.name),
        reply: `我已经先为 ${project.name} 起了一版论文主文稿。`
      }

      let sourceMaterial = ''
      if (selectedSlashProject?.id === project.id && selectedSlashReferences.length > 0) {
        const referenceSections = await Promise.all(
          selectedSlashReferences
            .filter((item) => item.moduleType === 'references')
            .slice(0, 3)
            .map(async (item) => {
              const markdownInfo = await CrossModuleService.referencesGetMarkdown(item.itemId).catch(() => null)
              const markdownPath = String(markdownInfo?.markdownPath || '').trim()
              if (!markdownPath) return ''
              const fullText = String(
                (await window.api.fs.readText(markdownPath).catch(() => markdownInfo?.preview || '')) || ''
              ).trim()
              if (!fullText) return ''
              return [`## 文献：${markdownInfo?.title || item.title}`, fullText.slice(0, 12000)].join('\n')
            })
        )
        sourceMaterial = referenceSections.filter(Boolean).join('\n\n').slice(0, 24000)
      }

      const workflowInstruction = workflowInstructionRef.current.trim()

      const result = await EasyIdeaAiService.generate({
        systemPrompt: [
          '你是科研论文写作助手，正在为 EasyIdea 的一秒写作生成 main.tex。',
          '如果提供了参考文献 Markdown 正文，你必须基于这些原文生成，不要输出空泛占位段落。',
          '只输出严格 JSON：{"content":"完整 LaTeX 内容","reply":""}。'
        ].join(''),
        userPrompt: [
          `项目名称：${project.name}`,
          `用户意图：${workflowInstruction || project.name}`,
          sourceMaterial
            ? ['以下是已经提取好的参考文献 Markdown 正文，请严格基于这些内容生成 main.tex：', sourceMaterial].join(
                '\n\n'
              )
            : ''
        ]
          .filter(Boolean)
          .join('\n\n'),
        stream: false,
        model: sharedAssistantModel,
        enableReasoning,
        enableWebSearch,
        projectId: project.id,
        moduleKey: 'writing',
        allowLegacyFallback: false
      })

      const parsed = parseJsonPayload<WritingDraft>(result.text)
      const normalizedContent = extractLikelyLatexDraft(parsed?.content || result.text)
      if (!normalizedContent && (sourceMaterial || workflowInstruction)) {
        return {
          content: '',
          reply: '',
          error:
            '模型未返回有效的完整 LaTeX 文稿，本次未写入 main.tex。请在写作页继续重试，或让 AI 基于文献 Markdown 重新生成。',
          rawPreview: String(result.text || '')
            .trim()
            .slice(0, 1200)
        }
      }

      return {
        content: isLikelyLatexDraft(normalizedContent) ? normalizedContent : fallback.content,
        reply: parsed?.reply?.trim() || fallback.reply
      }
    },
    [enableReasoning, enableWebSearch, selectedSlashProject, selectedSlashReferences, sharedAssistantModel]
  )

  const generateReportDraft = useCallback(
    async (project: Project) => {
      const fallback: ReportDraft = {
        slidesHtml: createStarterSlidesHtml(project.name),
        reply: `我已经先为 ${project.name} 整理了一版汇报结构。`
      }

      const result = await EasyIdeaAiService.generate({
        systemPrompt:
          '你是科研汇报助手，正在为 EasyIdea 的一秒报告生成 slides HTML。只输出严格 JSON：{"slidesHtml":"HTML 片段","reply":""}。',
        userPrompt: `项目名称：${project.name}\n用户意图：${workflowInstructionRef.current || project.name}`,
        stream: false,
        model: sharedAssistantModel,
        enableReasoning,
        enableWebSearch,
        projectId: project.id,
        moduleKey: 'report',
        allowLegacyFallback: false
      })

      const parsed = parseJsonPayload<ReportDraft>(result.text)
      const normalizedSlidesHtml = parsed?.slidesHtml?.trim() || ''
      return {
        slidesHtml: isLikelySlidesHtml(normalizedSlidesHtml) ? normalizedSlidesHtml : fallback.slidesHtml,
        reply: parsed?.reply?.trim() || fallback.reply
      }
    },
    [enableReasoning, enableWebSearch, sharedAssistantModel]
  )

  const appendLocalUserMessage = useCallback(
    async (targetTopic: Topic, content: string, pendingFiles: FileMetadata[]) => {
      const uploadedFiles = await FileManager.uploadFiles(pendingFiles)
      const baseUserMessage: Parameters<typeof getUserMessage>[0] = {
        assistant: requireConversationAssistant(),
        topic: targetTopic,
        content
      }

      if (uploadedFiles) {
        baseUserMessage.files = uploadedFiles
      }

      baseUserMessage.usage = await estimateUserPromptUsage(baseUserMessage)

      const { message, blocks } = getUserMessage(baseUserMessage)
      dispatch(newMessagesActions.addMessage({ topicId: targetTopic.id, message }))
      dispatch(upsertManyBlocks(blocks))
      return message
    },
    [dispatch, requireConversationAssistant]
  )

  const navigateResearchClawRoute = useCallback(
    async (route: string, critical = true) => {
      const windowState = await window.api.researchClaw.getWindowState()
      const mainWindowVisible = Boolean(windowState?.visible) && !windowState?.minimized

      dispatch(
        setResearchClawTaskState({
          currentRoute: route,
          foregroundTakeoverActive: silentModeEnabled ? false : mainWindowVisible
        })
      )

      if (silentModeEnabled) {
        return
      }

      const shouldFocus = critical && (!mainWindowVisible || !windowState?.focused)
      await window.api.researchClaw.navigateMainWindow(route, { focus: shouldFocus })
    },
    [dispatch, silentModeEnabled]
  )

  const ensureAiImportedProjectRegistered = useCallback(
    async (params: { sourceFolder: string; targetTopic: Topic; askId: string }) => {
      const sourceFolder = params.sourceFolder.trim()
      if (!sourceFolder) {
        return
      }

      const normalizedSource = normalizeAiImportProjectPath(sourceFolder)
      const projects = await ProjectService.list()
      let project = projects.find((item) => normalizeAiImportProjectPath(item.dataPath || '') === normalizedSource)
      let createdByFallback = false

      if (!project) {
        const baseName = deriveAiImportProjectName(sourceFolder)
        const usedNames = new Set(projects.map((item) => getProjectLabel(item).trim().toLowerCase()).filter(Boolean))
        let nextName = baseName
        if (usedNames.has(nextName.trim().toLowerCase())) {
          let suffix = 2
          while (usedNames.has(`${baseName}-${suffix}`.toLowerCase())) {
            suffix += 1
          }
          nextName = `${baseName}-${suffix}`
        }

        project = await ProjectService.create({
          name: nextName,
          description: 'Imported by EasyIdea AI project organizer',
          dataPath: sourceFolder,
          adoptExisting: true,
          template: 'custom',
          language: 'zh',
          targetJournal: ''
        })
        createdByFallback = true
      }

      const projectLabel = getProjectLabel(project)
      const route = `/project/${project.id}/idea`
      const metadata = patchResearchClawSessionMetadata(params.targetTopic.id, {
        boundProjectId: project.id,
        boundProjectName: projectLabel,
        boundScope: 'project',
        boundWorkingDirectory: project.dataPath || sourceFolder,
        lastMessageContext: {
          label: projectLabel,
          projectId: project.id,
          projectName: projectLabel,
          route,
          scope: 'project',
          sentAt: new Date().toISOString(),
          workingDirectory: project.dataPath || sourceFolder
        }
      })

      setActiveTopic((current) =>
        current?.id === params.targetTopic.id ? { ...current, researchClawMetadata: metadata } : current
      )
      setSessionList((current) =>
        current.map((topic) =>
          topic.id === params.targetTopic.id ? { ...topic, researchClawMetadata: metadata } : topic
        )
      )
      dispatch(setResearchClawContextScope('currentStay'))
      dispatch(
        setResearchClawTaskState({
          status: 'completed',
          phase: 'completed',
          activeModule: 'idea',
          boundProjectName: projectLabel,
          currentProjectId: project.id,
          currentRoute: route,
          currentStayRoute: route,
          pendingConfirmation: null,
          foregroundTakeoverActive: false
        })
      )
      setSelectedSlashProject({ id: project.id, name: projectLabel })
      setSelectedSlashReferences([])

      await refreshAvailableProjects(project.id)
      await navigateResearchClawRoute(route, true)
      await refreshSessionList()

      if (createdByFallback) {
        await appendLocalAssistantReply(
          params.targetTopic,
          `我已经把“${projectLabel}”登记到 EasyIdea 项目列表，并完成初版存档。`,
          params.askId
        )
        window.toast.success(`已导入项目：${projectLabel}`)
      }
    },
    [
      appendLocalAssistantReply,
      dispatch,
      getProjectLabel,
      navigateResearchClawRoute,
      refreshAvailableProjects,
      refreshSessionList
    ]
  )

  const openQuickNavigationModulePicker = useCallback(
    (project: Project) => {
      const projectName = getProjectLabel(project)
      quickPanelController.open({
        title: i18n.t('openclaw.miniview.quick_nav_title', { name: projectName }),
        list: getResearchClawQuickNavModules().map((module) => ({
          label: module.label,
          description: module.description,
          filterText: `${module.label} ${module.description} ${projectName}`,
          icon: <SquaresFour />,
          action: () => {
            quickPanelController.close()
            void navigateResearchClawRoute(`/project/${project.id}/${module.moduleKey}`, true)
          }
        })),
        symbol: QuickPanelReservedSymbol.Root,
        pageSize: 8
      })
      focusComposerInput()
    },
    [focusComposerInput, getProjectLabel, navigateResearchClawRoute, quickPanelController]
  )

  const openQuickNavigationPicker = useCallback(() => {
    const currentProject = currentProjectId
      ? availableProjects.find((project) => project.id === currentProjectId)
      : null

    if (currentProject) {
      openQuickNavigationModulePicker(currentProject)
      return
    }

    if (availableProjects.length === 0) {
      window.toast.info(i18n.t('openclaw.miniview.no_openable_project'))
      void navigateResearchClawRoute('/projects?intent=researchclaw&triggerSource=mini_quick_nav', true)
      return
    }

    quickPanelController.open({
      title: i18n.t('openclaw.miniview.pick_project_to_open_module'),
      list: availableProjects.map((project) => {
        const projectName = getProjectLabel(project)
        return {
          label: projectName,
          description: project.dataPath || i18n.t('openclaw.miniview.no_project_dir'),
          filterText: [projectName, project.description, project.dataPath].filter(Boolean).join(' '),
          icon: <SquaresFour />,
          isMenu: true,
          action: () => openQuickNavigationModulePicker(project)
        }
      }),
      symbol: QuickPanelReservedSymbol.Root,
      defaultIndex: Math.max(
        0,
        availableProjects.findIndex((project) => project.id === activeProjectId)
      ),
      pageSize: 8,
      manageListExternally: true
    })
    focusComposerInput()
  }, [
    activeProjectId,
    availableProjects,
    currentProjectId,
    focusComposerInput,
    getProjectLabel,
    navigateResearchClawRoute,
    openQuickNavigationModulePicker,
    quickPanelController
  ])

  const ensureIdeaMapForProject = useCallback(async (project: Project, draft?: IdeaMapDraft) => {
    const existingMaps = await db.idea_maps.where('projectId').equals(project.id).toArray()
    let map = existingMaps[0]

    if (!map) {
      const mapId = uuid()
      const initialNodes = [
        {
          id: 'root',
          type: 'rootNode',
          position: { x: 400, y: 50 },
          data: { label: project.name }
        }
      ]

      map = {
        id: mapId,
        projectId: project.id,
        title: `${project.name} 导图`,
        nodesJson: JSON.stringify(initialNodes),
        edgesJson: '[]',
        mode: 'mindmap',
        mainBranchNodeId: undefined
      }

      await db.idea_maps.add(map as any)
      await window.api.ideamap.create({
        id: mapId,
        projectId: project.id,
        title: `${project.name} 导图`,
        initialNodes: initialNodes as any,
        initialEdges: []
      })
    }

    if (!map.mainBranchNodeId) {
      const mainNodeId = await CrossModuleService.ideaAddNode(map.id, 'root', {
        label: draft?.mainBranchTitle?.trim() || `${project.name} 研究主线`,
        description: draft?.mainBranchDescription?.trim() || '围绕当前项目建立第一版研究主支路。'
      })

      if (mainNodeId) {
        const children =
          Array.isArray(draft?.children) && draft.children.length > 0
            ? draft.children
            : [
                { label: '研究目标', description: '明确问题定义、应用场景与预期贡献。' },
                { label: '数据方案', description: '整理可用数据、采集策略与预处理思路。' },
                { label: '方法路线', description: '搭建 baseline 与后续改进方向。' },
                { label: '实验计划', description: '列出评价指标、对比实验和消融实验。' }
              ]

        for (const child of children) {
          if (!child?.label?.trim()) continue
          await CrossModuleService.ideaAddNode(map.id, mainNodeId, {
            label: child.label.trim(),
            description: child.description?.trim() || ''
          })
        }

        await db.idea_maps.update(map.id, { mainBranchNodeId: mainNodeId })
        await window.api.ideamap.update(map.id, { mainBranchNodeId: mainNodeId })
        map.mainBranchNodeId = mainNodeId
      }
    }

    return map
  }, [])

  const ensureMainWritingItem = useCallback(async (project: Project): Promise<WritingItem> => {
    return ensureProjectMainWritingItem(project)
  }, [])

  const ensureMainReportItem = useCallback(async (project: Project): Promise<ReportItem> => {
    const items = await db.report_items.where('projectId').equals(project.id).toArray()
    const existingMainItem = items.find((item) => item.itemType === 'main')
    if (existingMainItem) {
      return existingMainItem
    }

    const newItem: ReportItem = {
      id: uuid(),
      projectId: project.id,
      itemType: 'main',
      title: 'Main Presentation',
      createdAt: new Date().toISOString()
    }

    await db.report_items.add(newItem)
    return newItem
  }, [])

  const runWorkflowStep = useCallback(
    async (project: Project, step: ResearchWorkflowStep) => {
      const route = `/project/${project.id}/${step}`

      dispatch(
        setResearchClawTaskState({
          status: 'running',
          phase: step === 'idea' ? 'building_idea_map' : step,
          currentProjectId: project.id,
          currentRoute: route,
          pendingConfirmation: null
        })
      )

      await navigateResearchClawRoute(route, true)

      if (!embedded) {
        setTimeout(() => {
          void window.api.researchClaw.showDialogWindow()
        }, 140)
      }

      if (step === 'idea') {
        const draft = await generateIdeaMapDraft(project)
        await ensureIdeaMapForProject(project, draft)
        return draft.reply || `我已经把 ${project.name} 的第一版研究主支路写进一秒灵感里了。`
      }

      if (step === 'coding') {
        const draft = await generateCodingDraft(project)
        const fileName = sanitizeCodeFileName(draft.fileName)
        const workspace = await CodingWorkspaceGateway.getActiveWorkspace(project.id, project.dataPath)
        const codeFilePath = `${workspace.rootPath}/${fileName}`
        let existingCode = ''
        try {
          existingCode = (await CodingWorkspaceGateway.readFile(project.id, project.dataPath, codeFilePath)) || ''
        } catch {
          existingCode = ''
        }
        if (!existingCode.trim()) {
          await CrossModuleService.codingCreateFile(
            project.id,
            project.dataPath,
            fileName,
            draft.code || createStarterCode(project.name)
          )
        }
        return draft.reply || `我已经先为 ${project.name} 生成了一版 baseline 实验代码。`
      }

      if (step === 'writing') {
        const writingItem = await ensureMainWritingItem(project)
        const existingContent = await CrossModuleService.writingGetContent(writingItem.id)
        if (!existingContent.trim()) {
          const draft = await generateWritingDraftByAi(project)
          if (draft.content?.trim()) {
            const writeOk = await CrossModuleService.writingUpdateContent(writingItem.id, draft.content)
            const persistedContent = writeOk ? await CrossModuleService.writingGetContent(writingItem.id) : ''
            if (writeOk && persistedContent.trim()) {
              return draft.reply || `我已经先为 ${project.name} 起了一版论文主文稿。`
            }
          }

          return `我已经切到 ${project.name} 的一秒写作页，但${draft.error || '自动起草失败，main.tex 未写入有效内容。'}`
        }
        return `我已经切到 ${project.name} 的一秒写作页了。`
      }

      const reportItem = await ensureMainReportItem(project)
      const latestReportItem = await db.report_items.get(reportItem.id)
      if (!latestReportItem?.slidesHtml?.trim() && !latestReportItem?.slidesJson?.trim()) {
        const draft = await generateReportDraft(project)
        await CrossModuleService.reportUpdateSlides(
          reportItem.id,
          draft.slidesHtml || createStarterSlidesHtml(project.name)
        )
        return draft.reply || `我已经先为 ${project.name} 整理了一版汇报结构。`
      }

      return `我已经切到 ${project.name} 的一秒报告页了。`
    },
    [
      dispatch,
      embedded,
      ensureIdeaMapForProject,
      ensureMainReportItem,
      ensureMainWritingItem,
      generateCodingDraft,
      generateIdeaMapDraft,
      generateReportDraft,
      generateWritingDraftByAi,
      navigateResearchClawRoute
    ]
  )

  const continueLocalWorkflow = useCallback(
    async (
      targetTopic: Topic,
      projectId: string,
      startStep: ResearchWorkflowStep,
      askId?: string,
      autoContinue = false
    ) => {
      const project = await ProjectService.getById(projectId)
      if (!project) {
        await appendLocalAssistantReply(targetTopic, i18n.t('openclaw.miniview.project_not_found_reply'), askId)
        return false
      }

      setIsLocalActionRunning(true)

      try {
        let currentStep: ResearchWorkflowStep | null = startStep
        let lastReply = ''

        while (currentStep) {
          lastReply = await appendLocalWorkflowAssistantReply(
            targetTopic,
            project,
            currentStep,
            () => runWorkflowStep(project, currentStep as ResearchWorkflowStep),
            askId
          )

          const nextStep = getNextWorkflowStep(currentStep)
          const shouldAutoContinue = autoContinue || researchClawFullAccessEnabled
          if (!shouldAutoContinue) {
            if (nextStep) {
              dispatch(
                setResearchClawTaskState({
                  status: 'waiting_confirmation',
                  phase: 'waiting_confirmation',
                  currentProjectId: project.id,
                  currentRoute: `/project/${project.id}/${currentStep}`,
                  pendingConfirmation: WORKFLOW_CONFIRMATION[nextStep]
                })
              )

              await appendLocalAssistantReply(
                targetTopic,
                [lastReply, `要我继续切到${WORKFLOW_LABEL[nextStep]}吗？`].filter(Boolean).join('\n\n'),
                askId
              )
            } else {
              dispatch(
                setResearchClawTaskState({
                  status: 'completed',
                  phase: 'completed',
                  currentProjectId: project.id,
                  currentRoute: `/project/${project.id}/report`,
                  pendingConfirmation: null
                })
              )

              await appendLocalAssistantReply(
                targetTopic,
                lastReply ||
                  `我已经把 ${project.name} 的灵感、编程、写作和报告都串起来了，你接下来想让我先细化哪一块？`,
                askId
              )
            }

            return true
          }

          currentStep = nextStep
        }

        dispatch(
          setResearchClawTaskState({
            status: 'completed',
            phase: 'completed',
            currentProjectId: project.id,
            currentRoute: `/project/${project.id}/report`,
            pendingConfirmation: null
          })
        )

        await appendLocalAssistantReply(
          targetTopic,
          lastReply ||
            `我已经按你的意思把 ${project.name} 从一秒灵感推进到一秒报告了。你现在可以继续让我细化实验、补论文内容，或者直接完善汇报。`,
          askId
        )
        return true
      } catch (error) {
        logger.warn('Failed to continue local ResearchClaw workflow', error as Error)
        const errorMessage = error instanceof Error ? error.message : String(error)
        dispatch(setResearchClawTaskState({ status: 'error', phase: 'error', pendingConfirmation: null }))
        await appendLocalAssistantReply(targetTopic, `抱歉，继续推进项目时失败了：${errorMessage}`, askId)
        return false
      } finally {
        localActionStopRequestedRef.current = false
        setIsLocalActionRunning(false)
        setIsOutputted(true)
        focusComposerInput()
      }
    },
    [
      appendLocalAssistantReply,
      appendLocalWorkflowAssistantReply,
      dispatch,
      focusComposerInput,
      researchClawFullAccessEnabled,
      runWorkflowStep
    ]
  )

  const handleLocalWorkflowContinuation = useCallback(
    async (
      targetTopic: Topic,
      rawInput: string,
      finalContent: string,
      pendingFiles: FileMetadata[],
      plannedAction?: ResearchClawActionPlan | null
    ) => {
      const plannedStep = plannedAction?.action === 'workflow_step' ? plannedAction.workflowStep || null : null
      const requestedStep = plannedStep || getRequestedWorkflowStep(rawInput)
      const pendingStep = getPendingWorkflowStep(researchClawTask.pendingConfirmation)
      const isAutoWorkflow = Boolean(plannedAction?.autoContinue) || AUTO_WORKFLOW_PATTERN.test(rawInput)
      const shouldContinuePending = Boolean(pendingStep) && (AFFIRMATIVE_PATTERN.test(rawInput) || isAutoWorkflow)
      const stepToRun = requestedStep || (shouldContinuePending ? pendingStep : null)

      if (!currentProjectId || !stepToRun) {
        return false
      }

      if (!AFFIRMATIVE_PATTERN.test(rawInput) || rawInput.trim().length > 4) {
        workflowInstructionRef.current = finalContent
      }

      const userMessage = await appendLocalUserMessage(targetTopic, finalContent, pendingFiles)
      return continueLocalWorkflow(targetTopic, currentProjectId, stepToRun, userMessage.id, isAutoWorkflow)
    },
    [appendLocalUserMessage, continueLocalWorkflow, currentProjectId, researchClawTask.pendingConfirmation]
  )
  void handleLocalWorkflowContinuation

  const handleProjectCreationIntentWithoutName = useCallback(
    async (
      targetTopic: Topic,
      rawInput: string,
      finalContent: string,
      pendingFiles: FileMetadata[],
      plannedAction?: ResearchClawActionPlan | null
    ) => {
      const needsProjectName =
        plannedAction?.action === 'request_project_name' ||
        (!extractCreateProjectName(rawInput) && CREATE_PROJECT_INTENT_PATTERN.test(rawInput))

      if (!needsProjectName) {
        return false
      }

      const userMessage = await appendLocalUserMessage(targetTopic, finalContent, pendingFiles)
      const reply = plannedAction?.reply?.trim()
        ? plannedAction.reply.trim()
        : await runResearchClawAiText({
            systemPrompt: [
              easyIdeaUserLanguageInstruction,
              '你是 EasyIdea 内置的科研Claw。用户刚表达了想新建项目，但还没有给出明确项目名。请只输出一小段符合当前 EasyIdea 用户语言的自然回复，告诉用户你已经准备好创建项目，并请他直接给出项目名或研究方向。'
            ].join('\n'),
            userPrompt: `用户原话：${rawInput}`,
            fallback: '可以，我会先帮你创建项目。你直接把项目名或研究方向发给我就行，比如“创建项目：LSTM故障诊断”。'
          })
      await appendStreamingAssistantReply(targetTopic, reply, userMessage.id)
      return true
    },
    [appendLocalUserMessage, appendStreamingAssistantReply, easyIdeaUserLanguageInstruction, runResearchClawAiText]
  )
  void handleProjectCreationIntentWithoutName

  const handleLocalProjectCreation = useCallback(
    async (
      targetTopic: Topic,
      rawInput: string,
      finalContent: string,
      pendingFiles: FileMetadata[],
      projectNameOverride?: string | null,
      plannedReply?: string
    ) => {
      const requestedProjectName = normalizeProjectName(projectNameOverride || extractCreateProjectName(rawInput) || '')
      if (!requestedProjectName) {
        return false
      }

      let userMessage: Awaited<ReturnType<typeof appendLocalUserMessage>> | null = null
      setIsLocalActionRunning(true)

      try {
        workflowInstructionRef.current = finalContent
        userMessage = await appendLocalUserMessage(targetTopic, finalContent, pendingFiles)

        const autoWorkflow = AUTO_WORKFLOW_PATTERN.test(rawInput)
        const preActionReply = plannedReply?.trim()
          ? plannedReply.trim()
          : await runResearchClawAiText({
              systemPrompt: [
                easyIdeaUserLanguageInstruction,
                '你是 EasyIdea 内置的科研Claw。用户刚要求你创建一个科研项目。请只输出一小段符合当前 EasyIdea 用户语言的自然回复，先回应用户目标，再明确说明你接下来会在 EasyIdea 里真正创建这个项目。'
              ].join('\n'),
              userPrompt: `用户原话：${rawInput}\n准备创建的项目：${requestedProjectName}\n${autoWorkflow ? '用户要求：创建后继续推进科研主链路。' : '用户要求：先把项目创建出来。'}`,
              fallback: autoWorkflow
                ? `好的，我先在 EasyIdea 里把“${requestedProjectName}”创建出来，然后接着往一秒灵感和后续科研链路推进。`
                : `好的，我先在 EasyIdea 里把“${requestedProjectName}”这个项目真正创建出来。`
            })

        await appendStreamingAssistantReply(targetTopic, preActionReply, userMessage.id)
        if (localActionStopRequestedRef.current) {
          return true
        }

        dispatch(setResearchClawTaskState({ status: 'running', phase: 'creating_project' }))

        const resolvedFilesPath = filesPath || (await window.api.getAppInfo()).filesPath
        const separator = resolvedFilesPath.includes('\\') ? '\\' : '/'
        const basePath = `${resolvedFilesPath}${separator}research-projects`
        await window.api.file.mkdir(basePath)

        const existingProjects = await ProjectService.list()
        const takenNames = new Set(existingProjects.map((project) => project.name.trim().toLowerCase()))

        let projectName = requestedProjectName
        if (takenNames.has(projectName.trim().toLowerCase())) {
          let suffix = 2
          while (takenNames.has(`${projectName}-${suffix}`.toLowerCase())) {
            suffix += 1
          }
          projectName = `${projectName}-${suffix}`
        }

        const project = await ProjectService.create({
          name: projectName,
          description: 'Created by ResearchClaw',
          dataPath: basePath,
          template: 'custom',
          language: 'zh',
          targetJournal: ''
        })

        const projectLabel = getProjectLabel(project)
        const projectRoute = `/project/${project.id}/idea`
        const projectMetadata = patchResearchClawSessionMetadata(targetTopic.id, {
          boundProjectId: project.id,
          boundProjectName: projectLabel,
          boundScope: 'project',
          boundWorkingDirectory: basePath,
          lastMessageContext: {
            label: projectLabel,
            projectId: project.id,
            projectName: projectLabel,
            route: projectRoute,
            scope: 'project',
            sentAt: new Date().toISOString(),
            workingDirectory: basePath
          }
        })
        setActiveTopic((current) =>
          current?.id === targetTopic.id ? { ...current, researchClawMetadata: projectMetadata } : current
        )
        setSessionList((current) =>
          current.map((topic) =>
            topic.id === targetTopic.id ? { ...topic, researchClawMetadata: projectMetadata } : topic
          )
        )
        dispatch(setResearchClawContextScope('currentStay'))
        setSelectedSlashProject({ id: project.id, name: projectLabel })
        setSelectedSlashReferences([])

        await refreshAvailableProjects(project.id)

        dispatch(
          setResearchClawTaskState({
            status: 'waiting_confirmation',
            phase: 'waiting_confirmation',
            activeModule: 'idea',
            boundProjectName: projectLabel,
            currentProjectId: project.id,
            currentRoute: projectRoute,
            currentStayRoute: projectRoute,
            pendingConfirmation: WORKFLOW_CONFIRMATION.idea
          })
        )

        await navigateResearchClawRoute(projectRoute, true)
        if (!embedded) {
          setTimeout(() => {
            void window.api.researchClaw.showDialogWindow()
          }, 160)
        }
        await refreshSessionList()

        const creationReply = await runResearchClawAiText({
          systemPrompt: [
            easyIdeaUserLanguageInstruction,
            '你是 EasyIdea 内置的科研Claw。你刚刚已经在本地真实创建好了项目，并切到了该项目的一秒灵感页。请只输出一小段符合当前 EasyIdea 用户语言的自然回复，告诉用户你已经创建了什么，以及接下来是否继续搭导图或按科研主链路继续推进。'
          ].join('\n'),
          userPrompt: `用户原话：${rawInput}\n已创建项目：${project.name}\n${autoWorkflow ? '用户要求：全程继续。' : '用户要求：先创建项目。'}`,
          fallback: autoWorkflow
            ? `项目“${project.name}”已经帮你建好了，我接着会按一秒灵感、一秒编程、一秒写作、一秒报告这条主链路继续往下推进。`
            : `项目“${project.name}”已经帮你创建好了，也已经切到一秒灵感页。要我现在开始帮你搭第一版导图吗？`,
          projectId: project.id,
          moduleKey: 'idea'
        })

        await appendStreamingAssistantReply(targetTopic, creationReply, userMessage.id)
        if (localActionStopRequestedRef.current) {
          return true
        }

        if (autoWorkflow) {
          await continueLocalWorkflow(targetTopic, project.id, 'idea', userMessage.id, true)
        }
      } catch (error) {
        logger.warn('Failed to create project from ResearchClaw command', error as Error)
        const errorMessage = error instanceof Error ? error.message : String(error)
        if (userMessage) {
          await appendLocalAssistantReply(targetTopic, `抱歉，创建项目时失败了：${errorMessage}`, userMessage.id)
        }
        window.toast.error(i18n.t('openclaw.miniview.create_project_failed'))
      } finally {
        localActionStopRequestedRef.current = false
        setIsLocalActionRunning(false)
        setIsOutputted(true)
        focusComposerInput()
      }

      return true
    },
    [
      appendLocalAssistantReply,
      appendLocalUserMessage,
      appendStreamingAssistantReply,
      continueLocalWorkflow,
      dispatch,
      easyIdeaUserLanguageInstruction,
      embedded,
      filesPath,
      focusComposerInput,
      getProjectLabel,
      navigateResearchClawRoute,
      refreshAvailableProjects,
      refreshSessionList,
      runResearchClawAiText
    ]
  )
  void handleLocalProjectCreation
  const handleSend = useCallback(
    async (preset?: string, remotePayload?: ResearchClawRemoteCommandPayload, options?: ResearchClawSendOptions) => {
      const canQueueUserFollowup =
        !remotePayload &&
        !options?.queuedDraftOverride &&
        (loading || isLocalActionRunning || Boolean(sessionRunState) || streamingAskIds.length > 0)
      if (canQueueUserFollowup) {
        const queued = createQueuedFollowupFromComposer(preset, options)
        if (!queued) return
        if (preset === undefined) {
          recordResearchClawQuestion({
            text: input,
            topicId: activeTopic?.id,
            projectId: currentProjectId || currentBoundProject?.id,
            projectName: currentBoundProject?.name
          })
        }
        clearComposerDraft()
        researchClawInputOptimization.reset()
        quickPanelController.close()
        enqueueFollowup(queued)
        focusComposerInput()
        return
      }

      if (!activeTopic || !isSessionReady || loading || isLocalActionRunning) return
      localActionStopRequestedRef.current = false
      const queuedDraft = options?.queuedDraftOverride
      const draftInput = queuedDraft?.text ?? preset ?? input
      const draftFiles = queuedDraft?.files ?? files
      const draftFolderReferences = queuedDraft?.folderReferences ?? folderReferences
      const draftSlashReferences = queuedDraft?.selectedSlashReferences ?? selectedSlashReferences
      const draftSlashProject = queuedDraft ? queuedDraft.selectedSlashProject : selectedSlashProject
      const normalizedInput = draftInput.trim()
      const hasSlashReferences = draftSlashReferences.length > 0 && !!draftSlashProject?.id
      const hasFolderReferences = draftFolderReferences.length > 0
      const hasFileAttachments = draftFiles.length > 0
      const fallbackMessage = hasSlashReferences
        ? '我已经收到你引用的项目资源，请基于这些资源继续推进。'
        : hasFolderReferences
          ? '我已经收到你引用的文件夹路径，请围绕这些位置继续推进。'
          : ''
      const nextInput = normalizedInput || fallbackMessage
      if (!nextInput && !hasSlashReferences && !hasFolderReferences && !hasFileAttachments) return
      const effectiveAssistant = assistantForConversation || sharedAssistant
      if (!effectiveAssistant) return
      if (checkRateLimit(effectiveAssistant)) return

      const localTaskHiddenContext = localTaskHiddenContextRef.current[activeTopic.id]?.trim() || ''
      const localTaskWorkingDirectory = localTaskWorkingDirectoryRef.current[activeTopic.id]?.trim() || ''
      const turnIsGlobalContextScope = isGlobalContextScope
      const turnIsSystemContextScope = isSystemContextScope
      const turnBoundProject = currentBoundProject
      const turnProjectId = currentProjectId || currentBoundProject?.id || null
      const turnWorkingDirectory = activeTopicWorkingDirectory
      // 当前停留不再注入到消息上下文（避免干扰 AI 判断）：改由 easyidea-domain_get_current_stay
      // 工具按需获取；停留路由仅用于模块工具路由与元数据记录。
      const allowStayRouting = !remotePayload && !turnIsGlobalContextScope && !turnIsSystemContextScope
      const metadataForTurn = activeTopic.researchClawMetadata

      if (localTaskHiddenContext) {
        delete localTaskHiddenContextRef.current[activeTopic.id]
      }
      if (localTaskWorkingDirectory) {
        delete localTaskWorkingDirectoryRef.current[activeTopic.id]
      }

      const pendingFiles = [...draftFiles]
      const pendingFolderReferences = [...draftFolderReferences]
      const pendingSlashReferences = [...draftSlashReferences]
      const pendingSlashProject = draftSlashProject
      const firstUserMessage = !messages.some((message) => message.role === 'user')
      const requestedStep = getRequestedWorkflowStep(nextInput)
      const pendingStep = getPendingWorkflowStep(researchClawTask.pendingConfirmation)
      const explicitProjectName = extractCreateProjectName(nextInput)
      const effectiveSelectedSkillMode =
        options?.skillModeOverride ||
        (selectedSkillMode !== 'none' ? selectedSkillMode : resolveSessionSkillMode(metadataForTurn))
      const isFullProcessSkillMode = effectiveSelectedSkillMode === 'full_process_research'
      const turnScope: ResearchClawBoundScope = turnIsGlobalContextScope
        ? 'global'
        : turnIsSystemContextScope
          ? 'system'
          : 'project'
      const scopeDisablesProjectFallback = turnScope !== 'project'
      const effectiveCurrentRoute = allowStayRouting
        ? workspaceContext.route || researchClawTask.currentStayRoute || researchClawTask.currentRoute
        : ''
      const runtimeModuleKey: ProjectModuleKey = scopeDisablesProjectFallback
        ? 'research'
        : resolveResearchClawModuleKey({
            requestedStep,
            activeModule: researchClawTask.activeModule,
            currentRoute: effectiveCurrentRoute
          })
      const toolDirective =
        RESEARCH_CLAW_EXPERIMENTAL_ROUTING_ENABLED || isFullProcessSkillMode
          ? buildResearchClawTurnDirective({
              rawInput: nextInput,
              explicitProjectName,
              requestedStep,
              pendingStep,
              boundProjectName: scopeDisablesProjectFallback ? null : turnBoundProject?.name || null,
              autoWorkflow: AUTO_WORKFLOW_PATTERN.test(nextInput),
              selectedSkillMode: effectiveSelectedSkillMode
            })
          : ''
      const imageModeContextPrompt = effectiveImageModeEnabled
        ? buildDatahubImageAssistantContextPrompt({
            moduleLabel:
              RESEARCH_CLAW_QUICK_NAV_MODULES.find((module) => module.moduleKey === runtimeModuleKey)?.label ||
              '科研Claw',
            projectName: scopeDisablesProjectFallback
              ? undefined
              : turnBoundProject
                ? getProjectLabel(turnBoundProject)
                : workspaceContext.projectLabel,
            settings: imageModeSettings,
            surfaceLabel: '科研Claw 小窗'
          })
        : ''
      const currentStayIsLiveDocx = isResearchClawCurrentStayLiveDocx(workspaceContext)
      let turnPrompt = [
        researchPrompt,
        imageModeContextPrompt,
        localTaskHiddenContext
          ? ['以下是入口提供的隐藏上下文，只用于理解本轮任务，不要原样展示给用户：', localTaskHiddenContext].join('\n')
          : '',
        toolDirective
      ]
        .filter(Boolean)
        .join('\n\n')
      const effectiveConversationWorkingDirectory = turnIsGlobalContextScope
        ? undefined
        : turnIsSystemContextScope
          ? localTaskWorkingDirectory || undefined
          : localTaskWorkingDirectory || turnWorkingDirectory
      const selectedRuntimeSkills = [
        ...(remotePayload ? [RESEARCH_CLAW_REMOTE_NOTIFY_SELECTED_SKILL] : []),
        ...(isFullProcessSkillMode ? [BUILTIN_RESEARCHCLAW_FULL_PROCESS_SKILL] : []),
        ...(currentStayIsLiveDocx ? [RESEARCH_CLAW_DOCX_LIVE_SELECTED_SKILL] : []),
        ...(effectiveImageModeEnabled ? [DATAHUB_IMAGE_WORKFLOW_SKILL] : []),
        // 上传 PPT/Word/Excel/PDF 附件时强制加载对应 office 技能
        ...resolveOfficeSkillsForAttachments(pendingFiles.map((file) => file.ext || file.origin_name || file.name))
      ]

      const runtime = await SkillRuntimeService.resolve({
        surface: 'research-claw',
        disableProjectFallback: scopeDisablesProjectFallback,
        projectId: scopeDisablesProjectFallback ? undefined : turnProjectId || turnBoundProject?.id || undefined,
        moduleKey: runtimeModuleKey,
        assistantId: effectiveAssistant.id,
        selectedSkills: selectedRuntimeSkills.length ? selectedRuntimeSkills : undefined,
        workspaceRoot: effectiveConversationWorkingDirectory
      }).catch((error) => {
        logger.warn('Failed to resolve built-in skills for ResearchClaw turn', error as Error)
        return null
      })

      if (runtime?.promptAdditions) {
        turnPrompt = [turnPrompt, runtime.promptAdditions].filter(Boolean).join('\n\n')
      }

      dispatch(clearResearchClawConsoleMessages())
      dispatch(
        setResearchClawTaskState({
          autoRunEnabled: RESEARCH_CLAW_EXPERIMENTAL_ROUTING_ENABLED && AUTO_WORKFLOW_PATTERN.test(nextInput),
          selectedResourceIds: pendingSlashReferences.map((item) => item.key)
        })
      )

      if (!options?.preserveComposerDraft && !queuedDraft) {
        // the daily mind map: only questions typed into the input box are recorded
        if (preset === undefined && !remotePayload) {
          recordResearchClawQuestion({
            text: normalizedInput,
            topicId: activeTopic.id,
            projectId: turnProjectId,
            projectName: turnBoundProject?.name
          })
        }
        clearComposerDraft()
        researchClawInputOptimization.reset()
        quickPanelController.close()
      }
      setIsOutputted(false)
      setPendingUserPreview(nextInput || null)

      try {
        await options?.beforeTurnDispatch?.()

        const workingTopic = await touchResearchClawTopic(
          activeTopic.id,
          {
            assistantId: sharedAssistantId,
            prompt: researchPrompt,
            name:
              firstUserMessage && !isResearchClawRemoteTopicName(activeTopic.name)
                ? deriveResearchClawTopicName(nextInput)
                : activeTopic.name
          },
          effectiveConversationWorkingDirectory
        )
        const nextSessionMetadata = patchResearchClawSessionMetadata(workingTopic.id, {
          boundProjectId: scopeDisablesProjectFallback ? undefined : turnProjectId || turnBoundProject?.id || undefined,
          boundProjectName: scopeDisablesProjectFallback
            ? undefined
            : turnBoundProject
              ? getProjectLabel(turnBoundProject)
              : undefined,
          boundScope: turnScope,
          boundWorkingDirectory: effectiveConversationWorkingDirectory,
          skillMode: isFullProcessSkillMode ? 'full_process_research' : undefined,
          lastMessageContext: {
            label: turnIsGlobalContextScope
              ? '全局/未绑定'
              : turnIsSystemContextScope
                ? '系统'
                : turnBoundProject
                  ? getProjectLabel(turnBoundProject)
                  : currentStayDisplayLabel || undefined,
            projectId: scopeDisablesProjectFallback ? undefined : turnProjectId || turnBoundProject?.id || undefined,
            projectName: scopeDisablesProjectFallback
              ? undefined
              : turnBoundProject
                ? getProjectLabel(turnBoundProject)
                : undefined,
            route: allowStayRouting ? effectiveCurrentRoute || undefined : undefined,
            scope: turnScope,
            sentAt: new Date().toISOString(),
            workingDirectory: effectiveConversationWorkingDirectory
          }
        })
        const workingTopicWithMetadata: ResearchClawTopicSummary = {
          ...workingTopic,
          researchClawMetadata: nextSessionMetadata
        }
        setActiveTopic(workingTopicWithMetadata)
        setSessionList((current) =>
          current.map((topic) =>
            topic.id === workingTopic.id ? { ...topic, researchClawMetadata: nextSessionMetadata } : topic
          )
        )
        await refreshSessionList()

        const attachmentContext = buildAttachmentDispatchContext(pendingFiles)
        const folderReferenceContext = buildFolderReferenceDispatchContext(pendingFolderReferences)
        let finalContent = nextInput
        const supplementalFiles: OpenCodeSurfaceSupplementalFile[] = []
        const domainToolsMarkdown = buildEasyIdeaDomainToolsMarkdown(runtimeModuleKey)
        const contextItems: OpenCodeSurfaceContextItem[] = []
        if (pendingSlashReferences.length > 0 && pendingSlashProject?.id) {
          const slashContext = await buildSlashReferenceContext(pendingSlashProject.id, pendingSlashReferences)
          finalContent = [slashContext, nextInput].filter(Boolean).join('\n\n')
          if (slashContext) {
            supplementalFiles.push({ filename: 'slash-context.md', key: 'slash-context', text: slashContext })
          }
        }
        if (domainToolsMarkdown) {
          supplementalFiles.push({
            filename: 'easyidea-domain-tools.md',
            key: 'easyidea-domain-tools',
            text: domainToolsMarkdown
          })
        }
        if (folderReferenceContext) {
          supplementalFiles.push({
            filename: 'folder-references.md',
            key: 'folder-references',
            text: folderReferenceContext
          })
        }

        if (RESEARCH_CLAW_LOCAL_STEP_ROUTING_ENABLED) {
          const handledLocalStep = await handleLocalWorkflowContinuation(
            workingTopicWithMetadata,
            nextInput,
            finalContent,
            pendingFiles,
            null
          )
          if (handledLocalStep) {
            return
          }
        }

        const plannedAction =
          remotePayload || !RESEARCH_CLAW_EXPERIMENTAL_ROUTING_ENABLED || isFullProcessSkillMode
            ? null
            : await planLocalAction(nextInput).catch((error) => {
                logger.warn('Failed to plan local ResearchClaw action', error as Error)
                return null
              })

        if (plannedAction) {
          if (
            await handleProjectCreationIntentWithoutName(
              workingTopicWithMetadata,
              nextInput,
              finalContent,
              pendingFiles,
              plannedAction
            )
          ) {
            return
          }

          if (
            await handleLocalProjectCreation(
              workingTopicWithMetadata,
              nextInput,
              finalContent,
              pendingFiles,
              plannedAction.projectName,
              plannedAction.reply
            )
          ) {
            return
          }

          if (
            await handleLocalWorkflowContinuation(
              workingTopicWithMetadata,
              nextInput,
              finalContent,
              pendingFiles,
              plannedAction
            )
          ) {
            return
          }
        }

        const uploadedFiles = await FileManager.uploadFiles(pendingFiles)
        if (attachmentContext) {
          turnPrompt = [turnPrompt, attachmentContext].filter(Boolean).join('\n\n')
        }
        if (contextItems.length > 0) {
          turnPrompt = [
            turnPrompt,
            ['以下是当前停留上下文，请在本轮回答中自然利用：', ...contextItems.map((item) => item.text)].join('\n')
          ]
            .filter(Boolean)
            .join('\n\n')
        }
        if (supplementalFiles.length > 0) {
          turnPrompt = [turnPrompt, ...supplementalFiles.map((file) => `### ${file.filename}\n${file.text}`)]
            .filter(Boolean)
            .join('\n\n')
        }
        const mergedMcpServers = mergeOpenCodeSurfaceMcpServers(
          effectiveAssistant.mcpServers || [],
          runtime?.workspaceMcpServers
        )
        const assistantForSend: Assistant = {
          ...effectiveAssistant,
          mcpServers: mergedMcpServers,
          prompt: turnPrompt,
          topics: [{ ...workingTopicWithMetadata, prompt: '' }]
        }
        const baseUserMessage: Parameters<typeof getUserMessage>[0] = {
          assistant: assistantForSend,
          topic: workingTopicWithMetadata,
          content: finalContent
        }
        if (uploadedFiles) {
          baseUserMessage.files = uploadedFiles
        }
        baseUserMessage.usage = await estimateUserPromptUsage(baseUserMessage)
        const { message, blocks } = getUserMessage(baseUserMessage)

        if (remotePayload?.awaitResponse && remotePayload.requestId) {
          pendingRemoteCommandResponseRef.current = {
            channel: remotePayload.channel,
            conversationId: remotePayload.conversationId,
            logicalSessionKey: remotePayload.logicalSessionKey || '',
            logicalSessionName: remotePayload.logicalSessionName,
            requestId: remotePayload.requestId,
            topicId: workingTopicWithMetadata.id,
            userAskId: message.id,
            createdAt: Date.now(),
            surfaceSessionKey: buildResearchClawOpenCodeSurfaceKey(
              workingTopicWithMetadata.id,
              options?.forceChatMode || chatMode
            )
          }
          ensurePendingRemoteCommandResponseWatcher()
        } else {
          pendingRemoteCommandResponseRef.current = null
          clearPendingRemoteCommandResponseWatcher()
        }
        pendingPreviewMessageIdRef.current = message.id
        currentStreamingAskIdRef.current = message.id
        const openCodeAbortController = new AbortController()
        const surfaceSessionKey = buildResearchClawOpenCodeSurfaceKey(
          workingTopicWithMetadata.id,
          options?.forceChatMode || chatMode
        )
        openCodeAbortControllersRef.current[surfaceSessionKey]?.abort()
        openCodeAbortControllersRef.current[surfaceSessionKey] = openCodeAbortController
        const memoryProject = scopeDisablesProjectFallback
          ? null
          : turnBoundProject || (turnProjectId ? await ProjectService.getById(turnProjectId).catch(() => null) : null)
        const openCodeMemoryConfig = scopeDisablesProjectFallback
          ? {
              globalConfig: globalOpenCodeMemoryConfig,
              projectConfig: normalizeOpenCodeMemoryProjectConfig(null)
            }
          : buildResearchClawMemoryConfig(memoryProject)

        const dispatchResult = dispatch(
          sendMessageThunk(message, blocks, assistantForSend, workingTopic.id, {
            agentOverride: options?.agentOverride,
            abortSignal: openCodeAbortController.signal,
            chatMode: options?.forceChatMode || chatMode,
            projectId: scopeDisablesProjectFallback
              ? EASYIDEA_NO_PROJECT_ID
              : turnProjectId || turnBoundProject?.id || EASYIDEA_NO_PROJECT_ID,
            moduleKey: runtimeModuleKey,
            sessionId: resolveEffectiveOpenCodeSessionId(workingTopicWithMetadata.id),
            mcpServers: mergedMcpServers,
            memory: openCodeMemoryConfig,
            remoteChannel: remotePayload?.channel,
            remoteConversationId: remotePayload?.conversationId,
            workingDirectory: effectiveConversationWorkingDirectory,
            surface: 'research-claw',
            surfaceSessionKey
          })
        )
        void Promise.resolve(dispatchResult)
          .then(async () => {
            if (
              options?.localTaskWorkflowMode !== 'ai_project_import' ||
              !options.localTaskProjectDataPath?.trim() ||
              openCodeAbortController.signal.aborted ||
              localAbortedAskIdsRef.current.has(message.id)
            ) {
              return
            }

            await ensureAiImportedProjectRegistered({
              sourceFolder: options.localTaskProjectDataPath,
              targetTopic: workingTopicWithMetadata,
              askId: message.id
            })
          })
          .catch((error) => {
            logger.warn('Failed to finish ResearchClaw send side effects', error as Error)
          })
          .finally(() => {
            if (openCodeAbortControllersRef.current[surfaceSessionKey] === openCodeAbortController) {
              delete openCodeAbortControllersRef.current[surfaceSessionKey]
            }
          })
        focusComposerInput()
      } catch (error) {
        pendingPreviewMessageIdRef.current = null
        setPendingUserPreview(null)
        logger.warn('Unexpected error when sending ResearchClaw message', error as Error)
        if (remotePayload?.requestId) {
          pendingRemoteCommandResponseRef.current = null
          clearPendingRemoteCommandResponseWatcher()
          window.electron.ipcRenderer.send(IpcChannel.ResearchClaw_RemoteCommandResult, {
            requestId: remotePayload.requestId,
            success: false,
            message: error instanceof Error ? error.message : i18n.t('openclaw.miniview.send_message_failed')
          } satisfies ResearchClawRemoteCommandResultPayload)
        }
        setIsOutputted(true)
        if (!queuedDraft && !options?.preserveComposerDraft) {
          setInput(nextInput)
          setFiles(pendingFiles)
          setFolderReferences(pendingFolderReferences)
          setSelectedSlashReferences(pendingSlashReferences)
          if (pendingSlashProject) setSelectedSlashProject(pendingSlashProject)
        }
        window.toast.error(i18n.t('openclaw.miniview.send_message_failed'))
        if (options?.beforeTurnDispatch) {
          throw error
        }
      }
    },
    [
      activeTopic,
      isSessionReady,
      chatMode,
      clearPendingRemoteCommandResponseWatcher,
      currentStayDisplayLabel,
      currentStayLabel,
      currentStayProject,
      currentStayProjectId,
      activeTopicWorkingDirectory,
      assistantForConversation,
      buildResearchClawMemoryConfig,
      clearComposerDraft,
      createQueuedFollowupFromComposer,
      currentBoundProject,
      currentProjectId,
      dispatch,
      effectiveImageModeEnabled,
      enqueueFollowup,
      files,
      folderReferences,
      focusComposerInput,
      getProjectLabel,
      globalOpenCodeMemoryConfig,
      handleLocalProjectCreation,
      handleLocalWorkflowContinuation,
      handleProjectCreationIntentWithoutName,
      ensureAiImportedProjectRegistered,
      input,
      imageModeSettings,
      isGlobalContextScope,
      isSystemContextScope,
      isLocalActionRunning,
      loading,
      messages,
      sessionRunState,
      streamingAskIds.length,
      ensurePendingRemoteCommandResponseWatcher,
      planLocalAction,
      quickPanelController,
      refreshSessionList,
      researchClawInputOptimization,
      researchPrompt,
      researchClawTask.activeModule,
      researchClawTask.currentRoute,
      researchClawTask.currentStayContext,
      researchClawTask.currentStayRoute,
      researchClawTask.pendingConfirmation,
      resolveEffectiveOpenCodeSessionId,
      selectedSlashProject,
      selectedSlashReferences,
      selectedSkillMode,
      sharedAssistant,
      sharedAssistantId,
      workspaceContext
    ]
  )

  const handleSubmitEditedLastResearchClawUserMessage = useCallback(
    async (message: OpenCodeProjectedMessage, content: string) => {
      if (!activeTopic?.id || !isSessionReady) {
        window.toast.warning(i18n.t('openclaw.miniview.session_not_ready'))
        throw new Error('ResearchClaw session is not ready')
      }
      if (turnBusy || pendingUserPreview) {
        window.toast.warning(i18n.t('openclaw.miniview.reply_in_progress'))
        throw new Error('ResearchClaw turn is busy')
      }

      const nextText = content.trim()
      if (!nextText) {
        window.toast.warning(i18n.t('openclaw.miniview.message_no_body'))
        throw new Error('Edited ResearchClaw message is empty')
      }

      let didRevert = false
      setRevertingOpenCodeMessageId(message.id)
      try {
        await handleSend(nextText, undefined, {
          preserveComposerDraft: true,
          beforeTurnDispatch: async () => {
            await openCodeConversationBridge.revertSession({
              messageId: message.id,
              sessionId: resolveEffectiveOpenCodeSessionId(activeTopic.id),
              workingDirectory: activeTopicWorkingDirectory
            })
            didRevert = true
            setResearchClawRevertedMessageId(message.id)
          }
        })

        if (!didRevert) {
          throw new Error(i18n.t('openclaw.miniview.edit_resend_not_started'))
        }
      } catch (error) {
        logger.warn('Failed to submit edited ResearchClaw OpenCode message', error as Error)
        if (didRevert) {
          setResearchClawRevertedMessageId(null)
          await openCodeConversationBridge
            .unrevertSession({
              sessionId: resolveEffectiveOpenCodeSessionId(activeTopic.id),
              workingDirectory: activeTopicWorkingDirectory
            })
            .catch((restoreError) => {
              logger.warn('Failed to restore ResearchClaw OpenCode session after edit resend failure', restoreError)
            })
        }
        window.toast.error(error instanceof Error ? error.message : i18n.t('openclaw.miniview.edit_resend_failed'))
        throw error
      } finally {
        setRevertingOpenCodeMessageId(null)
      }
    },
    [
      activeTopic?.id,
      activeTopicWorkingDirectory,
      handleSend,
      isSessionReady,
      pendingUserPreview,
      resolveEffectiveOpenCodeSessionId,
      turnBusy
    ]
  )

  const sendQueuedFollowupAsTurn = useCallback(
    async (followup: QueuedResearchClawFollowup) => {
      await handleSend(followup.text, undefined, {
        agentOverride: followup.agentOverride,
        forceChatMode: followup.chatMode,
        queuedDraftOverride: followup,
        skillModeOverride: followup.skillModeOverride
      })
    },
    [handleSend]
  )

  const sendQueuedFollowupAsSteer = useCallback(
    async (followup: QueuedResearchClawFollowup) => {
      if (!activeTopic || !isSessionReady || !assistantForConversation) {
        return false
      }
      const followupSurfaceKey = buildResearchClawOpenCodeSurfaceKey(activeTopic.id, followup.chatMode)
      if (!followupSurfaceKey || !openCodeConversationBridge.canSendFollowup()) {
        window.toast.warning(i18n.t('openclaw.miniview.followup_not_supported'))
        return false
      }

      setSteeringFollowupIds((current) => {
        const next = new Set(current)
        next.add(followup.id)
        return next
      })

      try {
        const metadataForTurn = activeTopic.researchClawMetadata
        const effectiveAssistant = buildResearchClawAssistant(
          assistantForConversation,
          combinedAssistantContext,
          activeTopic,
          {
            enableWebSearch: true,
            reasoningEffort: effectiveReasoningEffort
          }
        )
        const turnScope: ResearchClawBoundScope = isGlobalContextScope
          ? 'global'
          : isSystemContextScope
            ? 'system'
            : 'project'
        const scopeDisablesProjectFallback = turnScope !== 'project'
        const effectiveCurrentRoute =
          workspaceContext.route || researchClawTask.currentStayRoute || researchClawTask.currentRoute
        const runtimeModuleKey: ProjectModuleKey = scopeDisablesProjectFallback
          ? 'research'
          : resolveResearchClawModuleKey({
              requestedStep: getRequestedWorkflowStep(followup.text),
              activeModule: researchClawTask.activeModule,
              currentRoute: effectiveCurrentRoute
            })
        const effectiveSelectedSkillMode =
          followup.skillModeOverride ||
          (selectedSkillMode !== 'none' ? selectedSkillMode : resolveSessionSkillMode(metadataForTurn))
        const currentStayIsLiveDocx = isResearchClawCurrentStayLiveDocx(workspaceContext)
        const selectedRuntimeSkills = [
          ...(effectiveSelectedSkillMode === 'full_process_research' ? [BUILTIN_RESEARCHCLAW_FULL_PROCESS_SKILL] : []),
          ...(currentStayIsLiveDocx ? [RESEARCH_CLAW_DOCX_LIVE_SELECTED_SKILL] : []),
          ...(effectiveImageModeEnabled ? [DATAHUB_IMAGE_WORKFLOW_SKILL] : []),
          // 上传 PPT/Word/Excel/PDF 附件时强制加载对应 office 技能
          ...resolveOfficeSkillsForAttachments(followup.files.map((file) => file.ext || file.origin_name || file.name))
        ]
        const runtime = await SkillRuntimeService.resolve({
          surface: 'research-claw',
          disableProjectFallback: scopeDisablesProjectFallback,
          projectId: scopeDisablesProjectFallback
            ? undefined
            : currentProjectId || currentBoundProject?.id || undefined,
          moduleKey: runtimeModuleKey,
          assistantId: effectiveAssistant.id,
          selectedSkills: selectedRuntimeSkills.length ? selectedRuntimeSkills : undefined,
          workspaceRoot: activeTopicWorkingDirectory
        }).catch((error) => {
          logger.warn('Failed to resolve ResearchClaw follow-up skills', error as Error)
          return null
        })
        const folderReferenceContext = buildFolderReferenceDispatchContext(followup.folderReferences)
        const domainToolsMarkdown = buildEasyIdeaDomainToolsMarkdown(runtimeModuleKey)
        const supplementalText = [
          folderReferenceContext ? `### folder-references.md\n${folderReferenceContext}` : '',
          domainToolsMarkdown ? `### easyidea-domain-tools.md\n${domainToolsMarkdown}` : ''
        ].filter(Boolean)
        let finalContent = followup.text
        if (followup.selectedSlashReferences.length > 0 && followup.selectedSlashProject?.id) {
          const slashContext = await buildSlashReferenceContext(
            followup.selectedSlashProject.id,
            followup.selectedSlashReferences
          )
          finalContent = [slashContext, followup.text].filter(Boolean).join('\n\n')
          if (slashContext) {
            supplementalText.push(`### slash-context.md\n${slashContext}`)
          }
        }
        const attachmentContext = buildAttachmentDispatchContext(followup.files)
        const uploadedFiles = await FileManager.uploadFiles(followup.files)
        const fileText =
          uploadedFiles && uploadedFiles.length > 0
            ? uploadedFiles.map((file) => `- ${file.name || file.origin_name || file.id || 'attachment'}`).join('\n')
            : ''
        const promptText = [finalContent, attachmentContext, fileText ? `已上传附件：\n${fileText}` : '']
          .filter(Boolean)
          .join('\n\n')
        const memoryProject = scopeDisablesProjectFallback
          ? null
          : currentBoundProject ||
            (currentProjectId ? await ProjectService.getById(currentProjectId).catch(() => null) : null)
        const openCodeMemoryConfig = scopeDisablesProjectFallback
          ? {
              globalConfig: globalOpenCodeMemoryConfig,
              projectConfig: normalizeOpenCodeMemoryProjectConfig(null)
            }
          : buildResearchClawMemoryConfig(memoryProject)
        const mergedMcpServers = mergeOpenCodeSurfaceMcpServers(
          effectiveAssistant.mcpServers || [],
          runtime?.workspaceMcpServers
        )
        const systemPrompt = appendOpenCodeInteractionDirective(
          [researchPrompt, runtime?.promptAdditions, ...supplementalText].filter(Boolean).join('\n\n'),
          { chatMode: followup.chatMode, surface: 'research-claw' }
        )

        await openCodeConversationBridge.sendFollowup({
          agent: followup.agentOverride || resolveOpenCodeAgentForChatMode(followup.chatMode),
          conversationKey: followupSurfaceKey,
          enableWebSearch: effectiveAssistant.enableWebSearch,
          mcpServers: mergedMcpServers,
          memory: openCodeMemoryConfig,
          messages: [{ role: 'user', content: promptText }],
          modelId: researchClawOpenCodeModelId,
          sessionId: resolveEffectiveOpenCodeSessionId(activeTopic.id),
          systemPrompt,
          workingDirectory: activeTopicWorkingDirectory
        })
        setPendingUserPreview(followup.text)
        window.toast.success(i18n.t('openclaw.miniview.followup_sent'))
        return true
      } catch (error) {
        window.toast.error(error instanceof Error ? error.message : i18n.t('openclaw.miniview.followup_send_failed'))
        return false
      } finally {
        setSteeringFollowupIds((current) => {
          if (!current.has(followup.id)) return current
          const next = new Set(current)
          next.delete(followup.id)
          return next
        })
      }
    },
    [
      activeTopic,
      isSessionReady,
      activeTopicWorkingDirectory,
      assistantForConversation,
      combinedAssistantContext,
      currentBoundProject,
      currentProjectId,
      effectiveImageModeEnabled,
      effectiveReasoningEffort,
      globalOpenCodeMemoryConfig,
      buildResearchClawMemoryConfig,
      isGlobalContextScope,
      isSystemContextScope,
      researchClawOpenCodeModelId,
      researchClawTask.activeModule,
      researchClawTask.currentRoute,
      researchClawTask.currentStayRoute,
      researchPrompt,
      resolveEffectiveOpenCodeSessionId,
      selectedSkillMode,
      workspaceContext
    ]
  )

  const handleGuideQueuedFollowup = useCallback(
    async (id: string) => {
      const followup = queuedFollowupsRef.current.find((item) => item.id === id)
      if (!followup) return
      if (!isSessionReady) return

      if (!turnBusy) {
        removeQueuedFollowup(id)
        await sendQueuedFollowupAsTurn(followup)
        return
      }

      const sent = await sendQueuedFollowupAsSteer(followup)
      if (sent) {
        removeQueuedFollowup(id)
      }
    },
    [isSessionReady, removeQueuedFollowup, sendQueuedFollowupAsSteer, sendQueuedFollowupAsTurn, turnBusy]
  )

  useEffect(() => {
    if (
      queuedAutoSendInFlightRef.current ||
      turnBusy ||
      !activeTopic ||
      !isSessionReady ||
      queuedFollowups.length === 0
    ) {
      return
    }

    const next = queuedFollowups[0]
    queuedAutoSendInFlightRef.current = true
    setQueuedFollowups((current) => current.filter((item) => item.id !== next.id))
    void sendQueuedFollowupAsTurn(next)
      .catch((error) => {
        setQueuedFollowups((current) => [next, ...current])
        window.toast.error(error instanceof Error ? error.message : i18n.t('openclaw.miniview.send_queued_failed'))
      })
      .finally(() => {
        queuedAutoSendInFlightRef.current = false
      })
  }, [isSessionReady, activeTopic, queuedFollowups, sendQueuedFollowupAsTurn, turnBusy])

  useEffect(() => {
    if (
      !pendingPlanHandoff ||
      chatMode !== pendingPlanHandoff.forceChatMode ||
      !activeTopic ||
      !isSessionReady ||
      loading ||
      isLocalActionRunning
    ) {
      return
    }

    const next = pendingPlanHandoff
    setPendingPlanHandoff(null)
    logger.debug('Sending queued local fallback follow-up', {
      agent: next.agent,
      reason: next.reason,
      forceChatMode: next.forceChatMode,
      promptLength: next.prompt.length,
      sessionId: activeTopicSurfaceKey || activeTopic?.id
    })
    void handleSend(next.prompt, undefined, { agentOverride: next.agent, forceChatMode: next.forceChatMode })
  }, [
    activeTopic,
    activeTopicSurfaceKey,
    isSessionReady,
    chatMode,
    handleSend,
    isLocalActionRunning,
    loading,
    pendingPlanHandoff
  ])

  useEffect(() => {
    window.electron.ipcRenderer.send(IpcChannel.ResearchClaw_MiniViewReady)
  }, [])

  useEffect(() => {
    const removeShowListener = window.electron.ipcRenderer.on(IpcChannel.ResearchClaw_ShowMiniView, () => {
      setIsSessionMenuOpen(true)
    })

    return () => {
      removeShowListener()
    }
  }, [])

  const stopCurrentProcessing = useCallback(() => {
    if (sessionQuestionRequest) {
      void handleResearchClawRejectQuestion(sessionQuestionRequest)
    }
    if (sessionPermissionRequest) {
      void handleResearchClawReplyPermission(sessionPermissionRequest, 'reject')
    }
    if (activeTopicSurfaceKey) {
      dispatch(openCodeSessionRequestsActions.sessionCleared({ sessionId: activeTopicSurfaceKey }))
    }
    localActionStopRequestedRef.current = true
    const activeAskIds = Array.from(new Set([...streamingAskIds, currentStreamingAskIdRef.current].filter(Boolean)))
    for (const askId of activeAskIds) {
      localAbortedAskIdsRef.current.add(askId)
    }
    if (activeTopicSurfaceKey) {
      openCodeAbortControllersRef.current[activeTopicSurfaceKey]?.abort()
      delete openCodeAbortControllersRef.current[activeTopicSurfaceKey]
    }
    setPendingPlanHandoff(null)
    setIsLocalActionRunning(false)
    setIsOutputted(true)
    setPendingDeleteTopicId(null)
    // The preview now persists until the assistant replies; a stopped turn never replies,
    // so drop it here to avoid a stuck sent-message bubble.
    pendingPreviewMessageIdRef.current = null
    setPendingUserPreview(null)
    pendingRemoteCommandResponseRef.current = null
    clearPendingRemoteCommandResponseWatcher()

    void abortAskExecutions({
      askIds: activeAskIds,
      topicId: activeTopicId,
      dispatch
    })
    currentStreamingAskIdRef.current = ''

    dispatch(
      setResearchClawTaskState({
        status: 'idle',
        phase: 'idle',
        pendingConfirmation: null,
        foregroundTakeoverActive: false
      })
    )
    window.toast.info(i18n.t('openclaw.miniview.stopped_processing'))
  }, [
    activeTopicId,
    activeTopicSurfaceKey,
    clearPendingRemoteCommandResponseWatcher,
    dispatch,
    handleResearchClawRejectQuestion,
    handleResearchClawReplyPermission,
    sessionPermissionRequest,
    sessionQuestionRequest,
    streamingAskIds
  ])

  const handleRemoteStopTask = useCallback(
    (payload: ResearchClawRemoteCommandPayload) => {
      if (!payload.requestId) {
        return
      }

      const hasRunningTask =
        canStopCurrentTurn ||
        researchClawTask.status === 'running' ||
        researchClawTask.status === 'waiting_confirmation' ||
        Boolean(researchClawTask.pendingConfirmation)

      if (!hasRunningTask) {
        sendRemoteCommandResult({
          requestId: payload.requestId,
          success: true,
          message: i18n.t('openclaw.miniview.no_running_task')
        })
        return
      }

      stopCurrentProcessing()
      sendRemoteCommandResult({
        requestId: payload.requestId,
        success: true,
        message: i18n.t('openclaw.miniview.task_stopped')
      })
    },
    [
      canStopCurrentTurn,
      researchClawTask.pendingConfirmation,
      researchClawTask.status,
      sendRemoteCommandResult,
      stopCurrentProcessing
    ]
  )

  // 工具卡死警示：生成中且工具运行超 5 分钟无任何流事件时提示；中断后自动排队一条
  // 恢复消息（队列会在会话空闲后自动作为新 turn 发出）
  const toolStall = useToolStallWarning(activeTopicId || undefined, turnBusy)
  const handleToolStallInterrupt = useCallback(() => {
    stopCurrentProcessing()
    enqueueFollowup({
      id: createResearchClawFollowupId(),
      chatMode,
      files: [],
      folderReferences: [],
      preview: i18n.t('chat.tool_stall.recovery_preview', '中断卡住的工具并重试'),
      selectedSlashProject: null,
      selectedSlashReferences: [],
      text: i18n.t(
        'chat.tool_stall.recovery_message',
        '刚才的工具调用长时间无响应，我已手动中断。请分析可能的原因，换一种更稳妥的方式（必要时分步执行或先验证环境）重试刚才的操作。'
      )
    })
  }, [chatMode, enqueueFollowup, stopCurrentProcessing])
  const handleToolStallSnooze = useCallback(() => {
    if (activeTopicId) {
      snoozeToolStallWarning(activeTopicId)
    }
  }, [activeTopicId])

  const handleRemoteSessionAction = useCallback(
    async (payload: ResearchClawRemoteCommandPayload) => {
      try {
        const topic = await resolveResearchClawRemoteConversationTopic(
          payload.channel,
          payload.conversationId,
          sharedAssistantId,
          researchClawOpenCodeModelId,
          researchPrompt,
          payload.senderName,
          payload.logicalSessionKey,
          payload.logicalSessionName
        )
        await refreshSessionList()
        await switchToTopic(topic)
        if (payload.requestId) {
          const sessionLabel = payload.logicalSessionName?.trim() || topic.name || '新会话'
          sendRemoteCommandResult({
            requestId: payload.requestId,
            success: true,
            message: i18n.t('openclaw.miniview.switched_remote_session', { name: sessionLabel })
          })
        }
      } catch (error) {
        logger.warn('Failed to execute ResearchClaw remote session action', error as Error)
        if (payload.requestId) {
          sendRemoteCommandResult({
            requestId: payload.requestId,
            success: false,
            message: error instanceof Error ? error.message : i18n.t('openclaw.miniview.session_action_failed')
          })
        }
      }
    },
    [
      refreshSessionList,
      researchClawOpenCodeModelId,
      researchPrompt,
      sendRemoteCommandResult,
      sharedAssistantId,
      switchToTopic
    ]
  )

  const flushQueuedRemoteCommands = useCallback(async () => {
    const nextCommand = remoteCommandQueueRef.current[0]
    if (!nextCommand) {
      return
    }

    if (activeTopicId !== nextCommand.topic.id) {
      // 用户正停留在自己手动选中的会话上时，不要把视图抢去处理另一个会话的排队项
      if (userSelectedTopicIdRef.current && userSelectedTopicIdRef.current === activeTopicId) {
        return
      }
      await switchToTopic(nextCommand.topic)
      return
    }

    if (
      !activeTopic ||
      activeTopic.id !== nextCommand.topic.id ||
      !isSessionReady ||
      loading ||
      isLocalActionRunning ||
      (!assistantForConversation && !sharedAssistant)
    ) {
      return
    }

    const pendingQuestion = findResearchClawPendingQuestionForTopic(
      store.getState().openCodeSessionRequests,
      nextCommand.topic.id
    )
    if (pendingQuestion) {
      remoteCommandQueueRef.current.shift()
      void handleRemoteQuestionCommand(nextCommand.payload, pendingQuestion.request)
      return
    }

    const pendingPermission = findResearchClawPendingPermissionForTopic(
      store.getState().openCodeSessionRequests,
      nextCommand.topic.id
    )
    if (pendingPermission) {
      remoteCommandQueueRef.current.shift()
      void handleRemotePermissionCommand(nextCommand.payload, pendingPermission.request)
      return
    }

    remoteCommandQueueRef.current.shift()
    void handleSend(nextCommand.payload.text, nextCommand.payload)
  }, [
    activeTopic,
    activeTopicId,
    assistantForConversation,
    handleRemotePermissionCommand,
    handleRemoteQuestionCommand,
    handleSend,
    isSessionReady,
    isLocalActionRunning,
    loading,
    sharedAssistant,
    switchToTopic
  ])

  const flushQueuedLocalTasks = useCallback(async () => {
    const nextTask = localTaskQueueRef.current[0]
    if (!nextTask) {
      return
    }

    if (activeTopicId !== nextTask.topic.id) {
      if (userSelectedTopicIdRef.current && userSelectedTopicIdRef.current === activeTopicId) {
        return
      }
      await switchToTopic(nextTask.topic)
      return
    }

    if (
      !activeTopic ||
      activeTopic.id !== nextTask.topic.id ||
      !isSessionReady ||
      loading ||
      isLocalActionRunning ||
      (!assistantForConversation && !sharedAssistant)
    ) {
      return
    }

    localTaskQueueRef.current.shift()

    const nextSkillMode = normalizeLocalTaskSkillMode(nextTask)
    if (nextSkillMode === 'full_process_research') {
      setChatMode('vibe')
      setSelectedSkillMode('full_process_research')
      setIsWorkflowMenuOpen(false)
      const nextMetadata = patchResearchClawSessionMetadata(nextTask.topic.id, {
        skillMode: 'full_process_research'
      })
      setActiveTopic((current) =>
        current?.id === nextTask.topic.id ? { ...current, researchClawMetadata: nextMetadata } : current
      )
      setSessionList((current) =>
        current.map((topic) =>
          topic.id === nextTask.topic.id ? { ...topic, researchClawMetadata: nextMetadata } : topic
        )
      )
    }

    if (nextTask.projectDataPath?.trim()) {
      const normalizedProjectDataPath = nextTask.projectDataPath.trim()
      localTaskWorkingDirectoryRef.current[nextTask.topic.id] = normalizedProjectDataPath
      setCurrentProjectWorkingDirectory(normalizedProjectDataPath)
      setCurrentProjectWorkingDirectoryResolved(true)
    }

    if (nextTask.hiddenContext?.trim()) {
      localTaskHiddenContextRef.current[nextTask.topic.id] = nextTask.hiddenContext.trim()
    }

    if (nextTask.projectId || nextTask.projectName || nextTask.route || nextTask.contextLabel) {
      dispatch(
        setResearchClawTaskState({
          currentProjectId: nextTask.projectId,
          boundProjectName: nextTask.projectName || null,
          currentRoute: nextTask.route,
          currentStayRoute: nextTask.route,
          currentStayLabel: nextTask.contextLabel || nextTask.projectName || null,
          foregroundTakeoverActive: false
        })
      )
    }

    if (nextTask.autoSubmit === false) {
      setInput(nextTask.text)
      window.requestAnimationFrame(() => focusComposerInput(nextTask.text.length))
      return
    }

    void handleSend(nextTask.text, undefined, {
      localTaskProjectDataPath: nextTask.projectDataPath,
      localTaskWorkflowMode: nextTask.workflowMode,
      skillModeOverride: nextSkillMode
    })
  }, [
    activeTopic,
    activeTopicId,
    assistantForConversation,
    dispatch,
    focusComposerInput,
    handleSend,
    isSessionReady,
    isLocalActionRunning,
    loading,
    sharedAssistant,
    switchToTopic
  ])

  useEffect(() => {
    void flushQueuedRemoteCommands()
  }, [flushQueuedRemoteCommands])

  useEffect(() => {
    void flushQueuedLocalTasks()
  }, [flushQueuedLocalTasks])

  useEffect(() => {
    const dispose = window.api.researchClaw.onRemoteCommand((payload) => {
      const action = payload.action || 'message'
      if (action === 'message' && !payload.text?.trim()) {
        return
      }

      logger.info('Received ResearchClaw remote command', {
        action,
        channel: payload.channel,
        conversationId: payload.conversationId
      })

      if (action === 'create_session' || action === 'switch_session' || action === 'reset_session') {
        void handleRemoteSessionAction(payload)
        return
      }

      if (action === 'stop_task') {
        handleRemoteStopTask(payload)
        return
      }

      void (async () => {
        const topic = await resolveResearchClawRemoteConversationTopic(
          payload.channel,
          payload.conversationId,
          sharedAssistantId,
          researchClawOpenCodeModelId,
          researchPrompt,
          payload.senderName,
          payload.logicalSessionKey,
          payload.logicalSessionName
        )
        remoteCommandQueueRef.current.push({ topic, payload })
        userSelectedTopicIdRef.current = null // 远程指令是显式动作，允许切到目标会话
        await flushQueuedRemoteCommands()
      })().catch((error) => {
        logger.warn('Failed to queue ResearchClaw remote command', error as Error)
        if (payload.requestId) {
          sendRemoteCommandResult({
            requestId: payload.requestId,
            success: false,
            message: error instanceof Error ? error.message : i18n.t('openclaw.miniview.remote_queue_failed')
          })
        }
      })
    })

    return () => {
      dispose?.()
    }
  }, [
    flushQueuedRemoteCommands,
    handleRemoteSessionAction,
    handleRemoteStopTask,
    researchClawOpenCodeModelId,
    researchPrompt,
    sendRemoteCommandResult,
    sharedAssistantId
  ])

  useEffect(() => {
    const dispose = window.api.researchClaw.onLocalTask((payload: ResearchClawLocalTaskPayload) => {
      const normalizedText = payload.text?.trim()
      if (!normalizedText) {
        return
      }

      void (async () => {
        // A homepage "科研全流程"/local task creates a brand-new topic (a 2-3s backend
        // call) while the previously-active conversation is still on screen. Flag the
        // session as opening so the loading overlay covers the stale view immediately,
        // instead of leaving the old conversation visible until the new one is ready.
        setIsCreatingSession(true)
        try {
          const payloadSkillMode = normalizeLocalTaskSkillMode(payload)
          const topic = await createResearchClawTopic(
            sharedAssistantId,
            researchClawOpenCodeModelId,
            researchPrompt,
            payload.topicName?.trim() || deriveResearchClawTopicName(normalizedText),
            payload.projectDataPath || currentProjectWorkingDirectory,
            payloadSkillMode === 'full_process_research' ? { skillMode: 'full_process_research' } : {}
          )
          await refreshSessionList()
          localTaskQueueRef.current.push({
            autoSubmit: payload.autoSubmit,
            contextLabel: payload.contextLabel,
            hiddenContext: payload.hiddenContext,
            projectId: payload.projectId,
            projectName: payload.projectName,
            projectDataPath: payload.projectDataPath,
            route: payload.route,
            skillMode: payloadSkillMode,
            topic,
            text: normalizedText,
            workflowMode: payload.workflowMode
          })
          userSelectedTopicIdRef.current = null // 新任务是显式动作，允许切到其新会话
          await flushQueuedLocalTasks()
        } finally {
          setIsCreatingSession(false)
        }
      })().catch((error) => {
        logger.warn('Failed to queue ResearchClaw local task', error as Error)
      })
    })

    return () => {
      dispose?.()
    }
  }, [
    currentProjectWorkingDirectory,
    flushQueuedLocalTasks,
    refreshSessionList,
    researchClawOpenCodeModelId,
    researchPrompt,
    sharedAssistantId
  ])

  const handleStop = stopCurrentProcessing

  const handleInputPressEnter = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.shiftKey) return
    // macOS 中文输入法确认候选时按回车不应触发发送
    if (isMac) {
      const nativeEvent = event.nativeEvent as { isComposing?: boolean; keyCode?: number }
      if (isComposingRef.current || nativeEvent.isComposing || nativeEvent.keyCode === 229) {
        return
      }
    }
    event.preventDefault()
    if (!isSessionReady) return
    void handleSend()
  }

  const handleInputChange = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => {
      const rawText = event.target.value
      const rawCaret = event.target.selectionStart ?? rawText.length
      const normalizedTrigger = normalizeTypedSlashTrigger(rawText, rawCaret)
      const nextText = normalizedTrigger?.text ?? rawText
      const nextCaret = normalizedTrigger?.caret ?? rawCaret
      const slashQuery = findSlashQuery(nextText, nextCaret)

      setInput(nextText)
      activeSlashQueryRef.current = slashQuery

      if (normalizedTrigger?.changed) {
        focusComposerInput(nextCaret)
      }

      if (nextText[nextCaret - 1] !== QuickPanelReservedSymbol.Root || !slashQuery) return
      openSlashProjectPicker({
        type: 'input',
        position: slashQuery.slashIndex,
        originalText: nextText
      })
    },
    [focusComposerInput, openSlashProjectPicker]
  )

  const hideMiniWindow = useCallback(() => {
    if (!embedded) void window.api.miniWindow.hide()
  }, [embedded])

  const toggleMiniWindowMaximize = useCallback(() => {
    if (embedded) return
    if (isMiniWindowMaximized) {
      void window.api.miniWindow.unmaximize()
      return
    }
    void window.api.miniWindow.maximize()
  }, [embedded, isMiniWindowMaximized])

  const handleWindowChromeDoubleClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      if (embedded) return
      const target = event.target as HTMLElement | null
      if (
        target?.closest(
          '[data-no-window-drag="true"], button, [role="menu"], [role="menuitemradio"], [aria-haspopup="menu"]'
        )
      ) {
        return
      }
      toggleMiniWindowMaximize()
    },
    [embedded, toggleMiniWindowMaximize]
  )

  const canUseThinking = Boolean(assistantForConversation)
  const assistantUnavailableState = useMemo(() => {
    if (!authUser) {
      return {
        title: i18n.t('openclaw.miniview.login_required_title'),
        description: i18n.t('openclaw.miniview.login_required_desc', { shortcut: RESEARCH_CLAW_SHORTCUT_LABEL }),
        canOpenProviderSettings: false
      }
    }

    if (!sharedAssistantReady || !safeAssistantModel) {
      return {
        title: i18n.t('openclaw.miniview.config_required_title'),
        description: i18n.t('openclaw.miniview.config_required_desc'),
        canOpenProviderSettings: true
      }
    }

    return {
      title: i18n.t('openclaw.miniview.unavailable_title'),
      description: i18n.t('openclaw.miniview.unavailable_desc'),
      canOpenProviderSettings: true
    }
  }, [authUser, safeAssistantModel, sharedAssistantReady])

  const handleOpenProviderSettings = useCallback(() => {
    void window.api.researchClaw.navigateMainWindow('/settings/provider', { focus: true })
  }, [])

  const handleCloseUnavailableState = useCallback(() => {
    void window.api.miniWindow.hide()
  }, [])

  if (!assistantForConversation) {
    return (
      <Container $embedded={embedded} $maximized={isMiniWindowMaximized}>
        <WindowBody $embedded={embedded} $hasHeader={false} $maximized={isMiniWindowMaximized}>
          <MessagesPanel $embedded={embedded} $maximized={isMiniWindowMaximized}>
            <UnavailableStateCard>
              <UnavailableStateTitle>{assistantUnavailableState.title}</UnavailableStateTitle>
              <UnavailableStateText>{assistantUnavailableState.description}</UnavailableStateText>
              <UnavailableStateActions>
                {assistantUnavailableState.canOpenProviderSettings && (
                  <Button type="primary" onClick={handleOpenProviderSettings}>
                    {i18n.t('openclaw.miniview.open_model_settings')}
                  </Button>
                )}
                <Button onClick={handleCloseUnavailableState}>{i18n.t('openclaw.miniview.close')}</Button>
              </UnavailableStateActions>
            </UnavailableStateCard>
          </MessagesPanel>
        </WindowBody>
      </Container>
    )
  }

  const researchClawWindowTitle = topic?.name?.trim() || i18n.t('openclaw.miniview.app_name')
  const currentStayTrayTitle = getResearchClawStayTooltip({
    scope: isGlobalContextScope ? 'global' : isSystemContextScope ? 'system' : 'currentStay',
    currentStayLabel,
    route: workspaceContext.route || researchClawTask.currentStayRoute || ''
  })

  const composerPlaceholder = isSessionReady
    ? i18n.t('openclaw.miniview.composer_placeholder')
    : i18n.t(RESEARCH_CLAW_FIRST_INIT_HINT_KEY)
  const composerHint =
    sessionList.length > 0
      ? `${i18n.t('openclaw.miniview.current_session', { name: topic?.name || i18n.t('openclaw.miniview.unnamed_session') })}${showWorkflowFeature ? ` · ${workflowStatusHint}` : ''}`
      : `${i18n.t('openclaw.miniview.composer_hint_enter')}${showWorkflowFeature ? ` · ${workflowStatusHint}` : ''}`

  const windowChrome = showHeader ? (
    <WindowChrome $embedded={embedded} $maximized={isMiniWindowMaximized} onDoubleClick={handleWindowChromeDoubleClick}>
      <HeaderLead $embedded={embedded}>
        {isMac && showCloseButton && (
          <TrafficLights data-no-window-drag="true">
            <TrafficButton $tone="red" onClick={hideMiniWindow} aria-label={i18n.t('openclaw.miniview.hide_app')}>
              <X size={8} weight="bold" />
            </TrafficButton>
            <TrafficButton $tone="yellow" onClick={hideMiniWindow} aria-label={i18n.t('openclaw.miniview.hide_app')}>
              <Minus size={8} weight="bold" />
            </TrafficButton>
            {!embedded && (
              <TrafficButton
                $tone="green"
                onClick={toggleMiniWindowMaximize}
                aria-label={
                  isMiniWindowMaximized
                    ? i18n.t('openclaw.miniview.restore_window')
                    : i18n.t('openclaw.miniview.maximize_window')
                }>
                {isMiniWindowMaximized ? <CornersIn size={8} weight="bold" /> : <CornersOut size={8} weight="bold" />}
              </TrafficButton>
            )}
          </TrafficLights>
        )}
        <HeaderToolGroup data-no-window-drag="true">
          <SessionMenuAnchor>
            <Tooltip
              placement="bottom"
              title={
                isSessionMenuOpen
                  ? i18n.t('openclaw.miniview.collapse_sidebar')
                  : i18n.t('openclaw.miniview.expand_sidebar')
              }
              mouseLeaveDelay={0}>
              <HeaderIconButton
                data-tour="researchclaw-mini-sidebar"
                onClick={toggleSessionMenu}
                aria-label={
                  isSessionMenuOpen
                    ? i18n.t('openclaw.miniview.collapse_sidebar')
                    : i18n.t('openclaw.miniview.expand_sidebar')
                }
                aria-expanded={isSessionMenuOpen}>
                <SidebarSimple size={15} weight="bold" />
              </HeaderIconButton>
            </Tooltip>
          </SessionMenuAnchor>
          <Tooltip placement="bottom" title={i18n.t('openclaw.miniview.new_session')} mouseLeaveDelay={0}>
            <HeaderIconButton
              onClick={() => void handleCreateSession()}
              disabled={isCreatingSession}
              aria-label={i18n.t('openclaw.miniview.new_session')}>
              {isCreatingSession || isImportingSession ? (
                <SpinnerGap className="anticon-spin" size={15} weight="bold" />
              ) : (
                <Plus size={15} weight="bold" />
              )}
            </HeaderIconButton>
          </Tooltip>
          <AgentMapButton
            active={effectiveTurnBusy}
            button={HeaderIconButton}
            refreshKey={messages.length}
            sessionId={activeResearchClawOpenCodeSessionId || activeTopic?.id || undefined}
            workingDirectory={activeTopicWorkingDirectory}
          />
          {showWorkflowFeature && (
            <WorkflowMenuAnchor
              ref={workflowMenuRef}
              data-no-window-drag="true"
              onMouseDown={(event) => event.stopPropagation()}
              onDoubleClick={(event) => event.stopPropagation()}>
              <Tooltip placement="bottom" title={workflowStatusHint} mouseLeaveDelay={0} arrow>
                <WorkflowSwitchButton
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={isWorkflowMenuOpen}
                  aria-label={i18n.t('openclaw.miniview.full_workflow_research', { name: selectedSkillLabel })}
                  $active={selectedSkillMode !== 'none'}
                  onClick={(event) => {
                    event.stopPropagation()
                    toggleWorkflowMenu()
                  }}>
                  <WorkflowSwitchButtonText>
                    {i18n.t('openclaw.miniview.full_workflow_label', { name: selectedSkillLabel })}
                  </WorkflowSwitchButtonText>
                  <CaretDown size={12} weight="bold" />
                </WorkflowSwitchButton>
              </Tooltip>
              {isWorkflowMenuOpen && (
                <WorkflowMenuDropdown role="menu">
                  {getResearchClawSkillModeOptions().map((option) => {
                    const active = option.key === selectedSkillMode
                    return (
                      <WorkflowMenuItem
                        key={option.key}
                        type="button"
                        role="menuitemradio"
                        aria-checked={active}
                        $active={active}
                        onClick={(event) => {
                          event.stopPropagation()
                          handleSelectWorkflowMode(option.key)
                        }}>
                        <WorkflowMenuItemContent>
                          <WorkflowMenuItemTitle>{option.label}</WorkflowMenuItemTitle>
                          <WorkflowMenuItemDescription>{option.description}</WorkflowMenuItemDescription>
                        </WorkflowMenuItemContent>
                        <WorkflowMenuItemCheck $active={active}>
                          {active && <Check size={14} weight="bold" />}
                        </WorkflowMenuItemCheck>
                      </WorkflowMenuItem>
                    )
                  })}
                </WorkflowMenuDropdown>
              )}
            </WorkflowMenuAnchor>
          )}
        </HeaderToolGroup>
      </HeaderLead>
      <HeaderCenter $embedded={embedded}>
        <WindowTitle $embedded={embedded} title={researchClawWindowTitle}>
          {researchClawWindowTitle}
        </WindowTitle>
      </HeaderCenter>
      <HeaderTrailing $embedded={embedded}>
        {!isMac ? (
          <WindowsWindowActions data-no-window-drag="true">
            {!embedded && (
              <WindowsChromeButton
                type="button"
                onClick={hideMiniWindow}
                aria-label={i18n.t('openclaw.miniview.hide_app')}
                title={i18n.t('openclaw.miniview.hide_app')}>
                <EyeSlash size={14} weight="bold" />
              </WindowsChromeButton>
            )}
            {!embedded && (
              <WindowsChromeButton
                type="button"
                onClick={toggleMiniWindowMaximize}
                title={
                  isMiniWindowMaximized
                    ? i18n.t('openclaw.miniview.restore_window')
                    : i18n.t('openclaw.miniview.maximize_window')
                }
                aria-label={
                  isMiniWindowMaximized
                    ? i18n.t('openclaw.miniview.restore_window')
                    : i18n.t('openclaw.miniview.maximize_window')
                }>
                {isMiniWindowMaximized ? <CornersIn size={14} weight="bold" /> : <CornersOut size={14} weight="bold" />}
              </WindowsChromeButton>
            )}
          </WindowsWindowActions>
        ) : (
          <HeaderSpacer $embedded={embedded} />
        )}
      </HeaderTrailing>
    </WindowChrome>
  ) : null

  return (
    <Container $embedded={embedded} $maximized={isMiniWindowMaximized}>
      <WindowBody $embedded={embedded} $hasHeader={showHeader} $maximized={isMiniWindowMaximized}>
        <ResearchClawContentShell $historyOpen={isSessionMenuOpen}>
          {isSessionMenuOpen && (
            <ResearchClawSidebarPane style={{ width: sessionSidebarWidth }}>
              <ResearchClawSessionSidebar
                activeTopicId={activeTopicId || undefined}
                groups={historyGroups.groups}
                pendingDeleteTopicId={pendingDeleteTopicId}
                pinned={historyGroups.pinned}
                onCancelDelete={cancelDeleteSession}
                onConfirmDelete={(targetTopic) => void confirmDeleteSession(targetTopic)}
                onCreateSessionInGroup={(group) => void handleCreateSession(group)}
                onDeleteSession={requestDeleteSession}
                onImportSessionInGroup={(group) => void handleImportSessionTopic(group)}
                importingSession={isImportingSession}
                onSelectTopic={(targetTopic) => {
                  userSelectedTopicIdRef.current = targetTopic.id
                  void switchToTopic(targetTopic)
                }}
                onRenameSession={(targetTopic, title) => void handleRenameSession(targetTopic, title)}
                onTogglePin={handleToggleSessionPin}
              />
              <ResearchClawSidebarResizeHandle
                role="separator"
                aria-label={i18n.t('openclaw.miniview.resize_session_list')}
                aria-orientation="vertical"
                aria-valuemin={RESEARCH_CLAW_SESSION_SIDEBAR_MIN_WIDTH}
                aria-valuemax={RESEARCH_CLAW_SESSION_SIDEBAR_MAX_WIDTH}
                aria-valuenow={sessionSidebarWidth}
                data-no-window-drag="true"
                onPointerDown={handleSessionSidebarResizePointerDown}
              />
            </ResearchClawSidebarPane>
          )}
          <ResearchClawConversationPane>
            {currentStayLabel && (
              <CurrentStayBar data-tour="researchclaw-mini-stay-bar">
                <CurrentStayContent>
                  <OpenCodeContextTray
                    label={i18n.t('openclaw.miniview.stay_current')}
                    items={[
                      {
                        key: 'researchclaw-current-stay',
                        label: isProjectContextScope
                          ? effectiveCurrentStayDisplayLabel
                          : getResearchClawScopeLabel(activeBoundScope) || effectiveCurrentStayDisplayLabel,
                        onClick:
                          isProjectContextScope && (workspaceContext.route || researchClawTask.currentStayRoute)
                            ? handleOpenCurrentStay
                            : undefined,
                        title: currentStayTrayTitle,
                        tone: isProjectContextScope ? 'route' : 'context'
                      }
                    ]}
                  />
                  <Tooltip
                    placement="bottom"
                    title={i18n.t(
                      activeResearchClawOpenCodeSessionId
                        ? CONTEXT_COMPACTION_TOOLTIP
                        : CONTEXT_COMPACTION_DISABLED_TOOLTIP
                    )}
                    mouseLeaveDelay={0}>
                    <CurrentStayIconButton
                      type="button"
                      disabled={!canCompactResearchClawSession || researchClawCompacting}
                      onClick={handleCompactResearchClawSession}
                      aria-label={i18n.t('openclaw.miniview.compact_context')}>
                      {researchClawCompacting ? (
                        <SpinnerGap className="anticon-spin" size={14} weight="bold" />
                      ) : (
                        <Database size={14} weight="bold" />
                      )}
                    </CurrentStayIconButton>
                  </Tooltip>
                  <Tooltip
                    placement="bottom"
                    title={i18n.t('openclaw.miniview.export_session', '导出当前会话')}
                    mouseLeaveDelay={0}>
                    <CurrentStayIconButton
                      type="button"
                      disabled={!activeTopic}
                      onClick={() => activeTopic && void handleExportSessionTopic(activeTopic)}
                      aria-label={i18n.t('openclaw.miniview.export_session', '导出当前会话')}>
                      <Export size={14} weight="bold" />
                    </CurrentStayIconButton>
                  </Tooltip>
                </CurrentStayContent>
              </CurrentStayBar>
            )}

            <ScopedMessagesPanel
              $embedded={embedded}
              $maximized={isMiniWindowMaximized}
              openCodeScope={{
                sessionId: activeResearchClawOpenCodeSessionId || activeTopic?.id || undefined,
                workingDirectory: activeTopicWorkingDirectory
              }}>
              <ChatWindow
                route="researchclaw"
                assistant={assistantForConversation}
                bottomStatus={researchClawCompacting ? <ContextCompactionStatus /> : undefined}
                currentOpenCodeModelId={researchClawOpenCodeModelId}
                topic={topic}
                isOutputted={isOutputted}
                onOpenCodeContextMetricsChange={handleOpenCodeContextMetricsChange}
                pendingUserPreview={pendingUserPreview}
                revertedMessageId={researchClawRevertedMessageId}
                revertingMessageId={revertingOpenCodeMessageId}
                sessionReady={isSessionReady}
                turnBusy={turnBusy}
                onRenderBusyChange={handleMessageRenderBusyChange}
                onRevertResolved={handleResearchClawRevertResolved}
                onSubmitEditedLastUserMessage={handleSubmitEditedLastResearchClawUserMessage}
                emptyGuideText={welcomeMessage || i18n.t('openclaw.miniview.empty_guide')}
              />
              {effectiveTurnBusy && (
                <MiniElapsedTimer>
                  <MiniLoadingDots aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </MiniLoadingDots>
                  {elapsedSeconds >= 60
                    ? `${Math.floor(elapsedSeconds / 60)}m ${elapsedSeconds % 60}s`
                    : `${elapsedSeconds}s`}
                </MiniElapsedTimer>
              )}
              {(!isSessionReady || isCreatingSession) && (
                <SessionOpeningOverlay role="status" aria-live="polite">
                  <InitializationNoticeIcon aria-hidden="true">
                    <SpinnerGap className="anticon-spin" size={26} weight="bold" />
                  </InitializationNoticeIcon>
                  <SessionOpeningTitle>
                    {isCreatingSession
                      ? i18n.t('openclaw.miniview.creating_session')
                      : i18n.t('openclaw.miniview.opening_session')}
                  </SessionOpeningTitle>
                  <InitializationNoticeText>{i18n.t(RESEARCH_CLAW_FIRST_INIT_HINT_KEY)}</InitializationNoticeText>
                </SessionOpeningOverlay>
              )}
            </ScopedMessagesPanel>

            <Composer className="inputbar">
              <QuickPanelView setInputText={setInput} />
              {!effectiveTurnBusy && (
                <ClawQuickChipRow>
                  <ClawQuickChip
                    type="button"
                    onClick={() => void handleSend(i18n.t('openclaw.miniview.quick.weeklyDigestPrompt'))}>
                    {i18n.t('openclaw.miniview.quick.weeklyDigest')}
                  </ClawQuickChip>
                  <ClawQuickChip
                    type="button"
                    onClick={() => setInput(i18n.t('openclaw.miniview.quick.askLibraryPrompt'))}>
                    {i18n.t('openclaw.miniview.quick.askLibrary')}
                  </ClawQuickChip>
                </ClawQuickChipRow>
              )}
              {selectedSlashReferences.length > 0 && selectedSlashProject && (
                <SlashReferenceBar>
                  {selectedSlashReferences.map((item) => (
                    <SlashReferenceChip key={item.key}>
                      <span>
                        {i18n.t('openclaw.miniview.project_path_ref', {
                          project: selectedSlashProject.name,
                          title: item.title
                        })}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedSlashReferences((current) =>
                            current.filter((currentItem) => currentItem.key !== item.key)
                          )
                        }>
                        <X size={10} weight="bold" />
                      </button>
                    </SlashReferenceChip>
                  ))}
                </SlashReferenceBar>
              )}
              {sessionPermissionRequest && (
                <OpenCodePermissionDock
                  queueLength={sessionPermissionQueueCount}
                  queuePosition={1}
                  request={sessionPermissionRequest}
                  onReply={(reply) => handleResearchClawReplyPermission(sessionPermissionRequest, reply)}
                />
              )}
              {sessionQuestionRequest && (
                <OpenCodeQuestionDock
                  queueLength={sessionQuestionQueueCount}
                  queuePosition={1}
                  request={sessionQuestionRequest}
                  onReject={() => handleResearchClawRejectQuestion(sessionQuestionRequest)}
                  onSubmit={(answers) => handleResearchClawReplyQuestion(sessionQuestionRequest, answers)}
                />
              )}
              {activeTopicId && (
                <ResearchClawTodoPanelSlot>
                  <PinnedTodoPanel
                    topicId={activeTopicId}
                    surfaceSessionKey={activeTopicSurfaceKey || undefined}
                    runActive={todoPanelRunActive}
                  />
                </ResearchClawTodoPanelSlot>
              )}
              {queuedFollowups.length > 0 && (
                <ResearchClawFollowupQueueDock>
                  <ResearchClawFollowupQueueHeader>
                    <span>{i18n.t('openclaw.miniview.send_queue')}</span>
                    <strong>{queuedFollowups.length}</strong>
                  </ResearchClawFollowupQueueHeader>
                  {queuedFollowups.map((item, index) => {
                    const steering = steeringFollowupIds.has(item.id)
                    return (
                      <ResearchClawFollowupQueueItem key={item.id}>
                        <ResearchClawFollowupQueueText title={item.text}>
                          {index + 1}. {item.preview}
                        </ResearchClawFollowupQueueText>
                        <ResearchClawFollowupQueueActions>
                          <ResearchClawFollowupQueueButton
                            type="button"
                            disabled={steering || !isSessionReady}
                            onClick={() => void handleGuideQueuedFollowup(item.id)}>
                            {steering ? i18n.t('openclaw.miniview.sending') : i18n.t('openclaw.miniview.guide')}
                          </ResearchClawFollowupQueueButton>
                          <ResearchClawFollowupQueueButton type="button" onClick={() => editQueuedFollowup(item.id)}>
                            {i18n.t('openclaw.miniview.edit')}
                          </ResearchClawFollowupQueueButton>
                          <ResearchClawFollowupQueueIconButton
                            type="button"
                            aria-label={i18n.t('openclaw.miniview.remove_queued_message')}
                            onClick={() => removeQueuedFollowup(item.id)}>
                            <X size={11} weight="bold" />
                          </ResearchClawFollowupQueueIconButton>
                        </ResearchClawFollowupQueueActions>
                      </ResearchClawFollowupQueueItem>
                    )
                  })}
                </ResearchClawFollowupQueueDock>
              )}
              {toolStall && (
                <ToolStallWarningBanner
                  stall={toolStall}
                  onInterrupt={handleToolStallInterrupt}
                  onSnooze={handleToolStallSnooze}
                />
              )}
              <ComposerCard data-tour="researchclaw-mini-composer" $maximized={isMiniWindowMaximized}>
                <ToolsRow>
                  <ToolsGroup>
                    <AttachmentButton couldAddImageFile extensions={extensions} files={files} setFiles={setFiles} />
                    <ScreenshotAskButton
                      as={DeepThinkIconButton}
                      buttonProps={{ $active: false }}
                      onClick={screenshotAsk.start}
                    />
                    <FolderReferenceButton
                      active={folderReferences.length > 0}
                      onClick={() => void openFolderReferencePicker()}
                    />
                    <SlashResourceButton
                      onClick={openSlashPickerFromButton}
                      disabled={availableProjects.length === 0}
                    />
                    <DataHubImageModeToggle
                      disabled={!isSessionReady || !!sessionPermissionRequest || !!sessionQuestionRequest}
                    />

                    <Tooltip
                      placement="top"
                      title={
                        <div>
                          <div>
                            {silentModeEnabled
                              ? i18n.t('openclaw.miniview.silent_mode_off')
                              : i18n.t('openclaw.miniview.silent_mode_on')}
                          </div>
                          <div style={{ marginTop: 4, opacity: 0.82 }}>
                            {i18n.t('openclaw.miniview.silent_mode_desc')}
                          </div>
                        </div>
                      }
                      mouseLeaveDelay={0}
                      arrow>
                      <DeepThinkIconButton
                        type="button"
                        aria-label={
                          silentModeEnabled
                            ? i18n.t('openclaw.miniview.silent_mode_off')
                            : i18n.t('openclaw.miniview.silent_mode_on')
                        }
                        aria-pressed={silentModeEnabled}
                        $active={silentModeEnabled}
                        onClick={() => handleToggleSilentMode(!silentModeEnabled)}>
                        <EyeSlash size={16} weight={silentModeEnabled ? 'fill' : 'regular'} />
                      </DeepThinkIconButton>
                    </Tooltip>
                    {canUseThinking && (
                      <Tooltip
                        placement="top"
                        title={
                          deepThinkEnabled
                            ? i18n.t('openclaw.miniview.deep_think_off')
                            : i18n.t('openclaw.miniview.deep_think_on')
                        }
                        mouseLeaveDelay={0}
                        arrow>
                        <DeepThinkIconButton
                          type="button"
                          aria-label={
                            deepThinkEnabled
                              ? i18n.t('openclaw.miniview.deep_think_off')
                              : i18n.t('openclaw.miniview.deep_think_on')
                          }
                          aria-pressed={deepThinkEnabled}
                          $active={deepThinkEnabled}
                          onClick={() => handleToggleDeepThink(!deepThinkEnabled)}>
                          <Brain size={16} weight={deepThinkEnabled ? 'fill' : 'regular'} />
                        </DeepThinkIconButton>
                      </Tooltip>
                    )}
                    <QuickNavigationButton onClick={openQuickNavigationPicker} />
                  </ToolsGroup>
                </ToolsRow>
                {(files.length > 0 || folderReferences.length > 0) && (
                  <ComposerReferenceBar>
                    {files.length > 0 && (
                      <ComposerAttachmentPreview
                        files={files}
                        setFiles={setFiles}
                        onAttachmentContextMenu={appendTextAttachment}
                        color="#22a76a"
                        tagStyle={{
                          border: '1px solid var(--researchclaw-mini-success-border)',
                          background: 'var(--researchclaw-mini-success-bg)',
                          color: 'var(--color-text-1)',
                          borderRadius: 999,
                          padding: '6px 28px 6px 10px'
                        }}
                      />
                    )}
                    {folderReferences.map((item) => (
                      <SlashReferenceChip key={item.id}>
                        <FolderOpen size={13} />
                        <span title={item.path}>{i18n.t('openclaw.miniview.folder_ref', { name: item.name })}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setFolderReferences((current) =>
                              current.filter((currentItem) => currentItem.id !== item.id)
                            )
                          }>
                          <X size={10} weight="bold" />
                        </button>
                      </SlashReferenceChip>
                    ))}
                  </ComposerReferenceBar>
                )}
                <VisionModelHint
                  model={effectiveResearchClawModel}
                  hasImage={hasImageAttachment(files)}
                  onSelectModel={handleSelectResearchClawModel}
                />
                <PictureQuickAsks
                  hasImage={hasImageAttachment(files)}
                  draft={input}
                  disabled={!isSessionReady || !!sessionPermissionRequest || !!sessionQuestionRequest}
                  onAsk={(question) => void handleSend(question)}
                />
                <Input.TextArea
                  key={`researchclaw-composer-${activeTopicId || 'none'}-${composerInstanceKey}`}
                  value={input}
                  onChange={handleInputChange}
                  onPressEnter={handleInputPressEnter}
                  onCompositionStart={() => {
                    if (isMac) isComposingRef.current = true
                  }}
                  onCompositionEnd={() => {
                    if (isMac) isComposingRef.current = false
                  }}
                  onPaste={(event) => void handlePaste(event.nativeEvent)}
                  ref={inputRef}
                  autoSize={{ minRows: 3, maxRows: isMiniWindowMaximized ? 10 : 6 }}
                  disabled={!isSessionReady || !!sessionPermissionRequest || !!sessionQuestionRequest}
                  placeholder={screenshotAsk.placeholder ?? composerPlaceholder}
                  styles={{
                    textarea: {
                      padding: 0,
                      border: 'none',
                      background: 'transparent',
                      resize: 'none',
                      boxShadow: 'none',
                      width: '100%',
                      minWidth: 0,
                      boxSizing: 'border-box',
                      fontSize: 15,
                      lineHeight: 1.8
                    }
                  }}
                  style={{ width: '100%', minWidth: 0 }}
                  variant="borderless"
                />
                <ComposerFooter>
                  <ComposerHint>{composerHint}</ComposerHint>
                  <ComposerActions>
                    {SHOW_CONVERSATION_PERMISSION_UI ? (
                      <ConversationPermissionModeToggle
                        value={conversationPermissionMode}
                        onChange={handleConversationPermissionModeChange}
                        disabled={!isSessionReady || !activeTopicId}
                        compact
                        showLabel={false}
                      />
                    ) : null}
                    <ResearchClawModeToggle
                      mode={researchClawMode}
                      onChange={handleResearchClawModeChange}
                      disabled={
                        !isSessionReady || !activeTopicId || !!sessionPermissionRequest || !!sessionQuestionRequest
                      }
                    />
                    {showDefaultModelSwitch && (
                      <MiniDefaultModelButton
                        model={defaultModel}
                        onSelectModel={handleSelectResearchClawModel}
                        size={32}
                      />
                    )}
                    <Tooltip placement="top" title={contextUsageTooltipTitle} mouseLeaveDelay={0} arrow>
                      <ContextUsageButton
                        type="button"
                        aria-label={i18n.t('moduleChat.contextUsage.summary', {
                          count: contextUsagePercent,
                          defaultValue: `Current session context usage ${contextUsagePercent}%`
                        })}>
                        <ContextUsageRing percent={contextUsagePercent} size={20} />
                      </ContextUsageButton>
                    </Tooltip>
                    <InputOptimizationButton
                      variant="research-claw"
                      size={32}
                      status={researchClawInputOptimization.status}
                      disabled={
                        !researchClawInputOptimization.canOptimize ||
                        loading ||
                        isLocalActionRunning ||
                        !isSessionReady ||
                        !!sessionPermissionRequest ||
                        !!sessionQuestionRequest
                      }
                      onOptimize={researchClawInputOptimization.optimize}
                      onRevert={researchClawInputOptimization.revert}
                    />
                    {canStopCurrentTurn ? (
                      <>
                        <Button
                          type="primary"
                          size="large"
                          icon={<PaperPlaneTilt size={16} />}
                          disabled={
                            !isSessionReady ||
                            !hasComposerContent ||
                            !!sessionPermissionRequest ||
                            !!sessionQuestionRequest
                          }
                          onClick={() => void handleSend()}>
                          {i18n.t('openclaw.miniview.send')}
                        </Button>
                        <Button
                          type="primary"
                          danger
                          size="large"
                          icon={<Square size={14} weight="fill" />}
                          onClick={handleStop}>
                          {i18n.t('openclaw.miniview.stop')}
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="primary"
                        size="large"
                        icon={<PaperPlaneTilt size={16} />}
                        loading={false}
                        disabled={
                          !isSessionReady ||
                          !hasComposerContent ||
                          !!sessionPermissionRequest ||
                          !!sessionQuestionRequest
                        }
                        onClick={() => void handleSend()}>
                        {i18n.t('openclaw.miniview.send')}
                      </Button>
                    )}
                  </ComposerActions>
                </ComposerFooter>
              </ComposerCard>
            </Composer>
          </ResearchClawConversationPane>
        </ResearchClawContentShell>
      </WindowBody>
      {windowChrome}
    </Container>
  )
}

const Container = styled.div<{ $embedded: boolean; $maximized: boolean }>`
  --researchclaw-mini-shell-bg: rgba(255, 255, 255, 0.86);
  --researchclaw-mini-shell-border: rgba(15, 23, 42, 0.08);
  --researchclaw-mini-shell-shadow: 0 24px 64px rgba(15, 23, 42, 0.14);
  --researchclaw-mini-panel-bg: rgba(255, 255, 255, 0.72);
  --researchclaw-mini-panel-border: rgba(52, 201, 123, 0.12);
  --researchclaw-mini-panel-shadow: 0 18px 40px rgba(15, 23, 42, 0.06);
  --researchclaw-mini-card-bg: rgba(255, 255, 255, 0.92);
  --researchclaw-mini-card-border: rgba(52, 201, 123, 0.14);
  --researchclaw-mini-card-shadow: 0 14px 36px rgba(15, 23, 42, 0.08);
  --researchclaw-mini-control-bg: rgba(255, 255, 255, 0.78);
  --researchclaw-mini-control-bg-hover: rgba(255, 255, 255, 0.96);
  --researchclaw-mini-control-border: rgba(15, 23, 42, 0.06);
  --researchclaw-mini-control-muted-bg: rgba(15, 23, 42, 0.06);
  --researchclaw-mini-control-muted-bg-hover: rgba(15, 23, 42, 0.1);
  --researchclaw-mini-control-icon: rgba(51, 65, 85, 0.82);
  --researchclaw-mini-control-icon-muted: rgba(71, 85, 105, 0.72);
  --researchclaw-mini-control-icon-strong: rgba(15, 23, 42, 0.94);
  --researchclaw-mini-control-icon-disabled: rgba(148, 163, 184, 0.52);
  --researchclaw-mini-hint-text: rgba(71, 85, 105, 0.72);
  --researchclaw-mini-menu-bg: rgba(255, 255, 255, 0.98);
  --researchclaw-mini-menu-border: rgba(15, 23, 42, 0.08);
  --researchclaw-mini-menu-shadow: 0 20px 44px rgba(15, 23, 42, 0.18);
  --researchclaw-mini-success-bg: rgba(111, 231, 168, 0.12);
  --researchclaw-mini-success-bg-hover: rgba(111, 231, 168, 0.16);
  --researchclaw-mini-success-border: rgba(52, 201, 123, 0.28);
  --researchclaw-mini-danger-bg: rgba(239, 68, 68, 0.08);
  --researchclaw-mini-danger-bg-hover: rgba(239, 68, 68, 0.16);
  --researchclaw-mini-danger-border: rgba(239, 68, 68, 0.12);
  --researchclaw-bubble-assistant-border: rgba(52, 201, 123, 0.28);
  --researchclaw-bubble-user-border: rgba(45, 122, 78, 0.26);
  --researchclaw-bubble-assistant-bg:
    linear-gradient(180deg, rgba(240, 249, 244, 0.98) 0%, rgba(231, 245, 237, 0.97) 100%);
  --researchclaw-bubble-user-bg:
    linear-gradient(180deg, rgba(225, 245, 234, 0.99) 0%, rgba(205, 235, 219, 0.99) 100%);
  --researchclaw-bubble-assistant-text: var(--color-text-1);
  --researchclaw-bubble-user-text: #173724;
  --researchclaw-bubble-assistant-marker: rgba(15, 23, 42, 0.56);
  --researchclaw-bubble-user-marker: rgba(18, 50, 34, 0.74);
  --researchclaw-bubble-assistant-meta: var(--color-text-3);
  --researchclaw-bubble-user-meta: rgba(18, 50, 34, 0.76);
  --researchclaw-bubble-assistant-shadow: 0 8px 24px rgba(52, 201, 123, 0.1);
  --researchclaw-bubble-user-shadow:
    0 10px 24px rgba(33, 97, 65, 0.12),
    inset 0 1px 0 rgba(255, 255, 255, 0.58);

  position: relative; display: flex;
  flex: ${({ $embedded }) => ($embedded ? 'none' : 1)};
  width: 100%; min-width: 0; min-height: 0;
  height: ${({ $embedded }) => ($embedded ? '760px' : '100%')};
  flex-direction: column; gap: 0; padding: 0; box-sizing: border-box; border-radius: 0; border: none;
  background: ${({ $embedded }) => ($embedded ? 'transparent' : 'var(--color-background)')};
  box-shadow: none; backdrop-filter: none; overflow: hidden;

  &::before {
    content: ''; display: none; position: absolute; inset: 0; border-radius: inherit; pointer-events: none;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12);
  }

  [theme-mode='dark'] & {
    --researchclaw-mini-shell-bg: linear-gradient(180deg, rgba(4, 8, 14, 0.98) 0%, rgba(7, 11, 18, 0.98) 100%);
    --researchclaw-mini-shell-border: rgba(148, 163, 184, 0.26);
    --researchclaw-mini-shell-shadow:
      0 36px 96px rgba(2, 6, 23, 0.58),
      0 0 0 1px rgba(74, 222, 128, 0.05);
    --researchclaw-mini-panel-bg: rgba(10, 17, 27, 0.82);
    --researchclaw-mini-panel-border: rgba(74, 222, 128, 0.22);
    --researchclaw-mini-panel-shadow:
      0 20px 48px rgba(2, 6, 23, 0.4),
      inset 0 1px 0 rgba(255, 255, 255, 0.04);
    --researchclaw-mini-card-bg: rgba(14, 22, 34, 0.96);
    --researchclaw-mini-card-border: rgba(148, 163, 184, 0.24);
    --researchclaw-mini-card-shadow:
      0 20px 44px rgba(2, 6, 23, 0.46),
      inset 0 1px 0 rgba(255, 255, 255, 0.04);
    --researchclaw-mini-control-bg: rgba(15, 23, 42, 0.82);
    --researchclaw-mini-control-bg-hover: rgba(20, 29, 45, 0.96);
    --researchclaw-mini-control-border: rgba(148, 163, 184, 0.18);
    --researchclaw-mini-control-muted-bg: rgba(148, 163, 184, 0.12);
    --researchclaw-mini-control-muted-bg-hover: rgba(148, 163, 184, 0.18);
    --researchclaw-mini-control-icon: rgba(226, 232, 240, 0.88);
    --researchclaw-mini-control-icon-muted: rgba(203, 213, 225, 0.8);
    --researchclaw-mini-control-icon-strong: rgba(248, 250, 252, 0.98);
    --researchclaw-mini-control-icon-disabled: rgba(148, 163, 184, 0.42);
    --researchclaw-mini-hint-text: rgba(203, 213, 225, 0.72);
    --researchclaw-mini-menu-bg: rgba(12, 18, 28, 0.98);
    --researchclaw-mini-menu-border: rgba(148, 163, 184, 0.2);
    --researchclaw-mini-menu-shadow: 0 24px 52px rgba(2, 6, 23, 0.46);
    --researchclaw-mini-success-bg: rgba(34, 197, 94, 0.14);
    --researchclaw-mini-success-bg-hover: rgba(34, 197, 94, 0.2);
    --researchclaw-mini-success-border: rgba(74, 222, 128, 0.24);
    --researchclaw-mini-danger-bg: rgba(127, 29, 29, 0.32);
    --researchclaw-mini-danger-bg-hover: rgba(153, 27, 27, 0.42);
    --researchclaw-mini-danger-border: rgba(248, 113, 113, 0.18);
    --researchclaw-bubble-assistant-border: rgba(74, 222, 128, 0.2);
    --researchclaw-bubble-user-border: rgba(110, 231, 183, 0.36);
    --researchclaw-bubble-assistant-bg:
      linear-gradient(180deg, rgba(10, 17, 27, 0.96) 0%, rgba(14, 22, 34, 0.98) 100%);
    --researchclaw-bubble-user-bg:
      linear-gradient(180deg, rgba(18, 88, 63, 0.94) 0%, rgba(11, 61, 47, 0.98) 100%);
    --researchclaw-bubble-assistant-text: rgba(241, 245, 249, 0.96);
    --researchclaw-bubble-user-text: rgba(236, 253, 245, 0.96);
    --researchclaw-bubble-assistant-marker: rgba(203, 213, 225, 0.68);
    --researchclaw-bubble-user-marker: rgba(209, 250, 229, 0.74);
    --researchclaw-bubble-assistant-meta: rgba(203, 213, 225, 0.74);
    --researchclaw-bubble-user-meta: rgba(220, 252, 231, 0.82);
    --researchclaw-bubble-assistant-shadow: 0 12px 28px rgba(2, 6, 23, 0.3);
    --researchclaw-bubble-user-shadow: 0 14px 30px rgba(6, 78, 59, 0.34);
  }
`

const WindowBody = styled.div<{ $embedded: boolean; $hasHeader: boolean; $maximized: boolean }>`
  display: flex; flex: 1; align-self: stretch; width: 100%; min-width: 0; min-height: 0;
  flex-direction: column;
  gap: ${({ $embedded, $maximized }) => ($embedded ? '12px' : $maximized ? '6px' : '10px')};
  padding: ${({ $embedded, $hasHeader, $maximized }) => {
    if ($embedded) {
      return '0'
    }

    const topPadding = $hasHeader ? ($maximized ? 60 : 62) : $maximized ? 8 : 10
    const horizontalPadding = $maximized ? 10 : 12
    const bottomPadding = $maximized ? 10 : 12
    return `${topPadding}px ${horizontalPadding}px ${bottomPadding}px`
  }};
  box-sizing: border-box; overflow: hidden; -webkit-app-region: no-drag;
`

const ResearchClawContentShell = styled.div<{ $historyOpen: boolean }>`
  display: flex; flex: 1; align-self: stretch; width: 100%; min-width: 0; min-height: 0; overflow: hidden;
  border-radius: ${({ $historyOpen }) => ($historyOpen ? '18px' : '0')};
  border: ${({ $historyOpen }) => ($historyOpen ? '1px solid var(--researchclaw-mini-panel-border)' : 'none')};
  background: ${({ $historyOpen }) => ($historyOpen ? 'var(--researchclaw-mini-panel-bg)' : 'transparent')};
`

const ResearchClawSidebarPane = styled.div`
  position: relative; display: flex; flex: 0 0 auto;
  min-width: ${RESEARCH_CLAW_SESSION_SIDEBAR_MIN_WIDTH}px;
  max-width: ${RESEARCH_CLAW_SESSION_SIDEBAR_MAX_WIDTH}px;
  min-height: 0; height: 100%;
`

const ResearchClawSidebarResizeHandle = styled.div`
  position: absolute; top: 0; right: -5px; z-index: 12; width: 10px; height: 100%; cursor: col-resize;
  -webkit-app-region: no-drag; user-select: none;

  &::after {
    content: ''; position: absolute; top: 12px; bottom: 12px; left: 4px; width: 2px; border-radius: 999px;
    background: transparent; transition: background 0.16s ease, box-shadow 0.16s ease;
  }

  &:hover::after,
  &:focus-visible::after {
    background: var(--researchclaw-mini-success-border);
    box-shadow: 0 0 0 2px var(--researchclaw-mini-success-bg);
  }
`

const ResearchClawConversationPane = styled.div`
  display: flex; flex: 1; min-width: 0; min-height: 0; flex-direction: column; gap: 10px; overflow: hidden;
`

const WindowChrome = styled.div<{ $embedded: boolean; $maximized: boolean }>`
  position: ${({ $embedded }) => ($embedded ? 'relative' : 'absolute')};
  top: ${({ $embedded }) => ($embedded ? 'auto' : '0')};
  left: ${({ $embedded }) => ($embedded ? 'auto' : '0')};
  right: ${({ $embedded }) => ($embedded ? 'auto' : '0')};
  z-index: 50; display: flex; align-items: center;
  order: ${({ $embedded }) => ($embedded ? '-1' : '0')};
  flex: 0 0 auto; width: 100%; min-width: 0;
  min-height: ${({ $embedded }) => ($embedded ? '34px' : '52px')};
  padding: ${({ $embedded, $maximized }) => ($embedded ? '0' : $maximized ? '10px 14px 8px' : '10px 14px 8px')};
  box-sizing: border-box; overflow: visible; user-select: none; touch-action: auto;
  -webkit-app-region: ${({ $embedded }) => ($embedded ? 'no-drag' : 'drag')};

  ${({ $embedded, $maximized }) =>
    !$embedded && !$maximized
      ? `
    border-bottom: 1px solid rgba(148, 163, 184, 0.12);
  `
      : ''}
`

const HeaderLead = styled.div<{ $embedded: boolean }>`
  display: flex; align-items: center; gap: 10px; min-width: 0; flex: 0 1 auto; overflow: visible;
  position: relative; z-index: 2; pointer-events: auto; -webkit-app-region: no-drag;
`

const HeaderCenter = styled.div<{ $embedded: boolean }>`
  display: flex; align-items: center; justify-content: center; position: absolute; left: 50%; top: 50%;
  transform: translate(-50%, -50%); min-width: 120px; max-width: calc(100% - 360px); overflow: visible;
  z-index: 1; pointer-events: none;
  -webkit-app-region: ${({ $embedded }) => ($embedded ? 'no-drag' : 'drag')};
`

const HeaderTrailing = styled.div<{ $embedded: boolean }>`
  display: flex; align-items: center; justify-content: flex-end; margin-left: auto; min-width: 0;
  flex-shrink: 0; overflow: visible; position: relative; z-index: 2; pointer-events: auto;
  -webkit-app-region: no-drag;
`

const HeaderToolGroup = styled.div`
  display: flex; align-items: center; gap: 4px; pointer-events: auto; -webkit-app-region: no-drag;
`

const HeaderIconButton = styled(ActionIconButton)`
  width: 28px; height: 28px; border-radius: 9px; background: var(--researchclaw-mini-control-bg);
  border: 1px solid var(--researchclaw-mini-control-border); color: var(--researchclaw-mini-control-icon);
  transition: background 0.18s ease, border-color 0.18s ease, color 0.18s ease;

  &:hover {
    background: var(--researchclaw-mini-control-bg-hover); border-color: rgba(74, 222, 128, 0.18);
    color: var(--researchclaw-mini-control-icon-strong);
  }
`

const TrafficLights = styled.div`
  display: flex; align-items: center; gap: 8px; min-width: 52px; pointer-events: auto;
  -webkit-app-region: no-drag;
`

const TrafficButton = styled.button<{ $tone: 'red' | 'yellow' | 'green' }>`
  display: inline-flex; align-items: center; justify-content: center; width: 12px; height: 12px; padding: 0;
  border: none; border-radius: 50%; cursor: pointer; color: rgba(0, 0, 0, 0.56);
  background: ${({ $tone }) => ($tone === 'red' ? '#ff5f57' : $tone === 'yellow' ? '#febc2e' : '#28c840')};
  box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.08); -webkit-app-region: no-drag;
  svg { opacity: 0; transition: opacity 0.16s ease; }
  &:hover svg { opacity: 1; }
`

const WindowTitle = styled.div<{ $embedded: boolean }>`
  display: block; min-width: 0; width: 100%; text-align: center; color: var(--color-text-1); font-size: 12px;
  font-weight: 600; letter-spacing: 0.01em; line-height: 1; user-select: none; overflow: hidden;
  text-overflow: ellipsis; white-space: nowrap; pointer-events: none;
  -webkit-app-region: ${({ $embedded }) => ($embedded ? 'no-drag' : 'drag')};
`

const HeaderSpacer = styled.div<{ $embedded: boolean }>`
  min-width: 52px; -webkit-app-region: no-drag;
`

const WindowsWindowActions = styled.div`
  display: flex; align-items: center; justify-content: flex-end; gap: 4px; min-width: 68px; flex-shrink: 0;
  pointer-events: auto; -webkit-app-region: no-drag;
`

const WindowsChromeButton = styled.button`
  display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 26px; padding: 0;
  border: none; border-radius: 8px; background: transparent; color: var(--researchclaw-mini-control-icon);
  cursor: pointer; transition: background 0.16s ease, color 0.16s ease;

  &:hover {
    background: var(--researchclaw-mini-control-muted-bg-hover);
    color: var(--researchclaw-mini-control-icon-strong);
  }
`

const SessionMenuAnchor = styled.div`
  position: relative; display: flex; align-items: center; pointer-events: auto; -webkit-app-region: no-drag;
`

const MessagesPanel = styled.div<{ $embedded: boolean; $maximized: boolean }>`
  position: relative; display: flex; flex-direction: column; align-items: stretch; gap: 8px; flex: 1;
  align-self: stretch; width: 100%; min-width: 0;
  min-height: ${({ $embedded }) => ($embedded ? '360px' : '0')};
  overflow: hidden; box-sizing: border-box;
  border-radius: ${({ $embedded, $maximized }) => ($embedded ? '18px' : $maximized ? '0' : '22px')};
  background: var(--researchclaw-mini-panel-bg); border: 1px solid var(--researchclaw-mini-panel-border);
  box-shadow: var(--researchclaw-mini-panel-shadow);
  padding: ${({ $maximized }) => ($maximized ? '0 12px 10px' : '0 10px 10px')};
  > * { min-width: 0; }
  > :first-child { flex: 1; min-height: 0; width: 100%; max-width: 100%; }
`

// 子 Agent 卡片 / 查看器从这里取会话所在目录
const ScopedMessagesPanel = withOpenCodeSessionScope(MessagesPanel)

const MiniElapsedTimer = styled.div`
  align-self: flex-start; display: inline-flex; align-items: center; gap: 8px; margin-top: 8px;
  font-size: 11px; font-family: 'Cascadia Code', 'Fira Code', 'Consolas', monospace;
  color: var(--researchclaw-mini-hint-text); padding: 2px 8px; border-radius: 4px;
  background: rgba(255, 255, 255, 0.03);
`

const MiniLoadingDots = styled.div`
  display: inline-flex; align-items: center; gap: 4px;

  span {
    width: 5px; height: 5px; border-radius: 999px; background: currentColor; opacity: 0.38;
    animation: researchClawMiniLoadingBounce 1.4s infinite ease-in-out both;
  }

  span:nth-child(1) { animation-delay: -0.32s; }

  span:nth-child(2) { animation-delay: -0.16s; }

  @keyframes researchClawMiniLoadingBounce {
    0%,
    80%,
    100% { opacity: 0.28; transform: translateY(0); }

    40% { opacity: 0.9; transform: translateY(-2px); }
  }
`

const Composer = styled.div`
  display: flex; flex-direction: column; gap: 10px; align-self: stretch; width: 100%; min-width: 0;
  position: relative; box-sizing: border-box;
`

const ClawQuickChipRow = styled.div`
  display: flex; flex-wrap: wrap; gap: 6px; width: 100%; min-width: 0;
`

const ClawQuickChip = styled.button`
  border: 1px solid var(--color-border); border-radius: 999px; background: var(--color-background);
  color: var(--color-text-2); font-size: 12px; line-height: 20px; padding: 1px 10px; cursor: pointer;

  &:hover { color: var(--color-primary); border-color: var(--color-primary); }
`

const ResearchClawTodoPanelSlot = styled.div`
  width: 100%; min-width: 0;
`

const ResearchClawFollowupQueueDock = styled.div`
  display: flex; flex-direction: column; gap: 7px; width: 100%; min-width: 0; padding: 8px;
  box-sizing: border-box; border-radius: 14px; border: 1px solid var(--researchclaw-mini-success-border);
  background: var(--researchclaw-mini-success-bg);
`

const ResearchClawFollowupQueueHeader = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 0 2px;
  color: var(--researchclaw-mini-hint-text); font-size: 12px; line-height: 1.4;

  strong { color: var(--color-primary); font-size: 12px; }
`

const ResearchClawFollowupQueueItem = styled.div`
  display: flex; align-items: center; gap: 8px; min-width: 0; padding: 7px 8px; border-radius: 12px;
  background: var(--researchclaw-mini-control-bg);
`

const ResearchClawFollowupQueueText = styled.div`
  flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: var(--color-text-2); font-size: 12px; line-height: 1.5;
`

const ResearchClawFollowupQueueActions = styled.div`
  display: inline-flex; align-items: center; gap: 5px; flex: 0 0 auto;
`

const ResearchClawFollowupQueueButton = styled.button`
  height: 26px; padding: 0 9px; border: 1px solid var(--researchclaw-mini-control-border); border-radius: 9px;
  background: var(--researchclaw-mini-control-bg); color: var(--researchclaw-mini-control-icon);
  cursor: pointer; font-size: 12px; line-height: 24px;

  &:hover:not(:disabled) {
    color: var(--color-primary); border-color: var(--researchclaw-mini-success-border);
    background: var(--researchclaw-mini-control-bg-hover);
  }

  &:disabled { cursor: default; opacity: 0.58; }
`

const ResearchClawFollowupQueueIconButton = styled(ResearchClawFollowupQueueButton)`
  display: inline-flex; align-items: center; justify-content: center; width: 26px; padding: 0;
`

const ComposerCard = styled.div<{ $maximized: boolean }>`
  display: flex; flex-direction: column; gap: 10px; width: 100%; min-width: 0;
  padding: ${({ $maximized }) => ($maximized ? '14px 16px 16px' : '14px 16px 16px')};
  box-sizing: border-box;
  border-radius: ${({ $maximized }) => ($maximized ? '0' : '22px')};
  background: var(--researchclaw-mini-card-bg); border: 1px solid var(--researchclaw-mini-card-border);
  box-shadow: ${({ $maximized }) => ($maximized ? 'none' : 'var(--researchclaw-mini-card-shadow)')};

  .ant-input,
  textarea.ant-input { color: var(--color-text-1); }

  .ant-input-textarea,
  .ant-input-textarea-show-count { width: 100%; min-width: 0; display: block; }

  .ant-input::placeholder,
  textarea.ant-input::placeholder { color: var(--color-text-3); }
`

const ToolsRow = styled.div`
  display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; width: 100%;
  min-width: 0;
`

const ToolsGroup = styled.div`
  display: flex; align-items: center; gap: 4px; flex-wrap: wrap; min-width: 0;

  .ant-btn.ant-btn-text {
    color: var(--researchclaw-mini-control-icon-muted);
    border: 1px solid var(--researchclaw-mini-control-border); border-radius: 10px;
    background: var(--researchclaw-mini-control-bg);
    transition: background 0.18s ease, border-color 0.18s ease, color 0.18s ease;
  }

  .ant-btn.ant-btn-text:hover:not(:disabled),
  .ant-btn.ant-btn-text:focus-visible:not(:disabled) {
    color: var(--researchclaw-mini-control-icon-strong);
    background: var(--researchclaw-mini-control-muted-bg);
    border-color: var(--researchclaw-mini-control-border);
  }

  .ant-btn.ant-btn-text:disabled { color: var(--researchclaw-mini-control-icon-disabled); }
`

const CurrentStayBar = styled.div`
  position: relative; z-index: 20; align-self: stretch; width: 100%; min-width: 0; max-width: 100%;
  padding: 8px 14px 0; overflow: visible;
`

const CurrentStayContent = styled.div`
  display: flex; align-items: center; gap: 8px; width: 100%; min-width: 0;

  > :first-child { min-width: 0; flex: 1 1 auto; }
`

const CurrentStayIconButton = styled.button`
  flex: 0 0 auto; display: inline-flex; align-items: center; justify-content: center; width: 28px;
  height: 28px; border: 1px solid var(--researchclaw-mini-control-border); border-radius: 8px;
  color: var(--researchclaw-mini-control-icon); background: var(--researchclaw-mini-control-muted-bg);
  cursor: pointer; transition: background 0.16s ease, border-color 0.16s ease, color 0.16s ease;

  &:hover:not(:disabled),
  &:focus-visible:not(:disabled) {
    color: var(--color-primary);
    border-color: color-mix(in srgb, var(--color-primary) 34%, var(--researchclaw-mini-control-border));
    background: var(--researchclaw-mini-control-bg-hover); outline: none;
  }

  &:disabled { cursor: not-allowed; color: var(--researchclaw-mini-control-icon-disabled); opacity: 0.62; }
`

// Prominent centered loading state shown over the (still-empty) message area while the
// ResearchClaw session is being opened, so clicking "科研全流程" never looks frozen.
const SessionOpeningOverlay = styled.div`
  position: absolute; inset: 0; z-index: 4; display: flex; flex-direction: column; align-items: center;
  justify-content: center; gap: 12px; padding: 24px; text-align: center; border-radius: inherit;
  background: color-mix(in srgb, var(--researchclaw-mini-panel-bg) 86%, transparent);
  backdrop-filter: blur(2px);
`

const SessionOpeningTitle = styled.div`
  color: var(--color-text-1); font-size: 14px; font-weight: 600; line-height: 1.4;
`

const sessionOpeningSpin = keyframes`
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
`

const InitializationNoticeIcon = styled.div`
  display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto;
  color: var(--color-primary);

  /* Drive the rotation ourselves: the global anticon-spin class is unreliable on
     phosphor SVGs (and re-renders can reset it), so the overlay spinner sometimes froze. */
  svg {
    animation: ${sessionOpeningSpin} 0.9s linear infinite;
  }
`

const InitializationNoticeText = styled.div`
  max-width: 320px; color: var(--color-text-3); font-size: 12px; line-height: 1.5;
`

const WorkflowMenuAnchor = styled.div`
  position: relative; display: flex; align-items: center; min-width: 0; max-width: 100%; pointer-events: auto;
  -webkit-app-region: no-drag;
`

const WorkflowSwitchButton = styled.button<{ $active: boolean }>`
  display: inline-flex; align-items: center; gap: 6px; min-width: 0; max-width: min(180px, 100%);
  height: 28px; padding: 0 10px; border-radius: 9px;
  border: 1px solid
    ${({ $active }) => ($active ? 'var(--researchclaw-mini-success-border)' : 'var(--researchclaw-mini-control-border)')};
  background: ${({ $active }) => ($active ? 'var(--researchclaw-mini-success-bg)' : 'var(--researchclaw-mini-control-bg)')};
  color: ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--researchclaw-mini-control-icon)')};
  font-size: 12px; font-weight: 600; cursor: pointer; transition: all 0.2s ease;

  &:hover {
    border-color: var(--researchclaw-mini-success-border); background: var(--researchclaw-mini-success-bg);
    color: var(--color-primary);
  }
`

const WorkflowSwitchButtonText = styled.span`
  display: inline-block; min-width: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap;
`

const WorkflowMenuDropdown = styled.div`
  position: absolute; top: calc(100% + 8px); right: 0; z-index: 60; -webkit-app-region: no-drag;
  width: min(300px, calc(100vw - 48px)); display: flex; flex-direction: column; gap: 4px; padding: 8px;
  border-radius: 14px; border: 1px solid var(--researchclaw-mini-menu-border);
  background: var(--researchclaw-mini-menu-bg); box-shadow: var(--researchclaw-mini-menu-shadow);
  backdrop-filter: blur(18px);
`

const WorkflowMenuItem = styled.button<{ $active: boolean }>`
  display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; width: 100%;
  padding: 10px 12px; border: none; border-radius: 12px;
  background: ${({ $active }) => ($active ? 'var(--researchclaw-mini-success-bg)' : 'transparent')};
  color: var(--color-text-1); cursor: pointer; text-align: left; transition: background 0.16s ease;

  &:hover {
    background: ${({ $active }) => ($active ? 'var(--researchclaw-mini-success-bg-hover)' : 'var(--researchclaw-mini-control-muted-bg)')};
  }
`

const WorkflowMenuItemContent = styled.div`
  display: flex; flex: 1; min-width: 0; flex-direction: column; gap: 4px;
`

const WorkflowMenuItemTitle = styled.div`
  font-size: 13px; font-weight: 600; color: var(--color-text-1);
`

const WorkflowMenuItemDescription = styled.div`
  font-size: 12px; line-height: 1.45; color: var(--color-text-3);
`

const WorkflowMenuItemCheck = styled.div<{ $active: boolean }>`
  display: inline-flex; align-items: center; justify-content: center; width: 18px; min-width: 18px;
  height: 18px; margin-top: 1px;
  color: ${({ $active }) => ($active ? 'var(--color-primary)' : 'transparent')};
`

const DeepThinkIconButton = styled.button<{ $active: boolean }>`
  display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px;
  border: 1px solid
    ${({ $active }) =>
      $active ? 'var(--researchclaw-mini-success-border)' : 'var(--researchclaw-mini-control-border)'};
  border-radius: 10px;
  background: ${({ $active }) =>
    $active ? 'var(--researchclaw-mini-success-bg)' : 'var(--researchclaw-mini-control-bg)'};
  color: ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--researchclaw-mini-control-icon-muted)')};
  cursor: pointer; transition: all 0.2s ease;

  &:hover {
    background: ${({ $active }) =>
      $active ? 'var(--researchclaw-mini-success-bg-hover)' : 'var(--researchclaw-mini-control-bg-hover)'};
    color: ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--researchclaw-mini-control-icon-strong)')};
  }
`

const UnavailableStateCard = styled.div`
  display: flex; flex-direction: column; align-items: flex-start; justify-content: center; gap: 14px;
  width: min(100%, 520px); margin: auto; padding: 22px 24px; border-radius: 20px;
  border: 1px solid var(--researchclaw-mini-card-border); background: var(--researchclaw-mini-card-bg);
  box-shadow: var(--researchclaw-mini-card-shadow);
`

const UnavailableStateTitle = styled.div`
  color: var(--color-text-1); font-size: 18px; font-weight: 700; line-height: 1.35;
`

const UnavailableStateText = styled.div`
  color: var(--color-text-2); font-size: 14px; line-height: 1.8;
`

const UnavailableStateActions = styled.div`
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
`

const ComposerFooter = styled.div`
  display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; width: 100%;
  min-width: 0;
`

const ComposerActions = styled.div`
  display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 10px; row-gap: 8px;
  max-width: 100%; flex-shrink: 0; margin-left: auto;

  .ant-btn.ant-btn-text {
    color: var(--researchclaw-mini-control-icon); border-radius: 10px;
    border: 1px solid var(--researchclaw-mini-control-border);
    background: var(--researchclaw-mini-control-bg);
    transition: background 0.18s ease, border-color 0.18s ease, color 0.18s ease;
  }

  .ant-btn.ant-btn-text:hover:not(:disabled),
  .ant-btn.ant-btn-text:focus-visible:not(:disabled) {
    color: var(--researchclaw-mini-control-icon-strong); border-color: rgba(74, 222, 128, 0.18);
    background: var(--researchclaw-mini-control-bg-hover);
  }
`

const ResearchClawModeToggleContainer = styled.div`
  .ant-segmented {
    background: var(--researchclaw-mini-control-bg);
    border: 1px solid var(--researchclaw-mini-control-border); border-radius: 10px; padding: 2px;
  }

  .ant-segmented-item {
    min-width: 0; padding: 0 2px; color: var(--researchclaw-mini-control-icon);
    transition: color 0.16s ease, background 0.16s ease, box-shadow 0.16s ease;
  }

  .ant-segmented-item-selected {
    color: #176b3a; background: color-mix(in srgb, var(--color-primary) 18%, var(--color-background) 82%);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--color-primary) 45%, transparent), 0 2px 8px rgba(22, 163, 74, 0.16);

    body[theme-mode='dark'] & {
      color: #bbf7d0;
      background: color-mix(in srgb, var(--color-primary) 26%, var(--color-background-mute) 74%);
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--color-primary) 58%, transparent), 0 2px 10px rgba(22, 163, 74, 0.22);
    }
  }

  .ant-segmented-item-selected div { font-weight: 800; }
`

const ResearchClawModeLabel = styled.div`
  display: flex; align-items: center; justify-content: center; min-width: 34px; padding: 0 4px;
  font-size: 11px; line-height: 20px; white-space: nowrap;
`

const ContextUsageButton = styled.button`
  display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; padding: 0;
  border: 1px solid var(--researchclaw-mini-control-border); border-radius: 10px;
  background: var(--researchclaw-mini-control-bg); cursor: help; color: var(--researchclaw-mini-control-icon);
  transition: background 0.18s ease, border-color 0.18s ease, color 0.18s ease;

  &:hover {
    border-color: rgba(74, 222, 128, 0.18); background: var(--researchclaw-mini-control-bg-hover);
    color: var(--researchclaw-mini-control-icon-strong);
  }
`

const ComposerHint = styled.div`
  flex: 1; color: var(--researchclaw-mini-hint-text); font-size: 12px; line-height: 1.5; min-width: 0;
  max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
`

const SlashReferenceBar = styled.div`
  display: flex; flex-wrap: wrap; gap: 8px; width: 100%; min-width: 0;
`

const ComposerReferenceBar = styled(SlashReferenceBar)``

const ComposerAttachmentPreview = styled(AttachmentPreview)`
  display: contents; width: auto; padding: 0;
`

const SlashReferenceChip = styled.div`
  display: inline-flex; align-items: center; gap: 6px; max-width: 100%;
  border: 1px solid var(--researchclaw-mini-success-border); background: var(--researchclaw-mini-success-bg);
  color: var(--color-text-1); border-radius: 999px; padding: 6px 10px; font-size: 12px;
  span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  button {
    display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; padding: 0;
    border: none; border-radius: 999px; background: transparent; color: var(--color-text-3); cursor: pointer;
  }
  button:hover { background: var(--researchclaw-mini-control-muted-bg); color: var(--color-text-1); }
`

const SlashActionButton = styled(ActionIconButton)`
  font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
`

const QuickNavigationTextButton = styled(Button)`
  height: 30px; padding: 0 10px; font-size: 13px; font-weight: 600; line-height: 1;
`

const SlashGlyph = styled.span`
  display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px;
  font-size: 16px; font-weight: 700; line-height: 1; color: var(--researchclaw-mini-control-icon);
`

export default ResearchClawMiniView
