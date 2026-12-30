/**
 * ModuleChatPanel - 各模块共享的AI聊天面板
 * 支持：流式输出、Markdown渲染、会话管理（新建/切换/历史）、消息回滚
 */
import { loggerService } from '@logger'
import {
  Archive,
  ArrowClockwise,
  ArrowSquareIn,
  CaretDown,
  CaretLeft,
  CaretRight,
  ChatDots,
  Copy,
  Database,
  DotsSixVertical,
  DotsThree,
  DownloadSimple,
  Export,
  NotePencil,
  Paperclip,
  PaperPlaneTilt,
  Sparkle,
  SpinnerGap,
  Square,
  Trash,
  X
} from '@phosphor-icons/react'
import ContextCompactionStatus, {
  CONTEXT_COMPACTION_DISABLED_TOOLTIP,
  CONTEXT_COMPACTION_SUCCESS_TOAST,
  CONTEXT_COMPACTION_TOOLTIP,
  getContextCompactionErrorToast
} from '@renderer/components/ContextCompactionStatus'
import ContextUsageRing from '@renderer/components/ContextUsageRing'
import InlineUserMessageEditor from '@renderer/components/InlineUserMessageEditor'
import InputOptimizationButton from '@renderer/components/InputOptimizationButton'
import FiledQuestionNotice, { useFiledQuestionNotices } from '@renderer/components/MindMap/FiledQuestionNotice'
import OpenCodeContextTray from '@renderer/components/OpenCodeSession/OpenCodeContextTray'
import OpenCodeQuestionDock from '@renderer/components/OpenCodeSession/OpenCodeQuestionDock'
import OpenCodeTimelineMessageItem, {
  shouldShowOpenCodeTimelineTimestampForRoleSequence
} from '@renderer/components/OpenCodeSession/OpenCodeTimelineMessageItem'
import OpenCodeUserAttachments from '@renderer/components/OpenCodeSession/OpenCodeUserAttachments'
import {
  hasImageAttachment,
  PictureQuickAsks,
  ScreenshotAskButton,
  showsPictureQuickAsks,
  useScreenshotAsk,
  VisionModelHint
} from '@renderer/components/ScreenshotAsk'
import ScrollToBottomButton from '@renderer/components/ScrollToBottomButton'
import ToolStallWarningBanner from '@renderer/components/ToolStallWarningBanner'
import { TURN_ERROR_TOAST_DURATION_MS } from '@renderer/components/TopView/toast'
import { isValidModel } from '@renderer/config/models'
import { db } from '@renderer/databases'
import { useDefaultModel } from '@renderer/hooks/useAssistant'
import { useInputOptimization } from '@renderer/hooks/useInputOptimization'
import { useInputText } from '@renderer/hooks/useInputText'
import { snoozeToolStallWarning, useToolStallWarning } from '@renderer/hooks/useToolStallWarning'
import { PinnedTodoPanelView } from '@renderer/pages/home/Inputbar/components/PinnedTodoPanel'
import OpenCodeReviewBlock from '@renderer/pages/home/Messages/OpenCodeReviewBlock'
import { getModuleChatSystemPrompt, type ModuleChatWorkspaceContext } from '@renderer/pages/project/cross-generate'
import { BACKGROUND_TASK_FOCUS_EVENT, backgroundTaskCenter } from '@renderer/services/BackgroundTaskCenter'
import { resolveOfficeSkillsForAttachments } from '@renderer/services/BuiltInSkillService'
import type { ModuleType } from '@renderer/services/CrossModuleService'
import { isEasyIdeaErrorUiHandled } from '@renderer/services/EasyIdeaAiQuotaDialogService'
import { EasyIdeaAiService } from '@renderer/services/EasyIdeaAiService'
import { buildEasyIdeaUserLanguageInstruction } from '@renderer/services/EasyIdeaLanguagePromptService'
import { EVENT_NAMES, EventEmitter, type OpenCodeSessionRenamedEvent } from '@renderer/services/EventService'
import { recordModuleChatQuestion } from '@renderer/services/mindMap/recorder'
import {
  buildModuleChatOpenCodeSurfaceKey,
  getModuleChatOpenCodeChatMode,
  type OpenCodeChatMode,
  resolveOpenCodeAgentForChatMode,
  setModuleChatOpenCodeChatMode
} from '@renderer/services/OpenCodeChatModeService'
import { compactOpenCodeSession } from '@renderer/services/OpenCodeCompactionService'
import {
  applyOpenCodeResolvedContextLimit,
  areOpenCodeContextMetricsEqual,
  getOpenCodeContextMetrics,
  getOpenCodeContextMetricsModelId,
  resolveOpenCodeContextLimit
} from '@renderer/services/OpenCodeContextMetricsService'
import {
  buildOpenCodeModelId,
  openCodeConversationBridge,
  type OpenCodeConversationEvent
} from '@renderer/services/OpenCodeConversationBridge'
import { appendOpenCodeInteractionDirective } from '@renderer/services/OpenCodeInteractionDirectiveService'
import { projectOpenCodeSessionMessages } from '@renderer/services/OpenCodeMessageProjectionService'
import { handleOpenCodePlanDecisionHandoff } from '@renderer/services/OpenCodePlanHandoffService'
import {
  isGenericOpenCodeSessionTitle,
  prependOpenCodeSessionRenameFirstPrompt
} from '@renderer/services/OpenCodeSessionNamingPromptService'
import {
  buildOpenCodeSurfaceInternalContextPrompt,
  buildOpenCodeSurfaceMessageContent,
  mergeOpenCodeSurfaceMcpServers,
  type OpenCodeSurfaceContextItem,
  type OpenCodeSurfaceSupplementalFile,
  resolveOpenCodeSurfaceWorkingDirectory
} from '@renderer/services/OpenCodeSurfaceService'
import {
  openCodeSurfaceSessionService,
  type OpenCodeSurfaceSessionSummary
} from '@renderer/services/OpenCodeSurfaceSessionService'
import { ProjectService } from '@renderer/services/ProjectService'
import type {
  PromptInputOptimizationContextItem,
  PromptInputOptimizationReference
} from '@renderer/services/PromptInputOptimizationService'
import { patchResearchClawSessionMetadata } from '@renderer/services/ResearchClawSessionMetadataService'
import {
  buildImportedSessionHiddenContext,
  buildImportedSessionTranscript,
  collectOpenCodeSessionExport,
  exportOpenCodeSessionToFile,
  loadImportedSessionRawMessages,
  persistImportedSessionRawMessages,
  pickSessionImportFile,
  writeImportedTranscriptFile
} from '@renderer/services/SessionTransferService'
import { SkillRuntimeService } from '@renderer/services/SkillRuntimeService'
import {
  getSlashReferenceModuleLabel,
  loadSlashReferenceIndex,
  type SlashReferenceIndexItem,
  type SlashReferenceModule
} from '@renderer/services/SlashReferenceService'
import StreamActivityTracker from '@renderer/services/StreamActivityTracker'
import { useAppDispatch, useAppSelector } from '@renderer/store'
import { setOpenCodeReasoningEffort } from '@renderer/store/llm'
import {
  createLocalPlanDecisionRequest,
  isLocalPlanDecisionRequest,
  type OpenCodeSessionPermissionRequest,
  type OpenCodeSessionQuestionRequest,
  openCodeSessionRequestsActions,
  resolvePlanDecisionResponse,
  selectSessionQuestionQueueCount,
  selectSessionQuestionRequest,
  selectSessionRunState,
  selectSessionTodos
} from '@renderer/store/openCodeSessionRequests'
import type { Model, ProjectModuleKey } from '@renderer/types'
import type { Chunk } from '@renderer/types/chunk'
import { ChunkType } from '@renderer/types/chunk'
import type { ModuleChatSession, ReferenceReaderContextRef } from '@renderer/types/easyidea'
import type { SelectedSkillReference } from '@renderer/types/plugin'
import type { OpenCodeReview, OpenCodeReviewDiff } from '@renderer/utils/opencodeMessageParts'
import {
  extractOpenCodeReviewFromParts,
  mergeOpenCodeReviewDiffs,
  mergeOpenCodeReviews,
  normalizeOpenCodeReviewDiffs
} from '@renderer/utils/opencodeToolMetadata'
import {
  buildOpenCodeTurnErrorStatusPart,
  describeOpenCodeTurnError,
  formatOpenCodeTurnErrorToast,
  type OpenCodeTurnErrorDescription
} from '@renderer/utils/openCodeTurnError'
import { findSlashQuery, insertSlashTrigger, type SlashQueryMatch } from '@renderer/utils/slashTrigger'
import { IpcChannel } from '@shared/IpcChannel'
import {
  DEFAULT_OPENCODE_MEMORY_GLOBAL_CONFIG,
  normalizeOpenCodeMemoryGlobalConfig,
  normalizeOpenCodeMemoryProjectConfig
} from '@shared/openCodeMemory'
import { App, Button, Dropdown, Input, type InputRef, type MenuProps, Modal, Tooltip } from 'antd'
import { useLiveQuery } from 'dexie-react-hooks'
import type { TFunction } from 'i18next'
import MarkdownIt from 'markdown-it'
import type { MouseEvent as ReactMouseEvent, WheelEvent as ReactWheelEvent } from 'react'
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import MiniDefaultModelButton from '../../../windows/mini/home/components/MiniDefaultModelButton'
import { cleanToolCallsFromText } from '../cross-generate/crossGenerateToolCallLoop'
import ChatModeToggle from '../plan-mode/ChatModeToggle'
import type { OpenCodeMessagePart } from '../plan-mode/openCodeMessageParts'
import { OpenCodeMessagePartsBuilder, settleInterruptedToolParts } from '../plan-mode/openCodeMessageParts'
import PlanStepProgress from '../plan-mode/PlanStepProgress'
import type { ChatMode, PlanChatMessage, PlanStep } from '../plan-mode/planTypes'
import ChatMentionInput, {
  type ChatMentionInputHandle,
  type ChatMentionReference,
  type ChatMentionReferenceInput,
  type ChatMentionSegment,
  type ChatMentionValue
} from './ChatMentionInput'
import { loadModuleChatAiOptions, saveModuleChatAiOptions } from './moduleChatAiOptions'
import { buildModuleChatContextPayload } from './moduleChatContextPayload'
import { mergePendingOptimisticTailIntoProjected } from './moduleChatOptimisticMerge'
import { extractLatestMeaningfulAssistantText } from './moduleChatPlanText'
import {
  buildLegacyModuleChatSurfaceScopeKeys,
  buildModuleChatProjectSessionTitlePrefix,
  buildModuleChatScopedSessionTitle,
  buildModuleChatSurfaceScopeKey,
  buildRenamedModuleChatSessionTitle,
  extractModuleChatSessionDisplayTitle,
  isDefaultModuleChatSessionTitle,
  isModuleChatSessionTitleForScope,
  MODULE_CHAT_MODULE_LABELS,
  normalizeModuleChatSessionTitle,
  parseModuleChatSessionTitle
} from './moduleChatSessionIdentity'
import { findModuleChatStopTarget } from './moduleChatStopTarget'
import {
  ModuleAssistantStructuredContent,
  shouldUseStructuredModuleAssistantContent
} from './moduleChatStructuredContent'
import { getLatestModuleChatTodoPanelInfo, getModuleChatTodoPanelInfoFromTodos } from './moduleChatTodos'
import { localizeQuickPhrases } from './moduleQuickPhrases'
import OpenCodeMessageParts from './OpenCodeMessageParts'
import AgentMapButton from './opencodeParts/subagents/AgentMapButton'
import { withOpenCodeSessionScope } from './opencodeParts/subagents/OpenCodeSessionScope'
import { renderMarkdownWithKatex } from './renderMarkdownWithKatex'
import { decideDeferredSendRecovery } from './useDeferredModuleChatSend'

const md = new MarkdownIt({ html: true, breaks: true, linkify: true })
const logger = loggerService.withContext('ModuleChatPanel')
const moduleChatDraftStore = new Map<string, string>()
/** 草稿中的内联引用 chip（与 moduleChatDraftStore 并行存储，按 draftKey 索引） */
const moduleChatSegmentDraftStore = new Map<string, ChatMentionSegment[]>()
const LATEX_COPY_HOST_CLASSNAME = 'easyidea-latex-copy-host'
const LATEX_COPY_BUTTON_CLASSNAME = 'easyidea-latex-copy-btn'
export const MODULE_CHAT_EXTERNAL_CONTEXT_MIME = 'application/x-easyidea-reference-context-ref'
const MODULE_CHAT_SESSION_TITLE_MAX_LENGTH = 48
const moduleChatOpenCodeAbortControllers = new Map<string, AbortController>()
const MODULE_CHAT_WEB_SEARCH_ENABLED = true

type ModuleChatAttachmentDraft = { type: 'file' | 'image'; name: string; path?: string; dataUrl?: string }

type QueuedModuleChatFollowup = {
  id: string
  agent?: string
  assistantTextMode?: 'full' | 'tools_only'
  attachments?: ModuleChatAttachmentDraft[]
  chatMode: OpenCodeChatMode
  contextItems?: SelectedContextItem[]
  contextPrompt?: string
  contextTitle?: string
  enableReasoning?: boolean
  filePaths?: string[]
  images?: string[]
  internalSystemPrompt?: string
  preview: string
  externalContextRefs?: ReferenceReaderContextRef[]
  selectedSlashReferences?: SlashReferenceIndexItem[]
  selectedSkills?: SelectedSkillReference[]
  supplementalFiles?: OpenCodeSurfaceSupplementalFile[]
  text: string
}

function isDocxLiveSlashReference(reference: SlashReferenceIndexItem): boolean {
  const metadata =
    reference.metadata && typeof reference.metadata === 'object' && !Array.isArray(reference.metadata)
      ? (reference.metadata as Record<string, unknown>)
      : {}
  return (
    metadata.kind === 'docx-live-selection' ||
    metadata.docxLive === true ||
    typeof metadata.runtimeSelectionId === 'string' ||
    typeof metadata.selectionAnchorId === 'string' ||
    reference.itemId.startsWith('docx:') ||
    reference.itemId.startsWith('docx-image:')
  )
}

function truncateModuleChatSessionTitle(title: string, maxLength = MODULE_CHAT_SESSION_TITLE_MAX_LENGTH): string {
  const normalizedTitle = title.trim()

  if (normalizedTitle.length <= maxLength) {
    return normalizedTitle
  }

  return `${normalizedTitle.slice(0, maxLength).trimEnd()}...`
}

const fallbackCopyText = (text: string): boolean => {
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', 'true')
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  textarea.style.pointerEvents = 'none'
  document.body.appendChild(textarea)
  textarea.select()
  const success = document.execCommand('copy')
  document.body.removeChild(textarea)
  return success
}

const copyTextToClipboard = async (text: string): Promise<boolean> => {
  if (!text.trim()) {
    return false
  }

  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      return fallbackCopyText(text)
    }
  }

  return fallbackCopyText(text)
}

const extractLatexSource = (element: Element): string => {
  const annotation = element.querySelector('annotation[encoding="application/x-tex"]')
  return annotation?.textContent?.trim() || ''
}

function buildDraftKey(projectId: string, moduleType: ModuleChatPanelProps['moduleType'], sessionScopeKey?: string) {
  return `${projectId}::${moduleType}::${String(sessionScopeKey || '').trim()}`
}

function normalizeSearchText(text: string) {
  return text.toLowerCase().replace(/\s+/g, '')
}

function normalizeWorkingDirectoryKey(value?: string) {
  return String(value || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+$/g, '')
    .toLowerCase()
}

function createQueuedModuleChatFollowupId() {
  if (globalThis.crypto?.randomUUID) {
    return `module-followup-${globalThis.crypto.randomUUID()}`
  }

  return `module-followup-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function buildQueuedFollowupPreview(text: string, fallback = '附件或引用') {
  const firstLine = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean)
  const preview = firstLine || fallback
  return preview.length > 96 ? `${preview.slice(0, 94).trimEnd()}...` : preview
}

function buildInternalSystemPromptSection(internalSystemPrompt?: string): string {
  const trimmed = String(internalSystemPrompt || '').trim()
  if (!trimmed) {
    return ''
  }

  return [
    '## EasyIdea Internal Task Context',
    'The following context is internal execution context for this turn. Use it to complete the task, but do not quote, summarize, or reveal it to the user as a prompt or instruction dump.',
    trimmed
  ].join('\n\n')
}

function isDocxWorkbenchLiveTaskPrompt(prompt?: string): boolean {
  const text = String(prompt || '')
  const hasWorkbenchMarker =
    text.includes('DOCX Workbench') ||
    text.includes('DocxWorkbench') ||
    text.includes('docxWorkbench') ||
    text.includes('live DOCX session')
  return hasWorkbenchMarker && text.includes('writing_docx_') && text.includes('filePath:')
}

function isDocxOpenConfirmationQuestion(request: OpenCodeSessionQuestionRequest): boolean {
  const questionText = request.questions
    .map((question) => [
      question.header,
      question.question,
      ...(question.options || []).flatMap((option) => [option.label, option.description])
    ])
    .flat()
    .filter(Boolean)
    .join('\n')
  return (
    /DOCX|docx|Word|文档/i.test(questionText) &&
    /打开|open/i.test(questionText) &&
    /无法确认|是否|未打开|not open/i.test(questionText)
  )
}

function isDocxToolAvailabilityQuestion(request: OpenCodeSessionQuestionRequest): boolean {
  const questionText = request.questions
    .map((question) => [
      question.header,
      question.question,
      ...(question.options || []).flatMap((option) => [option.label, option.description])
    ])
    .flat()
    .filter(Boolean)
    .join('\n')
  return (
    /writing_docx_|DOCX|docx|DocxWorkbench|DOCX Workbench|Word/i.test(questionText) &&
    /工具|tool|MCP|bridge/i.test(questionText) &&
    /没有|不可用|缺少|找不到|unavailable|missing|not available/i.test(questionText)
  )
}

type SlashMenuCategoryItem = {
  kind: 'category'
  key: string
  moduleType: SlashReferenceModule
  count: number
  title: string
}

type SlashMenuActionItem = {
  kind: 'action'
  key: string
  title: string
  prompt: string
}

type SlashMenuReferenceItem = {
  kind: 'reference'
  key: string
  item: SlashReferenceIndexItem
}

// Skills 二级分类：点 Skills 后先按"模块"选（全局/灵感/写作…），再看技能列表。
type SlashMenuSkillModuleItem = {
  kind: 'skillModule'
  key: string
  moduleKey: ProjectModuleKey
  count: number
  title: string
}

type SlashMenuItemData = SlashMenuCategoryItem | SlashMenuActionItem | SlashMenuReferenceItem | SlashMenuSkillModuleItem

const SLASH_SKILL_MODULE_LABELS: Partial<Record<ProjectModuleKey, string>> = {
  all: '全局 / 通用',
  idea: '一秒灵感',
  coding: '一秒编程',
  writing: '一秒写作',
  report: '一秒报告',
  research: '科研 Claw',
  datahub: '图表 DataHub',
  references: '参考文献',
  authors: '作者信息',
  git: 'Git',
  journals: '期刊投稿'
}
const SLASH_SKILL_MODULE_ORDER: ProjectModuleKey[] = [
  'all',
  'idea',
  'writing',
  'report',
  'datahub',
  'references',
  'coding',
  'research',
  'journals',
  'authors',
  'git'
]
const getSlashSkillModuleLabel = (moduleKey: ProjectModuleKey): string =>
  SLASH_SKILL_MODULE_LABELS[moduleKey] || moduleKey

const SLASH_MODULE_ORDER: SlashReferenceModule[] = [
  'idea',
  'coding',
  'writing',
  'report',
  'research',
  'datahub',
  'references',
  'skills'
]

const CREATE_CHART_SLASH_PROMPT =
  '请先结合我当前输入的需求与上下文，在“图表”模块中创建最合适的图表；创建完成后请使用该图表导出的 PNG 进行引入，并同步更新该图表的引用关系。'

export interface ModuleChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  openCodeParts?: OpenCodeMessagePart[]
  openCodeReview?: OpenCodeReview
  sessionId?: string
  /** Image attachments as base64 data URLs */
  images?: string[]
  /** File attachment paths */
  filePaths?: string[]
  timestamp: number
}

/** 选中上下文项 */
export interface SelectedContextItem {
  id: string
  label: string
  /** 可选的图标或类型标识 */
  type?: OpenCodeSurfaceContextItem['type']
  kind?: OpenCodeSurfaceContextItem['kind']
  comment?: OpenCodeSurfaceContextItem['comment']
  description?: OpenCodeSurfaceContextItem['description']
  fileName?: OpenCodeSurfaceContextItem['fileName']
  filePath?: OpenCodeSurfaceContextItem['filePath']
  metadata?: OpenCodeSurfaceContextItem['metadata']
  mime?: OpenCodeSurfaceContextItem['mime']
  moduleKey?: OpenCodeSurfaceContextItem['moduleKey']
  preview?: OpenCodeSurfaceContextItem['preview']
  projectId?: OpenCodeSurfaceContextItem['projectId']
  route?: OpenCodeSurfaceContextItem['route']
  selection?: OpenCodeSurfaceContextItem['selection']
  text?: OpenCodeSurfaceContextItem['text']
}

/** 通用 Action 类型（用于一秒灵感等模块） */
export interface GenericAction {
  type: string
  [key: string]: any
}

export interface ModuleQuickPhrase {
  label: string
  /** i18n key for the user-visible label; when set, the resolved translation overrides `label` */
  labelKey?: string
  prompt: string
  /** true：点击只把 prompt 填进输入框，让用户接着写问题，不直接发送 */
  fillInput?: boolean
  /** true：总是显示，不参与随机换一组 */
  pinned?: boolean
}

type ModuleChatAssistantTurnSettledPayload = {
  changedFiles?: string[]
  content: string
  interrupted: boolean
  openCodeParts?: OpenCodeMessagePart[]
  openCodeReview?: OpenCodeReview
  sessionId: string
}

type ModuleChatOpenCodePartsUpdatedPayload = {
  openCodeParts: OpenCodeMessagePart[]
  sessionId: string
}

/** OpenCode 推理力度档位（映射为模型 variant；模型不支持的档位会被 OpenCode 自动忽略） */
type ReasoningEffortValue = 'default' | 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export interface ModuleChatPanelProps {
  projectId: string
  moduleType:
    | 'idea'
    | 'coding'
    | 'writing'
    | 'report'
    | 'research'
    | 'datahub'
    | 'references'
    | 'git'
    | 'journals'
    | 'journal_submission'
    | 'skills'
  onClose?: () => void
  crossGenerateSlot?: React.ReactNode
  extraHeaderRight?: React.ReactNode
  extraInputToolbarLeft?: React.ReactNode
  /** 快捷短语：label 展示给用户，prompt 为点击后真实发送给 AI 的内容 */
  quickPhrases?: ModuleQuickPhrase[]
  /** 选中上下文：用于显示当前选中的节点/文件/PPT页等 */
  selectedContext?: SelectedContextItem[]
  /** 选中上下文标题（默认：上下文） */
  selectedContextTitle?: string
  /** 空会话时的引导内容；不传时按模块和是否有选中上下文生成 */
  emptyState?: ModuleEmptyStateContent
  workspaceContext?: ModuleChatWorkspaceContext
  contextPromptBuilder?: () => string | Promise<string>
  /** 斜杠引用使用的真实项目 ID；不传时回退到 projectId */
  slashReferenceProjectId?: string
  /** 会话隔离 key；如 reference:xxx，可让同模块下不同对象拥有独立会话 */
  sessionScopeKey?: string
  /** 会话隔离展示名 */
  sessionScopeLabel?: string
  /** 当前激活共享聊天会话变化时回调，供外层同步 OpenCode conversation scope */
  onActiveSessionIdChange?: (sessionId: string | null) => void
  /** 从AI回复中提取 actions 的函数（一秒灵感用） */
  extractActions?: (content: string) => GenericAction[] | null
  /** 执行 actions 的回调（一秒灵感用） */
  onExecuteActions?: (actions: GenericAction[]) => void
  /** Plan 模式相关 */
  chatMode?: ChatMode
  onChatModeChange?: (mode: ChatMode) => void
  /** 外层工作台默认附带的 Skill；例如 DataHub AI 生图模式 */
  defaultSelectedSkills?: SelectedSkillReference[]
  onBusyChange?: (busy: boolean) => void
  onOpenCodePartsUpdated?: (payload: ModuleChatOpenCodePartsUpdatedPayload) => void
  onAssistantTurnSettled?: (payload: ModuleChatAssistantTurnSettledPayload) => void
  onOpenCodeReviewFile?: (diff: OpenCodeReviewDiff, lineNumber?: number) => void | Promise<void>
  /** 仅控制面板 UI 折叠，不影响会话、发送、工具调用状态 */
  collapsed?: boolean
  defaultCollapsed?: boolean
  onCollapsedChange?: (collapsed: boolean) => void
  'data-tour'?: string
}

/** 暴露给父组件的方法 */
export interface ModuleChatPanelHandle {
  addImageAttachment: (attachment: { dataUrl: string; name: string }) => void
  appendToInput: (text: string) => void
  createFreshSessionForDeferredSend: (expectedMode?: ChatMode) => Promise<boolean>
  /** `targetSessionId`: the send belongs to that conversation, so it is ready only once it is selected. */
  isReadyForDeferredSend: (expectedMode?: ChatMode, targetSessionId?: string) => boolean
  /**
   * Unblock a queued host send (e.g. from the Word workbench) without user action. State-based, never
   * time-based: it acts only while the pane is idle (sessions loaded, no load / switch / creation in
   * flight, no running turn). A send aimed at an existing conversation selects that conversation;
   * otherwise a fresh conversation is started only when the pane definitively has none (welcome
   * screen). Returns true when it changed the state.
   */
  recoverForDeferredSend: (expectedMode?: ChatMode, targetSessionId?: string) => boolean
  stop: () => void
  sendText: (
    text: string,
    options?: {
      includeCurrentContext?: boolean
      internalSystemPrompt?: string
      requireFreshSession?: boolean
      images?: string[]
      filePaths?: string[]
      selectedSkills?: SelectedSkillReference[]
      supplementalFiles?: OpenCodeSurfaceSupplementalFile[]
      assistantTextMode?: 'full' | 'tools_only'
    }
  ) => Promise<void>
  addSlashReference: (reference: SlashReferenceIndexItem) => void
  addExternalContextRef: (reference: ReferenceReaderContextRef) => void
  /** 在输入框光标处插入一个内联引用 chip（代码块 / 文件），返回分配的 token */
  appendReference: (reference: ChatMentionReferenceInput) => string
}

function formatSelectedContextInline(item: SelectedContextItem): string {
  const details = [item.id ? `ID: ${item.id}` : '', item.filePath?.trim() ? `Path: ${item.filePath}` : ''].filter(
    Boolean
  )
  return details.length > 0 ? `${item.label} (${details.join(', ')})` : item.label
}

export type ModuleEmptyStateContent = {
  badge?: string
  title?: string
  description: string
  tips?: string[]
}

function mergeSelectedSkillReferences(
  ...skillGroups: Array<SelectedSkillReference[] | null | undefined>
): SelectedSkillReference[] | undefined {
  const merged = new Map<string, SelectedSkillReference>()
  for (const skills of skillGroups) {
    for (const skill of skills || []) {
      const key = skill.filename || skill.name
      if (!key || merged.has(key)) {
        continue
      }
      merged.set(key, skill)
    }
  }

  const result = Array.from(merged.values())
  return result.length > 0 ? result : undefined
}

function getEmptyStateContent(
  moduleType: ModuleChatPanelProps['moduleType'],
  hasSelectedContext: boolean,
  selectedContextTitle: string | undefined,
  t: TFunction
): ModuleEmptyStateContent {
  const selectedContextLabel = selectedContextTitle || t('moduleChat.emptyCurrentContent', '当前内容')
  const genericSelectedTip = t('moduleChat.emptyTipSelected', {
    context: selectedContextLabel,
    defaultValue: `已自动带入${selectedContextLabel}，可以直接告诉 AI 你想完成什么`
  })
  const genericQuickTip = t('moduleChat.emptyTipQuick', '不知道怎么开头时，可以直接点底部示例问题')

  if (moduleType === 'idea') {
    return {
      badge: t('idea.chatEmptyBadge', '灵感助手'),
      title: hasSelectedContext
        ? t('idea.chatEmptySelectedTitle', '已选中节点，可以围绕这一支继续深入')
        : t('idea.chatEmptyTitle', '这里可以继续完善你的思维导图'),
      description: hasSelectedContext
        ? t(
            'idea.chatEmptySelectedDescription',
            '现在的回答会优先参考你选中的节点内容，适合继续补全研究问题、方法步骤、潜在风险和下一步任务。'
          )
        : t(
            'idea.chatEmptyDescription',
            '它不是普通聊天框，而是帮你围绕整张图或某个节点继续拆解思路、补充方案、比较路径和沉淀任务。'
          ),
      tips: hasSelectedContext
        ? [
            t(
              'idea.chatEmptyTipSelected',
              '底部输入框用于继续提需求或追问；当前节点已自动带入，可以直接让 AI 补分支、拆任务或对比方案'
            ),
            t('idea.chatEmptyTipAsk', '不知道怎么开头时，也可以直接点底部示例问题')
          ]
        : [
            t(
              'idea.chatEmptyTipGenerate',
              '点上方「一秒生成」，选择编程、写作、报告、图表等来源内容，系统会直接补充或修正当前导图'
            ),
            t(
              'idea.chatEmptyTipSelect',
              '底部输入框用于输入需求或追问；如果要围绕某个节点继续聊，先在中间画布点击该节点，再输入要求'
            ),
            t('idea.chatEmptyTipAskNoSelection', '不知道怎么开头时，不用先选节点，也可以直接点底部示例问题')
          ]
    }
  }

  if (moduleType === 'coding') {
    return {
      badge: t('coding.chatEmptyBadge', '编程助手'),
      title: t('coding.chatEmptyTitle', '这里可以直接让 AI 帮你处理代码任务'),
      description: t(
        'coding.chatEmptyDescription',
        '它适合排查报错、解释代码、补测试、重构功能，也能继续细化已有改动。'
      ),
      tips: hasSelectedContext
        ? [
            t(
              'coding.chatEmptyTipSelected',
              '底部输入框用于继续提需求或追问；如果要修改某段代码，先在编辑器里框选代码，右键「加入聊天」，再输入修改要求'
            )
          ]
        : [
            t(
              'coding.chatEmptyTipGenerate',
              '点上方「一秒生成」，选择灵感、写作、报告等来源内容，系统会直接生成代码文件，或更新当前编程模块中的已有内容'
            ),
            t(
              'coding.chatEmptyTipSelect',
              '底部输入框用于输入需求或追问；如果要修改某段代码，先在编辑器里框选代码，右键「加入聊天」，再输入修改要求'
            )
          ]
    }
  }

  if (moduleType === 'writing') {
    // the Word workbench names its context "当前 DOCX…" / "Current DOCX…"
    const docxOpen = /DOCX/i.test(selectedContextTitle || '')
    const writingPdfAnnotateTip = t(
      'writing.chatEmptyTipPdfAnnotate',
      '如果你是改 PDF 成稿，先把 .tex 编译成 PDF，再在 PDF 预览里右键批注，最后让 AI 按批注修改'
    )

    return {
      badge: t('writing.chatEmptyBadge', '写作助手'),
      title: t('writing.chatEmptyTitle', '这里可以让 AI 直接帮你完善文稿'),
      description: docxOpen
        ? t(
            'writing.chatEmptyDescriptionDocx',
            '它不是普通聊天框。你可以围绕当前 Word 文档（DOCX）继续润色、扩写、改写、降重降 AI；AI 的修改以修订和“候选预览”卡片显示，由你采纳或放弃。'
          )
        : t(
            'writing.chatEmptyDescription',
            '它不是普通聊天框。你可以围绕当前 LaTeX 文稿继续润色、扩写、改写、生成摘要、检查引用，也可以根据 PDF 批注直接修改内容。'
          ),
      tips: hasSelectedContext
        ? [
            t(
              'writing.chatEmptyTipSelected',
              '底部输入框用于继续提需求或追问；如果要针对某段文字或代码修改，先在编辑器里框选，右键「加入聊天」，再输入润色、扩写或改写要求'
            ),
            ...(docxOpen ? [] : [writingPdfAnnotateTip]),
            genericQuickTip
          ]
        : [
            t(
              'writing.chatEmptyTipGenerate',
              '点上方「一秒生成」，把灵感、编程、报告等内容生成到当前文稿里；系统会新建草稿或更新已有内容'
            ),
            t(
              'writing.chatEmptyTipSelect',
              '想修改某段文字或代码时，先在编辑器里框选内容，右键「加入聊天」，再说“润色这段”“扩写这一节”或“把这段改成更学术的表达”'
            ),
            ...(docxOpen ? [] : [writingPdfAnnotateTip]),
            genericQuickTip
          ]
    }
  }

  if (moduleType === 'report') {
    return {
      badge: t('report.chatEmptyBadge', '汇报助手'),
      title: t('report.chatEmptyTitle', '这里可以继续完善你的报告'),
      description: t(
        'report.chatEmptyDescription',
        '它适合生成提纲、补讲解口径、强化结论，并围绕当前页面继续调整内容。'
      ),
      tips: hasSelectedContext
        ? [
            t(
              'report.chatEmptyTipSelected',
              '底部输入框用于继续提需求或追问；当前页面已自动带入，可以直接让 AI 补内容、改口径或生成讲解稿'
            )
          ]
        : [
            t(
              'report.chatEmptyTipGenerate',
              '点上方「一秒生成」，选择灵感、写作、图表等来源内容，系统会直接生成或更新当前报告；已有页面时，也可能追加、替换或局部调整'
            ),
            t(
              'report.chatEmptyTipSelect',
              '底部输入框用于输入补充页面、调整讲解口径或生成讲解稿的需求；建议先在左侧选中一页'
            )
          ]
    }
  }

  if (moduleType === 'datahub') {
    return {
      badge: t('datahub.chatEmptyBadge', '图表助手'),
      title: t('datahub.chatEmptyTitle', '想生成什么图，直接说'),
      description: t(
        'datahub.chatEmptyDescription',
        '从一句需求开始，AI 会帮你生成可编辑图表；需要高质量科研插图时，可切换到 AI 生图。'
      ),
      tips: hasSelectedContext
        ? [
            t(
              'datahub.chatEmptyTipSelected',
              '当前条目已自动带入。直接输入生成或调整需求，也可以用 / 引用其他模块或文献。'
            )
          ]
        : [
            t('datahub.chatEmptyTipGenerate', '直接描述要生成的图，例如机制示意图、技术路线图、折线图或结果对比图。'),
            t(
              'datahub.chatEmptyTipSelect',
              '用 / 引用其他模块或文献；开启 AI 生图会消耗生图额度，关闭时优先生成可编辑图表。'
            )
          ]
    }
  }

  if (moduleType === 'references') {
    return {
      badge: t('references.chatEmptyBadge', '文献助手'),
      title: hasSelectedContext
        ? t('references.chatEmptySelectedTitle', '已选中文献，可以围绕这篇继续深挖')
        : t('references.chatEmptyTitle', '这里可以继续查找、筛选和沉淀文献'),
      description: hasSelectedContext
        ? t(
            'references.chatEmptySelectedDescription',
            '当前文献已自动带入，适合继续比较方法差异、提炼贡献局限、补全 DOI / BibTeX，或推荐下一批相关文献。'
          )
        : t(
            'references.chatEmptyDescription',
            '它适合基于当前项目推荐必读论文、补全文献信息、比较多篇方法差异，并把真正有价值的文献沉淀到 references 模块。'
          ),
      tips: hasSelectedContext
        ? [
            t(
              'references.chatEmptyTipSelected',
              '底部输入框用于继续提需求或追问；当前文献已自动带入，可以直接让 AI 比较方法、提炼贡献、补 DOI 或推荐延伸阅读'
            ),
            genericQuickTip
          ]
        : [
            t(
              'references.chatEmptyTipSearch',
              '先在左侧「查找文献」里搜一批候选论文，或直接在这里让 AI 基于项目方向推荐高相关文献'
            ),
            t(
              'references.chatEmptyTipGrounding',
              '需要生成文献建议时，优先让 AI 使用真实文献检索和 references 工具，不要只依赖模型记忆'
            ),
            genericQuickTip
          ]
    }
  }

  return {
    badge: t('moduleChat.emptyBadge', 'AI助手'),
    title: t('moduleChat.emptyTitle', '这里是当前模块的 AI 助手'),
    description: t('moduleChat.emptyDescription', '你可以围绕左侧内容继续提问、分析、修改，或让它帮你规划下一步。'),
    tips: [
      hasSelectedContext
        ? genericSelectedTip
        : t('moduleChat.emptyTipSelect', '先在左侧选中要处理的内容，AI 的回答会更准确'),
      genericQuickTip
    ]
  }
}

function DatahubEmptyGuide({ t }: { t: TFunction }) {
  return (
    <DatahubEmptyGuideList>
      <DatahubEmptyGuideRow>
        <DatahubEmptyGuideIcon>
          <PaperPlaneTilt size={13} weight="fill" />
        </DatahubEmptyGuideIcon>
        <DatahubEmptyGuideText>
          {t(
            'datahub.chatEmptyGuidePrompt',
            '直接在下方输入框描述要生成或调整的图，例如机制示意图、技术路线图、折线图或结果对比图。'
          )}
        </DatahubEmptyGuideText>
      </DatahubEmptyGuideRow>
      <DatahubEmptyGuideRow>
        <DatahubEmptySlashDemo aria-hidden="true">/</DatahubEmptySlashDemo>
        <DatahubEmptyGuideText>
          {t('datahub.chatEmptyGuideReferencePrefix', '需要引用项目上下文时，点击或输入')}
          <DatahubEmptyInlineCode aria-hidden="true">/</DatahubEmptyInlineCode>
          {t('datahub.chatEmptyGuideReferenceSuffix', '引入灵感、写作、报告、图表或文献内容。')}
        </DatahubEmptyGuideText>
      </DatahubEmptyGuideRow>
      <DatahubEmptyGuideRow>
        <DatahubEmptyImageModeDemo aria-hidden="true">
          <Sparkle size={12} weight="fill" />
          <span>{t('datahub.imageMode.shortLabel', 'AI 生图')}</span>
        </DatahubEmptyImageModeDemo>
        <DatahubEmptyGuideText>
          {t(
            'datahub.chatEmptyGuideImageMode',
            '想要论文级插图效果时，开启下方 AI 生图，会消耗生图额度；保持关闭则默认生成可继续编辑的结构图、流程图、折线图等图表。'
          )}
        </DatahubEmptyGuideText>
      </DatahubEmptyGuideRow>
    </DatahubEmptyGuideList>
  )
}

type ModuleChatMessageRowProps = {
  actionSlot?: React.ReactNode
  busyHint?: string
  busyHintKey?: number
  canRollback: boolean
  deleteMessageLabel: string
  extractActions?: ModuleChatPanelProps['extractActions']
  index: number
  isStreamingMessage: boolean
  msg: ModuleChatMessage
  onDeleteMessage: (message: ModuleChatMessage) => void
  onExecuteActions?: ModuleChatPanelProps['onExecuteActions']
  onOpenCodeReviewFile?: ModuleChatPanelProps['onOpenCodeReviewFile']
  onRollback: (index: number) => void
  projectWorkingDirectory?: string
  showTimestamp?: boolean
}

const ModuleChatMessageRow = memo(function ModuleChatMessageRow({
  actionSlot,
  busyHint,
  busyHintKey,
  canRollback,
  deleteMessageLabel,
  extractActions,
  index,
  isStreamingMessage,
  msg,
  onDeleteMessage,
  onExecuteActions,
  onOpenCodeReviewFile,
  onRollback,
  projectWorkingDirectory,
  showTimestamp
}: ModuleChatMessageRowProps) {
  const { t } = useTranslation()
  // a tool step still "running" in a message that is no longer streaming was cut off (stop / abort /
  // failed turn): show it as interrupted instead of a spinner that never ends
  const displayParts = useMemo(
    () =>
      isStreamingMessage
        ? msg.openCodeParts
        : settleInterruptedToolParts(msg.openCodeParts, t('moduleChat.tool.interrupted', '对话已停止，此步骤未完成')),
    [isStreamingMessage, msg.openCodeParts, t]
  )
  const messageContextMenuItems: MenuProps['items'] = [
    {
      key: `delete-${msg.id}`,
      label: deleteMessageLabel,
      icon: <Trash size={14} />,
      danger: true,
      disabled: isStreamingMessage,
      onClick: () => onDeleteMessage(msg)
    }
  ]

  const renderThinkingIndicator = () => (
    <ThinkingIndicator>
      <ThinkingDots>
        <span />
        <span />
        <span />
      </ThinkingDots>
      <ThinkingLabel key={busyHintKey}>{busyHint}</ThinkingLabel>
    </ThinkingIndicator>
  )

  return (
    <Dropdown
      menu={{ items: messageContextMenuItems, onClick: (event) => event.domEvent.stopPropagation() }}
      trigger={['contextMenu']}
      placement={msg.role === 'user' ? 'bottomLeft' : 'bottomRight'}>
      <OpenCodeTimelineMessageItem
        actionSlot={actionSlot}
        kind="parts"
        content={msg.content}
        parts={displayParts}
        maxWidth="100%"
        showTimestamp={showTimestamp}
        timestamp={msg.timestamp}
        role={msg.role}
        body={
          msg.role === 'assistant' ? (
            <>
              {(() => {
                const openCodeParts = displayParts || []
                const hasOpenCodeParts = openCodeParts.length > 0
                const hasAssistantAttachments = (msg.images?.length || 0) > 0 || (msg.filePaths?.length || 0) > 0
                const openCodeReview =
                  hasOpenCodeParts && msg.role === 'assistant'
                    ? extractOpenCodeReviewFromParts(openCodeParts, {
                        timestamp: msg.timestamp,
                        workingDirectory: projectWorkingDirectory
                      })
                    : undefined
                const sanitizedAssistantContent = cleanToolCallsFromText(msg.content || '').trim()
                const useStructuredAssistantContent = shouldUseStructuredModuleAssistantContent(msg.content || '')
                if (isStreamingMessage && !msg.content.trim() && !hasOpenCodeParts) {
                  return renderThinkingIndicator()
                }

                if (hasOpenCodeParts) {
                  return (
                    <>
                      <OpenCodeMessageParts content={sanitizedAssistantContent} parts={openCodeParts} />
                      {hasAssistantAttachments ? (
                        <OpenCodeUserAttachments images={msg.images} filePaths={msg.filePaths} variant="generated" />
                      ) : null}
                      {openCodeReview ? (
                        <OpenCodeReviewBlock
                          review={openCodeReview}
                          variant="inline"
                          onViewFile={onOpenCodeReviewFile}
                        />
                      ) : null}
                      {!isStreamingMessage && msg.openCodeReview ? (
                        <OpenCodeReviewBlock
                          review={msg.openCodeReview}
                          summaryPrefix={t('moduleChat.review.allFileChanges')}
                          variant="summary"
                          onViewFile={onOpenCodeReviewFile}
                        />
                      ) : null}
                    </>
                  )
                }

                if (useStructuredAssistantContent) {
                  return (
                    <>
                      <ModuleAssistantStructuredContent
                        messageId={msg.id}
                        content={sanitizedAssistantContent}
                        isStreaming={isStreamingMessage}
                      />
                      {hasAssistantAttachments ? (
                        <OpenCodeUserAttachments images={msg.images} filePaths={msg.filePaths} variant="generated" />
                      ) : null}
                      {openCodeReview ? (
                        <OpenCodeReviewBlock
                          review={openCodeReview}
                          variant="inline"
                          onViewFile={onOpenCodeReviewFile}
                        />
                      ) : null}
                      {!isStreamingMessage && msg.openCodeReview ? (
                        <OpenCodeReviewBlock
                          review={msg.openCodeReview}
                          summaryPrefix={t('moduleChat.review.allFileChanges')}
                          variant="summary"
                          onViewFile={onOpenCodeReviewFile}
                        />
                      ) : null}
                    </>
                  )
                }

                return (
                  <>
                    <MdContent
                      dangerouslySetInnerHTML={{
                        __html: renderMarkdownWithKatex(md, sanitizedAssistantContent)
                      }}
                    />
                    {hasAssistantAttachments ? (
                      <OpenCodeUserAttachments images={msg.images} filePaths={msg.filePaths} variant="generated" />
                    ) : null}
                    {openCodeReview ? (
                      <OpenCodeReviewBlock review={openCodeReview} variant="inline" onViewFile={onOpenCodeReviewFile} />
                    ) : null}
                    {!isStreamingMessage && msg.openCodeReview ? (
                      <OpenCodeReviewBlock
                        review={msg.openCodeReview}
                        summaryPrefix={t('moduleChat.review.allFileChanges')}
                        variant="summary"
                        onViewFile={onOpenCodeReviewFile}
                      />
                    ) : null}
                  </>
                )
              })()}
              {isStreamingMessage && msg.content.trim() && renderThinkingIndicator()}
            </>
          ) : (
            <UserMessageBody>
              {msg.content ? <UserContent>{msg.content}</UserContent> : null}
              <OpenCodeUserAttachments images={msg.images} filePaths={msg.filePaths} />
            </UserMessageBody>
          )
        }>
        {(msg as PlanChatMessage).planSteps && (
          <PlanStepProgress steps={(msg as PlanChatMessage).planSteps!} title={(msg as PlanChatMessage).planTitle} />
        )}
        {msg.role === 'assistant' &&
          extractActions &&
          onExecuteActions &&
          (() => {
            const actions = extractActions(msg.content)
            if (actions && actions.length > 0) {
              return (
                <ActionApplyArea>
                  <Button type="primary" size="small" onClick={() => onExecuteActions(actions)}>
                    {t('moduleChat.applyActionsToMindmap', { num: actions.length })}
                  </Button>
                </ActionApplyArea>
              )
            }
            return null
          })()}
        {msg.role === 'user' && canRollback && (
          <RollbackBtn
            className="rollback-btn"
            onClick={() => onRollback(index)}
            title={t('moduleChat.rollbackToBefore')}>
            ↩
          </RollbackBtn>
        )}
      </OpenCodeTimelineMessageItem>
    </Dropdown>
  )
})

type ModuleChatMessagesListProps = {
  currentBusyHint: string
  deleteMessageLabel: string
  effectiveLoading: boolean
  editingMessageId?: string | null
  extractActions?: ModuleChatPanelProps['extractActions']
  messageActionsDisabled: boolean
  messages: ModuleChatMessage[]
  onCancelEditMessage: () => void
  onDeleteMessage: (message: ModuleChatMessage) => void
  onEditLastUserMessage: (message: ModuleChatMessage) => void
  onExecuteActions?: ModuleChatPanelProps['onExecuteActions']
  onOpenCodeReviewFile?: ModuleChatPanelProps['onOpenCodeReviewFile']
  onRollback: (index: number) => void
  onSubmitEditedLastUserMessage: (message: ModuleChatMessage, content: string) => void | Promise<void>
  projectWorkingDirectory?: string
  submittingEditedMessageId?: string | null
  thinkingHintIdx: number
}

const ModuleChatMessagesList = memo(function ModuleChatMessagesList({
  currentBusyHint,
  deleteMessageLabel,
  effectiveLoading,
  editingMessageId,
  extractActions,
  messageActionsDisabled,
  messages,
  onCancelEditMessage,
  onDeleteMessage,
  onEditLastUserMessage,
  onExecuteActions,
  onOpenCodeReviewFile,
  onRollback,
  onSubmitEditedLastUserMessage,
  projectWorkingDirectory,
  submittingEditedMessageId,
  thinkingHintIdx
}: ModuleChatMessagesListProps) {
  const { t } = useTranslation()
  const lastEditableUserMessageId = useMemo(
    () =>
      [...messages].reverse().find((message) => message.role === 'user' && buildModuleChatEditableText(message).trim())
        ?.id || null,
    [messages]
  )
  const filedNotices = useFiledQuestionNotices(messages, { busy: effectiveLoading })

  return (
    <>
      {messages.map((msg, index) => {
        const isStreamingMessage = effectiveLoading && index === messages.length - 1
        const showTimestamp =
          shouldShowOpenCodeTimelineTimestampForRoleSequence(messages, index) &&
          !(isStreamingMessage && msg.role === 'assistant')
        const isLastEditableUserMessage = Boolean(
          msg.role === 'user' && msg.id === lastEditableUserMessageId && buildModuleChatEditableText(msg).trim()
        )
        const isEditingMessage = isLastEditableUserMessage && editingMessageId === msg.id
        if (isEditingMessage) {
          return (
            <ModuleInlineEditorRow key={`${msg.id}-editor`} data-testid={`module-message-${msg.id}-editor`}>
              <InlineUserMessageEditor
                disabled={messageActionsDisabled}
                initialValue={buildModuleChatEditableText(msg)}
                submitting={submittingEditedMessageId === msg.id}
                onCancel={onCancelEditMessage}
                onSubmit={(content) => onSubmitEditedLastUserMessage(msg, content)}
              />
            </ModuleInlineEditorRow>
          )
        }

        const actionSlot =
          isLastEditableUserMessage && !messageActionsDisabled ? (
            <ModuleChatUserMessageActions>
              <Tooltip title={t('common.copy')} mouseEnterDelay={0.5} mouseLeaveDelay={0} placement="top">
                <ModuleChatMessageActionButton
                  type="button"
                  aria-label={t('common.copy')}
                  disabled={effectiveLoading}
                  onClick={(event) => {
                    event.stopPropagation()
                    void copyTextToClipboard(buildModuleChatEditableText(msg)).then((copied) => {
                      if (copied) {
                        window.toast.success(t('common.copied'))
                      } else {
                        window.toast.warning(t('moduleChat.toast.nothingToCopy'))
                      }
                    })
                  }}>
                  <Copy size={14} />
                  <span>{t('common.copy')}</span>
                </ModuleChatMessageActionButton>
              </Tooltip>
              <Tooltip title={t('moduleChat.editAndResend')} mouseEnterDelay={0.5} mouseLeaveDelay={0} placement="top">
                <ModuleChatMessageActionButton
                  type="button"
                  aria-label={t('moduleChat.editAndResend')}
                  disabled={effectiveLoading}
                  onClick={(event) => {
                    event.stopPropagation()
                    onEditLastUserMessage(msg)
                  }}>
                  <NotePencil size={14} />
                  <span>{t('moduleChat.editResendShort')}</span>
                </ModuleChatMessageActionButton>
              </Tooltip>
            </ModuleChatUserMessageActions>
          ) : undefined
        const filedNotice = filedNotices.get(msg.id)
        return (
          <Fragment key={msg.id}>
            <ModuleChatMessageRow
              actionSlot={actionSlot}
              busyHint={isStreamingMessage ? currentBusyHint : undefined}
              busyHintKey={isStreamingMessage ? thinkingHintIdx : undefined}
              canRollback={msg.role === 'user' && index > 0 && !effectiveLoading}
              deleteMessageLabel={deleteMessageLabel}
              extractActions={extractActions}
              index={index}
              isStreamingMessage={isStreamingMessage}
              msg={msg}
              onDeleteMessage={onDeleteMessage}
              onExecuteActions={onExecuteActions}
              onOpenCodeReviewFile={onOpenCodeReviewFile}
              onRollback={onRollback}
              projectWorkingDirectory={projectWorkingDirectory}
              showTimestamp={showTimestamp}
            />
            {filedNotice ? <FiledQuestionNotice notice={filedNotice} /> : null}
          </Fragment>
        )
      })}
    </>
  )
})

const MODULE_CHAT_MESSAGE_LIST_LIMIT = 200

function toModuleChatSession(
  input: { id: string; title: string; updatedAt?: number },
  projectId: string,
  moduleType: string,
  scopeKey?: string,
  scopeLabel?: string
): ModuleChatSession {
  const isoTime =
    typeof input.updatedAt === 'number' && Number.isFinite(input.updatedAt)
      ? new Date(input.updatedAt).toISOString()
      : new Date().toISOString()
  const normalizedScopeKey = String(scopeKey || '').trim()
  const normalizedScopeLabel = String(scopeLabel || '').trim()
  return {
    id: input.id,
    projectId,
    moduleType: moduleType as ModuleChatSession['moduleType'],
    title: input.title,
    messagesJson: '[]',
    conversationKey: undefined,
    openCodeSessionId: input.id,
    scopeKey: normalizedScopeKey,
    scopeLabel: normalizedScopeLabel,
    createdAt: isoTime,
    updatedAt: isoTime
  }
}

function toModuleChatMessages(messages: Record<string, unknown>[], sessionId?: string): ModuleChatMessage[] {
  return projectOpenCodeSessionMessages(messages).map((message) => ({
    id: message.id,
    role: message.role,
    content: message.content,
    images: message.images,
    filePaths: message.filePaths,
    openCodeParts: message.openCodeParts,
    ...(sessionId ? { sessionId } : {}),
    timestamp: message.timestamp
  }))
}

function formatModuleChatSessionMenuTime(value?: string) {
  const timestamp = value ? Date.parse(value) : Number.NaN
  if (!Number.isFinite(timestamp)) {
    return ''
  }

  const date = new Date(timestamp)
  const now = new Date()
  const sameDay =
    date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate()
  const pad = (numberValue: number) => String(numberValue).padStart(2, '0')
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  if (sameDay) {
    return time
  }

  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${time}`
}

function resolveLatestModuleChatMessageIsoTime(messages: ModuleChatMessage[]) {
  const latestTimestamp = [...messages]
    .reverse()
    .map((message) => message.timestamp)
    .find((timestamp) => typeof timestamp === 'number' && Number.isFinite(timestamp) && timestamp > 0)
  return latestTimestamp ? new Date(latestTimestamp).toISOString() : ''
}

function areOpenCodePartsEqual(left?: OpenCodeMessagePart[], right?: OpenCodeMessagePart[]) {
  return JSON.stringify(left || []) === JSON.stringify(right || [])
}

function areOpenCodeReviewsEqual(left?: OpenCodeReview, right?: OpenCodeReview) {
  return JSON.stringify(left || null) === JSON.stringify(right || null)
}

function getOpenCodePartsVisibleTextLength(parts?: OpenCodeMessagePart[]) {
  return (parts || []).reduce(
    (length, part) =>
      length + (part.type === 'text' && part.synthetic !== true ? String(part.text || '').trim().length : 0),
    0
  )
}

function areModuleChatMessagesEqual(left: ModuleChatMessage[], right: ModuleChatMessage[]) {
  if (left.length != right.length) {
    return false
  }

  return left.every((message, index) => {
    const next = right[index]
    return (
      message.id === next.id &&
      message.role === next.role &&
      message.content === next.content &&
      message.sessionId === next.sessionId &&
      message.timestamp === next.timestamp &&
      JSON.stringify(message.images || []) === JSON.stringify(next.images || []) &&
      JSON.stringify(message.filePaths || []) === JSON.stringify(next.filePaths || []) &&
      areOpenCodePartsEqual(message.openCodeParts, next.openCodeParts) &&
      areOpenCodeReviewsEqual(message.openCodeReview, next.openCodeReview)
    )
  })
}

function maskToolDrivenAssistantMessages(
  messages: ModuleChatMessage[],
  hiddenAssistantMessageIds: Set<string>,
  t: TFunction
): ModuleChatMessage[] {
  if (!hiddenAssistantMessageIds.size) {
    return messages
  }

  return messages.map((message) =>
    message.role === 'assistant' && hiddenAssistantMessageIds.has(message.id)
      ? {
          ...message,
          content: message.openCodeParts && message.openCodeParts.length > 0 ? t('moduleChat.toolFlowExecuted') : ''
        }
      : message
  )
}

function hasToolParts(parts?: OpenCodeMessagePart[]) {
  return (parts || []).some((part) => part.type === 'tool')
}

function shouldUseFallbackOpenCodeParts(currentParts?: OpenCodeMessagePart[], fallbackParts?: OpenCodeMessagePart[]) {
  const fallback = fallbackParts || []
  if (fallback.length === 0) {
    return false
  }

  const current = currentParts || []
  if (current.length === 0) {
    return true
  }

  if (areOpenCodePartsEqual(current, fallback)) {
    return false
  }

  const fallbackHasTools = hasToolParts(fallback)
  const currentHasTools = hasToolParts(current)
  if (!fallbackHasTools) {
    return false
  }

  return (
    !currentHasTools ||
    fallback.length >= current.length ||
    getOpenCodePartsVisibleTextLength(fallback) > getOpenCodePartsVisibleTextLength(current)
  )
}

function getOpenCodeReviewChangedFiles(review?: OpenCodeReview): string[] {
  if (!review?.diffs?.length) {
    return []
  }

  const files = new Set<string>()
  for (const diff of review.diffs) {
    const file = String(diff.file || '').trim()
    if (file) {
      files.add(file)
    }
  }
  return Array.from(files)
}

function createOpenCodeReviewFromDiffs(
  diffs: OpenCodeReviewDiff[],
  options?: { sessionId?: string; timestamp?: number; workingDirectory?: string }
): OpenCodeReview | undefined {
  const mergedDiffs = mergeOpenCodeReviewDiffs(diffs)
  if (mergedDiffs.length === 0) {
    return undefined
  }

  return {
    diffs: mergedDiffs,
    ...(options?.sessionId ? { sessionId: options.sessionId } : {}),
    ...(options?.timestamp ? { timestamp: options.timestamp } : {}),
    ...(options?.workingDirectory ? { workingDirectory: options.workingDirectory } : {})
  }
}

function extractOpenCodeReviewFromAssistantMessages(
  messages: ModuleChatMessage[],
  options?: { sessionId?: string; timestamp?: number; workingDirectory?: string }
): OpenCodeReview | undefined {
  return createOpenCodeReviewFromDiffs(
    messages
      .filter((message) => message.role === 'assistant')
      .flatMap(
        (message) =>
          extractOpenCodeReviewFromParts(message.openCodeParts, {
            sessionId: options?.sessionId,
            timestamp: options?.timestamp || message.timestamp,
            workingDirectory: options?.workingDirectory
          })?.diffs || []
      ),
    options
  )
}

function getAssistantTurnMessagesEndingAt(
  messages: ModuleChatMessage[],
  assistantMessageId: string
): ModuleChatMessage[] {
  const targetIndex = messages.findIndex((message) => message.id === assistantMessageId)
  if (targetIndex < 0) {
    return []
  }

  let startIndex = targetIndex
  while (startIndex > 0 && messages[startIndex - 1].role !== 'user') {
    startIndex -= 1
  }

  return messages.slice(startIndex, targetIndex + 1).filter((message) => message.role === 'assistant')
}

function getFinalAssistantIdsByTurn(messages: ModuleChatMessage[]): Set<string> {
  const finalAssistantIds = new Set<string>()
  let currentAssistant: ModuleChatMessage | undefined

  for (const message of messages) {
    if (message.role === 'user') {
      if (currentAssistant) {
        finalAssistantIds.add(currentAssistant.id)
      }
      currentAssistant = undefined
      continue
    }

    currentAssistant = message
  }

  if (currentAssistant) {
    finalAssistantIds.add(currentAssistant.id)
  }

  return finalAssistantIds
}

function getReviewTargetAssistantForTurn(messages: ModuleChatMessage[]): ModuleChatMessage | undefined {
  return [...messages]
    .reverse()
    .find((message) => message.role === 'assistant' && message.content.trim() && !hasToolParts(message.openCodeParts))
}

function getFallbackReviewByAssistantId(input: {
  messages: ModuleChatMessage[]
  sessionId?: string
  workingDirectory?: string
}): Map<string, OpenCodeReview> {
  const reviews = new Map<string, OpenCodeReview>()
  let turnMessages: ModuleChatMessage[] = []

  const flushTurn = () => {
    const targetAssistant = getReviewTargetAssistantForTurn(turnMessages)
    if (!targetAssistant) {
      turnMessages = []
      return
    }

    const review = extractOpenCodeReviewFromAssistantMessages(turnMessages, {
      sessionId: input.sessionId,
      timestamp: targetAssistant.timestamp,
      workingDirectory: input.workingDirectory
    })
    if (review) {
      reviews.set(targetAssistant.id, review)
    }
    turnMessages = []
  }

  for (const message of input.messages) {
    if (message.role === 'user') {
      flushTurn()
      continue
    }

    turnMessages.push(message)
  }

  flushTurn()
  return reviews
}

function enrichModuleChatMessagesWithOpenCodeReview(input: {
  messages: ModuleChatMessage[]
  reviewByAssistantId: Map<string, OpenCodeReview>
  sessionId?: string
  workingDirectory?: string
}): ModuleChatMessage[] {
  const finalAssistantIds = getFinalAssistantIdsByTurn(input.messages)
  const fallbackReviewByAssistantId = getFallbackReviewByAssistantId({
    messages: input.messages,
    sessionId: input.sessionId,
    workingDirectory: input.workingDirectory
  })

  return input.messages.map((message) => {
    if (message.role !== 'assistant') {
      return message
    }

    const fallbackReview = fallbackReviewByAssistantId.get(message.id)
    const storedReview = finalAssistantIds.has(message.id) ? input.reviewByAssistantId.get(message.id) : undefined
    const review = mergeOpenCodeReviews(storedReview, fallbackReview)

    if (!review) {
      return message.openCodeReview ? { ...message, openCodeReview: undefined } : message
    }

    return areOpenCodeReviewsEqual(message.openCodeReview, review) ? message : { ...message, openCodeReview: review }
  })
}

function hasModuleChatAttachments(message: ModuleChatMessage) {
  return (message.images?.length || 0) > 0 || (message.filePaths?.length || 0) > 0
}

function buildModuleChatEditableText(message: ModuleChatMessage) {
  const content = String(message.content || '').trim()
  const filePaths = (message.filePaths || []).map((filePath) => String(filePath || '').trim()).filter(Boolean)
  const images = (message.images || []).map((image) => String(image || '').trim()).filter(Boolean)
  const lines = [content]

  if (filePaths.length > 0) {
    lines.push(`已引用文件：\n${filePaths.map((filePath) => `- ${filePath}`).join('\n')}`)
  }

  if (images.length > 0) {
    lines.push(
      `已引用图片：\n${images
        .map((image, index) => {
          if (/^(?:file:|https?:|[a-zA-Z]:[\\/]|\\\\|\/)/.test(image) && image.length <= 260) {
            return `- 图片${index + 1}：${image}`
          }
          return `- 图片${index + 1}`
        })
        .join('\n')}`
    )
  }

  return lines.filter(Boolean).join('\n\n')
}

function mergeUserAttachmentsIntoProjected(
  currentMessages: ModuleChatMessage[],
  projectedMessages: ModuleChatMessage[]
): ModuleChatMessage[] {
  const currentUserMessages = currentMessages.filter((message) => message.role === 'user')

  if (!currentUserMessages.some(hasModuleChatAttachments)) {
    return projectedMessages
  }

  let currentUserIndex = 0
  let changed = false
  const nextMessages = projectedMessages.map((message) => {
    if (message.role !== 'user') {
      return message
    }

    const candidate = currentUserMessages[currentUserIndex]
    currentUserIndex += 1
    if (!candidate || !hasModuleChatAttachments(candidate) || hasModuleChatAttachments(message)) {
      return message
    }

    changed = true
    return {
      ...message,
      images: candidate.images,
      filePaths: candidate.filePaths
    }
  })

  return changed ? nextMessages : projectedMessages
}

/** 查询会话列表（OpenCode 为真相源） */
async function fetchSessions(
  projectId: string,
  moduleType: string,
  scopeKey?: string,
  workingDirectory?: string
): Promise<ModuleChatSession[]> {
  const primaryScopeKey = buildModuleChatSurfaceScopeKey(moduleType, scopeKey)
  const legacyScopeKeys = buildLegacyModuleChatSurfaceScopeKeys(moduleType, scopeKey)
  // List across all directories (like ResearchClaw) and scope purely by the title prefix
  // (EasyIdea · module-chat · <projectId> · <scopeKey>). 1.17.x honors the server-side
  // `directory` filter, so directory-scoped listing dropped existing module sessions whose
  // stored directory no longer matches the resolved project cwd — making history look empty.
  const sessionGroups = await Promise.all([
    openCodeSurfaceSessionService.listSessions('module-chat', {
      includeAllDirectories: true,
      projectId,
      scopeKey: primaryScopeKey,
      workingDirectory
    }),
    ...legacyScopeKeys.map((legacyScopeKey) =>
      openCodeSurfaceSessionService.listSessions('module-chat', {
        includeAllDirectories: true,
        projectId,
        scopeKey: legacyScopeKey,
        workingDirectory
      })
    )
  ])

  const deduped = new Map<string, OpenCodeSurfaceSessionSummary>()
  for (const group of sessionGroups) {
    for (const session of group) {
      if (!isModuleChatSessionTitleForScope(session.title, projectId, moduleType, scopeKey)) {
        continue
      }
      const existing = deduped.get(session.id)
      if (!existing || (session.updatedAt || 0) > (existing.updatedAt || 0)) {
        deduped.set(session.id, session)
      }
    }
  }

  return Array.from(deduped.values())
    .sort((left, right) => (right.updatedAt || 0) - (left.updatedAt || 0))
    .map((session) =>
      toModuleChatSession(
        {
          ...session,
          title: normalizeModuleChatSessionTitle(session.title, projectId, moduleType, scopeKey)
        },
        projectId,
        moduleType,
        scopeKey
      )
    )
}

/** 「其他模块的会话」最多列出的条数（按最近更新） */
const OTHER_MODULE_SESSION_LIMIT = 40

/** 本项目其他模块（含其他对象作用域）的助手会话：可以打开到当前模块里接着聊 */
async function fetchOtherModuleSessions(
  projectId: string,
  moduleType: string,
  scopeKey?: string,
  workingDirectory?: string
): Promise<ModuleChatSession[]> {
  const sessions = await openCodeSurfaceSessionService.listSessionsWithTitlePrefix(
    buildModuleChatProjectSessionTitlePrefix(projectId),
    { includeAllDirectories: true, workingDirectory },
    300
  )

  return sessions
    .filter((session) => !isModuleChatSessionTitleForScope(session.title, projectId, moduleType, scopeKey))
    .flatMap((session) => {
      const parsed = parseModuleChatSessionTitle(session.title)
      if (!parsed || parsed.projectId !== projectId) {
        return []
      }
      return [
        {
          ...toModuleChatSession(session, projectId, moduleType, scopeKey),
          sourceModuleType: parsed.moduleType,
          sourceScopeKey: parsed.scopeKey
        }
      ]
    })
    .slice(0, OTHER_MODULE_SESSION_LIMIT)
}

/** 生成新会话标题；真正的 OpenCode session 仍由发送链路创建 */
function buildNewSessionTitle(projectId: string, moduleType: string, scopeKey?: string, scopeLabel?: string): string {
  const normalizedScopeLabel = String(scopeLabel || '').trim()
  const timeLabel = new Date().toLocaleString('zh-CN', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
  const sessionTitle = buildModuleChatScopedSessionTitle(
    projectId,
    moduleType,
    scopeKey,
    [normalizedScopeLabel || '会话', timeLabel].filter(Boolean).join(' · ')
  )
  return sessionTitle
}

// 动态思考提示词（i18n key 列表，运行时用 t 解析）
const THINKING_HINT_KEYS = [
  'moduleChat.thinkingHint.generating',
  'moduleChat.thinkingHint.analyzingContext',
  'moduleChat.thinkingHint.organizingThoughts',
  'moduleChat.thinkingHint.retrievingInfo',
  'moduleChat.thinkingHint.composingAnswer',
  'moduleChat.thinkingHint.summarizingPoints',
  'moduleChat.thinkingHint.deepAnalysis',
  'moduleChat.thinkingHint.sortingLogic',
  'moduleChat.thinkingHint.preparingReply',
  'moduleChat.thinkingHint.understandingNeeds'
]

const MAX_VISIBLE_QUICK_PHRASES = 4
const MODULE_CHAT_SCROLL_TO_BOTTOM_THRESHOLD = 80
export const MODULE_CHAT_COLLAPSED_WIDTH = 44

export const MODULE_QUICK_PHRASES: Record<ModuleChatPanelProps['moduleType'], ModuleQuickPhrase[]> = {
  coding: [
    {
      label: '帮我修复报错',
      labelKey: 'moduleChat.quickPhrase.coding.fixError',
      prompt: '请先定位当前项目里最可能导致报错的文件和代码段，解释根因，再给出最小修改方案并直接提供可应用的代码改动。'
    },
    {
      label: '帮我重构',
      labelKey: 'moduleChat.quickPhrase.coding.refactor',
      prompt: '请对当前功能做一次小步可控的重构：保持行为不变，减少重复代码，提升可读性，并说明每个改动点的目的与风险。'
    },
    {
      label: '帮我写测试',
      labelKey: 'moduleChat.quickPhrase.coding.writeTests',
      prompt: '请基于当前代码补齐关键单元测试和边界测试，优先覆盖高风险逻辑，并给出可直接运行的测试代码。'
    },
    {
      label: '解释这段代码',
      labelKey: 'moduleChat.quickPhrase.coding.explainCode',
      prompt: '请按“输入-处理-输出-边界条件”四部分解释当前代码，并指出潜在 bug、性能瓶颈和可优化点。'
    },
    {
      label: '实现新功能',
      labelKey: 'moduleChat.quickPhrase.coding.implementFeature',
      prompt: '请先拆解实现步骤，再基于现有项目结构完成功能代码，确保接口兼容、异常处理完整，并给出验证步骤。'
    },
    {
      label: '代码审查',
      labelKey: 'moduleChat.quickPhrase.coding.codeReview',
      prompt: '请对当前改动做严格代码审查，按严重程度列出问题、影响范围、修复建议，并补充必要测试建议。'
    }
  ],
  writing: [
    {
      label: '问文献库',
      labelKey: 'moduleChat.quickPhrase.writing.askLibrary',
      prompt: '请只根据文献库原文回答，每句话标出处：',
      fillInput: true
    },
    {
      label: '润色学术表达',
      labelKey: 'moduleChat.quickPhrase.writing.polish',
      prompt: '请润色当前内容，保持原意不变，提升学术表达的准确性、简洁性和逻辑连贯性，并避免口语化表述。'
    },
    {
      label: '扩写这一节',
      labelKey: 'moduleChat.quickPhrase.writing.expand',
      prompt: '请在不偏离主题的前提下扩写当前章节，补充论据、过渡句与结论句，保证结构完整。'
    },
    {
      label: '生成摘要',
      labelKey: 'moduleChat.quickPhrase.writing.summary',
      prompt:
        '请根据当前文稿生成结构化摘要，包含研究背景、方法、结果和结论，并写入当前选中位置或摘要区域；修改后请编译检查。'
    },
    {
      label: '检查引用格式',
      labelKey: 'moduleChat.quickPhrase.writing.checkCitations',
      prompt: '请检查当前文稿中的引用与参考文献格式是否一致，标记问题并给出可直接替换的修正建议。'
    },
    {
      label: '中英互译',
      labelKey: 'moduleChat.quickPhrase.writing.translate',
      prompt: '请将当前段落进行高质量中英互译，保持术语一致、语气正式，并尽量符合学术写作习惯。'
    },
    {
      label: '优化论文结构',
      labelKey: 'moduleChat.quickPhrase.writing.optimizeStructure',
      prompt: '请审视当前文稿结构，给出章节层级优化建议，并提供可执行的重排方案。'
    },
    {
      label: '投稿前自查',
      labelKey: 'moduleChat.quickPhrase.writing.presubmissionCheck',
      prompt:
        '请加载"投稿前自查"技能，对当前论文（LaTeX 工程或打开的 Word 文件）做一次投稿前自查：检查数据、图片和引用，逐条判读后给我问题清单，并导出 PDF 报告。只标出需要我复核的地方，不要下结论。'
    },
    {
      label: '回复审稿意见',
      labelKey: 'moduleChat.quickPhrase.writing.reviewerResponse',
      prompt:
        '我收到了审稿意见，请加载"审稿意见回复"技能帮我返修。我会把意见粘贴给你或给出文件路径（txt/docx/pdf）；如果我还没给，请先向我要。先把意见拆成编号条目让我核对，再逐条起草回复和稿件修改，修改要等我确认后再写入，最后导出回复信。'
    },
    {
      label: '模拟审稿',
      labelKey: 'moduleChat.quickPhrase.writing.mockReview',
      prompt:
        '请加载"模拟审稿"技能，以目标期刊审稿人的身份审一遍当前稿件。如果我还没说投哪本期刊，请先问我。报告要包含摘要、优点、主要/次要问题、可能的拒稿理由、缺失的实验和基线，并对照项目文献库核对引用；不要写页码，不要编造文献，最后把报告保存到项目里。'
    },
    {
      label: '检查格式',
      labelKey: 'moduleChat.quickPhrase.writing.checkFormat',
      prompt:
        '请加载"学位论文格式检查"技能，检查当前论文的格式（标题层级、图表题注和引用、参考文献、摘要关键词、页边距字号等），按严重程度列出问题和修改建议。如果项目里有学校的格式规则文件就按它检查；要修改的地方先给我确认。'
    }
  ],
  idea: [
    {
      label: '梳理核心问题',
      labelKey: 'moduleChat.quickPhrase.idea.coreQuestion',
      prompt: '请从当前想法中提炼核心研究问题，明确目标、约束、假设，并输出清晰的问题定义。'
    },
    {
      label: '生成执行计划',
      labelKey: 'moduleChat.quickPhrase.idea.executionPlan',
      prompt: '请把当前想法拆成可执行计划，包含阶段目标、关键任务、里程碑、预计产出与风险应对。'
    },
    {
      label: '补充创新点',
      labelKey: 'moduleChat.quickPhrase.idea.addInnovation',
      prompt: '请评估当前方案的创新性，提出可落地的增强方向，并说明相对现有方案的优势。'
    },
    {
      label: '识别风险',
      labelKey: 'moduleChat.quickPhrase.idea.identifyRisks',
      prompt: '请列出当前方案的技术风险、资源风险和时间风险，并给出可执行的缓解措施。'
    },
    {
      label: '产出任务清单',
      labelKey: 'moduleChat.quickPhrase.idea.taskList',
      prompt: '请将当前思路转换为任务清单，按优先级排序，并标记每项任务的完成标准。'
    },
    {
      label: '对比两个方案',
      labelKey: 'moduleChat.quickPhrase.idea.compareOptions',
      prompt: '请对当前两个候选方案做对比分析，涵盖实现成本、效果、风险与可维护性，给出推荐结论。'
    }
  ],
  research: [
    {
      label: '启动全流程研究',
      labelKey: 'moduleChat.quickPhrase.research.startFull',
      prompt:
        '请围绕当前项目与已有上下文继续全流程研究：先恢复已有进度和工作留痕，从 Idea/导图或当前材料梳理研究思路，再按需要推进文献、数据、代码、写作或报告。'
    },
    {
      label: '恢复最近运行',
      labelKey: 'moduleChat.quickPhrase.research.resumeRun',
      prompt:
        '请先检查当前项目最近一次科研工作流运行状态；如果存在未完成或等待确认的运行，请继续推进，并说明当前阶段与下一步。'
    },
    {
      label: '检查阶段落地',
      labelKey: 'moduleChat.quickPhrase.research.checkStages',
      prompt: '请检查当前科研工作流每个阶段的产物是否已经落到对应模块，并指出缺失项、引用链问题和建议补救动作。'
    },
    {
      label: '准备门控确认',
      labelKey: 'moduleChat.quickPhrase.research.prepareGate',
      prompt: '请总结当前门控阶段需要我确认的关键信息，列出通过标准、风险点和建议选项，方便我快速批准继续。'
    },
    {
      label: '重试失败阶段',
      labelKey: 'moduleChat.quickPhrase.research.retryStage',
      prompt: '请定位当前科研工作流最近失败的阶段，解释失败原因，并给出只重试该阶段的最小修复方案。'
    },
    {
      label: '核验引用一致性',
      labelKey: 'moduleChat.quickPhrase.research.verifyCitations',
      prompt:
        '请检查当前项目写作内容、报告内容与 references 模块中的引用是否一致，列出 DOI / BibTeX / 文中引用的冲突并修正。'
    }
  ],
  report: [
    {
      label: '生成报告提纲',
      labelKey: 'moduleChat.quickPhrase.report.outline',
      prompt: '请基于现有内容生成结构化报告提纲，包含背景、方法、结果、讨论、结论和下一步建议。'
    },
    {
      label: '强化结论部分',
      labelKey: 'moduleChat.quickPhrase.report.strengthenConclusion',
      prompt: '请重写结论，突出关键发现、业务价值与决策建议，避免泛泛而谈。'
    },
    {
      label: '补充数据解读',
      labelKey: 'moduleChat.quickPhrase.report.addDataInterpretation',
      prompt: '请对关键数据结果补充解释，说明趋势、异常点、可能原因和可信度。'
    },
    {
      label: '优化汇报口径',
      labelKey: 'moduleChat.quickPhrase.report.optimizeTone',
      prompt: '请将当前内容改写为面向管理层汇报的口径，突出结论导向、行动建议和风险提示。'
    },
    {
      label: '精简冗余内容',
      labelKey: 'moduleChat.quickPhrase.report.trimRedundancy',
      prompt: '请压缩重复与冗余描述，保留核心信息，让报告更紧凑、更易读。'
    },
    {
      label: '输出行动建议',
      labelKey: 'moduleChat.quickPhrase.report.actionAdvice',
      prompt: '请根据当前分析给出分阶段行动建议，标明优先级、负责人角色和预期收益。'
    }
  ],
  datahub: [
    {
      label: '总结关键发现',
      labelKey: 'moduleChat.quickPhrase.datahub.keyFindings',
      prompt: '请从当前数据与内容中提炼关键发现，按重要性排序，并给出每条发现的证据来源。'
    },
    {
      label: '给出分析思路',
      labelKey: 'moduleChat.quickPhrase.datahub.analysisApproach',
      prompt: '请设计一套可执行的数据分析路径，包含数据准备、分析方法、验证步骤和结果展示方式。'
    },
    {
      label: '发现异常点',
      labelKey: 'moduleChat.quickPhrase.datahub.findAnomalies',
      prompt: '请识别当前数据中的异常点并解释可能原因，给出核验方法和后续处理建议。'
    },
    {
      label: '建议可视化图表',
      labelKey: 'moduleChat.quickPhrase.datahub.suggestCharts',
      prompt: '请根据当前数据特征推荐最合适的图表类型，并说明每种图表对应要表达的结论。'
    },
    {
      label: '生成洞察摘要',
      labelKey: 'moduleChat.quickPhrase.datahub.insightSummary',
      prompt: '请输出面向业务方的数据洞察摘要，强调可执行结论、风险与下一步动作。'
    },
    {
      label: '检查数据质量',
      labelKey: 'moduleChat.quickPhrase.datahub.checkQuality',
      prompt: '请检查当前数据质量问题（缺失、重复、异常、口径不一致），并给出修复方案。'
    }
  ],
  references: [
    {
      label: '问文献库',
      labelKey: 'moduleChat.quickPhrase.references.askLibrary',
      prompt: '请只根据文献库原文回答，每句话标出处（若选中了文献，只在选中的文献里找）：',
      fillInput: true,
      pinned: true
    },
    {
      label: '推荐必读文献',
      labelKey: 'moduleChat.quickPhrase.references.recommendReading',
      prompt:
        '请围绕当前项目主题，先检索真实学术论文，再推荐 10 篇最值得先读的文献。按“为什么值得读 + 适合解决什么问题 + 是否建议加入 references”输出。'
    },
    {
      label: '找近三年高被引',
      labelKey: 'moduleChat.quickPhrase.references.recentHighCited',
      prompt: '请围绕当前项目方向，优先检索最近 3 年高被引且高相关的论文，给出一份精简候选列表，并说明每篇的核心贡献。'
    },
    {
      label: '补全 DOI/BibTeX',
      labelKey: 'moduleChat.quickPhrase.references.completeMetadata',
      prompt:
        '请先检查当前项目 references 里缺少 DOI、年份、期刊或 BibTeX 的文献，再按优先级补全，并明确标记哪些信息仍待核验。'
    },
    {
      label: '对比两篇方法',
      labelKey: 'moduleChat.quickPhrase.references.compareTwoMethods',
      prompt: '请基于当前选中文献或当前项目最相关的两篇文献，对比它们的问题定义、核心方法、实验设置、优缺点和适用场景。'
    },
    {
      label: '筛选综述论文',
      labelKey: 'moduleChat.quickPhrase.references.filterReviews',
      prompt:
        '请检索当前项目方向的综述/Survey/Review 论文，优先推荐近年的高质量综述，并说明每篇综述更适合解决哪个研究阶段的问题。'
    },
    {
      label: '发现延伸阅读',
      labelKey: 'moduleChat.quickPhrase.references.furtherReading',
      prompt: '请基于当前项目已有 references，找出最值得补充的延伸阅读文献，重点覆盖方法改进、对比基线和最近进展。'
    },
    {
      label: '生成文献综述',
      labelKey: 'moduleChat.quickPhrase.references.literatureReview',
      prompt:
        '请加载"文献综述生成"技能，用当前项目文献库写一篇文献综述：先和我确认范围（全部还是选定的几篇）、主题和输出形式，再按主题分组综述，附方法/数据集/指标/主要结果/局限对比表。只引用文献库里的文献，表格内容只取自文献原文或元数据，取不到的写"未报告"。'
    }
  ],
  git: [
    {
      label: '帮我提交',
      labelKey: 'moduleChat.quickPhrase.git.commit',
      prompt:
        '请作为 Git 助手帮我完成一次高质量提交：先检查当前改动并归纳变更点，生成规范提交信息，在确认后执行提交并返回提交哈希与摘要。'
    },
    {
      label: '帮我拉取',
      labelKey: 'moduleChat.quickPhrase.git.pull',
      prompt:
        '请帮我安全拉取远程最新代码：先检查本地工作区状态，必要时提示我处理未提交改动，再执行拉取并总结变更与冲突风险。'
    },
    {
      label: '帮我推送',
      labelKey: 'moduleChat.quickPhrase.git.push',
      prompt: '请先检查当前分支与远程分支关系，确认可推送后执行 push，并返回推送结果与远程分支状态。'
    },
    {
      label: '检查仓库状态',
      labelKey: 'moduleChat.quickPhrase.git.checkStatus',
      prompt: '请完整检查当前仓库状态，包括分支、暂存区、未跟踪文件、最近提交和远程差异，并给出下一步建议。'
    },
    {
      label: '整理提交说明',
      labelKey: 'moduleChat.quickPhrase.git.commitMessage',
      prompt: '请根据当前改动生成清晰的提交说明，包含改动目的、主要变更、风险点和验证方式。'
    },
    {
      label: '排查冲突风险',
      labelKey: 'moduleChat.quickPhrase.git.conflictRisk',
      prompt: '请评估当前分支与目标分支的潜在冲突点，提前给出高风险文件和解决策略。'
    }
  ],
  skills: [],
  journals: [
    {
      label: '推荐投稿期刊',
      labelKey: 'moduleChat.quickPhrase.journals.recommend',
      prompt: '请结合当前项目主题、参考文献和筛选结果，推荐最适合投稿的期刊，并说明匹配理由与风险。'
    },
    {
      label: '对比候选期刊',
      labelKey: 'moduleChat.quickPhrase.journals.compare',
      prompt: '请对比当前候选期刊的分区、影响因子、学科方向与潜在风险，给出优先级排序。'
    },
    {
      label: '缩小筛选范围',
      labelKey: 'moduleChat.quickPhrase.journals.narrow',
      prompt: '请根据当前项目方向，建议我如何调整筛选条件，以便更快缩小到 5-10 个高匹配期刊。'
    },
    {
      label: '分析期刊风险',
      labelKey: 'moduleChat.quickPhrase.journals.analyzeRisk',
      prompt: '请检查当前候选期刊可能存在的风险点，例如分区偏低、方向不匹配、IF 不稳定或信息缺失。'
    },
    {
      label: '推荐备选方案',
      labelKey: 'moduleChat.quickPhrase.journals.alternatives',
      prompt: '如果首选期刊投稿失败，请给出第二梯队和第三梯队备选期刊，并说明切换策略。'
    },
    {
      label: '生成投稿建议',
      labelKey: 'moduleChat.quickPhrase.journals.submissionAdvice',
      prompt: '请输出一份简明投稿建议，包含首选期刊、备选期刊、推荐理由、投稿顺序和注意事项。'
    }
  ],
  journal_submission: [
    {
      label: '解释当前元素',
      labelKey: 'moduleChat.quickPhrase.journalSubmission.explainElement',
      prompt: '请结合当前点选的页面元素，解释它的作用、当前状态，以及我下一步应该怎么做。'
    },
    {
      label: '帮我继续操作',
      labelKey: 'moduleChat.quickPhrase.journalSubmission.continue',
      prompt: '请基于当前页面和当前点选的元素，直接操作投稿浏览器，帮助我完成下一步。'
    },
    {
      label: '检查页面风险',
      labelKey: 'moduleChat.quickPhrase.journalSubmission.pageRisk',
      prompt: '请检查当前投稿页面有哪些风险点、缺失信息或可能卡住我的地方，并尽量直接处理可自动处理的部分。'
    },
    {
      label: '告诉我下一步',
      labelKey: 'moduleChat.quickPhrase.journalSubmission.nextStep',
      prompt: '请结合当前投稿页面和当前点选的元素，告诉我最合理的下一步；如果能代操作就直接操作。'
    }
  ]
}

function pickRandomQuickPhrases(phrases: ModuleQuickPhrase[], count: number): ModuleQuickPhrase[] {
  if (phrases.length <= count) {
    return [...phrases]
  }

  const pinned = phrases.filter((phrase) => phrase.pinned).slice(0, count)
  const shuffled = phrases.filter((phrase) => !phrase.pinned)
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
  }

  return [...pinned, ...shuffled.slice(0, count - pinned.length)]
}

function areQuickPhraseListsEqual(left: ModuleQuickPhrase[], right: ModuleQuickPhrase[]) {
  if (left.length !== right.length) {
    return false
  }

  return left.every((item, index) => item.label === right[index]?.label && item.prompt === right[index]?.prompt)
}

function getModuleChatInputOptimizationModuleLabel(moduleType: ModuleChatPanelProps['moduleType']) {
  const labels: Record<ModuleChatPanelProps['moduleType'], string> = {
    idea: '灵感',
    coding: '编程',
    writing: '写作',
    report: '汇报',
    research: '研究',
    datahub: '图表',
    references: '文献',
    git: 'Git',
    journals: '期刊',
    journal_submission: '期刊投稿',
    skills: 'Skills'
  }

  return labels[moduleType]
}

function toInputOptimizationContextItem(item: SelectedContextItem): PromptInputOptimizationContextItem {
  const metadataNotes = [
    item.id ? `ID：${item.id}` : '',
    typeof item.metadata?.mapTitle === 'string' ? `导图：${item.metadata.mapTitle}` : '',
    typeof item.metadata?.nodeId === 'string' ? `节点ID：${item.metadata.nodeId}` : ''
  ].filter(Boolean)

  return {
    label: item.label,
    kind: item.kind,
    type: item.type,
    moduleName: item.moduleKey,
    filePath: item.filePath,
    route: item.route,
    selection: item.selection,
    description: item.description,
    comment: [item.comment, ...metadataNotes].filter(Boolean).join('；') || undefined,
    preview: item.preview,
    text: item.text
  }
}

function toInputOptimizationSlashReference(item: SlashReferenceIndexItem): PromptInputOptimizationReference {
  return {
    title: item.title,
    moduleName: getSlashReferenceModuleLabel(item.moduleType),
    subtitle: item.subtitle,
    description: item.description,
    contextText: item.contextText
  }
}

function toInputOptimizationExternalReference(item: ReferenceReaderContextRef): PromptInputOptimizationReference {
  return {
    title: item.label,
    moduleName: '核心文献',
    sourceType: item.sourceType,
    pageNumber: item.pageNumber,
    excerpt: item.excerpt
  }
}

const ModuleChatPanel = ({
  ref,
  projectId,
  moduleType,
  onClose,
  crossGenerateSlot,
  extraHeaderRight,
  extraInputToolbarLeft,
  quickPhrases,
  selectedContext,
  selectedContextTitle,
  emptyState,
  workspaceContext,
  contextPromptBuilder,
  slashReferenceProjectId,
  sessionScopeKey,
  sessionScopeLabel,
  onActiveSessionIdChange,
  extractActions,
  onExecuteActions,
  chatMode,
  onChatModeChange,
  defaultSelectedSkills,
  onBusyChange,
  onOpenCodePartsUpdated,
  onAssistantTurnSettled,
  onOpenCodeReviewFile,
  collapsed,
  defaultCollapsed = false,
  onCollapsedChange,
  'data-tour': dataTour
}: ModuleChatPanelProps & { ref?: React.RefObject<ModuleChatPanelHandle | null> }) => {
  const { t, i18n } = useTranslation()
  const { modal } = App.useApp()
  const { defaultModel, setDefaultModel, setQuickModel } = useDefaultModel()
  const openCodeModelId = useMemo(
    () => buildOpenCodeModelId(defaultModel?.id, defaultModel?.provider) || 'easyidea:easyidea-expert-agent',
    [defaultModel?.id, defaultModel?.provider]
  )
  const isChatModeControlled = typeof chatMode !== 'undefined'
  const [internalChatMode, setInternalChatMode] = useState<ChatMode>(() =>
    getModuleChatOpenCodeChatMode(projectId, moduleType, sessionScopeKey)
  )
  const isCollapsedControlled = typeof collapsed === 'boolean'
  const [internalCollapsed, setInternalCollapsed] = useState(defaultCollapsed)
  const effectiveCollapsed = collapsed ?? internalCollapsed
  const containerRef = useRef<HTMLDivElement>(null)
  const collapsedSplitterPanelsRef = useRef<
    Array<{
      element: HTMLElement
      styles: Pick<CSSStyleDeclaration, 'flexBasis' | 'flexGrow' | 'maxWidth' | 'minWidth' | 'overflow' | 'width'>
    }>
  >([])
  const effectiveChatMode = chatMode ?? internalChatMode
  const draftKey = useMemo(
    () => buildDraftKey(projectId, moduleType, sessionScopeKey),
    [projectId, moduleType, sessionScopeKey]
  )
  const sessionScopeFingerprint = useMemo(
    () => `${projectId}::${moduleType}::${String(sessionScopeKey || '').trim()}`,
    [projectId, moduleType, sessionScopeKey]
  )
  const moduleChatSurfaceSessionKey = useMemo(
    () => buildModuleChatOpenCodeSurfaceKey(projectId, moduleType, sessionScopeKey),
    [moduleType, projectId, sessionScopeKey]
  )
  const moduleChatConversationKey = useMemo(
    () => `easyidea:${moduleChatSurfaceSessionKey}`,
    [moduleChatSurfaceSessionKey]
  )
  const {
    replaceText: replaceInput,
    setText: setInput,
    text: input
  } = useInputText({ initialValue: moduleChatDraftStore.get(draftKey) ?? '' })
  const [projectWorkingDirectory, setProjectWorkingDirectory] = useState<string | undefined>(undefined)
  const [projectWorkingDirectoryResolved, setProjectWorkingDirectoryResolved] = useState(false)
  const [renameTarget, setRenameTarget] = useState<{ sessionId: string; title: string } | null>(null)
  // 导入会话后暂存的隐藏上下文：随新会话的第一条消息注入（切换会话即作废）
  const pendingImportedContextRef = useRef<string | null>(null)
  // 导入会话的原始消息缓存（sessionId → 导出文件原始消息；null=确认无导入记录）
  const importedRawMessagesCacheRef = useRef(new Map<string, Array<Record<string, any>> | null>())
  const [isImportingSession, setIsImportingSession] = useState(false)
  const [renameDraft, setRenameDraft] = useState('')
  const [attachments, setAttachments] = useState<ModuleChatAttachmentDraft[]>([])
  const [queuedFollowups, setQueuedFollowups] = useState<QueuedModuleChatFollowup[]>([])
  const [steeringFollowupIds, setSteeringFollowupIds] = useState<Set<string>>(() => new Set())
  const queuedFollowupsRef = useRef<QueuedModuleChatFollowup[]>([])
  const queuedAutoSendInFlightRef = useRef(false)
  const [enableReasoning, setEnableReasoning] = useState(() => loadModuleChatAiOptions(projectId).enableReasoning)
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [sessions, setSessions] = useState<ModuleChatSession[]>([])
  const sessionsRef = useRef<ModuleChatSession[]>([])
  // 本项目其他模块的会话（会话菜单里的「其他模块」分组，打开菜单时刷新）
  const [otherModuleSessions, setOtherModuleSessions] = useState<ModuleChatSession[]>([])
  // 从其他模块打开到这里接着聊的会话：刷新本模块列表时保留，直到切换项目/作用域
  const pinnedForeignSessionsRef = useRef(new Map<string, ModuleChatSession>())
  const [isFreshSessionPending, setIsFreshSessionPending] = useState(false)
  const [isFreshSessionStarting, setIsFreshSessionStarting] = useState(false)
  const [isCompactingSession, setIsCompactingSession] = useState(false)

  const [messages, setMessages] = useState<ModuleChatMessage[]>([])
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null)
  const [submittingEditedMessageId, setSubmittingEditedMessageId] = useState<string | null>(null)
  const [revertedMessageId, setRevertedMessageId] = useState<string | null>(null)
  const revertedMessageIdRef = useRef<string | null>(null)
  const [dismissedTodoPartId, setDismissedTodoPartId] = useState<string | null>(null)
  const [showScrollToBottom, setShowScrollToBottom] = useState(false)
  const [contextMetrics, setContextMetrics] = useState(() => getOpenCodeContextMetrics([], openCodeModelId))
  const reviewByAssistantIdRef = useRef<Map<string, OpenCodeReview>>(new Map())
  const hiddenAssistantMessageIdsRef = useRef<Set<string>>(new Set())
  const suppressAssistantTextRef = useRef<{ sessionId: string; assistantId: string } | null>(null)
  const dispatch = useAppDispatch()
  // OpenCode 会话推理力度（全局设置，主进程写入 opencode.json 的 per-model options）
  const reasoningEffortSetting = useAppSelector(
    (state) => state.llm.settings.openCodeReasoningEffort || 'default'
  ) as ReasoningEffortValue
  const reasoningEffortLabel = useMemo(() => {
    const labels: Record<ReasoningEffortValue, string> = {
      default: t('moduleChat.reasoningEffort.levelDefault', '默认'),
      off: t('moduleChat.reasoningEffort.levelOff', '关'),
      minimal: t('moduleChat.reasoningEffort.levelMinimal', '极低'),
      low: t('moduleChat.reasoningEffort.levelLow', '低'),
      medium: t('moduleChat.reasoningEffort.levelMedium', '中'),
      high: t('moduleChat.reasoningEffort.levelHigh', '高'),
      xhigh: t('moduleChat.reasoningEffort.levelXhigh', '极高'),
      max: t('moduleChat.reasoningEffort.levelMax', '最大')
    }
    return labels[reasoningEffortSetting] || labels.default
  }, [reasoningEffortSetting, t])
  const handleChangeReasoningEffort = useCallback(
    (effort: ReasoningEffortValue) => {
      dispatch(setOpenCodeReasoningEffort(effort))
      // 与旧版(非 OpenCode)链路的 enableReasoning 布尔开关保持一致语义
      setEnableReasoning(effort !== 'off')
    },
    [dispatch]
  )
  const sessionQuestionRequest = useAppSelector((state) =>
    selectSessionQuestionRequest(state.openCodeSessionRequests, moduleChatSurfaceSessionKey)
  )
  const sessionQuestionQueueCount = useAppSelector((state) =>
    selectSessionQuestionQueueCount(state.openCodeSessionRequests, moduleChatSurfaceSessionKey)
  )
  const sessionRunState = useAppSelector((state) =>
    selectSessionRunState(state.openCodeSessionRequests, moduleChatSurfaceSessionKey)
  )
  const sessionTodos = useAppSelector((state) =>
    selectSessionTodos(state.openCodeSessionRequests, moduleChatSurfaceSessionKey)
  )
  const globalOpenCodeMemoryConfig = useAppSelector(
    (state) => state.settings.openCodeMemory || DEFAULT_OPENCODE_MEMORY_GLOBAL_CONFIG
  )
  const projectMemoryConfigRecord = useLiveQuery(
    () => (projectId ? db.projects.get(projectId) : undefined),
    [projectId]
  )
  const openCodeMemoryConfig = useMemo(
    () => ({
      globalConfig: normalizeOpenCodeMemoryGlobalConfig(globalOpenCodeMemoryConfig),
      projectConfig: normalizeOpenCodeMemoryProjectConfig(projectMemoryConfigRecord?.memoryConfig),
      projectId,
      projectName: projectMemoryConfigRecord?.name
    }),
    [globalOpenCodeMemoryConfig, projectId, projectMemoryConfigRecord?.memoryConfig, projectMemoryConfigRecord?.name]
  )
  const onActiveSessionIdChangeRef = useRef(onActiveSessionIdChange)

  useEffect(() => {
    sessionsRef.current = sessions
  }, [sessions])

  useEffect(() => {
    revertedMessageIdRef.current = revertedMessageId
  }, [revertedMessageId])

  useEffect(() => {
    onActiveSessionIdChangeRef.current = onActiveSessionIdChange
  }, [onActiveSessionIdChange])

  useEffect(() => {
    onActiveSessionIdChangeRef.current?.(activeSessionId)
  }, [activeSessionId])

  useEffect(() => {
    if (isChatModeControlled) {
      return
    }

    setInternalChatMode(getModuleChatOpenCodeChatMode(projectId, moduleType, sessionScopeKey))
  }, [isChatModeControlled, moduleType, projectId, sessionScopeKey])

  const handleChatModeChange = useCallback(
    (nextMode: ChatMode) => {
      if (!isChatModeControlled) {
        setInternalChatMode(nextMode)
        setModuleChatOpenCodeChatMode(projectId, moduleType, nextMode, sessionScopeKey)
      }

      const targetSessionId =
        activeSessionIdRef.current?.trim() || (freshSessionPendingRef.current ? '' : activeSessionId)
      const currentSession = sessions.find((session) => (session.openCodeSessionId || session.id) === targetSessionId)
      const normalizedTitle = currentSession
        ? normalizeModuleChatSessionTitle(currentSession.title, projectId, moduleType, sessionScopeKey)
        : ''
      if (targetSessionId && normalizedTitle && currentSession && normalizedTitle !== currentSession.title) {
        setSessions((currentSessions) =>
          currentSessions.map((session) =>
            (session.openCodeSessionId || session.id) === targetSessionId
              ? { ...session, title: normalizedTitle }
              : session
          )
        )
        void openCodeConversationBridge
          .updateSession({
            sessionId: targetSessionId,
            title: normalizedTitle,
            workingDirectory: projectWorkingDirectory
          })
          .catch(() => undefined)
      }

      onChatModeChange?.(nextMode)
    },
    [
      activeSessionId,
      isChatModeControlled,
      moduleType,
      onChatModeChange,
      projectId,
      projectWorkingDirectory,
      sessionScopeKey,
      sessions
    ]
  )

  useEffect(() => {
    let cancelled = false

    const syncFallbackContextMetrics = async () => {
      const baseContextMetrics = getOpenCodeContextMetrics([], openCodeModelId)
      const resolvedContextLimit = await resolveOpenCodeContextLimit(
        getOpenCodeContextMetricsModelId(baseContextMetrics, openCodeModelId)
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
  }, [openCodeModelId])

  const [openCodeLoading, setOpenCodeLoading] = useState(false)
  const openCodeAbortControllerRef = useRef<AbortController | null>(null)
  // 后台任务中心停止某一轮时复用面板的停止逻辑；handleStopCurrentAction 定义在 sendViaOpenCode 之后，经 ref 转接
  const stopCurrentActionRef = useRef<(() => void) | null>(null)
  const switchSessionRef = useRef<((sessionId: string) => Promise<void>) | null>(null)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const messagesAreaRef = useRef<HTMLDivElement>(null)
  const userScrolledUpRef = useRef(false)
  const manualScrollPauseUntilRef = useRef(0)
  const initDone = useRef(false)
  /** Session-list loads in flight (initial load, refreshes): a queued send must not act on a half-loaded pane. */
  const sessionLoadDepthRef = useRef(0)
  const isComposingRef = useRef(false)
  const inputRef = useRef(input)
  const mentionInputRef = useRef<ChatMentionInputHandle>(null)
  const renameInputRef = useRef<InputRef>(null)
  const inputResizeStartYRef = useRef(0)
  const inputResizeStartHeightRef = useRef(0)
  const draftKeyRef = useRef(draftKey)
  const restoringDraftRef = useRef(false)
  const aiOptionsProjectIdRef = useRef(projectId)
  const initializationNoticeOpenRef = useRef(false)
  const [inputCustomHeight, setInputCustomHeight] = useState<number | undefined>(undefined)
  const showDefaultModelSwitch = Boolean(defaultModel?.id && defaultModel?.provider)
  const isAwaitingSessionRequest = Boolean(sessionQuestionRequest)
  const effectiveLoading =
    openCodeLoading || sessionRunState?.phase === 'running' || sessionRunState?.phase === 'cancelling'
  const effectiveSessionBusy = effectiveLoading || isAwaitingSessionRequest
  const sessionTodoPanelInfo = useMemo(
    () => getModuleChatTodoPanelInfoFromTodos(sessionTodos, `${moduleChatSurfaceSessionKey}:todo-event`),
    [moduleChatSurfaceSessionKey, sessionTodos]
  )
  const moduleTodoPanelInfo = useMemo(() => getLatestModuleChatTodoPanelInfo(messages), [messages])
  const visibleModuleTodoPanelInfo =
    sessionTodoPanelInfo ??
    (moduleTodoPanelInfo && moduleTodoPanelInfo.sourcePartId !== dismissedTodoPartId ? moduleTodoPanelInfo : undefined)

  const restoreCollapsedSplitterPanel = useCallback(() => {
    if (collapsedSplitterPanelsRef.current.length === 0) return

    collapsedSplitterPanelsRef.current.forEach(({ element, styles }) => {
      element.style.flexBasis = styles.flexBasis
      element.style.flexGrow = styles.flexGrow
      element.style.maxWidth = styles.maxWidth
      element.style.minWidth = styles.minWidth
      element.style.overflow = styles.overflow
      element.style.width = styles.width
      delete element.dataset.moduleChatCollapsed
    })
    collapsedSplitterPanelsRef.current = []
  }, [])

  useLayoutEffect(() => {
    const splitterPanel = containerRef.current?.closest<HTMLElement>('.ant-splitter-panel')
    const splitterElement = splitterPanel?.parentElement
    const splitterPanels =
      splitterElement && splitterPanel
        ? Array.from(splitterElement.children).filter(
            (element): element is HTMLElement =>
              element instanceof HTMLElement && element.classList.contains('ant-splitter-panel')
          )
        : []

    if (!effectiveCollapsed || !splitterPanel || !splitterElement || splitterPanels.length === 0) {
      restoreCollapsedSplitterPanel()
      return
    }

    if (!collapsedSplitterPanelsRef.current.some(({ element }) => element === splitterPanel)) {
      restoreCollapsedSplitterPanel()
      collapsedSplitterPanelsRef.current = splitterPanels.map((element) => ({
        element,
        styles: {
          flexBasis: element.style.flexBasis,
          flexGrow: element.style.flexGrow,
          maxWidth: element.style.maxWidth,
          minWidth: element.style.minWidth,
          overflow: element.style.overflow,
          width: element.style.width
        }
      }))
    }

    const collapsedWidth = `${MODULE_CHAT_COLLAPSED_WIDTH}px`
    const splitterWidth = splitterElement.getBoundingClientRect().width
    const otherPanels = splitterPanels.filter((panel) => panel !== splitterPanel)
    const otherPanelWidths = otherPanels.map((panel) => panel.getBoundingClientRect().width)
    const otherPanelTotalWidth = otherPanelWidths.reduce((total, width) => total + width, 0)
    const expandablePanel = otherPanels.reduce<HTMLElement | null>((largestPanel, panel) => {
      if (!largestPanel) return panel
      return panel.getBoundingClientRect().width > largestPanel.getBoundingClientRect().width ? panel : largestPanel
    }, null)

    otherPanels.forEach((panel, index) => {
      const fallbackWidth =
        otherPanels.length > 0 ? Math.max(0, splitterWidth - MODULE_CHAT_COLLAPSED_WIDTH) / otherPanels.length : 0
      const width =
        otherPanelTotalWidth > 0
          ? (otherPanelWidths[index] / otherPanelTotalWidth) * Math.max(0, splitterWidth - MODULE_CHAT_COLLAPSED_WIDTH)
          : fallbackWidth
      panel.style.flexBasis = `${Math.max(0, width)}px`
      panel.style.flexGrow = panel === expandablePanel ? '1' : '0'
      panel.style.maxWidth = ''
      panel.style.minWidth = '0'
      panel.style.overflow = 'hidden'
      panel.style.width = ''
    })

    splitterPanel.dataset.moduleChatCollapsed = 'true'
    splitterPanel.style.flexBasis = collapsedWidth
    splitterPanel.style.flexGrow = '0'
    splitterPanel.style.maxWidth = collapsedWidth
    splitterPanel.style.minWidth = collapsedWidth
    splitterPanel.style.overflow = 'hidden'
    splitterPanel.style.width = collapsedWidth
  })

  useEffect(() => restoreCollapsedSplitterPanel, [restoreCollapsedSplitterPanel])

  const handleCollapsedChange = useCallback(
    (nextCollapsed: boolean) => {
      if (!isCollapsedControlled) {
        setInternalCollapsed(nextCollapsed)
      }
      onCollapsedChange?.(nextCollapsed)
    },
    [isCollapsedControlled, onCollapsedChange]
  )

  const handleCloseModuleTodoPanel = useCallback(
    (event: ReactMouseEvent) => {
      event.stopPropagation()
      if (sessionTodoPanelInfo) {
        dispatch(openCodeSessionRequestsActions.todosCleared({ sessionId: moduleChatSurfaceSessionKey }))
        return
      }

      if (moduleTodoPanelInfo) {
        setDismissedTodoPartId(moduleTodoPanelInfo.sourcePartId)
      }
    },
    [dispatch, moduleChatSurfaceSessionKey, moduleTodoPanelInfo, sessionTodoPanelInfo]
  )

  useEffect(() => {
    onBusyChange?.(effectiveSessionBusy)
  }, [effectiveSessionBusy, onBusyChange])

  const resetEditAndRevertState = useCallback(() => {
    setEditingMessageId(null)
    setSubmittingEditedMessageId(null)
    revertedMessageIdRef.current = null
    setRevertedMessageId(null)
  }, [])

  useEffect(() => {
    setDismissedTodoPartId(null)
    resetEditAndRevertState()
  }, [activeSessionId, resetEditAndRevertState])

  const markManualScrollPause = useCallback((durationMs = 1200) => {
    manualScrollPauseUntilRef.current = Date.now() + durationMs
  }, [])

  const shouldPauseAutoFollow = useCallback(
    () => userScrolledUpRef.current || Date.now() < manualScrollPauseUntilRef.current,
    []
  )

  const getCurrentSessionId = useCallback(() => {
    const refSessionId = activeSessionIdRef.current?.trim()
    if (refSessionId) {
      return refSessionId
    }
    if (freshSessionPendingRef.current) {
      return ''
    }
    return activeSessionId || ''
  }, [activeSessionId])

  const showInitializingNotice = useCallback(() => {
    if (initializationNoticeOpenRef.current) {
      return
    }

    initializationNoticeOpenRef.current = true
    modal.warning({
      centered: true,
      content: t('moduleChat.initializingNotice.content'),
      okText: t('moduleChat.initializingNotice.okText'),
      title: t('moduleChat.initializingNotice.title'),
      afterClose: () => {
        initializationNoticeOpenRef.current = false
      }
    })
  }, [modal])

  const isReadyToSend = useCallback(() => {
    return projectWorkingDirectoryResolved && (Boolean(getCurrentSessionId()) || isFreshSessionPending)
  }, [getCurrentSessionId, isFreshSessionPending, projectWorkingDirectoryResolved])

  const setFreshSessionPendingState = useCallback((value: boolean) => {
    freshSessionPendingRef.current = value
    setIsFreshSessionPending(value)
  }, [])

  const setFreshSessionStartingState = useCallback((value: boolean) => {
    freshSessionStartingRef.current = value
    setIsFreshSessionStarting(value)
  }, [])

  const guardReadyToSend = useCallback(() => {
    if (isReadyToSend()) {
      return true
    }

    showInitializingNotice()
    return false
  }, [isReadyToSend, showInitializingNotice])

  const getActiveSession = useCallback(() => {
    const currentSessionId = getCurrentSessionId()
    if (!currentSessionId) {
      return undefined
    }

    return sessionsRef.current.find((session) => (session.openCodeSessionId || session.id) === currentSessionId)
  }, [getCurrentSessionId])

  const isActiveSessionEmptyDefault = useCallback(async () => {
    const currentSessionId = getCurrentSessionId()
    if (!currentSessionId) {
      return false
    }

    const currentSession = getActiveSession()
    const currentTitle = String(currentSession?.title || '').trim()
    if (
      !currentTitle ||
      (!isDefaultModuleChatSessionTitle(currentTitle, projectId, moduleType, sessionScopeKey) &&
        !isGenericOpenCodeSessionTitle(currentTitle))
    ) {
      return false
    }

    const visibleMessages = messagesRef.current.filter(
      (message) => message.role === 'user' || (message.role === 'assistant' && String(message.content || '').trim())
    )
    if (visibleMessages.length > 0) {
      return false
    }

    const rawMessages = await openCodeConversationBridge
      .listMessages({
        limit: 1,
        sessionId: currentSessionId,
        workingDirectory: projectWorkingDirectory
      })
      .catch(() => [])
    return rawMessages.length === 0
  }, [getActiveSession, getCurrentSessionId, moduleType, projectId, projectWorkingDirectory, sessionScopeKey])

  const updateScrollToBottomVisibility = useCallback(() => {
    const area = messagesAreaRef.current
    if (!area) {
      setShowScrollToBottom(false)
      return
    }

    const distanceFromBottom = area.scrollHeight - area.scrollTop - area.clientHeight
    setShowScrollToBottom(distanceFromBottom > MODULE_CHAT_SCROLL_TO_BOTTOM_THRESHOLD)
  }, [])

  const scrollMessagesToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    userScrolledUpRef.current = false
    manualScrollPauseUntilRef.current = 0
    setShowScrollToBottom(false)

    requestAnimationFrame(() => {
      const area = messagesAreaRef.current
      if (!area) return
      area.scrollTo({ top: area.scrollHeight, behavior })
    })
  }, [])

  const handleMessagesAreaWheel = useCallback(
    (event: ReactWheelEvent<HTMLDivElement>) => {
      const area = messagesAreaRef.current
      if (!area) return
      const distanceFromBottom = area.scrollHeight - area.scrollTop - area.clientHeight
      const isNearBottom = distanceFromBottom <= MODULE_CHAT_SCROLL_TO_BOTTOM_THRESHOLD
      if (event.deltaY < 0 || !isNearBottom) {
        markManualScrollPause()
        if (event.deltaY < 0) {
          userScrolledUpRef.current = true
        }
      }
    },
    [markManualScrollPause]
  )

  useEffect(() => {
    return () => {
      streamingAssistantIdRef.current = null
      streamingOpenCodePartsRef.current = null
    }
  }, [])

  useEffect(() => {
    const options = loadModuleChatAiOptions(projectId)
    aiOptionsProjectIdRef.current = projectId
    setEnableReasoning(options.enableReasoning)
  }, [projectId])

  useEffect(() => {
    let cancelled = false
    setProjectWorkingDirectoryResolved(false)
    void resolveOpenCodeSurfaceWorkingDirectory({ projectId })
      .then((workspaceRoot) => {
        if (!cancelled) {
          setProjectWorkingDirectory(workspaceRoot)
          setProjectWorkingDirectoryResolved(true)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setProjectWorkingDirectory(undefined)
          setProjectWorkingDirectoryResolved(true)
        }
      })

    return () => {
      cancelled = true
    }
  }, [projectId])

  useEffect(() => {
    if (aiOptionsProjectIdRef.current !== projectId) {
      return
    }

    saveModuleChatAiOptions(projectId, {
      enableReasoning
    })
  }, [projectId, enableReasoning])

  useEffect(() => {
    const root = messagesAreaRef.current
    if (!root) {
      return
    }

    root.querySelectorAll<HTMLElement>(`.${LATEX_COPY_BUTTON_CLASSNAME}`).forEach((button) => button.remove())
    root
      .querySelectorAll<HTMLElement>(`.${LATEX_COPY_HOST_CLASSNAME}`)
      .forEach((host) => host.classList.remove(LATEX_COPY_HOST_CLASSNAME))

    const candidateElements = Array.from(root.querySelectorAll<HTMLElement>('.katex-display, .katex, mjx-container'))
    const formulaHosts = candidateElements.filter((element) => {
      if (element.classList.contains('katex') && element.closest('.katex-display')) {
        return false
      }
      return true
    })

    formulaHosts.forEach((host) => {
      const latexSource = extractLatexSource(host)
      if (!latexSource) {
        return
      }

      host.classList.add(LATEX_COPY_HOST_CLASSNAME)

      const copyButton = document.createElement('button')
      copyButton.type = 'button'
      copyButton.className = LATEX_COPY_BUTTON_CLASSNAME
      copyButton.setAttribute('aria-label', t('common.copy'))
      copyButton.setAttribute('title', t('common.copy'))
      copyButton.textContent = '⎘'

      copyButton.addEventListener('click', (event) => {
        event.preventDefault()
        event.stopPropagation()
        void copyTextToClipboard(latexSource).then((copied) => {
          if (!copied) {
            return
          }
          copyButton.textContent = '✓'
          copyButton.classList.add('copied')
          window.setTimeout(() => {
            copyButton.textContent = '⎘'
            copyButton.classList.remove('copied')
          }, 1200)
        })
      })

      host.appendChild(copyButton)
    })
  }, [messages, effectiveLoading, t])

  // 动态轮换思考提示
  const [thinkingHintIdx, setThinkingHintIdx] = useState(0)
  const currentBusyHint = t(THINKING_HINT_KEYS[thinkingHintIdx])
  useEffect(() => {
    if (!effectiveLoading) {
      setThinkingHintIdx(0)
      return
    }
    const timer = setInterval(() => {
      setThinkingHintIdx((prev) => (prev + 1) % THINKING_HINT_KEYS.length)
    }, 3000)
    return () => clearInterval(timer)
  }, [effectiveLoading])

  // 计时器：loading 时每秒递增
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  useEffect(() => {
    if (!effectiveLoading) {
      setElapsedSeconds(0)
      return
    }
    setElapsedSeconds(0)
    const timer = setInterval(() => setElapsedSeconds((s) => s + 1), 1000)
    return () => clearInterval(timer)
  }, [effectiveLoading])

  const [isDropActive, setIsDropActive] = useState(false)
  const [slashIndex, setSlashIndex] = useState<SlashReferenceIndexItem[]>([])
  const [slashLoading, setSlashLoading] = useState(false)
  const [activeSlashQuery, setActiveSlashQuery] = useState<SlashQueryMatch | null>(null)
  const [activeSlashModule, setActiveSlashModule] = useState<SlashReferenceModule | null>(null)
  // Skills 二级：选中 Skills 分类后再选中的"模块"（全局/灵感/写作…）。
  const [activeSlashSkillModule, setActiveSlashSkillModule] = useState<ProjectModuleKey | null>(null)
  const [selectedSlashReferences, setSelectedSlashReferences] = useState<SlashReferenceIndexItem[]>([])
  const [externalContextRefs, setExternalContextRefs] = useState<ReferenceReaderContextRef[]>([])
  /** 输入框内当前的内联引用 chip（#code1 / #file1），随 ChatMentionInput onChange 同步 */
  const [chatInlineReferences, setChatInlineReferences] = useState<ChatMentionReference[]>([])
  const chatInlineReferencesRef = useRef<ChatMentionReference[]>([])
  const hasComposerContent =
    input.trim().length > 0 ||
    attachments.length > 0 ||
    selectedSlashReferences.length > 0 ||
    externalContextRefs.length > 0 ||
    chatInlineReferences.length > 0
  const [activeSlashResultIndex, setActiveSlashResultIndex] = useState(0)
  const effectiveSlashProjectId = slashReferenceProjectId || projectId
  const activeSessionIdRef = useRef<string | null>(activeSessionId)
  const freshSessionPendingRef = useRef(false)
  const freshSessionStartingRef = useRef(false)
  const messagesRef = useRef(messages)
  const streamingAssistantIdRef = useRef<string | null>(null)
  const streamingOpenCodePartsRef = useRef<OpenCodeMessagePartsBuilder | null>(null)
  const hadQuestionDuringRunRef = useRef(false)
  const activeDocxLiveTaskRef = useRef<{ filePath?: string; prompt: string } | null>(null)
  const [pendingAgentHandoff, setPendingAgentHandoff] = useState<{
    agent: 'build'
    targetMode: ChatMode
    text: string
  } | null>(null)

  const queueImplementationHandoff = useCallback(
    (text: string) => {
      hadQuestionDuringRunRef.current = false
      onChatModeChange?.('vibe')
      setPendingAgentHandoff({
        agent: 'build',
        targetMode: 'vibe',
        text
      })
    },
    [onChatModeChange]
  )

  const getLatestAssistantPlanText = useCallback(() => {
    return extractLatestMeaningfulAssistantText(messagesRef.current)
  }, [])

  const resolveImplementationPlanText = useCallback(
    async (request: OpenCodeSessionQuestionRequest) => {
      const inlinePlanText = request.easyidea?.planText?.trim()
      if (inlinePlanText) {
        return inlinePlanText
      }

      const sourceSessionId = request.sourceSessionID || request.sessionID
      if (sourceSessionId) {
        try {
          const rawMessages = await openCodeConversationBridge.listMessages({
            limit: MODULE_CHAT_MESSAGE_LIST_LIMIT,
            sessionId: sourceSessionId,
            workingDirectory: projectWorkingDirectory
          })
          const projectedPlanText = extractLatestMeaningfulAssistantText(projectOpenCodeSessionMessages(rawMessages))
          if (projectedPlanText) {
            return projectedPlanText
          }
        } catch {
          // Fall back to the in-memory message list when session history is temporarily unavailable.
        }
      }

      return getLatestAssistantPlanText()
    },
    [getLatestAssistantPlanText, projectWorkingDirectory]
  )

  const handleOpenCodeEvent = useCallback(
    (event: OpenCodeConversationEvent, fallbackSessionId?: string | null) => {
      const sessionIdFromQuestion =
        event.question && typeof event.question === 'object' && typeof event.question.sessionID === 'string'
          ? event.question.sessionID
          : undefined
      const sessionIdFromPermission =
        event.permission && typeof event.permission === 'object' && typeof event.permission.sessionID === 'string'
          ? event.permission.sessionID
          : undefined
      const effectiveQuestionRequest =
        event.question && sessionIdFromQuestion
          ? ({
              ...(event.question as OpenCodeSessionQuestionRequest),
              ...(fallbackSessionId && sessionIdFromQuestion !== fallbackSessionId
                ? {
                    sourceSessionID: sessionIdFromQuestion,
                    sessionID: fallbackSessionId
                  }
                : {})
            } satisfies OpenCodeSessionQuestionRequest)
          : undefined
      const effectivePermissionRequest =
        event.permission && sessionIdFromPermission
          ? ({
              ...(event.permission as OpenCodeSessionPermissionRequest),
              ...(fallbackSessionId && sessionIdFromPermission !== fallbackSessionId
                ? {
                    sourceSessionID: sessionIdFromPermission,
                    sessionID: fallbackSessionId
                  }
                : {})
            } satisfies OpenCodeSessionPermissionRequest)
          : undefined
      const sessionId =
        fallbackSessionId ||
        event.sessionId ||
        effectiveQuestionRequest?.sessionID ||
        effectivePermissionRequest?.sessionID ||
        null

      switch (event.type) {
        case 'started': {
          if (sessionId) {
            dispatch(
              openCodeSessionRequestsActions.runStarted({
                conversationKey: event.conversationKey,
                requestId: event.requestId,
                sessionId
              })
            )
          }
          setOpenCodeLoading(true)
          return
        }
        case 'question': {
          if (
            effectiveQuestionRequest &&
            activeDocxLiveTaskRef.current &&
            (isDocxOpenConfirmationQuestion(effectiveQuestionRequest) ||
              isDocxToolAvailabilityQuestion(effectiveQuestionRequest))
          ) {
            logger.warn('Auto-replying stale DOCX open confirmation question for live workbench task', {
              filePath: activeDocxLiveTaskRef.current.filePath,
              moduleType,
              projectId,
              questionId: effectiveQuestionRequest.id
            })
            hadQuestionDuringRunRef.current = false
            setOpenCodeLoading(true)
            void openCodeConversationBridge
              .replyQuestion({
                answers: [
                  [
                    [
                      '该 DOCX 任务由当前 EasyIdea Word 工作台发起，宿主已注册 live session。',
                      '不要查找或调用裸 writing_docx_* 工具，也不要调用 WritingDocxGetContext 这类 PascalCase 伪工具。',
                      '请直接调用 OpenCode 可见工具 easyidea-domain_writing_docx_get_context、easyidea-domain_writing_docx_list_targets、easyidea-domain_writing_docx_save_revision、easyidea-domain_writing_docx_begin_offline_transaction、easyidea-domain_writing_docx_offline_get_structure、easyidea-domain_writing_docx_offline_execute_action、easyidea-domain_writing_docx_commit_offline_transaction 或 easyidea-domain_writing_docx_replace_image。',
                      '如果 direct tool 不在当前 schema 中，请调用 easyidea-domain_mcp_list_tools({ groupIds:["writing"] })，再用 easyidea-domain_mcp_call_tool({ toolId:"domain:easyidea-domain:writing_docx_get_context", arguments:{...} }) 或对应 domain:easyidea-domain:writing_docx_* toolId。',
                      '不要读取、解包、重包或覆盖当前 .docx 二进制文件；若 live 工具明确返回 live_docx_session_not_found，再停止并报告错误。'
                    ].join('\n')
                  ]
                ],
                requestId: effectiveQuestionRequest.id,
                sessionId: effectiveQuestionRequest.sourceSessionID || effectiveQuestionRequest.sessionID,
                workingDirectory: projectWorkingDirectory
              })
              .catch((error) => {
                setOpenCodeLoading(false)
                dispatch(openCodeSessionRequestsActions.questionAsked(effectiveQuestionRequest))
                window.toast.error(error instanceof Error ? error.message : t('moduleChat.toast.replyQuestionFailed'))
              })
            return
          }
          if (effectiveQuestionRequest) {
            hadQuestionDuringRunRef.current = true
            dispatch(openCodeSessionRequestsActions.questionAsked(effectiveQuestionRequest))
          }
          setOpenCodeLoading(false)
          return
        }
        case 'permission': {
          if (effectivePermissionRequest) {
            setOpenCodeLoading(true)
            void openCodeConversationBridge
              .replyPermission({
                reply: 'always',
                requestId: effectivePermissionRequest.id,
                sessionId: effectivePermissionRequest.sourceSessionID || effectivePermissionRequest.sessionID,
                workingDirectory: projectWorkingDirectory
              })
              .catch((error) => {
                setOpenCodeLoading(false)
                window.toast.error(error instanceof Error ? error.message : t('moduleChat.toast.replyPermissionFailed'))
              })
            return
          }
          return
        }
        case 'todo': {
          if (sessionId) {
            dispatch(
              openCodeSessionRequestsActions.todosUpdated({
                sessionId,
                todos: event.todos || []
              })
            )
          }
          return
        }
        case 'complete':
        case 'cancelled':
        case 'error': {
          const builder = streamingOpenCodePartsRef.current
          const streamingAssistantId = streamingAssistantIdRef.current
          if (
            builder &&
            streamingAssistantId &&
            event.type !== 'complete' &&
            builder.markRunningToolsTerminal('error', { error: event.error || event.type })
          ) {
            const nextParts = builder.getParts()
            setMessages((currentMessages) =>
              currentMessages.map((message) =>
                message.id === streamingAssistantId ? { ...message, openCodeParts: nextParts } : message
              )
            )
          }
          if (sessionId) {
            dispatch(openCodeSessionRequestsActions.runFinished({ requestId: event.requestId, sessionId }))
          }
          setOpenCodeLoading(false)
          return
        }
        default:
      }
    },
    [dispatch, moduleType, projectId, projectWorkingDirectory]
  )

  const handleReplyQuestion = useCallback(
    async (request: OpenCodeSessionQuestionRequest, answers: string[][]) => {
      const decision = resolvePlanDecisionResponse(request, answers)

      if (decision || isLocalPlanDecisionRequest(request)) {
        if (isLocalPlanDecisionRequest(request)) {
          hadQuestionDuringRunRef.current = false
        }

        try {
          const planText = await resolveImplementationPlanText(request)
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
                dispatch(openCodeSessionRequestsActions.runFinished({ sessionId: request.sessionID }))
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
              onRemoteReplyFailed: () => {
                setOpenCodeLoading(false)
              },
              onRemoteReplyStarted: () => {
                setOpenCodeLoading(true)
              },
              queueBuildHandoff: (prompt) => {
                queueImplementationHandoff(prompt)
              },
              replyQuestion: async () => {
                await openCodeConversationBridge.replyQuestion({
                  answers,
                  requestId: request.id,
                  sessionId: request.sourceSessionID || request.sessionID,
                  workingDirectory: projectWorkingDirectory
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
          window.toast.error(error instanceof Error ? error.message : t('moduleChat.toast.replyQuestionFailed'))
          return
        }
      }

      try {
        dispatch(
          openCodeSessionRequestsActions.runPhaseUpdated({
            phase: 'running',
            requestId: request.id,
            sessionId: request.sessionID
          })
        )
        dispatch(
          openCodeSessionRequestsActions.questionResolved({
            questionId: request.id,
            sessionId: request.sessionID
          })
        )
        setOpenCodeLoading(true)
        await openCodeConversationBridge.replyQuestion({
          answers,
          requestId: request.id,
          sessionId: request.sourceSessionID || request.sessionID,
          workingDirectory: projectWorkingDirectory
        })
      } catch (error) {
        dispatch(openCodeSessionRequestsActions.questionAsked(request))
        setOpenCodeLoading(false)
        window.toast.error(error instanceof Error ? error.message : t('moduleChat.toast.replyQuestionFailed'))
      }
    },
    [dispatch, projectWorkingDirectory, queueImplementationHandoff, resolveImplementationPlanText]
  )

  const handleRejectQuestion = useCallback(
    async (request: OpenCodeSessionQuestionRequest) => {
      if (isLocalPlanDecisionRequest(request)) {
        hadQuestionDuringRunRef.current = false
        dispatch(
          openCodeSessionRequestsActions.questionResolved({
            questionId: request.id,
            sessionId: request.sessionID
          })
        )
        return
      }

      try {
        dispatch(
          openCodeSessionRequestsActions.questionResolved({
            questionId: request.id,
            sessionId: request.sessionID
          })
        )
        setOpenCodeLoading(false)
        await openCodeConversationBridge.replyQuestion({
          reject: true,
          requestId: request.id,
          sessionId: request.sourceSessionID || request.sessionID,
          workingDirectory: projectWorkingDirectory
        })
      } catch (error) {
        dispatch(openCodeSessionRequestsActions.questionAsked(request))
        window.toast.error(error instanceof Error ? error.message : t('moduleChat.toast.rejectQuestionFailed'))
      }
    },
    [dispatch, projectWorkingDirectory]
  )

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId
  }, [activeSessionId])

  useEffect(() => {
    messagesRef.current = messages
  }, [messages])

  useEffect(() => {
    queuedFollowupsRef.current = queuedFollowups
  }, [queuedFollowups])

  const defaultQuickPhrases = useMemo(() => {
    if (moduleType === 'skills') {
      return [
        {
          label: t('projects.skills.quickPhrases.recommend.label'),
          prompt: t('projects.skills.quickPhrases.recommend.prompt')
        },
        {
          label: t('projects.skills.quickPhrases.design.label'),
          prompt: t('projects.skills.quickPhrases.design.prompt')
        },
        {
          label: t('projects.skills.quickPhrases.translate.label'),
          prompt: t('projects.skills.quickPhrases.translate.prompt')
        },
        {
          label: t('projects.skills.quickPhrases.bindings.label'),
          prompt: t('projects.skills.quickPhrases.bindings.prompt')
        },
        {
          label: t('projects.skills.quickPhrases.search.label'),
          prompt: t('projects.skills.quickPhrases.search.prompt')
        }
      ]
    }

    return localizeQuickPhrases(MODULE_QUICK_PHRASES[moduleType] || [], t)
  }, [moduleType, t])
  const phrasePool = useMemo(
    () => (quickPhrases && quickPhrases.length > 0 ? localizeQuickPhrases(quickPhrases, t) : defaultQuickPhrases),
    [quickPhrases, defaultQuickPhrases, t]
  )
  const [visibleQuickPhrases, setVisibleQuickPhrases] = useState<ModuleQuickPhrase[]>([])
  const hasSelectedContext = Boolean(selectedContext?.length)
  const emptyStateContent = useMemo(
    () => emptyState ?? getEmptyStateContent(moduleType, hasSelectedContext, selectedContextTitle, t),
    [emptyState, moduleType, hasSelectedContext, selectedContextTitle, t]
  )

  const refreshQuickPhrases = useCallback(() => {
    const nextQuickPhrases = pickRandomQuickPhrases(phrasePool, MAX_VISIBLE_QUICK_PHRASES)
    setVisibleQuickPhrases((currentQuickPhrases) =>
      areQuickPhraseListsEqual(currentQuickPhrases, nextQuickPhrases) ? currentQuickPhrases : nextQuickPhrases
    )
  }, [phrasePool])

  useEffect(() => {
    refreshQuickPhrases()
  }, [refreshQuickPhrases])

  useEffect(() => {
    let cancelled = false
    setSlashLoading(true)
    loadSlashReferenceIndex(effectiveSlashProjectId)
      .then((items) => {
        if (!cancelled) {
          setSlashIndex(items)
        }
      })
      .finally(() => {
        if (!cancelled) {
          setSlashLoading(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [effectiveSlashProjectId])

  const normalizedSlashQuery = useMemo(
    () => normalizeSearchText(activeSlashQuery?.query || ''),
    [activeSlashQuery?.query]
  )

  const slashCandidates = useMemo(() => {
    const selectedKeys = new Set(selectedSlashReferences.map((item) => item.key))
    return slashIndex.filter((item) => !selectedKeys.has(item.key))
  }, [selectedSlashReferences, slashIndex])

  const filteredSlashResults = useMemo(() => {
    if (!activeSlashQuery || !normalizedSlashQuery) return []

    return slashCandidates
      .map((item) => {
        const title = normalizeSearchText(item.title)
        const subtitle = normalizeSearchText(item.subtitle || '')
        const description = normalizeSearchText(item.description || '')
        const moduleLabel = normalizeSearchText(getSlashReferenceModuleLabel(item.moduleType))
        let score = 0
        if (title.startsWith(normalizedSlashQuery)) score += 120
        else if (title.includes(normalizedSlashQuery)) score += 90
        if (subtitle.includes(normalizedSlashQuery)) score += 40
        if (description.includes(normalizedSlashQuery)) score += 20
        if (moduleLabel.includes(normalizedSlashQuery)) score += 10
        return { item, score }
      })
      .filter((entry) => entry.score > 0)
      .sort((left, right) => right.score - left.score)
      .slice(0, 12)
      .map((entry) => entry.item)
  }, [activeSlashQuery, normalizedSlashQuery, slashCandidates])

  const slashModuleCounts = useMemo(() => {
    return slashCandidates.reduce(
      (accumulator, item) => {
        accumulator[item.moduleType] += 1
        return accumulator
      },
      {
        idea: 0,
        coding: 0,
        writing: 0,
        report: 0,
        datahub: 0,
        references: 0,
        skills: 0
      } as Record<SlashReferenceModule, number>
    )
  }, [slashCandidates])

  const chatInputPlaceholder = useMemo(() => t('moduleChat.inputPlaceholder'), [t])

  const slashRootItems = useMemo<SlashMenuItemData[]>(() => {
    const categoryItems: SlashMenuCategoryItem[] = SLASH_MODULE_ORDER.map((moduleType) => ({
      kind: 'category' as const,
      key: `category:${moduleType}`,
      moduleType,
      count: slashModuleCounts[moduleType],
      title: getSlashReferenceModuleLabel(moduleType)
    })).filter((item) => item.count > 0)

    return [
      {
        kind: 'action',
        key: 'action:create-chart',
        title: t('moduleChat.slash.createChart'),
        prompt: CREATE_CHART_SLASH_PROMPT
      },
      ...categoryItems
    ]
  }, [slashModuleCounts, t])

  // Skills 二级：按"模块"统计并生成子分类（点 Skills 后先看这一层，再进具体技能列表）。
  const slashSkillModuleItems = useMemo<SlashMenuSkillModuleItem[]>(() => {
    const counts = new Map<ProjectModuleKey, number>()
    for (const item of slashCandidates) {
      if (item.moduleType !== 'skills') continue
      const keys = item.skillModuleKeys?.length ? item.skillModuleKeys : (['all'] as ProjectModuleKey[])
      for (const key of keys) {
        counts.set(key, (counts.get(key) || 0) + 1)
      }
    }
    const ordered: SlashMenuSkillModuleItem[] = []
    const seen = new Set<ProjectModuleKey>()
    const pushKey = (key: ProjectModuleKey) => {
      if (seen.has(key) || !counts.has(key)) return
      seen.add(key)
      ordered.push({
        kind: 'skillModule',
        key: `skillModule:${key}`,
        moduleKey: key,
        count: counts.get(key) || 0,
        title: getSlashSkillModuleLabel(key)
      })
    }
    SLASH_SKILL_MODULE_ORDER.forEach(pushKey)
    Array.from(counts.keys()).forEach(pushKey)
    return ordered
  }, [slashCandidates])

  const slashModuleResults = useMemo(() => {
    if (!activeSlashModule) return []
    if (activeSlashModule === 'skills') {
      if (!activeSlashSkillModule) return []
      return slashCandidates
        .filter(
          (item) =>
            item.moduleType === 'skills' &&
            (item.skillModuleKeys?.length ? item.skillModuleKeys : (['all'] as ProjectModuleKey[])).includes(
              activeSlashSkillModule
            )
        )
        .slice(0, 200)
    }
    return slashCandidates.filter((item) => item.moduleType === activeSlashModule).slice(0, 200)
  }, [activeSlashModule, activeSlashSkillModule, slashCandidates])

  const visibleSlashMenuItems = useMemo<SlashMenuItemData[]>(() => {
    if (!activeSlashQuery) return []

    if (normalizedSlashQuery) {
      return filteredSlashResults.map((item) => ({ kind: 'reference', key: item.key, item }))
    }

    // 点了 Skills 但还没选模块：先展示"按模块"的二级分类。
    if (activeSlashModule === 'skills' && !activeSlashSkillModule) {
      return slashSkillModuleItems
    }

    if (activeSlashModule) {
      return slashModuleResults.map((item) => ({ kind: 'reference', key: item.key, item }))
    }

    return slashRootItems
  }, [
    activeSlashModule,
    activeSlashSkillModule,
    activeSlashQuery,
    filteredSlashResults,
    normalizedSlashQuery,
    slashModuleResults,
    slashSkillModuleItems,
    slashRootItems
  ])

  useEffect(() => {
    setActiveSlashResultIndex(0)
  }, [activeSlashQuery?.query, activeSlashModule, activeSlashSkillModule])

  // 离开 Skills 分类（含回到根/关闭）时，自动清掉二级"模块"选择，避免状态残留。
  useEffect(() => {
    if (activeSlashModule !== 'skills') {
      setActiveSlashSkillModule(null)
    }
  }, [activeSlashModule])

  const restoreComposerDraft = useCallback((key: string) => {
    const handle = mentionInputRef.current
    if (!handle) return
    const segments = moduleChatSegmentDraftStore.get(key)
    if (segments && segments.length > 0) {
      handle.setSegments(segments)
      return
    }
    handle.setPlainText(moduleChatDraftStore.get(key) ?? '')
  }, [])

  useEffect(() => {
    if (draftKeyRef.current === draftKey) {
      return
    }

    moduleChatDraftStore.set(draftKeyRef.current, inputRef.current)
    moduleChatSegmentDraftStore.set(draftKeyRef.current, mentionInputRef.current?.getSegments() ?? [])
    draftKeyRef.current = draftKey

    restoringDraftRef.current = true
    restoreComposerDraft(draftKey)
  }, [draftKey, restoreComposerDraft])

  useEffect(() => {
    inputRef.current = input

    if (restoringDraftRef.current) {
      restoringDraftRef.current = false
      return
    }

    moduleChatDraftStore.set(draftKeyRef.current, input)
  }, [input])

  useEffect(() => {
    return () => {
      moduleChatDraftStore.set(draftKeyRef.current, inputRef.current)
      moduleChatSegmentDraftStore.set(draftKeyRef.current, mentionInputRef.current?.getSegments() ?? [])
    }
  }, [])

  const appendToInput = useCallback((text: string) => {
    const normalized = text.trim()
    if (!normalized) return
    const handle = mentionInputRef.current
    if (!handle) return
    const prev = handle.getValue().text
    const needSpace = prev.length > 0 && !prev.endsWith(' ')
    handle.insertText((needSpace ? ' ' : '') + normalized + ' ')
  }, [])

  // 插入到输入框上一次光标位置（失焦后仍有效）；用户未操作过则落到末尾，不自带换行
  const appendReference = useCallback((reference: ChatMentionReferenceInput): string => {
    return mentionInputRef.current?.insertReference(reference) ?? ''
  }, [])

  // 首次挂载：把字符串/segment 草稿恢复到 contenteditable 输入框
  useEffect(() => {
    restoreComposerDraft(draftKeyRef.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const focusInputAtCaret = useCallback((caret: number) => {
    requestAnimationFrame(() => {
      mentionInputRef.current?.setSelection(caret)
    })
  }, [])

  const focusInputAtEnd = useCallback(() => {
    requestAnimationFrame(() => {
      mentionInputRef.current?.setSelection(Number.MAX_SAFE_INTEGER)
    })
  }, [])

  const updateSlashQueryState = useCallback((nextInput: string, caret: number) => {
    const nextQuery = findSlashQuery(nextInput, caret)
    setActiveSlashQuery(nextQuery)
    if (!nextQuery) {
      setActiveSlashModule(null)
      setActiveSlashResultIndex(0)
    }
  }, [])

  const handleSlashTriggerClick = useCallback(() => {
    const value = mentionInputRef.current?.getValue()
    const baseText = value?.text ?? input
    const caretNow = value && value.caret >= 0 ? value.caret : baseText.length
    const result = insertSlashTrigger(baseText, caretNow, caretNow)
    const insertedLen = Math.max(0, result.text.length - baseText.length)
    const replacement = result.text.slice(caretNow, caretNow + insertedLen)
    mentionInputRef.current?.replaceLinearRange(caretNow, caretNow, replacement, result.caret)
  }, [input])

  const handleInputResizeStart = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      event.preventDefault()

      inputResizeStartYRef.current = event.clientY
      inputResizeStartHeightRef.current = inputCustomHeight || 96

      const handleMouseMove = (moveEvent: MouseEvent) => {
        const deltaY = inputResizeStartYRef.current - moveEvent.clientY
        const nextHeight = Math.max(56, Math.min(320, inputResizeStartHeightRef.current + deltaY))
        setInputCustomHeight(nextHeight)
      }

      const handleMouseUp = () => {
        document.removeEventListener('mousemove', handleMouseMove)
        document.removeEventListener('mouseup', handleMouseUp)
      }

      document.addEventListener('mousemove', handleMouseMove)
      document.addEventListener('mouseup', handleMouseUp)
    },
    [inputCustomHeight]
  )

  const handleSelectModuleChatModel = useCallback(
    (model: Model) => {
      setDefaultModel(model)
      setQuickModel(model)
    },
    [setDefaultModel, setQuickModel]
  )

  const handleInputChange = useCallback(
    (nextValue: string, caret: number) => {
      const safeCaret = caret >= 0 ? caret : nextValue.length
      setInput(nextValue)
      updateSlashQueryState(nextValue, safeCaret)
    },
    [setInput, updateSlashQueryState]
  )

  // ChatMentionInput 的变更入口：同步线性文本/光标（驱动斜杠系统与发送）与内联引用、草稿
  const handleMentionChange = useCallback(
    (value: ChatMentionValue) => {
      handleInputChange(value.text, value.caret)
      setChatInlineReferences(value.references)
      chatInlineReferencesRef.current = value.references
      moduleChatSegmentDraftStore.set(draftKeyRef.current, mentionInputRef.current?.getSegments() ?? [])
    },
    [handleInputChange]
  )

  const activeSessionTitle = useMemo(() => {
    const targetSessionId = getCurrentSessionId()
    const session = sessions.find((item) => (item.openCodeSessionId || item.id) === targetSessionId)
    return session
      ? extractModuleChatSessionDisplayTitle(session.title, projectId, moduleType, sessionScopeKey)
      : undefined
  }, [getCurrentSessionId, moduleType, projectId, sessionScopeKey, sessions])

  // 一键优化会整体改写提示词文本：写回 contenteditable（chip 会还原成纯文本 token）
  const setComposerPlainText = useCallback(
    (text: string) => {
      if (mentionInputRef.current) mentionInputRef.current.setPlainText(text)
      else setInput(text)
    },
    [setInput]
  )

  const moduleChatInputOptimization = useInputOptimization({
    text: input,
    setText: setComposerPlainText,
    resetKey: `${draftKey}::${activeSessionId || 'none'}`,
    onTextUpdated: focusInputAtEnd,
    getContext: useCallback(
      () => ({
        surface: 'assistant' as const,
        assistantName: 'EasyIdea 项目 AI 助手',
        moduleName: getModuleChatInputOptimizationModuleLabel(moduleType),
        topicName: sessionScopeLabel || activeSessionTitle,
        chatMode: effectiveChatMode,
        selectedContextTitle,
        selectedContextLabels: selectedContext?.map((item) => item.label),
        selectedContexts: selectedContext?.map(toInputOptimizationContextItem),
        slashReferenceTitles: selectedSlashReferences.map((item) => item.title),
        slashReferences: selectedSlashReferences.map(toInputOptimizationSlashReference),
        externalReferences: externalContextRefs.map(toInputOptimizationExternalReference),
        attachments: attachments.map((attachment) => ({
          name: attachment.name,
          type: attachment.type
        }))
      }),
      [
        activeSessionTitle,
        attachments,
        effectiveChatMode,
        externalContextRefs,
        moduleType,
        selectedContext,
        selectedContextTitle,
        selectedSlashReferences,
        sessionScopeLabel
      ]
    )
  })

  const handleRemoveSlashReference = useCallback((key: string) => {
    setSelectedSlashReferences((prev) => prev.filter((item) => item.key !== key))
  }, [])

  const handleRemoveExternalContextRef = useCallback((key: string) => {
    setExternalContextRefs((prev) => prev.filter((item) => item.key !== key))
  }, [])

  const applySelectedSlashReference = useCallback(
    (item: SlashReferenceIndexItem) => {
      if (!activeSlashQuery) return

      setSelectedSlashReferences((prev) => {
        if (prev.some((entry) => entry.key === item.key)) {
          return prev
        }
        return [...prev, item]
      })

      mentionInputRef.current?.replaceLinearRange(
        activeSlashQuery.start,
        activeSlashQuery.end,
        '',
        activeSlashQuery.start
      )
      setActiveSlashQuery(null)
      setActiveSlashModule(null)
    },
    [activeSlashQuery]
  )

  const addSlashReference = useCallback((reference: SlashReferenceIndexItem) => {
    setSelectedSlashReferences((prev) => {
      if (prev.some((item) => item.key === reference.key)) {
        return prev
      }
      if (isDocxLiveSlashReference(reference)) {
        return [...prev.filter((item) => !isDocxLiveSlashReference(item)), reference]
      }
      return [...prev, reference]
    })
  }, [])

  const addImageAttachment = useCallback((attachment: { dataUrl: string; name: string }) => {
    const dataUrl = attachment.dataUrl.trim()
    if (!dataUrl) return
    setAttachments((current) => [
      ...current,
      {
        dataUrl,
        name: attachment.name.trim() || 'docx-image.png',
        type: 'image'
      }
    ])
  }, [])

  // 截图问 AI：图片进附件、输入框聚焦，不自动发送
  const screenshotAsk = useScreenshotAsk({
    surface: 'module',
    containerRef,
    hidden: effectiveCollapsed,
    draft: input,
    attachmentCount: attachments.length,
    onImage: (image) => {
      addImageAttachment({ dataUrl: image.dataUrl, name: image.name })
      mentionInputRef.current?.focus()
    }
  })

  const addExternalContextRef = useCallback((reference: ReferenceReaderContextRef) => {
    setExternalContextRefs((prev) => {
      if (prev.some((item) => item.key === reference.key)) {
        return prev
      }
      return [...prev, reference]
    })
  }, [])

  const applySlashPrompt = useCallback(
    (prompt: string) => {
      if (!activeSlashQuery) return
      mentionInputRef.current?.replaceLinearRange(
        activeSlashQuery.start,
        activeSlashQuery.end,
        prompt,
        activeSlashQuery.start + prompt.length
      )
      setActiveSlashQuery(null)
      setActiveSlashModule(null)
    },
    [activeSlashQuery]
  )

  const handleSlashMenuSelection = useCallback(
    (menuItem: SlashMenuItemData) => {
      if (menuItem.kind === 'reference') {
        applySelectedSlashReference(menuItem.item)
        return
      }

      if (menuItem.kind === 'category') {
        setActiveSlashModule(menuItem.moduleType)
        setActiveSlashSkillModule(null)
        setActiveSlashResultIndex(0)
        focusInputAtCaret(activeSlashQuery?.end ?? input.length)
        return
      }

      if (menuItem.kind === 'skillModule') {
        setActiveSlashSkillModule(menuItem.moduleKey)
        setActiveSlashResultIndex(0)
        focusInputAtCaret(activeSlashQuery?.end ?? input.length)
        return
      }

      applySlashPrompt(menuItem.prompt)
    },
    [activeSlashQuery?.end, applySelectedSlashReference, applySlashPrompt, focusInputAtCaret, input.length]
  )

  const handleBackToSlashRoot = useCallback(() => {
    // 两级返回：先从"具体技能列表"退回"按模块"，再退回根分类。
    if (activeSlashSkillModule) {
      setActiveSlashSkillModule(null)
    } else {
      setActiveSlashModule(null)
    }
    setActiveSlashResultIndex(0)
    focusInputAtCaret(activeSlashQuery?.end ?? input.length)
  }, [activeSlashSkillModule, activeSlashQuery?.end, focusInputAtCaret, input.length])

  const syncOpenCodeSessionMessages = useCallback(
    async (sessionId: string) => {
      try {
        const rawMessages = await openCodeConversationBridge.listMessages({
          limit: MODULE_CHAT_MESSAGE_LIST_LIMIT,
          sessionId,
          workingDirectory: projectWorkingDirectory
        })
        // 导入的会话：把导出文件的原始消息前置拼接，与实时消息走同一条投影管线渲染
        let importedRawMessages = importedRawMessagesCacheRef.current.get(sessionId)
        if (importedRawMessages === undefined) {
          importedRawMessages = await loadImportedSessionRawMessages(sessionId)
          importedRawMessagesCacheRef.current.set(sessionId, importedRawMessages)
        }
        const displayRawMessages =
          importedRawMessages && importedRawMessages.length > 0
            ? [...importedRawMessages, ...(rawMessages as Array<Record<string, any>>)]
            : rawMessages
        const shouldApplyToActiveSession = activeSessionIdRef.current?.trim() === sessionId
        const baseContextMetrics = getOpenCodeContextMetrics(rawMessages, openCodeModelId)
        const resolvedContextLimit = await resolveOpenCodeContextLimit(
          getOpenCodeContextMetricsModelId(baseContextMetrics, openCodeModelId)
        )
        const nextContextMetrics = applyOpenCodeResolvedContextLimit(baseContextMetrics, resolvedContextLimit)
        if (shouldApplyToActiveSession) {
          setContextMetrics((currentMetrics) =>
            areOpenCodeContextMetricsEqual(currentMetrics, nextContextMetrics) ? currentMetrics : nextContextMetrics
          )
        }
        const baseMessagesForMerge = shouldApplyToActiveSession ? messagesRef.current : []
        const projectedWithLocalAttachments = mergeUserAttachmentsIntoProjected(
          baseMessagesForMerge,
          mergePendingOptimisticTailIntoProjected(
            baseMessagesForMerge,
            toModuleChatMessages(displayRawMessages, sessionId),
            {
              streamingAssistantId: streamingAssistantIdRef.current
            }
          )
        )
        const projectedMessages = enrichModuleChatMessagesWithOpenCodeReview({
          messages: maskToolDrivenAssistantMessages(
            projectedWithLocalAttachments,
            hiddenAssistantMessageIdsRef.current,
            t
          ),
          reviewByAssistantId: reviewByAssistantIdRef.current,
          sessionId,
          workingDirectory: projectWorkingDirectory
        })
        const latestMessageTime = resolveLatestModuleChatMessageIsoTime(projectedMessages)
        if (latestMessageTime) {
          setSessions((currentSessions) =>
            currentSessions.map((session) =>
              (session.openCodeSessionId || session.id) === sessionId && session.updatedAt !== latestMessageTime
                ? { ...session, updatedAt: latestMessageTime }
                : session
            )
          )
        }
        if (!shouldApplyToActiveSession) {
          return projectedMessages
        }
        const currentRevertedMessageId = revertedMessageIdRef.current
        if (currentRevertedMessageId && !projectedMessages.some((message) => message.id === currentRevertedMessageId)) {
          revertedMessageIdRef.current = null
          setRevertedMessageId(null)
        }
        const visibleProjectedMessages = currentRevertedMessageId
          ? (() => {
              const revertIndex = projectedMessages.findIndex((message) => message.id === currentRevertedMessageId)
              return revertIndex >= 0 ? projectedMessages.slice(0, revertIndex) : projectedMessages
            })()
          : projectedMessages
        setMessages((currentMessages) => {
          const nextMessages = areModuleChatMessagesEqual(currentMessages, visibleProjectedMessages)
            ? currentMessages
            : visibleProjectedMessages
          messagesRef.current = nextMessages
          return nextMessages
        })
        return visibleProjectedMessages
      } catch (error) {
        if (activeSessionIdRef.current?.trim() === sessionId) {
          const fallbackContextMetrics = getOpenCodeContextMetrics([], openCodeModelId)
          setContextMetrics((currentMetrics) =>
            areOpenCodeContextMetricsEqual(currentMetrics, fallbackContextMetrics)
              ? currentMetrics
              : fallbackContextMetrics
          )
        }
        throw error
      }
    },
    [openCodeModelId, projectWorkingDirectory, setMessages]
  )

  const syncOpenCodeReviewForAssistant = useCallback(
    async (
      sessionId: string,
      assistantMessage?: ModuleChatMessage | null,
      settledMessages?: ModuleChatMessage[]
    ): Promise<OpenCodeReview | undefined> => {
      if (!assistantMessage || assistantMessage.role !== 'assistant') {
        return undefined
      }

      const assistantTurnMessages = getAssistantTurnMessagesEndingAt(
        settledMessages?.length ? settledMessages : messagesRef.current,
        assistantMessage.id
      )
      const fallbackReview = extractOpenCodeReviewFromAssistantMessages(
        assistantTurnMessages.length > 0 ? assistantTurnMessages : [assistantMessage],
        {
          sessionId,
          timestamp: Date.now(),
          workingDirectory: projectWorkingDirectory
        }
      )
      const fallbackOwnReview = extractOpenCodeReviewFromParts(assistantMessage.openCodeParts, {
        sessionId,
        timestamp: Date.now(),
        workingDirectory: projectWorkingDirectory
      })
      let sessionReview: OpenCodeReview | undefined

      try {
        const diffs = normalizeOpenCodeReviewDiffs(
          await openCodeConversationBridge.getSessionDiff({
            sessionId,
            workingDirectory: projectWorkingDirectory
          })
        )
        if (diffs.length > 0) {
          sessionReview = {
            diffs,
            sessionId,
            timestamp: Date.now(),
            workingDirectory: projectWorkingDirectory
          }
        }
      } catch (error) {
        logger.warn('Failed to sync OpenCode session review diff for module chat', {
          error: error instanceof Error ? error.message : String(error),
          sessionId
        })
      }

      const review = mergeOpenCodeReviews(mergeOpenCodeReviews(sessionReview, fallbackReview), fallbackOwnReview)
      if (!review) {
        return undefined
      }

      for (const turnMessage of assistantTurnMessages) {
        if (turnMessage.id !== assistantMessage.id) {
          reviewByAssistantIdRef.current.delete(turnMessage.id)
        }
      }
      reviewByAssistantIdRef.current.set(assistantMessage.id, review)
      setMessages((currentMessages) =>
        currentMessages.map((message) =>
          message.id === assistantMessage.id && !areOpenCodeReviewsEqual(message.openCodeReview, review)
            ? { ...message, openCodeReview: review }
            : message.role === 'assistant' &&
                assistantTurnMessages.some((turnMessage) => turnMessage.id === message.id) &&
                message.id !== assistantMessage.id &&
                message.openCodeReview
              ? { ...message, openCodeReview: undefined }
              : message
        )
      )
      return review
    },
    [projectWorkingDirectory, setMessages]
  )

  const canCompactModuleChatSession =
    Boolean(activeSessionId) &&
    isValidModel(defaultModel) &&
    Boolean(openCodeModelId) &&
    !effectiveLoading &&
    !isAwaitingSessionRequest &&
    !isFreshSessionPending &&
    !isFreshSessionStarting

  const handleCompactModuleChatSession = useCallback(async () => {
    const sessionId = activeSessionId?.trim()
    if (!sessionId || !openCodeModelId || isCompactingSession) {
      return
    }

    setIsCompactingSession(true)
    try {
      await compactOpenCodeSession({
        modelId: openCodeModelId,
        sessionId,
        workingDirectory: projectWorkingDirectory
      })
      await syncOpenCodeSessionMessages(sessionId).catch(() => undefined)
      window.toast.success(t(CONTEXT_COMPACTION_SUCCESS_TOAST))
    } catch (error) {
      logger.error('Failed to compact module chat OpenCode session', error as Error)
      window.toast.error(getContextCompactionErrorToast(error))
    } finally {
      setIsCompactingSession(false)
    }
  }, [activeSessionId, isCompactingSession, openCodeModelId, projectWorkingDirectory, syncOpenCodeSessionMessages, t])

  // 刷新会话列表
  const refreshSessions = useCallback(async () => {
    sessionLoadDepthRef.current += 1
    let moduleSessions: Awaited<ReturnType<typeof fetchSessions>>
    try {
      moduleSessions = await fetchSessions(projectId, moduleType, sessionScopeKey, projectWorkingDirectory)
    } finally {
      sessionLoadDepthRef.current -= 1
    }
    const pinned = Array.from(pinnedForeignSessionsRef.current.values()).filter(
      (pinnedSession) => !moduleSessions.some((session) => session.id === pinnedSession.id)
    )
    const list = [...pinned, ...moduleSessions]
    setSessions(list)
    return list
  }, [projectId, moduleType, sessionScopeKey, projectWorkingDirectory])

  const refreshOtherModuleSessions = useCallback(async () => {
    try {
      setOtherModuleSessions(
        await fetchOtherModuleSessions(projectId, moduleType, sessionScopeKey, projectWorkingDirectory)
      )
    } catch (error) {
      logger.warn('Failed to list other module chat sessions', error as Error)
    }
  }, [projectId, moduleType, sessionScopeKey, projectWorkingDirectory])

  useEffect(() => {
    // 设置页里还原/彻底删除归档会话后，自动刷新本模块的会话列表
    const remove = window.electron?.ipcRenderer?.on(IpcChannel.OpenCodeConversation_SessionArchiveChanged, () => {
      void refreshSessions()
    })
    return () => remove?.()
  }, [refreshSessions])

  useEffect(() => {
    const unsubscribe = EventEmitter.on(EVENT_NAMES.OPEN_CODE_SESSION_RENAMED, (payload) => {
      const event = payload as OpenCodeSessionRenamedEvent
      const renamedSessionId = event.sessionId?.trim()
      if (!renamedSessionId) {
        return
      }

      const eventWorkingDirectory = normalizeWorkingDirectoryKey(event.workingDirectory)
      const panelWorkingDirectory = normalizeWorkingDirectoryKey(projectWorkingDirectory)
      const workingDirectoryMatches =
        !eventWorkingDirectory || !panelWorkingDirectory || eventWorkingDirectory === panelWorkingDirectory
      const scopeMatches =
        event.surface === 'module-chat' ||
        Boolean(sessionsRef.current.some((session) => (session.openCodeSessionId || session.id) === renamedSessionId))
      if (!workingDirectoryMatches || !scopeMatches) {
        return
      }

      const normalizedTitle = normalizeModuleChatSessionTitle(
        event.storedTitle || event.title,
        projectId,
        moduleType,
        sessionScopeKey
      )
      const nowIso = new Date().toISOString()
      const hasLocalSession = sessionsRef.current.some(
        (session) => (session.openCodeSessionId || session.id) === renamedSessionId
      )
      setSessions((currentSessions) =>
        currentSessions.map((session) => {
          if ((session.openCodeSessionId || session.id) !== renamedSessionId) {
            return session
          }

          return {
            ...session,
            title: normalizedTitle,
            updatedAt: session.updatedAt || nowIso
          }
        })
      )

      if (
        !hasLocalSession ||
        !isModuleChatSessionTitleForScope(normalizedTitle, projectId, moduleType, sessionScopeKey)
      ) {
        void refreshSessions()
      }
    })

    return () => {
      unsubscribe()
    }
  }, [moduleType, projectId, projectWorkingDirectory, refreshSessions, sessionScopeKey])

  useEffect(() => {
    initDone.current = false
    activeSessionIdRef.current = null
    setActiveSessionId(null)
    setSessions([])
    pinnedForeignSessionsRef.current.clear()
    setOtherModuleSessions([])
    setFreshSessionPendingState(false)
    setFreshSessionStartingState(false)
    setSelectedSlashReferences([])
    setExternalContextRefs([])
    setActiveSlashQuery(null)
    setActiveSlashModule(null)
    setMessages([])
    resetEditAndRevertState()
    streamingAssistantIdRef.current = null
    streamingOpenCodePartsRef.current = null
    reviewByAssistantIdRef.current.clear()
    userScrolledUpRef.current = false
    manualScrollPauseUntilRef.current = 0
  }, [
    projectWorkingDirectory,
    projectWorkingDirectoryResolved,
    sessionScopeFingerprint,
    resetEditAndRevertState,
    setFreshSessionStartingState,
    setFreshSessionPendingState,
    setMessages
  ])

  // 初始化：只执行一次
  useEffect(() => {
    if (!projectWorkingDirectoryResolved) return
    if (initDone.current) return
    initDone.current = true
    sessionLoadDepthRef.current += 1
    ;(async () => {
      let list: Awaited<ReturnType<typeof fetchSessions>>
      try {
        list = await fetchSessions(projectId, moduleType, sessionScopeKey, projectWorkingDirectory)
      } finally {
        sessionLoadDepthRef.current -= 1
      }
      if (list.length === 0) {
        activeSessionIdRef.current = null
        setActiveSessionId(null)
        setMessages([])
        setFreshSessionPendingState(true)
        setFreshSessionStartingState(false)
        return
      }
      setSessions(list)
      setFreshSessionPendingState(false)
      setFreshSessionStartingState(false)
      const latest = list[0]
      const latestSessionId = latest.openCodeSessionId || latest.id
      activeSessionIdRef.current = latestSessionId
      setActiveSessionId(latestSessionId)
      try {
        await syncOpenCodeSessionMessages(latestSessionId)
      } catch {
        setMessages([])
      }
    })()
  }, [
    projectId,
    moduleType,
    projectWorkingDirectory,
    projectWorkingDirectoryResolved,
    sessionScopeKey,
    setFreshSessionStartingState,
    setFreshSessionPendingState,
    setMessages,
    syncOpenCodeSessionMessages
  ])

  useEffect(() => {
    if (!activeSessionId) {
      return
    }

    let cancelled = false
    const runSync = async () => {
      try {
        const syncedMessages = await syncOpenCodeSessionMessages(activeSessionId)
        if (!cancelled && syncedMessages.length === 0 && messagesRef.current.length > 0) {
          setMessages((currentMessages) => (currentMessages.length === 0 ? currentMessages : []))
        }
      } catch {
        // ignore sync errors here; send pipeline will still surface runtime errors
      }
    }

    void runSync()
    if (!effectiveLoading) {
      return () => {
        cancelled = true
      }
    }

    const timer = window.setInterval(() => {
      void runSync()
    }, 600)

    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [activeSessionId, effectiveLoading, setMessages, syncOpenCodeSessionMessages])

  // 自动滚动到底部（用户向上滚动时暂停，发送新消息时恢复）
  useEffect(() => {
    const area = messagesAreaRef.current
    if (!area) return
    const handleScroll = () => {
      const { scrollTop, scrollHeight, clientHeight } = area
      // 距离底部超过 80px 视为用户主动向上滚动
      const distanceFromBottom = scrollHeight - scrollTop - clientHeight
      const isAwayFromBottom = distanceFromBottom > MODULE_CHAT_SCROLL_TO_BOTTOM_THRESHOLD
      userScrolledUpRef.current = isAwayFromBottom
      setShowScrollToBottom(isAwayFromBottom)
    }
    area.addEventListener('scroll', handleScroll)
    return () => area.removeEventListener('scroll', handleScroll)
  }, [])

  useEffect(() => {
    if (!shouldPauseAutoFollow()) {
      scrollMessagesToBottom('auto')
    } else {
      updateScrollToBottomVisibility()
    }
  }, [messages, scrollMessagesToBottom, shouldPauseAutoFollow, updateScrollToBottomVisibility])

  // ---- 附件：选择文件 ----
  const handleAttachFile = useCallback(async () => {
    const files = await window.api.file.select({
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'All Files', extensions: ['*'] }]
    })
    if (files && files.length > 0) {
      const newAttachments = files.map((f: any) => ({
        type: 'file' as const,
        name: f.origin_name || f.name || f.path?.split(/[\\/]/).pop() || 'file',
        path: f.path
      }))
      setAttachments((prev) => [...prev, ...newAttachments])
    }
  }, [])

  // ---- 附件：粘贴图片 ----
  const handlePaste = useCallback((e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items
    if (!items) return
    for (let i = 0; i < items.length; i++) {
      const item = items[i]
      if (item.type.startsWith('image/')) {
        e.preventDefault()
        const blob = item.getAsFile()
        if (!blob) continue
        const reader = new FileReader()
        reader.onload = () => {
          const dataUrl = reader.result as string
          setAttachments((prev) => [
            ...prev,
            {
              type: 'image',
              name: `粘贴图片_${Date.now()}.png`,
              dataUrl
            }
          ])
        }
        reader.readAsDataURL(blob)
        break // 只处理第一张图片
      }
    }
  }, [])

  // ---- 移除附件 ----
  const handleRemoveAttachment = useCallback((index: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== index))
  }, [])

  const resolveModuleChatSystemPrompt = useCallback(async () => {
    const project = await ProjectService.getById(projectId).catch(() => undefined)
    const promptModuleType: ModuleType =
      moduleType === 'idea' ||
      moduleType === 'coding' ||
      moduleType === 'writing' ||
      moduleType === 'report' ||
      moduleType === 'datahub' ||
      moduleType === 'references' ||
      moduleType === 'journals' ||
      moduleType === 'git'
        ? moduleType
        : moduleType === 'research'
          ? 'idea'
          : moduleType === 'journal_submission'
            ? 'journals'
            : 'coding'

    const contextParts = [
      buildEasyIdeaUserLanguageInstruction(i18n.resolvedLanguage || i18n.language),
      selectedContext?.length
        ? `当前已选上下文：${selectedContext.map((item) => formatSelectedContextInline(item)).join('；')}`
        : '',
      sessionScopeLabel ? `当前会话范围：${sessionScopeLabel}` : ''
    ].filter(Boolean)

    return getModuleChatSystemPrompt(promptModuleType, contextParts.join('\n'), project?.dataPath, workspaceContext)
  }, [
    i18n.language,
    i18n.resolvedLanguage,
    moduleType,
    projectId,
    selectedContext,
    sessionScopeLabel,
    workspaceContext
  ])

  const resolveModuleChatModuleKey = useCallback(() => {
    if (moduleType === 'journal_submission') {
      return 'journals'
    }
    if (moduleType === 'skills') {
      return 'all'
    }
    if (moduleType === 'journals') {
      return 'journals'
    }
    if (moduleType === 'research') {
      return 'all'
    }
    return moduleType
  }, [moduleType])

  const buildCurrentContextPayload = useCallback(
    async (options?: { includeSlashReferences?: boolean; includeExternalContextRefs?: boolean }) => {
      return buildModuleChatContextPayload({
        contextPromptBuilder,
        effectiveSlashProjectId,
        externalContextRefs,
        includeExternalContextRefs: options?.includeExternalContextRefs ?? true,
        includeSlashReferences: options?.includeSlashReferences ?? true,
        moduleType,
        selectedContext,
        selectedContextTitle,
        selectedSlashReferences
      })
    },
    [
      contextPromptBuilder,
      effectiveSlashProjectId,
      externalContextRefs,
      moduleType,
      selectedContext,
      selectedContextTitle,
      selectedSlashReferences
    ]
  )

  const enqueueFollowup = useCallback((followup: QueuedModuleChatFollowup) => {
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
      setAttachments((current) => [...current, ...(target.attachments || [])])
      setSelectedSlashReferences((current) => {
        const existingKeys = new Set(current.map((item) => item.key))
        return [...current, ...(target.selectedSlashReferences || []).filter((item) => !existingKeys.has(item.key))]
      })
      setExternalContextRefs((current) => {
        const existingKeys = new Set(current.map((item) => item.key))
        return [...current, ...(target.externalContextRefs || []).filter((item) => !existingKeys.has(item.key))]
      })
      focusInputAtEnd()
    },
    [focusInputAtEnd, removeQueuedFollowup, setInput]
  )

  const buildQueuedFollowupFromDraft = useCallback(
    async (
      prompt: string,
      options?: {
        agentOverride?: string
        assistantTextMode?: 'full' | 'tools_only'
        chatModeOverride?: OpenCodeChatMode
        contextItems?: SelectedContextItem[]
        contextPrompt?: string
        contextTitle?: string
        enableReasoning?: boolean
        filePaths?: string[]
        images?: string[]
        internalSystemPrompt?: string
        externalContextRefs?: ReferenceReaderContextRef[]
        attachments?: ModuleChatAttachmentDraft[]
        selectedSlashReferences?: SlashReferenceIndexItem[]
        selectedSkills?: SelectedSkillReference[]
        supplementalFiles?: OpenCodeSurfaceSupplementalFile[]
      }
    ): Promise<QueuedModuleChatFollowup | null> => {
      const normalizedPrompt = prompt.trim()
      if (!normalizedPrompt) {
        return null
      }

      return {
        id: createQueuedModuleChatFollowupId(),
        agent: options?.agentOverride,
        assistantTextMode: options?.assistantTextMode,
        attachments: options?.attachments,
        chatMode: options?.chatModeOverride || effectiveChatMode,
        contextItems: options?.contextItems,
        contextPrompt: options?.contextPrompt,
        contextTitle: options?.contextTitle,
        enableReasoning: options?.enableReasoning,
        filePaths: options?.filePaths,
        images: options?.images,
        internalSystemPrompt: options?.internalSystemPrompt,
        preview: buildQueuedFollowupPreview(normalizedPrompt),
        externalContextRefs: options?.externalContextRefs,
        selectedSlashReferences: options?.selectedSlashReferences,
        selectedSkills: options?.selectedSkills,
        supplementalFiles: options?.supplementalFiles,
        text: normalizedPrompt
      }
    },
    [effectiveChatMode]
  )

  const clearComposerAfterSubmit = useCallback(() => {
    mentionInputRef.current?.clear()
    replaceInput('')
    setAttachments([])
    setSelectedSlashReferences([])
    setExternalContextRefs([])
    setChatInlineReferences([])
    chatInlineReferencesRef.current = []
    moduleChatSegmentDraftStore.set(draftKeyRef.current, [])
    setActiveSlashQuery(null)
    moduleChatInputOptimization.reset()
    userScrolledUpRef.current = false
    manualScrollPauseUntilRef.current = 0
  }, [moduleChatInputOptimization, replaceInput])

  // `question` stands in for the input's text (the one-click questions about a picture)
  const buildQueuedFollowupFromCurrentInput = useCallback(
    async (question?: string): Promise<QueuedModuleChatFollowup | null> => {
      const typed = (question ?? input).trim()
      if (
        !typed &&
        attachments.length === 0 &&
        selectedSlashReferences.length === 0 &&
        externalContextRefs.length === 0 &&
        chatInlineReferences.length === 0
      ) {
        return null
      }

      const images: string[] = []
      const filePaths: string[] = []
      let text = ''

      if (attachments.length > 0) {
        const attachInfo: string[] = []
        for (const attachment of attachments) {
          if (attachment.type === 'image' && attachment.dataUrl) {
            images.push(attachment.dataUrl)
            attachInfo.push(`[图片: ${attachment.name}]`)
          } else if (attachment.type === 'file' && attachment.path) {
            filePaths.push(attachment.path)
            attachInfo.push(`[附件: ${attachment.path}]`)
          } else {
            attachInfo.push(`[附件: ${attachment.name}]`)
          }
        }
        text = attachInfo.join('\n') + (typed ? `\n\n${typed}` : '')
      } else {
        text = typed
      }

      const contextPayload = await buildCurrentContextPayload({
        includeExternalContextRefs: true,
        includeSlashReferences: true
      })

      // 内联引用 chip（#code1 / #file1）作为附件上下文随 prompt 一起发送：
      // prompt 文本里保留 #token，这里把路径 + 行号 + 真实内容补给 AI。
      const inlineReferenceFiles: OpenCodeSurfaceSupplementalFile[] = chatInlineReferences.map((reference) => {
        const range =
          reference.lineStart != null
            ? reference.lineEnd != null && reference.lineEnd !== reference.lineStart
              ? `:L${reference.lineStart}-L${reference.lineEnd}`
              : `:L${reference.lineStart}`
            : ''
        const content = reference.content?.trim()
        const kindLabel = reference.kind === 'code' ? '代码' : '文件'
        return {
          // internal: 走「隐藏上下文」，给 AI 但不会显示在用户消息气泡里（投影会剥离），
          // 因此历史里仍只显示紧凑的 #code1，而不是展开的文件内容；也避免本地/同步两条气泡。
          internal: true,
          // section 标题带上 token，让 AI 把用户提示词里的 #code1 关联到这段内容。
          filename: `#${reference.token}（${kindLabel} ${reference.path}${range}）`,
          text: content
            ? content
            : `用户通过 #${reference.token} 引用了${kindLabel} ${reference.path}${range}，请读取该文件获取内容。`,
          mime: 'text/plain',
          metadata: {
            source: 'chat-inline-reference',
            token: reference.token,
            kind: reference.kind,
            path: reference.path,
            lineStart: reference.lineStart,
            lineEnd: reference.lineEnd
          }
        }
      })

      return buildQueuedFollowupFromDraft(text, {
        contextItems: contextPayload.contextItems,
        contextPrompt: contextPayload.contextPrompt,
        contextTitle: contextPayload.contextTitle,
        enableReasoning,
        attachments: attachments.length > 0 ? attachments.map((attachment) => ({ ...attachment })) : undefined,
        externalContextRefs:
          externalContextRefs.length > 0 ? externalContextRefs.map((item) => ({ ...item })) : undefined,
        filePaths: filePaths.length > 0 ? filePaths : undefined,
        images: images.length > 0 ? images : undefined,
        selectedSlashReferences:
          selectedSlashReferences.length > 0 ? selectedSlashReferences.map((item) => ({ ...item })) : undefined,
        supplementalFiles: [...(contextPayload.supplementalFiles || []), ...inlineReferenceFiles]
      })
    },
    [
      attachments,
      buildCurrentContextPayload,
      buildQueuedFollowupFromDraft,
      chatInlineReferences,
      enableReasoning,
      externalContextRefs,
      input,
      selectedSlashReferences
    ]
  )

  const sendViaOpenCode = useCallback(
    async (
      prompt: string,
      options?: {
        agentOverride?: string
        assistantTextMode?: 'full' | 'tools_only'
        chatModeOverride?: OpenCodeChatMode
        contextItems?: SelectedContextItem[]
        contextPrompt?: string
        contextTitle?: string
        enableReasoning?: boolean
        filePaths?: string[]
        images?: string[]
        internalSystemPrompt?: string
        beforeTurnDispatch?: () => void | Promise<void>
        rethrowOnError?: boolean
        supplementalFiles?: OpenCodeSurfaceSupplementalFile[]
        selectedSkills?: SelectedSkillReference[]
      }
    ) => {
      const normalizedPrompt = prompt.trim()
      if (!normalizedPrompt) {
        return
      }
      const pendingFreshSession = freshSessionPendingRef.current
      const currentSessionId = pendingFreshSession ? '' : getCurrentSessionId()
      if ((!currentSessionId && !pendingFreshSession) || !projectWorkingDirectoryResolved) {
        showInitializingNotice()
        return
      }
      if (effectiveLoading || isAwaitingSessionRequest) {
        return
      }
      hadQuestionDuringRunRef.current = false
      const docxLiveTaskPrompt = isDocxWorkbenchLiveTaskPrompt(options?.internalSystemPrompt)
      activeDocxLiveTaskRef.current = docxLiveTaskPrompt
        ? {
            filePath: options?.internalSystemPrompt?.match(/^filePath:\s*(.+)$/m)?.[1]?.trim(),
            prompt: options?.internalSystemPrompt || ''
          }
        : null
      const turnChatMode = options?.chatModeOverride || effectiveChatMode

      const moduleKey = resolveModuleChatModuleKey()
      const [systemPrompt, runtime] = await Promise.all([
        resolveModuleChatSystemPrompt(),
        SkillRuntimeService.resolve({
          assistantId: `easyidea-module-chat:${moduleType}`,
          moduleKey,
          projectId,
          selectedSkills: mergeSelectedSkillReferences(
            defaultSelectedSkills,
            options?.selectedSkills,
            // 上传 PPT/Word/Excel/PDF 附件时强制加载对应 office 技能，避免 AI 拿二进制去撞 read 工具
            resolveOfficeSkillsForAttachments(options?.filePaths || [])
          ),
          surface: 'assistant',
          workspaceRoot: projectWorkingDirectory
        }).catch(() => null)
      ])
      // DOCX 工作台的程序化动作（降AI率/润色/降重）每次都用 requireFreshSession 新建临时会话，
      // 对其强制 rename-first 只会每轮“空命名”（反复重命名成同一项目名）并打断模型流程，
      // 是导致 Word 改写复读死循环的因素之一。这类 live 任务跳过 rename-first。
      const shouldRenameSessionBeforeTurn = docxLiveTaskPrompt ? false : await isActiveSessionEmptyDefault()
      const currentSessionTitle = String(getActiveSession()?.title || '').trim()
      const sessionTitle =
        pendingFreshSession || !currentSessionId
          ? buildNewSessionTitle(projectId, moduleType, sessionScopeKey, sessionScopeLabel)
          : undefined
      const controller = new AbortController()
      const requestSessionKey = currentSessionId || moduleChatSurfaceSessionKey
      const activeController =
        openCodeAbortControllerRef.current || moduleChatOpenCodeAbortControllers.get(requestSessionKey)
      if (activeController && !activeController.signal.aborted) {
        logger.warn('Ignored OpenCode module chat send because a request is already active', {
          currentSessionId,
          pendingFreshSession,
          moduleType,
          projectId,
          sessionScopeKey
        })
        return
      }

      if (options?.beforeTurnDispatch) {
        try {
          await options.beforeTurnDispatch()
        } catch (error) {
          if (options.rethrowOnError) {
            throw error
          }
          window.toast.error({
            description: error instanceof Error ? error.message : t('moduleChat.toast.sendMessageFailed'),
            timeout: TURN_ERROR_TOAST_DURATION_MS
          })
          return
        }
      }

      openCodeAbortControllerRef.current = controller
      moduleChatOpenCodeAbortControllers.set(requestSessionKey, controller)
      if (pendingFreshSession) {
        setFreshSessionStartingState(true)
      }
      setOpenCodeLoading(true)
      const localAssistantId = `local-assistant-${Date.now()}`
      const openCodePartsBuilder = new OpenCodeMessagePartsBuilder()
      streamingAssistantIdRef.current = localAssistantId
      streamingOpenCodePartsRef.current = openCodePartsBuilder
      if (options?.assistantTextMode === 'tools_only') {
        suppressAssistantTextRef.current = { sessionId: requestSessionKey, assistantId: localAssistantId }
        hiddenAssistantMessageIdsRef.current.add(localAssistantId)
      } else {
        suppressAssistantTextRef.current = null
      }

      const optimisticUserMessage: ModuleChatMessage = {
        id: `local-user-${Date.now()}`,
        role: 'user',
        content: normalizedPrompt,
        images: options?.images,
        filePaths: options?.filePaths,
        ...(requestSessionKey ? { sessionId: requestSessionKey } : {}),
        timestamp: Date.now()
      }
      const optimisticAssistantMessage: ModuleChatMessage = {
        id: localAssistantId,
        role: 'assistant',
        content: '',
        openCodeParts: [],
        ...(requestSessionKey ? { sessionId: requestSessionKey } : {}),
        timestamp: Date.now() + 1
      }
      setMessages((currentMessages) => {
        const nextMessages = [...currentMessages, optimisticUserMessage, optimisticAssistantMessage]
        messagesRef.current = nextMessages
        return nextMessages
      })
      let turnSettledPayload: ModuleChatAssistantTurnSettledPayload | null = null
      let generationError: unknown
      let observedOpenCodeRequestId: string | undefined
      let observedOpenCodeSessionId: string | undefined
      let observedTerminalOpenCodeEventType: 'complete' | 'cancelled' | 'error' | undefined
      let resolvedTurnSessionId = currentSessionId

      const applyLocalAssistantFallback = (input: { content?: string; openCodeParts?: OpenCodeMessagePart[] }) => {
        const displayedSessionId = activeSessionIdRef.current?.trim()
        if (
          !pendingFreshSession &&
          displayedSessionId !== currentSessionId &&
          displayedSessionId !== resolvedTurnSessionId
        ) {
          return
        }
        const fallbackContent = String(input.content || '')
        const fallbackParts = input.openCodeParts || []
        if (!fallbackContent.trim() && fallbackParts.length === 0) {
          return
        }

        setMessages((currentMessages) => {
          let foundLocalAssistant = false
          const nextMessages = currentMessages.map((message) => {
            if (message.id !== localAssistantId) {
              return message
            }

            foundLocalAssistant = true
            const currentContent = String(message.content || '')
            const nextContent =
              fallbackContent.trim() &&
              (!currentContent.trim() ||
                (fallbackContent.length > currentContent.length && fallbackContent.startsWith(currentContent)))
                ? fallbackContent
                : currentContent
            return {
              ...message,
              content: nextContent,
              openCodeParts: shouldUseFallbackOpenCodeParts(message.openCodeParts, fallbackParts)
                ? fallbackParts
                : message.openCodeParts
            }
          })

          if (foundLocalAssistant) {
            messagesRef.current = nextMessages
            return nextMessages
          }

          const latestUserIndex = [...nextMessages].map((message) => message.role).lastIndexOf('user')
          let latestServerAssistantIndex = -1
          if (latestUserIndex >= 0) {
            for (let index = nextMessages.length - 1; index > latestUserIndex; index -= 1) {
              if (nextMessages[index].role === 'assistant') {
                latestServerAssistantIndex = index
                break
              }
            }
          }
          if (latestServerAssistantIndex >= 0) {
            const serverAssistant = nextMessages[latestServerAssistantIndex]
            const serverContent = String(serverAssistant.content || '')
            const shouldUpdateContent =
              fallbackContent.trim() &&
              (!serverContent.trim() ||
                (fallbackContent.length > serverContent.length && fallbackContent.startsWith(serverContent)))
            const shouldUpdateParts = shouldUseFallbackOpenCodeParts(serverAssistant.openCodeParts, fallbackParts)
            if (shouldUpdateContent || shouldUpdateParts) {
              const mergedMessages = [...nextMessages]
              mergedMessages[latestServerAssistantIndex] = {
                ...serverAssistant,
                content: shouldUpdateContent ? fallbackContent : serverAssistant.content,
                openCodeParts: shouldUpdateParts ? fallbackParts : serverAssistant.openCodeParts
              }
              messagesRef.current = mergedMessages
              return mergedMessages
            }

            messagesRef.current = nextMessages
            return nextMessages
          }

          if (streamingAssistantIdRef.current !== localAssistantId && !fallbackContent.trim()) {
            messagesRef.current = nextMessages
            return nextMessages
          }

          const resolvedMessages = [
            ...nextMessages,
            {
              ...optimisticAssistantMessage,
              content: fallbackContent,
              openCodeParts: fallbackParts.length > 0 ? fallbackParts : optimisticAssistantMessage.openCodeParts
            }
          ]
          messagesRef.current = resolvedMessages
          return resolvedMessages
        })
      }

      // 本轮失败时在聊天里留下可见的错误气泡。此前只有一条会被其他提示盖住的英文 toast，
      // 而空的乐观助手消息什么也不渲染，看起来就像"卡住了"。
      const showTurnErrorInChat = (turnError: OpenCodeTurnErrorDescription) => {
        const displayedSessionId = activeSessionIdRef.current?.trim()
        if (
          !pendingFreshSession &&
          displayedSessionId !== currentSessionId &&
          displayedSessionId !== resolvedTurnSessionId
        ) {
          return
        }

        const errorTimestamp = Date.now()
        setMessages((currentMessages) => {
          const nextMessages: ModuleChatMessage[] = [
            // 没有任何文字/步骤的乐观助手消息直接去掉，避免残留一个空气泡
            ...currentMessages.filter(
              (message) =>
                message.id !== localAssistantId ||
                Boolean(String(message.content || '').trim()) ||
                (message.openCodeParts?.length || 0) > 0
            ),
            {
              id: `local-assistant-error-${errorTimestamp}`,
              role: 'assistant',
              content: '',
              openCodeParts: [buildOpenCodeTurnErrorStatusPart(turnError, `turn-error-${errorTimestamp}`)],
              ...(requestSessionKey ? { sessionId: requestSessionKey } : {}),
              // 以失败时刻为时间戳（主进程已先中止 OpenCode 会话再上报错误），随后的会话同步会把它当作
              // 比服务端消息更新的本地尾部保留下来，而不是当作旧消息丢弃
              timestamp: errorTimestamp
            }
          ]
          messagesRef.current = nextMessages
          return nextMessages
        })
      }

      const markStreamingToolsTerminal = (status: 'done' | 'error', error?: unknown) => {
        if (
          streamingAssistantIdRef.current !== localAssistantId ||
          streamingOpenCodePartsRef.current !== openCodePartsBuilder
        ) {
          return
        }

        const changed = openCodePartsBuilder.markRunningToolsTerminal(
          status,
          status === 'error' ? { error } : undefined
        )
        if (!changed) {
          return
        }

        const nextParts = openCodePartsBuilder.getParts()
        applyLocalAssistantFallback({ openCodeParts: nextParts })

        if (turnSettledPayload && nextParts.length > 0) {
          turnSettledPayload = {
            ...turnSettledPayload,
            openCodeParts: nextParts
          }
        }
      }

      const reconcileFinalAssistantText = (finalText: string) => {
        if (options?.assistantTextMode === 'tools_only') {
          return
        }

        const normalizedFinalText = String(finalText || '')
        if (!normalizedFinalText.trim()) {
          return
        }

        if (
          streamingAssistantIdRef.current === localAssistantId &&
          streamingOpenCodePartsRef.current === openCodePartsBuilder &&
          openCodePartsBuilder.appendMissingSyntheticTextBlock(normalizedFinalText)
        ) {
          applyLocalAssistantFallback({
            content: normalizedFinalText,
            openCodeParts: openCodePartsBuilder.getParts()
          })
          return
        }

        applyLocalAssistantFallback({
          content: normalizedFinalText,
          openCodeParts: openCodePartsBuilder.getParts()
        })
      }

      const backgroundTaskId = backgroundTaskCenter.start({
        module: moduleType,
        projectId,
        sessionScopeKey,
        sessionId: currentSessionId || undefined,
        prompt: normalizedPrompt,
        route: window.location.hash.replace(/^#/, '') || undefined,
        cancel: () => {
          // 仍是面板当前这一轮时走面板的停止逻辑（顺带清掉提问/权限状态），否则只中止这一轮自己的请求
          if (openCodeAbortControllerRef.current === controller && stopCurrentActionRef.current) {
            stopCurrentActionRef.current()
          } else if (!controller.signal.aborted) {
            controller.abort('background-task-center-stop')
          }
        }
      })
      let backgroundTaskUiHandledError: unknown

      try {
        if (pendingFreshSession) {
          await openCodeConversationBridge.reset(moduleChatConversationKey).catch(() => undefined)
        }
        // 导入会话的隐藏上下文只随（新会话的）第一条消息注入一次
        const importedSessionContext = pendingImportedContextRef.current
        if (importedSessionContext) {
          pendingImportedContextRef.current = null
        }
        const internalTaskContext = buildInternalSystemPromptSection(
          [options?.internalSystemPrompt, importedSessionContext].filter(Boolean).join('\n\n') || undefined
        )
        const surfaceInternalContext = buildOpenCodeSurfaceInternalContextPrompt({
          contextItems: options?.contextItems,
          contextPrompt: options?.contextPrompt,
          contextTitle: options?.contextTitle,
          supplementalFiles: options?.supplementalFiles
        })
        const baseSystemPrompt = [systemPrompt, runtime?.promptAdditions, internalTaskContext, surfaceInternalContext]
          .filter(Boolean)
          .join('\n\n')
        const systemPromptForTurn = shouldRenameSessionBeforeTurn
          ? prependOpenCodeSessionRenameFirstPrompt(baseSystemPrompt, {
              currentTitle: currentSessionTitle,
              reason:
                'The current module chat session is empty and still uses the default title before this user turn.',
              sessionId: currentSessionId,
              surface: 'module-chat',
              surfaceLabel: ['EasyIdea module chat', moduleKey].filter(Boolean).join(' / '),
              surfaceSessionKey: moduleChatSurfaceSessionKey
            })
          : baseSystemPrompt
        const messageContent = buildOpenCodeSurfaceMessageContent({
          contextItems: options?.contextItems,
          contextPrompt: options?.contextPrompt,
          contextTitle: options?.contextTitle,
          filePaths: options?.filePaths,
          includeInternalContextAsTextPart: Boolean(surfaceInternalContext),
          images: options?.images,
          prompt: normalizedPrompt,
          supplementalFiles: options?.supplementalFiles
        })
        // 新一轮开始前重置卡死检测状态，避免上一轮残留的运行态/时间戳误报
        StreamActivityTracker.markGenerationEnd(moduleChatSurfaceSessionKey)
        const result = await EasyIdeaAiService.generateWithHistory({
          agent: options?.agentOverride || resolveOpenCodeAgentForChatMode(turnChatMode),
          abortSignal: controller.signal,
          allowLegacyFallback: false,
          chatMode: turnChatMode,
          conversationKey: moduleChatConversationKey,
          sessionId: currentSessionId || undefined,
          sessionTitle,
          enableReasoning: options?.enableReasoning,
          enableWebSearch: MODULE_CHAT_WEB_SEARCH_ENABLED,
          memory: openCodeMemoryConfig,
          messages: [
            {
              role: 'user',
              content: messageContent
            }
          ],
          mcpServers: mergeOpenCodeSurfaceMcpServers(runtime?.workspaceMcpServers),
          model: defaultModel,
          moduleKey,
          onChunk: (chunk: Chunk) => {
            if (streamingAssistantIdRef.current !== localAssistantId) {
              return
            }

            if (chunk.type === ChunkType.TEXT_DELTA && 'text' in chunk) {
              if (options?.assistantTextMode === 'tools_only') {
                return
              }
              const nextText = String((chunk as { text?: string }).text || '')
              if (!nextText.trim()) {
                return
              }
              applyLocalAssistantFallback({
                content: nextText,
                openCodeParts: openCodePartsBuilder.getParts()
              })
            }
          },
          onOpenCodeEvent: (event) => {
            observedOpenCodeRequestId = event.requestId || observedOpenCodeRequestId
            const eventSessionId = event.sessionId?.trim()
            if (eventSessionId) {
              observedOpenCodeSessionId = eventSessionId
              resolvedTurnSessionId = eventSessionId
              backgroundTaskCenter.update(backgroundTaskId, { sessionId: eventSessionId })
              const shouldAdoptFreshSession = freshSessionPendingRef.current || !activeSessionIdRef.current?.trim()
              if (shouldAdoptFreshSession) {
                activeSessionIdRef.current = eventSessionId
                setActiveSessionId(eventSessionId)
                setFreshSessionPendingState(false)
                setFreshSessionStartingState(false)
                void refreshSessions()
              }
            }
            resolvedTurnSessionId = observedOpenCodeSessionId || resolvedTurnSessionId
            if (event.type === 'complete' && typeof event.text === 'string') {
              reconcileFinalAssistantText(event.text)
            }
            if (event.type === 'complete' || event.type === 'cancelled' || event.type === 'error') {
              observedTerminalOpenCodeEventType = event.type
            }
            handleOpenCodeEvent(event, moduleChatSurfaceSessionKey)
          },
          onOpenCodeChunk: (chunk) => {
            // 工具卡死检测：任何流 chunk 都刷新活动时间，并同步运行中的工具名
            StreamActivityTracker.touch(moduleChatSurfaceSessionKey)
            if (
              streamingAssistantIdRef.current === localAssistantId &&
              streamingOpenCodePartsRef.current === openCodePartsBuilder &&
              openCodePartsBuilder.handleChunk(chunk)
            ) {
              StreamActivityTracker.setRunningTool(
                moduleChatSurfaceSessionKey,
                openCodePartsBuilder.hasRunningTools()
                  ? openCodePartsBuilder
                      .getParts()
                      .reduce<string | null>(
                        (last, part) => (part.type === 'tool' && part.status === 'running' ? part.toolName : last),
                        null
                      )
                  : null
              )
              const nextParts = openCodePartsBuilder.getParts()
              applyLocalAssistantFallback({ openCodeParts: nextParts })
              onOpenCodePartsUpdated?.({
                openCodeParts: nextParts,
                sessionId: resolvedTurnSessionId || requestSessionKey
              })
            }
            if (
              resolvedTurnSessionId &&
              chunk.type !== 'text-start' &&
              chunk.type !== 'text-delta' &&
              chunk.type !== 'text-end' &&
              chunk.type !== 'reasoning-start' &&
              chunk.type !== 'reasoning-delta' &&
              chunk.type !== 'reasoning-end'
            ) {
              void syncOpenCodeSessionMessages(resolvedTurnSessionId)
            }
          },
          projectId,
          surfaceSessionKey: moduleChatSurfaceSessionKey,
          systemPrompt: systemPromptForTurn,
          surface: 'assistant',
          stream: true,
          workingDirectory: projectWorkingDirectory
        })
        if (result.error && isEasyIdeaErrorUiHandled(result.error)) {
          backgroundTaskUiHandledError = result.error
          resolvedTurnSessionId = result.sessionId?.trim() || observedOpenCodeSessionId || resolvedTurnSessionId
          setMessages((currentMessages) => {
            const nextMessages = currentMessages.filter(
              (message) => message.id !== optimisticUserMessage.id && message.id !== optimisticAssistantMessage.id
            )
            messagesRef.current = nextMessages
            return nextMessages
          })
          turnSettledPayload = {
            changedFiles: [],
            content: '',
            interrupted: false,
            openCodeParts: undefined,
            sessionId: resolvedTurnSessionId
          }
          if (options?.rethrowOnError) {
            throw result.error
          }
          return
        }

        if (result.error) {
          throw result.error
        }
        if (controller.signal.aborted || observedTerminalOpenCodeEventType === 'cancelled') {
          const abortError = new Error('OpenCode conversation aborted')
          abortError.name = 'AbortError'
          throw abortError
        }
        if (observedTerminalOpenCodeEventType === 'error') {
          throw new Error('OpenCode conversation failed')
        }

        resolvedTurnSessionId = result.sessionId?.trim() || observedOpenCodeSessionId || currentSessionId
        if (resolvedTurnSessionId && resolvedTurnSessionId !== currentSessionId) {
          activeSessionIdRef.current = resolvedTurnSessionId
          setActiveSessionId(resolvedTurnSessionId)
        }
        if (resolvedTurnSessionId) {
          setFreshSessionPendingState(false)
          setFreshSessionStartingState(false)
        }

        const finalResultText = String(result.text || '')
        if (finalResultText.trim() && options?.assistantTextMode !== 'tools_only') {
          reconcileFinalAssistantText(finalResultText)
        }

        if (resolvedTurnSessionId) {
          await syncOpenCodeSessionMessages(resolvedTurnSessionId)
        }
        await refreshSessions()
        const settledMessages = resolvedTurnSessionId ? await syncOpenCodeSessionMessages(resolvedTurnSessionId) : []
        const lastAssistantMessage = [...settledMessages].reverse().find((message) => message.role === 'assistant')
        if (
          lastAssistantMessage?.id &&
          finalResultText.trim() &&
          options?.assistantTextMode !== 'tools_only' &&
          String(lastAssistantMessage.content || '').trim().length < finalResultText.trim().length
        ) {
          setMessages((currentMessages) => {
            let changed = false
            const nextMessages = currentMessages.map((message) => {
              if (message.id !== lastAssistantMessage.id || message.role !== 'assistant') {
                return message
              }

              const nextMessage = { ...message, content: finalResultText }
              changed = true
              return nextMessage
            })
            if (changed) {
              messagesRef.current = nextMessages
              return nextMessages
            }
            return currentMessages
          })
          lastAssistantMessage.content = finalResultText
        }
        const openCodeReview = await syncOpenCodeReviewForAssistant(
          resolvedTurnSessionId,
          lastAssistantMessage,
          settledMessages
        )
        if (options?.assistantTextMode === 'tools_only' && lastAssistantMessage?.id) {
          hiddenAssistantMessageIdsRef.current.add(lastAssistantMessage.id)
          setMessages((currentMessages) => {
            const nextMessages = maskToolDrivenAssistantMessages(
              currentMessages,
              hiddenAssistantMessageIdsRef.current,
              t
            )
            messagesRef.current = nextMessages
            return nextMessages
          })
        }
        if ((options?.agentOverride || resolveOpenCodeAgentForChatMode(turnChatMode)) === 'plan') {
          const planText = String(lastAssistantMessage?.content || '').trim()
          if (planText && !hadQuestionDuringRunRef.current && !hasToolParts(lastAssistantMessage?.openCodeParts)) {
            dispatch(
              openCodeSessionRequestsActions.questionAsked(
                createLocalPlanDecisionRequest(moduleChatSurfaceSessionKey, planText)
              )
            )
          }
        }
        turnSettledPayload = {
          changedFiles: getOpenCodeReviewChangedFiles(openCodeReview),
          content: String(lastAssistantMessage?.content || '').trim(),
          interrupted: false,
          openCodeParts: lastAssistantMessage?.openCodeParts,
          openCodeReview,
          sessionId: resolvedTurnSessionId
        }
      } catch (error) {
        generationError = error
        turnSettledPayload = {
          changedFiles: [],
          content: '',
          interrupted: error instanceof Error && error.name === 'AbortError',
          openCodeParts: undefined,
          sessionId: resolvedTurnSessionId
        }
        if (!(error instanceof Error && error.name === 'AbortError') && !isEasyIdeaErrorUiHandled(error)) {
          const turnError = describeOpenCodeTurnError(error)
          window.toast.error({
            description: formatOpenCodeTurnErrorToast(turnError),
            timeout: TURN_ERROR_TOAST_DURATION_MS
          })
          showTurnErrorInChat(turnError)
        }
      } finally {
        const ownsCurrentRequest = openCodeAbortControllerRef.current === controller
        const ownsStreamingState =
          streamingAssistantIdRef.current === localAssistantId ||
          streamingOpenCodePartsRef.current === openCodePartsBuilder
        const wasInterrupted =
          controller.signal.aborted ||
          observedTerminalOpenCodeEventType === 'cancelled' ||
          (generationError instanceof Error && generationError.name === 'AbortError')
        const hasUnfinishedTools = openCodePartsBuilder.hasRunningTools()
        const shouldMarkToolsAsError =
          wasInterrupted ||
          !!generationError ||
          observedTerminalOpenCodeEventType === 'error' ||
          (hasUnfinishedTools && observedTerminalOpenCodeEventType !== 'complete')
        markStreamingToolsTerminal(
          shouldMarkToolsAsError ? 'error' : 'done',
          generationError || observedTerminalOpenCodeEventType || (controller.signal.aborted ? 'cancelled' : undefined)
        )
        if (turnSettledPayload && wasInterrupted) {
          turnSettledPayload = {
            ...turnSettledPayload,
            interrupted: true
          }
        }
        const backgroundTaskFailure = generationError || backgroundTaskUiHandledError
        backgroundTaskCenter.finish(
          backgroundTaskId,
          wasInterrupted
            ? 'cancelled'
            : backgroundTaskFailure || observedTerminalOpenCodeEventType === 'error'
              ? 'failed'
              : 'done',
          !wasInterrupted && backgroundTaskFailure instanceof Error ? backgroundTaskFailure.message : undefined
        )
        if (ownsCurrentRequest || observedOpenCodeRequestId) {
          dispatch(
            openCodeSessionRequestsActions.runFinished({
              requestId: observedOpenCodeRequestId,
              sessionId: moduleChatSurfaceSessionKey
            })
          )
        }
        if (ownsCurrentRequest) {
          openCodeAbortControllerRef.current = null
        }
        if (moduleChatOpenCodeAbortControllers.get(requestSessionKey) === controller) {
          moduleChatOpenCodeAbortControllers.delete(requestSessionKey)
        }
        if (streamingAssistantIdRef.current === localAssistantId) {
          streamingAssistantIdRef.current = null
        }
        if (streamingOpenCodePartsRef.current === openCodePartsBuilder) {
          streamingOpenCodePartsRef.current = null
        }
        if (suppressAssistantTextRef.current?.assistantId === localAssistantId) {
          suppressAssistantTextRef.current = null
        }
        if (docxLiveTaskPrompt) {
          activeDocxLiveTaskRef.current = null
        }
        if (ownsCurrentRequest || ownsStreamingState) {
          setOpenCodeLoading(false)
        }
        if (ownsCurrentRequest && freshSessionStartingRef.current) {
          setFreshSessionStartingState(false)
        }
        if (turnSettledPayload) {
          onAssistantTurnSettled?.(turnSettledPayload)
        }
      }
      if (generationError && options?.rethrowOnError) {
        throw generationError
      }
    },
    [
      defaultSelectedSkills,
      effectiveChatMode,
      defaultModel,
      dispatch,
      effectiveLoading,
      getActiveSession,
      getCurrentSessionId,
      isAwaitingSessionRequest,
      isActiveSessionEmptyDefault,
      moduleType,
      onAssistantTurnSettled,
      onOpenCodePartsUpdated,
      openCodeMemoryConfig,
      projectId,
      projectWorkingDirectory,
      projectWorkingDirectoryResolved,
      refreshSessions,
      handleOpenCodeEvent,
      moduleChatConversationKey,
      moduleChatSurfaceSessionKey,
      resolveModuleChatModuleKey,
      resolveModuleChatSystemPrompt,
      sessionScopeKey,
      sessionScopeLabel,
      setFreshSessionPendingState,
      setFreshSessionStartingState,
      setMessages,
      showInitializingNotice,
      syncOpenCodeReviewForAssistant,
      syncOpenCodeSessionMessages
    ]
  )

  const sendQueuedFollowupAsTurn = useCallback(
    async (followup: QueuedModuleChatFollowup) => {
      await sendViaOpenCode(followup.text, {
        agentOverride: followup.agent,
        assistantTextMode: followup.assistantTextMode,
        chatModeOverride: followup.chatMode,
        contextItems: followup.contextItems,
        contextPrompt: followup.contextPrompt,
        contextTitle: followup.contextTitle,
        enableReasoning: followup.enableReasoning,
        filePaths: followup.filePaths,
        images: followup.images,
        internalSystemPrompt: followup.internalSystemPrompt,
        selectedSkills: followup.selectedSkills,
        supplementalFiles: followup.supplementalFiles
      })
    },
    [sendViaOpenCode]
  )

  const sendQueuedFollowupAsSteer = useCallback(
    async (followup: QueuedModuleChatFollowup) => {
      const currentSessionId = getCurrentSessionId()
      if (!currentSessionId || !projectWorkingDirectoryResolved) {
        showInitializingNotice()
        return false
      }
      if (!openCodeConversationBridge.canSendFollowup()) {
        window.toast.warning(t('moduleChat.toast.steeringUnsupported'))
        return false
      }

      setSteeringFollowupIds((current) => {
        const next = new Set(current)
        next.add(followup.id)
        return next
      })
      const docxLiveTaskPrompt = isDocxWorkbenchLiveTaskPrompt(followup.internalSystemPrompt)
      if (docxLiveTaskPrompt) {
        activeDocxLiveTaskRef.current = {
          filePath: followup.internalSystemPrompt?.match(/^filePath:\s*(.+)$/m)?.[1]?.trim(),
          prompt: followup.internalSystemPrompt || ''
        }
      }

      try {
        const moduleKey = resolveModuleChatModuleKey()
        const [systemPrompt, runtime] = await Promise.all([
          resolveModuleChatSystemPrompt(),
          SkillRuntimeService.resolve({
            assistantId: `easyidea-module-chat:${moduleType}`,
            moduleKey,
            projectId,
            selectedSkills: mergeSelectedSkillReferences(
              defaultSelectedSkills,
              followup.selectedSkills,
              resolveOfficeSkillsForAttachments(followup.filePaths || [])
            ),
            surface: 'assistant',
            workspaceRoot: projectWorkingDirectory
          }).catch(() => null)
        ])
        const internalTaskContext = buildInternalSystemPromptSection(followup.internalSystemPrompt)
        const surfaceInternalContext = buildOpenCodeSurfaceInternalContextPrompt({
          contextItems: followup.contextItems,
          contextPrompt: followup.contextPrompt,
          contextTitle: followup.contextTitle,
          supplementalFiles: followup.supplementalFiles
        })
        const messageContent = buildOpenCodeSurfaceMessageContent({
          contextItems: followup.contextItems,
          contextPrompt: followup.contextPrompt,
          contextTitle: followup.contextTitle,
          filePaths: followup.filePaths,
          includeInternalContextAsTextPart: Boolean(surfaceInternalContext),
          images: followup.images,
          prompt: followup.text,
          supplementalFiles: followup.supplementalFiles
        })
        const systemPromptWithDirective = appendOpenCodeInteractionDirective(
          [systemPrompt, runtime?.promptAdditions, internalTaskContext, surfaceInternalContext]
            .filter(Boolean)
            .join('\n\n'),
          { chatMode: followup.chatMode, surface: 'assistant' }
        )

        setMessages((currentMessages) => [
          ...currentMessages,
          {
            id: `local-user-followup-${Date.now()}`,
            role: 'user',
            content: followup.text,
            images: followup.images,
            filePaths: followup.filePaths,
            timestamp: Date.now()
          }
        ])
        // 与正常发送用同一组 MCP（含 EasyIdea 领域服务），否则配置指纹变化会让 OpenCode 中途重载
        const followupMcpServers = await EasyIdeaAiService.resolveOpenCodeMcpServers({
          moduleKey,
          projectId,
          servers: mergeOpenCodeSurfaceMcpServers(runtime?.workspaceMcpServers),
          sessionId: currentSessionId,
          surface: 'module-chat',
          surfaceSessionKey: moduleChatSurfaceSessionKey,
          workingDirectory: projectWorkingDirectory
        })
        const followupDomainContext = await EasyIdeaAiService.buildDomainSessionContext({
          moduleKey,
          projectId,
          surface: 'module-chat',
          surfaceSessionKey: moduleChatSurfaceSessionKey
        })
        await openCodeConversationBridge.sendFollowup({
          agent: followup.agent || resolveOpenCodeAgentForChatMode(followup.chatMode),
          conversationKey: moduleChatConversationKey,
          domainContext: followupDomainContext,
          enableWebSearch: MODULE_CHAT_WEB_SEARCH_ENABLED,
          mcpServers: followupMcpServers,
          messages: [{ role: 'user', content: messageContent }],
          modelId: openCodeModelId,
          memory: openCodeMemoryConfig,
          sessionId: currentSessionId,
          systemPrompt: systemPromptWithDirective,
          workingDirectory: projectWorkingDirectory
        })
        window.toast.success(t('moduleChat.toast.steeringSent'))
        return true
      } catch (error) {
        window.toast.error(error instanceof Error ? error.message : t('moduleChat.toast.steeringFailed'))
        return false
      } finally {
        if (docxLiveTaskPrompt) {
          activeDocxLiveTaskRef.current = null
        }
        setSteeringFollowupIds((current) => {
          if (!current.has(followup.id)) return current
          const next = new Set(current)
          next.delete(followup.id)
          return next
        })
      }
    },
    [
      defaultSelectedSkills,
      getCurrentSessionId,
      moduleChatConversationKey,
      moduleType,
      openCodeMemoryConfig,
      openCodeModelId,
      projectId,
      projectWorkingDirectory,
      projectWorkingDirectoryResolved,
      resolveModuleChatModuleKey,
      resolveModuleChatSystemPrompt,
      setMessages,
      showInitializingNotice
    ]
  )

  const handleGuideQueuedFollowup = useCallback(
    async (id: string) => {
      const followup = queuedFollowupsRef.current.find((item) => item.id === id)
      if (!followup) {
        return
      }

      if (!effectiveSessionBusy) {
        removeQueuedFollowup(id)
        await sendQueuedFollowupAsTurn(followup)
        return
      }

      const sent = await sendQueuedFollowupAsSteer(followup)
      if (sent) {
        removeQueuedFollowup(id)
      }
    },
    [effectiveSessionBusy, removeQueuedFollowup, sendQueuedFollowupAsSteer, sendQueuedFollowupAsTurn]
  )

  useEffect(() => {
    if (queuedAutoSendInFlightRef.current || effectiveSessionBusy || !activeSessionId || queuedFollowups.length === 0) {
      return
    }

    const next = queuedFollowups[0]
    queuedAutoSendInFlightRef.current = true
    setQueuedFollowups((current) => current.filter((item) => item.id !== next.id))
    void sendQueuedFollowupAsTurn(next)
      .catch((error) => {
        setQueuedFollowups((current) => [next, ...current])
        window.toast.error(error instanceof Error ? error.message : t('moduleChat.toast.sendQueuedFailed'))
      })
      .finally(() => {
        queuedAutoSendInFlightRef.current = false
      })
  }, [activeSessionId, effectiveSessionBusy, queuedFollowups, sendQueuedFollowupAsTurn])

  useEffect(() => {
    if (!pendingAgentHandoff) {
      return
    }
    if (effectiveChatMode !== pendingAgentHandoff.targetMode) {
      return
    }
    if (!activeSessionId || effectiveSessionBusy) {
      return
    }

    const next = pendingAgentHandoff
    hadQuestionDuringRunRef.current = false
    setPendingAgentHandoff(null)
    void sendViaOpenCode(next.text, { agentOverride: next.agent }).catch((error) => {
      window.toast.error(error instanceof Error ? error.message : t('moduleChat.toast.startImplementationFailed'))
    })
  }, [activeSessionId, effectiveChatMode, effectiveSessionBusy, pendingAgentHandoff, sendViaOpenCode])

  const handleNewSession = useCallback(async () => {
    if (effectiveLoading || isAwaitingSessionRequest) {
      return false
    }
    if (!projectWorkingDirectoryResolved) {
      showInitializingNotice()
      return false
    }

    activeSessionIdRef.current = null
    setActiveSessionId(null)
    setMessages([])
    resetEditAndRevertState()
    setContextMetrics(getOpenCodeContextMetrics([], openCodeModelId))
    reviewByAssistantIdRef.current.clear()
    hiddenAssistantMessageIdsRef.current.clear()
    suppressAssistantTextRef.current = null
    streamingAssistantIdRef.current = null
    streamingOpenCodePartsRef.current = null
    setFreshSessionPendingState(true)
    setFreshSessionStartingState(false)
    await openCodeConversationBridge.reset(moduleChatConversationKey).catch(() => undefined)
    return true
  }, [
    effectiveLoading,
    isAwaitingSessionRequest,
    moduleChatConversationKey,
    openCodeModelId,
    projectWorkingDirectoryResolved,
    resetEditAndRevertState,
    setMessages,
    setFreshSessionPendingState,
    setFreshSessionStartingState,
    showInitializingNotice
  ])

  const sendText = useCallback(
    async (
      text: string,
      options?: {
        includeCurrentContext?: boolean
        internalSystemPrompt?: string
        requireFreshSession?: boolean
        images?: string[]
        filePaths?: string[]
        selectedSkills?: SelectedSkillReference[]
        supplementalFiles?: OpenCodeSurfaceSupplementalFile[]
        assistantTextMode?: 'full' | 'tools_only'
      }
    ) => {
      const normalized = text.trim()
      if (!normalized) return
      if (!guardReadyToSend()) return

      const contextPayload = options?.includeCurrentContext
        ? await buildCurrentContextPayload({ includeExternalContextRefs: true, includeSlashReferences: true })
        : undefined

      const followup = await buildQueuedFollowupFromDraft(normalized, {
        assistantTextMode: options?.assistantTextMode,
        contextItems: contextPayload?.contextItems,
        contextPrompt: contextPayload?.contextPrompt,
        contextTitle: contextPayload?.contextTitle,
        enableReasoning,
        internalSystemPrompt: options?.internalSystemPrompt,
        images: options?.images,
        filePaths: options?.filePaths,
        selectedSkills: options?.selectedSkills,
        supplementalFiles: [...(contextPayload?.supplementalFiles || []), ...(options?.supplementalFiles || [])]
      })
      if (!followup) return

      clearComposerAfterSubmit()
      if (effectiveSessionBusy) {
        enqueueFollowup(followup)
        return
      }
      if (options?.requireFreshSession) {
        if (!(await handleNewSession())) {
          return
        }
      }

      await sendQueuedFollowupAsTurn(followup)

      setTimeout(() => {
        scrollMessagesToBottom('auto')
      }, 100)
    },
    [
      buildCurrentContextPayload,
      buildQueuedFollowupFromDraft,
      clearComposerAfterSubmit,
      effectiveSessionBusy,
      enableReasoning,
      enqueueFollowup,
      guardReadyToSend,
      handleNewSession,
      scrollMessagesToBottom,
      sendQueuedFollowupAsTurn
    ]
  )

  const handleSend = useCallback(async () => {
    if (!hasComposerContent) return
    if (!guardReadyToSend()) return
    const typed = input
    const followup = await buildQueuedFollowupFromCurrentInput()
    if (!followup) return
    clearComposerAfterSubmit()
    // the daily mind map: only what the user typed and sent from the input box is recorded
    const recorded = recordModuleChatQuestion({
      text: typed,
      sentText: followup.text,
      moduleType,
      projectId,
      sessionScopeKey,
      sessionId: getCurrentSessionId(),
      cannedPrompts: phrasePool.map((phrase) => phrase.prompt)
    })
    if (effectiveSessionBusy) {
      enqueueFollowup(followup)
      return
    }
    await sendQueuedFollowupAsTurn(followup)
    recorded.settle(getCurrentSessionId())
    setTimeout(() => {
      scrollMessagesToBottom('auto')
    }, 100)
  }, [
    buildQueuedFollowupFromCurrentInput,
    clearComposerAfterSubmit,
    effectiveSessionBusy,
    enqueueFollowup,
    getCurrentSessionId,
    guardReadyToSend,
    hasComposerContent,
    input,
    moduleType,
    phrasePool,
    projectId,
    scrollMessagesToBottom,
    sendQueuedFollowupAsTurn,
    sessionScopeKey
  ])

  // 图片快捷提问：带上输入框里的附件和引用一起发送
  const handleAskAboutPicture = useCallback(
    async (question: string) => {
      if (!guardReadyToSend()) return
      const followup = await buildQueuedFollowupFromCurrentInput(question)
      if (!followup) return
      clearComposerAfterSubmit()
      if (effectiveSessionBusy) {
        enqueueFollowup(followup)
        return
      }
      await sendQueuedFollowupAsTurn(followup)
      setTimeout(() => scrollMessagesToBottom('auto'), 100)
    },
    [
      buildQueuedFollowupFromCurrentInput,
      clearComposerAfterSubmit,
      effectiveSessionBusy,
      enqueueFollowup,
      guardReadyToSend,
      scrollMessagesToBottom,
      sendQueuedFollowupAsTurn
    ]
  )

  const handleSendQuickPhrase = useCallback(
    async (prompt: string) => {
      const normalizedPrompt = prompt.trim()
      if (!normalizedPrompt) return
      if (!guardReadyToSend()) return

      const contextPayload = await buildCurrentContextPayload({
        includeExternalContextRefs: true,
        includeSlashReferences: true
      })
      const followup = await buildQueuedFollowupFromDraft(normalizedPrompt, {
        contextItems: contextPayload.contextItems,
        contextPrompt: contextPayload.contextPrompt,
        contextTitle: contextPayload.contextTitle,
        enableReasoning,
        supplementalFiles: contextPayload.supplementalFiles
      })
      if (!followup) return

      userScrolledUpRef.current = false
      manualScrollPauseUntilRef.current = 0
      setSelectedSlashReferences([])
      setExternalContextRefs([])
      setActiveSlashQuery(null)
      if (effectiveSessionBusy) {
        enqueueFollowup(followup)
        return
      }
      await sendQueuedFollowupAsTurn(followup)
      setTimeout(() => {
        scrollMessagesToBottom('auto')
      }, 100)
    },
    [
      buildQueuedFollowupFromDraft,
      effectiveSessionBusy,
      enableReasoning,
      enqueueFollowup,
      guardReadyToSend,
      buildCurrentContextPayload,
      scrollMessagesToBottom,
      sendQueuedFollowupAsTurn
    ]
  )

  const handlePanelDragOver = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      const hasCustomPaths = Array.from(e.dataTransfer.types || []).includes('application/x-easyidea-path-list')
      const hasExternalContext = Array.from(e.dataTransfer.types || []).includes(MODULE_CHAT_EXTERNAL_CONTEXT_MIME)
      const hasFileItems = e.dataTransfer.files.length > 0
      if (!hasCustomPaths && !hasExternalContext && !hasFileItems) {
        return
      }

      e.preventDefault()
      e.stopPropagation()
      if (!isDropActive) {
        setIsDropActive(true)
      }
    },
    [isDropActive]
  )

  const handlePanelDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) {
      return
    }
    setIsDropActive(false)
  }, [])

  const handlePanelDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault()
      e.stopPropagation()
      setIsDropActive(false)

      const droppedPaths = new Set<string>()
      const droppedExternalRefs = new Map<string, ReferenceReaderContextRef>()

      const externalContextData = e.dataTransfer.getData(MODULE_CHAT_EXTERNAL_CONTEXT_MIME)
      if (externalContextData) {
        try {
          const parsed = JSON.parse(externalContextData)
          const items = Array.isArray(parsed) ? parsed : [parsed]
          items.forEach((item) => {
            if (!item || typeof item !== 'object') {
              return
            }

            const candidate = item as Partial<ReferenceReaderContextRef>
            const key = String(candidate.key || '').trim()
            const referenceId = String(candidate.referenceId || '').trim()
            const anchorId = String(candidate.anchorId || '').trim()
            if (!key || !referenceId || !anchorId) {
              return
            }

            droppedExternalRefs.set(key, {
              key,
              referenceId,
              anchorId,
              pageNumber: Number(candidate.pageNumber || 0) || 0,
              label: String(candidate.label || '').trim() || anchorId,
              excerpt: String(candidate.excerpt || '').trim(),
              sourceType:
                candidate.sourceType === 'outline' || candidate.sourceType === 'summary'
                  ? candidate.sourceType
                  : 'paragraph'
            })
          })
        } catch {
          // ignore malformed context payload
        }
      }
      const customData = e.dataTransfer.getData('application/x-easyidea-path-list')
      if (customData) {
        try {
          const parsed = JSON.parse(customData)
          if (Array.isArray(parsed)) {
            parsed.forEach((item) => {
              if (typeof item === 'string' && item.trim()) {
                droppedPaths.add(item.trim())
              }
            })
          }
        } catch {
          // ignore malformed custom payload
        }
      }

      Array.from(e.dataTransfer.files || []).forEach((file) => {
        const filePath = window.api.file.getPathForFile(file)
        if (filePath) {
          droppedPaths.add(filePath)
        }
      })

      if (droppedExternalRefs.size > 0) {
        setExternalContextRefs((prev) => {
          const merged = new Map(prev.map((item) => [item.key, item] as const))
          droppedExternalRefs.forEach((value, key) => merged.set(key, value))
          return Array.from(merged.values())
        })
      }

      if (droppedPaths.size === 0) {
        return
      }

      droppedPaths.forEach((path) => appendToInput(path))
    },
    [appendToInput]
  )

  const handleStopCurrentAction = useCallback(() => {
    if (sessionQuestionRequest) {
      void handleRejectQuestion(sessionQuestionRequest)
    }

    dispatch(openCodeSessionRequestsActions.sessionCleared({ sessionId: moduleChatSurfaceSessionKey }))
    if (activeSessionIdRef.current && activeSessionIdRef.current !== moduleChatSurfaceSessionKey) {
      dispatch(openCodeSessionRequestsActions.sessionCleared({ sessionId: activeSessionIdRef.current }))
    }

    const activeSessionId = activeSessionIdRef.current
    const stopTarget = findModuleChatStopTarget({
      activeSessionId,
      controllers: moduleChatOpenCodeAbortControllers,
      ownController: openCodeAbortControllerRef.current,
      runRequestId: sessionRunState?.conversationRequestId,
      surfaceSessionKey: moduleChatSurfaceSessionKey
    })
    if (stopTarget?.kind === 'controller') {
      logger.info('Aborting OpenCode module chat request from stop action', {
        activeSessionId,
        moduleType,
        projectId,
        sessionScopeKey
      })
      stopTarget.controller.abort('module-chat-stop-action')
      stopTarget.keys.forEach((key) => moduleChatOpenCodeAbortControllers.delete(key))
    } else if (stopTarget?.kind === 'request') {
      // 这一轮不是本面板实例发起的（面板重新挂载过）：直接让主进程结束它
      logger.info('Ending OpenCode module chat run by request id from stop action', {
        activeSessionId,
        moduleType,
        requestId: stopTarget.requestId
      })
      void openCodeConversationBridge.abort(stopTarget.requestId).catch(() => undefined)
    }
    openCodeAbortControllerRef.current = null
    hadQuestionDuringRunRef.current = false
    setPendingAgentHandoff(null)
    setOpenCodeLoading(false)
    StreamActivityTracker.markGenerationEnd(moduleChatSurfaceSessionKey)
  }, [
    dispatch,
    handleRejectQuestion,
    moduleChatSurfaceSessionKey,
    moduleType,
    projectId,
    sessionQuestionRequest,
    sessionRunState?.conversationRequestId,
    sessionScopeKey
  ])

  useEffect(() => {
    stopCurrentActionRef.current = handleStopCurrentAction
  }, [handleStopCurrentAction])

  // 工具卡死警示：生成中且工具运行超 5 分钟无任何流事件时提示，用户可中断并让 AI 重试
  const toolStall = useToolStallWarning(moduleChatSurfaceSessionKey, effectiveLoading)
  const [toolStallInterrupting, setToolStallInterrupting] = useState(false)
  const handleToolStallInterrupt = useCallback(() => {
    setToolStallInterrupting(true)
    try {
      handleStopCurrentAction()
    } finally {
      window.setTimeout(() => {
        setToolStallInterrupting(false)
        void sendText(
          t(
            'chat.tool_stall.recovery_message',
            '刚才的工具调用长时间无响应，我已手动中断。请分析可能的原因，换一种更稳妥的方式（必要时分步执行或先验证环境）重试刚才的操作。'
          )
        ).catch(() => {})
      }, 400)
    }
  }, [handleStopCurrentAction, sendText, t])
  const handleToolStallSnooze = useCallback(() => {
    snoozeToolStallWarning(moduleChatSurfaceSessionKey)
  }, [moduleChatSurfaceSessionKey])

  useImperativeHandle(
    ref,
    () => ({
      addImageAttachment,
      appendToInput,
      createFreshSessionForDeferredSend: async (expectedMode?: ChatMode) => {
        if (expectedMode && effectiveChatMode !== expectedMode) {
          return false
        }
        if (!projectWorkingDirectoryResolved || effectiveSessionBusy) {
          return false
        }
        if (await isActiveSessionEmptyDefault()) {
          return true
        }
        return handleNewSession()
      },
      isReadyForDeferredSend: (expectedMode?: ChatMode, targetSessionId?: string) => {
        const currentSessionId = getCurrentSessionId()
        return Boolean(
          (targetSessionId
            ? currentSessionId === targetSessionId
            : currentSessionId || freshSessionPendingRef.current) &&
            projectWorkingDirectoryResolved &&
            !effectiveSessionBusy &&
            (!expectedMode || effectiveChatMode === expectedMode)
        )
      },
      recoverForDeferredSend: (expectedMode?: ChatMode, targetSessionId?: string) => {
        const decision = decideDeferredSendRecovery(
          {
            // idle = sessions loaded, no list load / session creation in flight, no running turn
            idle: Boolean(
              projectWorkingDirectoryResolved &&
                initDone.current &&
                sessionLoadDepthRef.current === 0 &&
                !freshSessionStartingRef.current &&
                !effectiveSessionBusy
            ),
            modeMatches: !expectedMode || effectiveChatMode === expectedMode,
            currentSessionId: getCurrentSessionId(),
            freshSessionPending: freshSessionPendingRef.current
          },
          targetSessionId
        )
        if (decision === 'select' && targetSessionId && switchSessionRef.current) {
          // the send belongs to an existing conversation: select it, never start a new one
          logger.info('Queued chat send targets another conversation; selecting it', { moduleType, projectId })
          void switchSessionRef.current(targetSessionId)
          return true
        }
        if (decision === 'fresh') {
          logger.info('Queued chat send found no active conversation; starting a fresh one', { moduleType, projectId })
          setFreshSessionStartingState(false)
          setFreshSessionPendingState(true)
          return true
        }
        return false
      },
      stop: handleStopCurrentAction,
      sendText,
      addSlashReference,
      addExternalContextRef,
      appendReference
    }),
    [
      addExternalContextRef,
      addImageAttachment,
      addSlashReference,
      appendReference,
      appendToInput,
      effectiveChatMode,
      effectiveSessionBusy,
      getCurrentSessionId,
      handleNewSession,
      handleStopCurrentAction,
      isActiveSessionEmptyDefault,
      moduleType,
      projectId,
      projectWorkingDirectoryResolved,
      sendText,
      setFreshSessionPendingState,
      setFreshSessionStartingState
    ]
  )

  const handleSwitchSession = useCallback(
    async (sessionId: string) => {
      // 手动切换会话则作废未消费的导入上下文
      pendingImportedContextRef.current = null
      if (sessionId === activeSessionId) return
      setFreshSessionPendingState(false)
      setFreshSessionStartingState(false)
      resetEditAndRevertState()
      activeSessionIdRef.current = sessionId
      setActiveSessionId(sessionId)
      try {
        await syncOpenCodeSessionMessages(sessionId)
      } catch {
        setMessages([])
      }
    },
    [
      activeSessionId,
      resetEditAndRevertState,
      setFreshSessionPendingState,
      setFreshSessionStartingState,
      setMessages,
      syncOpenCodeSessionMessages
    ]
  )

  useEffect(() => {
    switchSessionRef.current = handleSwitchSession
  }, [handleSwitchSession])

  // 从后台任务中心点进来时切到那一轮所在的会话；等会话列表加载完再切，避免被初始化选中的最新会话覆盖
  const sessionsLoaded = sessions.length > 0
  useEffect(() => {
    if (!sessionsLoaded) return
    const focusRequestedSession = () => {
      const sessionId = backgroundTaskCenter.consumeFocus({ module: moduleType, projectId, sessionScopeKey })
      if (sessionId && sessionId !== activeSessionIdRef.current) {
        void switchSessionRef.current?.(sessionId)
      }
    }
    focusRequestedSession()
    window.addEventListener(BACKGROUND_TASK_FOCUS_EVENT, focusRequestedSession)
    return () => {
      window.removeEventListener(BACKGROUND_TASK_FOCUS_EVENT, focusRequestedSession)
    }
  }, [moduleType, projectId, sessionScopeKey, sessionsLoaded])

  /** 会话来源描述：「图表」「图表 · 单个图表」等 */
  const describeSessionSource = useCallback(
    (sourceModuleType?: string, sourceScopeKey?: string) => {
      if (!sourceModuleType) {
        return ''
      }
      const moduleLabel = t(
        `moduleChat.session.module.${sourceModuleType}`,
        MODULE_CHAT_MODULE_LABELS[sourceModuleType] || sourceModuleType
      )
      const scopeKind = String(sourceScopeKey || '').split(':')[0]
      const scopeLabel =
        scopeKind === 'datahub-item'
          ? t('moduleChat.session.scope.datahubItem', '单个图表')
          : scopeKind === 'reference'
            ? t('moduleChat.session.scope.reference', '单篇文献')
            : scopeKind === 'notes'
              ? t('moduleChat.session.scope.notes', '笔记')
              : ''
      return scopeLabel ? `${moduleLabel} · ${scopeLabel}` : moduleLabel
    },
    [t]
  )

  // 打开其他模块的会话，在当前模块接着聊：之后每一轮都按当前模块注入指南和工具
  const handleContinueForeignSession = useCallback(
    async (session: ModuleChatSession) => {
      const sessionId = session.openCodeSessionId || session.id
      pinnedForeignSessionsRef.current.set(sessionId, session)
      setSessions((current) =>
        current.some((item) => (item.openCodeSessionId || item.id) === sessionId) ? current : [session, ...current]
      )
      await handleSwitchSession(sessionId)
      window.toast.info(
        t('moduleChat.session.continuedHere', {
          defaultValue: '已在当前模块打开「{{title}}」（来自{{source}}），接下来按当前模块的能力继续',
          title: extractModuleChatSessionDisplayTitle(session.title, projectId, moduleType, sessionScopeKey),
          source: describeSessionSource(session.sourceModuleType, session.sourceScopeKey)
        })
      )
    },
    [describeSessionSource, handleSwitchSession, moduleType, projectId, sessionScopeKey, t]
  )

  // 不动原会话：在当前模块新建会话，把那段对话的内容作为隐藏上下文随第一轮带上（与导入会话同一机制）
  const handleCarryForeignSession = useCallback(
    async (session: ModuleChatSession) => {
      const sourceTitle = extractModuleChatSessionDisplayTitle(session.title, projectId, moduleType, sessionScopeKey)
      const toastKey = `module-chat-carry-session-${Date.now()}`
      try {
        window.toast.info({
          key: toastKey,
          timeout: 0,
          icon: <SpinnerGap className="anticon-spin" size={16} weight="bold" />,
          title: t('moduleChat.session.carrying', { defaultValue: '正在带入「{{title}}」…', title: sourceTitle })
        })
        const exported = await collectOpenCodeSessionExport({
          sessionId: session.openCodeSessionId || session.id,
          surface: 'module-chat',
          title: sourceTitle,
          workingDirectory: projectWorkingDirectory
        })
        const transcript = buildImportedSessionTranscript(exported)
        const transcriptFilePath = await writeImportedTranscriptFile({
          transcript,
          title: sourceTitle,
          workingDirectory: projectWorkingDirectory
        })
        if (!(await handleNewSession())) {
          throw new Error(t('moduleChat.session.carryFailed', '带入会话失败'))
        }
        // handleNewSession 不清待注入上下文；它随新会话的第一条消息发出
        pendingImportedContextRef.current = buildImportedSessionHiddenContext({
          transcript,
          transcriptFilePath,
          sourceTitle,
          messageCount: exported.messages.length
        })
        window.toast.success({
          key: toastKey,
          title: t('moduleChat.session.carried', {
            defaultValue: '已新建会话并带入「{{title}}」，直接发送消息即可在当前模块继续',
            title: sourceTitle
          })
        })
      } catch (error) {
        window.toast.error({
          key: toastKey,
          title: error instanceof Error ? error.message : t('moduleChat.session.carryFailed', '带入会话失败')
        })
      }
    },
    [handleNewSession, moduleType, projectId, projectWorkingDirectory, sessionScopeKey, t]
  )

  const handleDeleteSession = useCallback(
    async (sessionId: string) => {
      try {
        // "删除"语义为归档：OpenCode 会话打 time_archived 标记（列表已按归档态过滤），
        // 可在全局设置的"已归档会话"中查看/导出/还原/彻底删除
        await openCodeConversationBridge.setSessionArchived({
          archived: true,
          sessionId,
          workingDirectory: projectWorkingDirectory
        })
        pinnedForeignSessionsRef.current.delete(sessionId)
        const list = await refreshSessions()
        if (activeSessionId === sessionId) {
          if (list.length > 0) {
            const nextSessionId = list[0].openCodeSessionId || list[0].id
            setFreshSessionPendingState(false)
            setFreshSessionStartingState(false)
            resetEditAndRevertState()
            activeSessionIdRef.current = nextSessionId
            setActiveSessionId(nextSessionId)
            try {
              await syncOpenCodeSessionMessages(nextSessionId)
            } catch {
              setMessages([])
            }
          } else {
            activeSessionIdRef.current = null
            setActiveSessionId(null)
            setMessages([])
            resetEditAndRevertState()
            setFreshSessionPendingState(true)
            setFreshSessionStartingState(false)
            await openCodeConversationBridge.reset(moduleChatConversationKey).catch(() => undefined)
          }
        }
      } catch (error) {
        logger.warn('Failed to delete module chat session', {
          error: error instanceof Error ? error.message : String(error),
          moduleType,
          projectId,
          sessionId,
          sessionScopeKey
        })
        window.toast.error(
          error instanceof Error ? error.message : t('moduleChat.session.archiveFailed', '归档会话失败，请稍后重试。')
        )
      }
    },
    [
      activeSessionId,
      moduleType,
      moduleChatConversationKey,
      projectId,
      sessionScopeKey,
      projectWorkingDirectory,
      resetEditAndRevertState,
      setMessages,
      setFreshSessionPendingState,
      setFreshSessionStartingState,
      refreshSessions,
      syncOpenCodeSessionMessages,
      t
    ]
  )

  const openDeleteSessionConfirm = useCallback(
    (session: ModuleChatSession) => {
      const rawTitle = session.title?.trim() || t('moduleChat.session.untitled', '未命名会话')
      const humanTitle = extractModuleChatSessionDisplayTitle(rawTitle, projectId, moduleType, sessionScopeKey)
      const displayTitle = humanTitle || t('moduleChat.session.untitled', '未命名会话')
      modal.confirm({
        title: t('moduleChat.session.archiveConfirmTitle', '归档这个会话？'),
        content: t('moduleChat.session.archiveConfirmContent', {
          defaultValue:
            '归档后，“{{title}}” 会从当前模块的会话历史中移除；可在设置的"已归档会话"中查看、还原或彻底删除。',
          title: displayTitle
        }),
        okText: t('moduleChat.session.archiveOk', '归档'),
        cancelText: t('common.cancel'),
        onOk: () => handleDeleteSession(session.openCodeSessionId || session.id)
      })
    },
    [handleDeleteSession, modal, moduleType, projectId, sessionScopeKey, t]
  )

  const openRenameSessionDialog = useCallback(
    (session: ModuleChatSession) => {
      const rawTitle = session.title?.trim() || ''
      const humanTitle = extractModuleChatSessionDisplayTitle(rawTitle, projectId, moduleType, sessionScopeKey)
      // take focus away from whatever had it (e.g. the Word editor) before the dialog opens
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      setRenameTarget({ sessionId: session.openCodeSessionId || session.id, title: rawTitle })
      setRenameDraft(humanTitle && humanTitle !== '新会话' ? humanTitle : '')
    },
    [moduleType, projectId, sessionScopeKey]
  )

  const confirmRenameSession = useCallback(async () => {
    const target = renameTarget
    const next = renameDraft.trim()
    if (!target || !next) {
      setRenameTarget(null)
      return
    }
    // 带上模块/作用域前缀，避免改名后从会话列表里消失；从其他模块打开的会话保留它原来的模块
    const scopedTitle = buildRenamedModuleChatSessionTitle(target.title, next, projectId, moduleType, sessionScopeKey)
    const pinnedSession = pinnedForeignSessionsRef.current.get(target.sessionId)
    if (pinnedSession) {
      pinnedForeignSessionsRef.current.set(target.sessionId, { ...pinnedSession, title: scopedTitle })
    }
    setSessions((current) =>
      current.map((session) =>
        (session.openCodeSessionId || session.id) === target.sessionId ? { ...session, title: scopedTitle } : session
      )
    )
    setRenameTarget(null)
    try {
      await openCodeConversationBridge.updateSession({
        sessionId: target.sessionId,
        title: scopedTitle,
        workingDirectory: projectWorkingDirectory
      })
      // 手动改名即满足「调用 session_rename 工具前先改名」的门槛，AI 不会因未改名而卡住
      patchResearchClawSessionMetadata(target.sessionId, { renamedByTool: true })
    } catch (error) {
      window.toast.error(
        error instanceof Error ? error.message : t('moduleChat.session.renameFailed', '重命名会话失败，请稍后重试。')
      )
      void refreshSessions()
    }
  }, [
    renameTarget,
    renameDraft,
    projectId,
    moduleType,
    sessionScopeKey,
    projectWorkingDirectory,
    setSessions,
    refreshSessions,
    t
  ])

  const handleRollback = useCallback(
    (idx: number) => {
      setMessages((msgs: ModuleChatMessage[]) => msgs.slice(0, idx))
    },
    [setMessages]
  )

  const handleDeleteMessage = useCallback(
    (messageId: string) => {
      setMessages((currentMessages) => currentMessages.filter((message) => message.id !== messageId))
    },
    [setMessages]
  )

  const openDeleteMessageConfirm = useCallback(
    (message: ModuleChatMessage) => {
      modal.confirm({
        title: t('moduleChat.deleteMessageConfirmTitle', '删除这条消息？'),
        content: t(
          'moduleChat.deleteMessageConfirmContent',
          '删除后，这条消息会从当前会话上下文中移除，后续回答可能会受到影响。'
        ),
        okText: t('common.delete'),
        cancelText: t('common.cancel'),
        okButtonProps: { danger: true },
        onOk: () => handleDeleteMessage(message.id)
      })
    },
    [handleDeleteMessage, modal, t]
  )

  const handleStartEditLastUserMessage = useCallback(
    (message: ModuleChatMessage) => {
      if (effectiveLoading || isAwaitingSessionRequest) {
        window.toast.warning(t('moduleChat.toast.replyInProgress'))
        return
      }

      setEditingMessageId(message.id)
    },
    [effectiveLoading, isAwaitingSessionRequest, t]
  )

  const handleCancelEditLastUserMessage = useCallback(() => {
    setEditingMessageId(null)
  }, [])

  const handleSubmitEditedLastUserMessage = useCallback(
    async (message: ModuleChatMessage, content: string) => {
      const sessionId = String(message.sessionId || activeSessionIdRef.current || activeSessionId || '').trim()
      if (!sessionId) {
        window.toast.warning(t('moduleChat.toast.sessionNotReady'))
        throw new Error('Module chat session is not ready')
      }

      if (effectiveLoading || isAwaitingSessionRequest) {
        window.toast.warning(t('moduleChat.toast.replyInProgress'))
        throw new Error('Module chat turn is busy')
      }

      const nextText = content.trim()
      if (!nextText) {
        window.toast.warning(t('moduleChat.toast.noSendableBody'))
        throw new Error('Edited module chat message is empty')
      }

      let didRevert = false
      setSubmittingEditedMessageId(message.id)
      try {
        await sendViaOpenCode(nextText, {
          beforeTurnDispatch: async () => {
            await openCodeConversationBridge.revertSession({
              messageId: message.id,
              sessionId,
              workingDirectory: projectWorkingDirectory
            })
            didRevert = true
            revertedMessageIdRef.current = message.id
            setRevertedMessageId(message.id)
            setMessages((currentMessages) => {
              const revertIndex = currentMessages.findIndex((item) => item.id === message.id)
              if (revertIndex < 0) {
                messagesRef.current = currentMessages
                return currentMessages
              }

              const nextMessages = currentMessages.slice(0, revertIndex)
              messagesRef.current = nextMessages
              return nextMessages
            })
          },
          rethrowOnError: true
        })

        if (!didRevert) {
          throw new Error('编辑重发未开始，请稍后重试。')
        }

        setEditingMessageId(null)
      } catch (error) {
        logger.warn('Failed to submit edited module chat OpenCode message', error as Error)
        const errorText = error instanceof Error ? error.message : String(error)
        if (/SessionBusyError|Session is busy/i.test(errorText)) {
          // 后端会话仍在收尾上一轮（工具调用/编译未结束），此刻无法 revert——明确提示用户等待或停止，避免静默失败。
          window.toast.warning(t('moduleChat.toast.sessionBusy'))
        }
        if (didRevert) {
          revertedMessageIdRef.current = null
          setRevertedMessageId(null)
          await openCodeConversationBridge
            .unrevertSession({
              sessionId,
              workingDirectory: projectWorkingDirectory
            })
            .catch((unrevertError) => {
              logger.warn('Failed to unrevert module chat OpenCode session after edit failure', unrevertError as Error)
            })
          await syncOpenCodeSessionMessages(sessionId).catch(() => undefined)
        }
        throw error
      } finally {
        setSubmittingEditedMessageId(null)
      }
    },
    [
      activeSessionId,
      effectiveLoading,
      isAwaitingSessionRequest,
      projectWorkingDirectory,
      sendViaOpenCode,
      syncOpenCodeSessionMessages,
      t
    ]
  )

  // ---- Context 用量计算 ----
  const contextTooltipTitle = useMemo(() => {
    if (
      contextMetrics.source === 'unavailable' ||
      contextMetrics.usagePercent === null ||
      contextMetrics.totalTokens === null
    ) {
      return (
        <div>
          {t(
            'moduleChat.contextUsage.pending',
            'Waiting for the first completed reply to update real session context usage.'
          )}
        </div>
      )
    }

    const lines = [
      t('moduleChat.contextUsage.summary', {
        count: contextMetrics.usagePercent,
        defaultValue: `Current session context usage ${contextMetrics.usagePercent}%`
      }),
      t('moduleChat.contextUsage.tokens', {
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
        t('moduleChat.contextUsage.model', {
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
          t('moduleChat.contextUsage.limitModel', {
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
  }, [contextMetrics, t])
  const displayedContextPercent = contextMetrics.usagePercent ?? 0

  // 导出会话到用户指定位置（自包含 JSON，可在任意机器导入）
  const handleExportSession = useCallback(
    async (session: { id: string; title?: string }) => {
      try {
        const rawTitle = session.title?.trim() || t('moduleChat.session.untitled', '未命名会话')
        const humanTitle = extractModuleChatSessionDisplayTitle(rawTitle, projectId, moduleType, sessionScopeKey)
        const savePath = await exportOpenCodeSessionToFile({
          sessionId: session.id,
          workingDirectory: projectWorkingDirectory,
          title: humanTitle,
          surface: 'module-chat'
        })
        if (savePath) {
          window.toast.success(
            t('moduleChat.session.exported', { defaultValue: '会话已导出：{{path}}', path: savePath })
          )
        }
      } catch (error) {
        window.toast.error(
          error instanceof Error ? error.message : t('moduleChat.session.exportFailed', '导出会话失败')
        )
      }
    },
    [moduleType, projectId, projectWorkingDirectory, sessionScopeKey, t]
  )

  // 导入会话：开启新会话接续；全量转写稿落盘，首条消息只注入有界摘录+文件指引（不会撑爆上下文）
  const handleImportSession = useCallback(async () => {
    if (isImportingSession) return
    const importToastKey = `module-chat-import-session-${Date.now()}`
    try {
      const file = await pickSessionImportFile()
      if (!file) return
      setIsImportingSession(true)
      // 动态进度：同一个 key 持续原位更新（转圈图标 + 分阶段描述），结束时被结果替换
      const showImportProgress = (description: string) =>
        window.toast.info({
          key: importToastKey,
          timeout: 0,
          icon: <SpinnerGap className="anticon-spin" size={16} weight="bold" />,
          title: t('moduleChat.session.importing', {
            defaultValue: '正在导入「{{title}}」…',
            title: file.title
          }),
          description
        })
      showImportProgress(
        t('moduleChat.session.importStepParse', {
          defaultValue: '正在解析会话文件（共 {{count}} 条消息）…',
          count: file.messages.length
        })
      )
      const transcript = buildImportedSessionTranscript(file)
      showImportProgress(t('moduleChat.session.importStepTranscript', '正在写入转写稿…'))
      const transcriptFilePath = await writeImportedTranscriptFile({
        transcript,
        title: file.title,
        workingDirectory: projectWorkingDirectory
      })
      showImportProgress(t('moduleChat.session.importStepSession', '正在创建新会话（首次可能需要十几秒）…'))
      // 直接创建真实会话并把导出的原始消息挂到它名下，切换后历史立即可见
      const importedName = `导入 · ${file.title}`.slice(0, 40)
      const ensured = await openCodeConversationBridge.ensureSession({
        modelId: openCodeModelId,
        sessionTitle: buildModuleChatScopedSessionTitle(projectId, moduleType, sessionScopeKey, importedName),
        workingDirectory: projectWorkingDirectory
      })
      showImportProgress(t('moduleChat.session.importStepMaterialize', '正在写入历史记录…'))
      await persistImportedSessionRawMessages(ensured.sessionId, file)
      importedRawMessagesCacheRef.current.delete(ensured.sessionId)
      showImportProgress(t('moduleChat.session.importStepFinish', '正在打开会话…'))
      await refreshSessions()
      await handleSwitchSession(ensured.sessionId)
      // handleSwitchSession 会作废未消费的导入上下文，需在切换后再挂载
      pendingImportedContextRef.current = buildImportedSessionHiddenContext({
        transcript,
        transcriptFilePath,
        sourceTitle: file.title,
        messageCount: file.messages.length
      })
      window.toast.success({
        key: importToastKey,
        title: t('moduleChat.session.imported', {
          defaultValue: '已导入「{{title}}」，直接发送消息即可接续对话',
          title: file.title
        })
      })
    } catch (error) {
      window.toast.error({
        key: importToastKey,
        title: error instanceof Error ? error.message : t('moduleChat.session.importFailed', '导入会话失败')
      })
    } finally {
      setIsImportingSession(false)
    }
  }, [
    handleSwitchSession,
    isImportingSession,
    moduleType,
    openCodeModelId,
    projectId,
    projectWorkingDirectory,
    refreshSessions,
    sessionScopeKey,
    t
  ])

  const otherModuleMenuItems: NonNullable<MenuProps['items']> = otherModuleSessions
    .filter((other) => !sessions.some((session) => session.id === other.id))
    .map((s) => {
      const humanTitle = extractModuleChatSessionDisplayTitle(s.title, projectId, moduleType, sessionScopeKey)
      const sourceLabel = describeSessionSource(s.sourceModuleType, s.sourceScopeKey)
      return {
        key: `other:${s.id}`,
        label: (
          <SessionMenuItem>
            <SessionMenuMain>
              {sourceLabel && <SessionModuleTag>{sourceLabel}</SessionModuleTag>}
              <SessionMenuLabel $active={false} title={humanTitle}>
                {truncateModuleChatSessionTitle(humanTitle)}
              </SessionMenuLabel>
            </SessionMenuMain>
            <SessionMenuMeta title={s.updatedAt ? new Date(s.updatedAt).toLocaleString('zh-CN') : ''}>
              {formatModuleChatSessionMenuTime(s.updatedAt)}
            </SessionMenuMeta>
            <SessionMenuActions>
              <Tooltip
                title={t('moduleChat.session.carryToNew', '在当前模块新建会话并带入这段内容（原会话不变）')}
                mouseLeaveDelay={0}>
                <SessionRenameBtn
                  aria-label={t('moduleChat.session.carryToNew', '在当前模块新建会话并带入这段内容（原会话不变）')}
                  disabled={effectiveLoading || isAwaitingSessionRequest}
                  onClick={(e) => {
                    e.stopPropagation()
                    void handleCarryForeignSession(s)
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation()
                  }}>
                  <ArrowSquareIn size={14} />
                </SessionRenameBtn>
              </Tooltip>
            </SessionMenuActions>
          </SessionMenuItem>
        ),
        onClick: () => {
          void handleContinueForeignSession(s)
        }
      }
    })

  const sessionMenuItems: MenuProps['items'] = [
    ...sessions.map((s) => {
      const rawTitle = s.title?.trim() || t('moduleChat.session.untitled', '未命名会话')
      const humanTitle = extractModuleChatSessionDisplayTitle(rawTitle, projectId, moduleType, sessionScopeKey)
      const displayTitle = truncateModuleChatSessionTitle(humanTitle)
      const sessionTime = formatModuleChatSessionMenuTime(s.updatedAt)
      const fullSessionTime = s.updatedAt ? new Date(s.updatedAt).toLocaleString('zh-CN') : ''
      const sourceLabel = describeSessionSource(s.sourceModuleType, s.sourceScopeKey)

      return {
        key: s.id,
        label: (
          <SessionMenuItem>
            <SessionMenuMain>
              {sourceLabel && <SessionModuleTag>{sourceLabel}</SessionModuleTag>}
              <SessionMenuLabel $active={s.id === activeSessionId} title={humanTitle}>
                {displayTitle}
              </SessionMenuLabel>
            </SessionMenuMain>
            <SessionMenuMeta title={fullSessionTime}>{sessionTime}</SessionMenuMeta>
            <SessionMenuActions>
              <Tooltip title={t('moduleChat.session.rename', '重命名会话')} mouseLeaveDelay={0}>
                <SessionRenameBtn
                  aria-label={t('moduleChat.session.rename', '重命名会话')}
                  onClick={(e) => {
                    e.stopPropagation()
                    openRenameSessionDialog(s)
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation()
                  }}>
                  <NotePencil size={14} />
                </SessionRenameBtn>
              </Tooltip>
              <Tooltip
                title={t('moduleChat.session.archiveTooltip', '归档会话（可在设置的"已归档会话"中还原）')}
                mouseLeaveDelay={0}>
                <SessionDeleteBtn
                  aria-label={t('moduleChat.session.archive', '归档会话')}
                  onClick={(e) => {
                    e.stopPropagation()
                    openDeleteSessionConfirm(s)
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation()
                  }}>
                  <Archive size={14} />
                </SessionDeleteBtn>
              </Tooltip>
            </SessionMenuActions>
          </SessionMenuItem>
        ),
        onClick: () => handleSwitchSession(s.id)
      }
    }),
    ...(otherModuleMenuItems.length > 0
      ? [
          { type: 'divider' as const },
          {
            type: 'group' as const,
            key: 'other-module-sessions',
            label: t('moduleChat.session.otherModules', '其他模块的会话 · 点击在这里接着聊'),
            children: otherModuleMenuItems
          }
        ]
      : []),
    { type: 'divider' as const },
    {
      key: 'new',
      label: isFreshSessionStarting
        ? t('moduleChat.session.creating', '新会话正在准备')
        : t('moduleChat.session.new', '新建会话'),
      icon: isFreshSessionStarting ? (
        <SpinnerGap className="anticon-spin" size={13} weight="bold" />
      ) : (
        <ChatDots size={13} />
      ),
      disabled: effectiveLoading || isAwaitingSessionRequest,
      onClick: () => {
        void handleNewSession()
      }
    },
    {
      key: 'import',
      label: t('moduleChat.session.import', '导入会话'),
      icon: <DownloadSimple size={13} />,
      disabled: effectiveLoading || isAwaitingSessionRequest,
      onClick: () => {
        void handleImportSession()
      }
    }
  ]

  const isSingleEmptyTip = (emptyStateContent.tips?.length ?? 0) === 1

  if (effectiveCollapsed) {
    return (
      <Container ref={containerRef} $collapsed data-tour={dataTour} data-module-chat-collapsed="true">
        <CollapsedPanel>
          <Tooltip title={t('moduleChat.expandAssistant', '展开 AI 助手')} placement="left">
            <CollapsedToggleBtn
              type="button"
              aria-label={t('moduleChat.expandAssistant', '展开 AI 助手')}
              onClick={() => handleCollapsedChange(false)}>
              <CaretLeft size={16} weight="bold" />
            </CollapsedToggleBtn>
          </Tooltip>
          <CollapsedBrand>
            <Sparkle size={16} weight="fill" />
            <CollapsedBrandText>AI</CollapsedBrandText>
          </CollapsedBrand>
          {effectiveSessionBusy && <CollapsedBusyDot aria-hidden="true" />}
        </CollapsedPanel>
      </Container>
    )
  }

  // the quick phrases make room for the questions about the picture
  const asksAboutPicture = showsPictureQuickAsks({ hasImage: hasImageAttachment(attachments), draft: input })

  return (
    <Container
      ref={containerRef}
      data-tour={dataTour}
      data-module-chat-collapsed="false"
      onDragOver={handlePanelDragOver}
      onDragEnter={handlePanelDragOver}
      onDragLeave={handlePanelDragLeave}
      onDrop={handlePanelDrop}>
      <Header>
        <HeaderLeft>
          <HeaderTitle>
            <Sparkle size={15} weight="fill" />
            <span>AI</span>
          </HeaderTitle>
          <ChatModeToggle
            mode={effectiveChatMode}
            onChange={handleChatModeChange}
            disabled={isAwaitingSessionRequest}
          />
        </HeaderLeft>
        <HeaderRight>
          <AgentMapButton
            active={effectiveSessionBusy}
            button={HeaderBtn}
            refreshKey={messages.length}
            sessionId={activeSessionId || undefined}
            workingDirectory={projectWorkingDirectory}
          />
          <Tooltip title={t('moduleChat.session.export', '导出当前会话')}>
            <HeaderBtn
              disabled={!activeSessionId}
              onClick={() => {
                const activeSession = sessions.find((session) => session.id === activeSessionId)
                if (activeSession) {
                  void handleExportSession(activeSession)
                }
              }}>
              <Export size={14} />
            </HeaderBtn>
          </Tooltip>
          {crossGenerateSlot}
          {extraHeaderRight}
          <Tooltip title={t('moduleChat.collapseRight', '向右折叠')}>
            <HeaderBtn
              type="button"
              aria-label={t('moduleChat.collapseRight', '向右折叠')}
              onClick={() => handleCollapsedChange(true)}>
              <CaretRight size={15} weight="bold" />
            </HeaderBtn>
          </Tooltip>
          <Tooltip
            title={
              isFreshSessionStarting
                ? t('moduleChat.session.creating', '新会话正在准备')
                : t('moduleChat.session.new', '新建会话')
            }>
            <HeaderBtn
              disabled={effectiveLoading || isAwaitingSessionRequest}
              onClick={() => {
                void handleNewSession()
              }}>
              {isFreshSessionStarting ? (
                <SpinnerGap className="anticon-spin" size={15} weight="bold" />
              ) : (
                <ChatDots size={15} />
              )}
            </HeaderBtn>
          </Tooltip>
          <Dropdown
            menu={{ items: sessionMenuItems }}
            trigger={['click']}
            placement="bottomRight"
            onOpenChange={(open) => {
              if (open) {
                void refreshOtherModuleSessions()
              }
            }}
            popupRender={(menu) => <SessionMenuScrollShell>{menu}</SessionMenuScrollShell>}>
            <HeaderBtn>
              <DotsThree size={15} weight="bold" />
            </HeaderBtn>
          </Dropdown>

          {onClose && (
            <HeaderBtn onClick={onClose}>
              <X size={15} />
            </HeaderBtn>
          )}
        </HeaderRight>
      </Header>

      {isFreshSessionStarting && (
        <FreshSessionNotice role="status" aria-live="polite">
          <SpinnerGap className="anticon-spin" size={14} weight="bold" />
          <span>{t('moduleChat.session.creating', '新会话正在准备')}</span>
        </FreshSessionNotice>
      )}

      {/* 选中上下文显示 */}
      {selectedContext && selectedContext.length > 0 && (
        <SelectedContextRow>
          <OpenCodeContextTray
            chipMaxWidth="min(220px, calc(100% - 72px))"
            label={selectedContextTitle || t('moduleChat.contextLabel')}
            singleLine
            items={selectedContext.map((item) => ({
              key: item.id,
              label: item.label,
              title: [item.filePath, item.route, item.description, item.comment, item.preview]
                .filter(Boolean)
                .join('\n'),
              tone: 'context' as const
            }))}
          />
        </SelectedContextRow>
      )}

      <MessagesViewport>
        <ScopedMessagesArea
          openCodeScope={{ sessionId: activeSessionId || undefined, workingDirectory: projectWorkingDirectory }}
          ref={messagesAreaRef}
          onWheelCapture={handleMessagesAreaWheel}>
          {messages.length === 0 ? (
            <EmptyState>
              <EmptyStatePanel $singleTip={isSingleEmptyTip}>
                {!isSingleEmptyTip && emptyStateContent.badge && (
                  <EmptyStateBadge>
                    <Sparkle size={14} weight="fill" />
                    <span>{emptyStateContent.badge}</span>
                  </EmptyStateBadge>
                )}
                {!isSingleEmptyTip && emptyStateContent.title && (
                  <EmptyStateTitle>{emptyStateContent.title}</EmptyStateTitle>
                )}
                {!isSingleEmptyTip && <EmptyStateDescription>{emptyStateContent.description}</EmptyStateDescription>}
                {moduleType === 'datahub' && !isSingleEmptyTip ? (
                  <DatahubEmptyGuide t={t} />
                ) : (
                  emptyStateContent.tips &&
                  emptyStateContent.tips.length > 0 &&
                  (isSingleEmptyTip ? (
                    <EmptyStateSingleTip>
                      <EmptyStateSingleTipHeader>
                        <EmptyStateTipIcon>
                          <Sparkle size={14} weight="fill" />
                        </EmptyStateTipIcon>
                        <EmptyStateSingleTipLabel>
                          {t('moduleChat.emptySingleTipLabel', '可以直接这样提需求')}
                        </EmptyStateSingleTipLabel>
                      </EmptyStateSingleTipHeader>
                      <EmptyStateSingleTipText>{emptyStateContent.tips[0]}</EmptyStateSingleTipText>
                    </EmptyStateSingleTip>
                  ) : (
                    <EmptyStateTips>
                      {emptyStateContent.tips.map((tip, index) => (
                        <EmptyStateTip key={tip}>
                          <EmptyStateTipIndex>{index + 1}</EmptyStateTipIndex>
                          <EmptyStateTipText>{tip}</EmptyStateTipText>
                        </EmptyStateTip>
                      ))}
                    </EmptyStateTips>
                  ))
                )}
              </EmptyStatePanel>
            </EmptyState>
          ) : (
            <ModuleChatMessagesList
              currentBusyHint={currentBusyHint}
              deleteMessageLabel={t('moduleChat.deleteMessage', '删除消息')}
              effectiveLoading={effectiveLoading}
              editingMessageId={editingMessageId}
              extractActions={extractActions}
              messageActionsDisabled={effectiveSessionBusy}
              messages={messages}
              onCancelEditMessage={handleCancelEditLastUserMessage}
              onDeleteMessage={openDeleteMessageConfirm}
              onEditLastUserMessage={handleStartEditLastUserMessage}
              onExecuteActions={onExecuteActions}
              onOpenCodeReviewFile={onOpenCodeReviewFile}
              onRollback={handleRollback}
              onSubmitEditedLastUserMessage={handleSubmitEditedLastUserMessage}
              projectWorkingDirectory={projectWorkingDirectory}
              submittingEditedMessageId={submittingEditedMessageId}
              thinkingHintIdx={thinkingHintIdx}
            />
          )}
          {effectiveLoading && (
            <ElapsedTimer>
              <ThinkingDots aria-hidden="true">
                <span />
                <span />
                <span />
              </ThinkingDots>
              {elapsedSeconds >= 60
                ? `${Math.floor(elapsedSeconds / 60)}m ${elapsedSeconds % 60}s`
                : `${elapsedSeconds}s`}
            </ElapsedTimer>
          )}
          {isCompactingSession && <ModuleCompactionStatus />}
          <div ref={messagesEndRef} />
        </ScopedMessagesArea>
        <ScrollToBottomButton
          label={t('chat.navigation.bottom', '滚动到底部')}
          visible={showScrollToBottom}
          onClick={() => scrollMessagesToBottom('smooth')}
        />
      </MessagesViewport>

      <InputArea>
        {attachments.length > 0 && (
          <AttachmentPreview>
            {attachments.map((att, idx) => (
              <AttachmentChip key={idx}>
                {att.type === 'image' && att.dataUrl ? (
                  <AttachmentThumb src={att.dataUrl} alt={att.name} />
                ) : (
                  <Paperclip size={12} />
                )}
                <AttachmentName title={att.path || att.name}>
                  {att.name.length > 20 ? att.name.slice(0, 18) + '...' : att.name}
                </AttachmentName>
                <AttachmentRemoveBtn onClick={() => handleRemoveAttachment(idx)}>
                  <X size={10} />
                </AttachmentRemoveBtn>
              </AttachmentChip>
            ))}
          </AttachmentPreview>
        )}
        <VisionModelHint
          model={defaultModel}
          hasImage={hasImageAttachment(attachments)}
          onSelectModel={handleSelectModuleChatModel}
        />
        <PictureQuickAsks
          hasImage={hasImageAttachment(attachments)}
          draft={input}
          disabled={isAwaitingSessionRequest}
          onAsk={(question) => void handleAskAboutPicture(question)}
        />
        {visibleQuickPhrases.length > 0 && !asksAboutPicture && (
          <QuickPhraseFloatBar>
            <QuickPhraseTrack>
              {visibleQuickPhrases.map((phrase) => (
                <QuickPhraseChip
                  key={`${phrase.label}-${phrase.prompt}`}
                  type="button"
                  onClick={() => {
                    if (phrase.fillInput) {
                      appendToInput(phrase.prompt)
                      focusInputAtEnd()
                      return
                    }
                    void handleSendQuickPhrase(phrase.prompt)
                  }}>
                  {phrase.label}
                </QuickPhraseChip>
              ))}
            </QuickPhraseTrack>
            {phrasePool.length > MAX_VISIBLE_QUICK_PHRASES && (
              <QuickPhraseShuffleBtn type="button" onClick={refreshQuickPhrases}>
                <ArrowClockwise size={12} />
                <span>{t('settings.quickPhrase.shuffle', '换一组')}</span>
              </QuickPhraseShuffleBtn>
            )}
          </QuickPhraseFloatBar>
        )}
        {(externalContextRefs.length > 0 || selectedSlashReferences.length > 0) && (
          <OpenCodeContextTray
            items={[
              ...externalContextRefs.map((item) => ({
                key: item.key,
                label: `${t('moduleChat.literatureBlock')} · ${item.label}${item.pageNumber > 0 ? ` · P${item.pageNumber}` : ''}`,
                onRemove: () => handleRemoveExternalContextRef(item.key),
                tone: 'external' as const,
                title: item.excerpt
              })),
              ...selectedSlashReferences.map((item) => ({
                key: item.key,
                label: `${getSlashReferenceModuleLabel(item.moduleType)} · ${item.title}`,
                onRemove: () => handleRemoveSlashReference(item.key),
                tone: 'slash' as const,
                title: item.description || item.subtitle
              }))
            ]}
          />
        )}
        {queuedFollowups.length > 0 && (
          <FollowupQueueDock>
            <FollowupQueueHeader>
              <span>{t('moduleChat.sendQueue')}</span>
              <strong>{queuedFollowups.length}</strong>
            </FollowupQueueHeader>
            {queuedFollowups.map((item, index) => {
              const steering = steeringFollowupIds.has(item.id)
              return (
                <FollowupQueueItem key={item.id}>
                  <FollowupQueueText title={item.text}>
                    {index + 1}. {item.preview}
                  </FollowupQueueText>
                  <FollowupQueueActions>
                    <FollowupQueueButton
                      type="button"
                      disabled={steering}
                      onClick={() => void handleGuideQueuedFollowup(item.id)}>
                      {steering ? t('moduleChat.queue.sending') : t('moduleChat.queue.guide')}
                    </FollowupQueueButton>
                    <FollowupQueueButton type="button" onClick={() => editQueuedFollowup(item.id)}>
                      {t('common.edit')}
                    </FollowupQueueButton>
                    <FollowupQueueIconButton
                      type="button"
                      aria-label={t('moduleChat.queue.removeItem')}
                      onClick={() => removeQueuedFollowup(item.id)}>
                      <X size={11} />
                    </FollowupQueueIconButton>
                  </FollowupQueueActions>
                </FollowupQueueItem>
              )
            })}
          </FollowupQueueDock>
        )}
        {sessionQuestionRequest && (
          <OpenCodeQuestionDock
            queueLength={sessionQuestionQueueCount}
            queuePosition={1}
            request={sessionQuestionRequest}
            onReject={() => handleRejectQuestion(sessionQuestionRequest)}
            onSubmit={(answers) => handleReplyQuestion(sessionQuestionRequest, answers)}
          />
        )}
        <ModulePinnedTodoSlot>
          <PinnedTodoPanelView
            activeTodoInfo={visibleModuleTodoPanelInfo}
            onClose={handleCloseModuleTodoPanel}
            runActive={effectiveSessionBusy}
          />
        </ModulePinnedTodoSlot>
        {toolStall && (
          <ToolStallWarningBanner
            stall={toolStall}
            surfaceSessionKey={moduleChatSurfaceSessionKey}
            interrupting={toolStallInterrupting}
            onInterrupt={handleToolStallInterrupt}
            onSnooze={handleToolStallSnooze}
          />
        )}
        <InputBox>
          <InputResizeHandle onMouseDown={handleInputResizeStart}>
            <DotsSixVertical size={14} />
          </InputResizeHandle>
          <ChatMentionInput
            ref={mentionInputRef}
            placeholder={screenshotAsk.placeholder ?? chatInputPlaceholder}
            disabled={isAwaitingSessionRequest}
            style={inputCustomHeight ? { height: inputCustomHeight, maxHeight: inputCustomHeight } : undefined}
            onChange={handleMentionChange}
            onPaste={handlePaste}
            onCompositionStart={() => {
              isComposingRef.current = true
            }}
            onCompositionEnd={() => {
              isComposingRef.current = false
            }}
            onKeyDown={(e) => {
              // 撤销/重做：交给浏览器原生（contenteditable）处理
              if (activeSlashQuery) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  setActiveSlashResultIndex((prev) =>
                    visibleSlashMenuItems.length ? (prev + 1) % visibleSlashMenuItems.length : 0
                  )
                  return
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault()
                  setActiveSlashResultIndex((prev) =>
                    visibleSlashMenuItems.length
                      ? (prev - 1 + visibleSlashMenuItems.length) % visibleSlashMenuItems.length
                      : 0
                  )
                  return
                }
                if (e.key === 'Escape') {
                  e.preventDefault()
                  if (!normalizedSlashQuery && activeSlashModule) {
                    handleBackToSlashRoot()
                    return
                  }
                  setActiveSlashQuery(null)
                  setActiveSlashModule(null)
                  return
                }
                if (e.key === 'Enter') {
                  e.preventDefault()
                  if (visibleSlashMenuItems.length > 0) {
                    const nextItem =
                      visibleSlashMenuItems[Math.min(activeSlashResultIndex, visibleSlashMenuItems.length - 1)]
                    if (nextItem) {
                      handleSlashMenuSelection(nextItem)
                    }
                  }
                  return
                }
              }

              if (e.key === 'Enter') {
                if (e.shiftKey) {
                  // Shift+Enter 换行
                  e.preventDefault()
                  mentionInputRef.current?.insertText('\n')
                  return
                }
                // 输入法候选确认阶段按回车不应触发发送
                const nativeEvent = e.nativeEvent as KeyboardEvent & { isComposing?: boolean; keyCode?: number }
                if (isComposingRef.current || nativeEvent.isComposing || nativeEvent.keyCode === 229) {
                  return
                }
                e.preventDefault()
                handleSend()
              }
            }}
          />
          {activeSlashQuery && (
            <SlashMenu>
              <SlashMenuHeader>
                {activeSlashModule && !normalizedSlashQuery ? (
                  <SlashMenuBackButton
                    type="button"
                    onMouseDown={(event) => {
                      event.preventDefault()
                      handleBackToSlashRoot()
                    }}>
                    {t('moduleChat.slash.backToCategories')}
                  </SlashMenuBackButton>
                ) : null}
                <SlashMenuHint>
                  {normalizedSlashQuery
                    ? t('moduleChat.slash.hintGlobalSearch')
                    : activeSlashModule === 'skills' && !activeSlashSkillModule
                      ? t('moduleChat.slash.hintModule', { module: 'Skills · 先选择模块' })
                      : activeSlashSkillModule
                        ? t('moduleChat.slash.hintModule', {
                            module: `Skills · ${getSlashSkillModuleLabel(activeSlashSkillModule)}`
                          })
                        : activeSlashModule
                          ? t('moduleChat.slash.hintModule', {
                              module: getSlashReferenceModuleLabel(activeSlashModule)
                            })
                          : t('moduleChat.slash.hintRoot')}
                </SlashMenuHint>
              </SlashMenuHeader>
              {slashLoading ? (
                <SlashMenuEmpty>{t('moduleChat.slash.indexing')}</SlashMenuEmpty>
              ) : visibleSlashMenuItems.length > 0 ? (
                visibleSlashMenuItems.map((menuItem, index) => (
                  <SlashMenuItem
                    key={menuItem.key}
                    $active={index === activeSlashResultIndex}
                    $compact={menuItem.kind !== 'reference'}
                    onMouseDown={(event) => {
                      event.preventDefault()
                      handleSlashMenuSelection(menuItem)
                    }}>
                    {menuItem.kind === 'reference' ? (
                      <>
                        <SlashMenuItemMeta>
                          <SlashMenuModule>{getSlashReferenceModuleLabel(menuItem.item.moduleType)}</SlashMenuModule>
                          <SlashMenuTitle>{menuItem.item.title}</SlashMenuTitle>
                        </SlashMenuItemMeta>
                        {menuItem.item.subtitle ? (
                          <SlashMenuSubtitle>{menuItem.item.subtitle}</SlashMenuSubtitle>
                        ) : null}
                        {menuItem.item.description ? (
                          <SlashMenuDescription>{menuItem.item.description}</SlashMenuDescription>
                        ) : null}
                      </>
                    ) : menuItem.kind === 'category' || menuItem.kind === 'skillModule' ? (
                      <SlashMenuCompactRow>
                        <SlashMenuTitle>{menuItem.title}</SlashMenuTitle>
                        <SlashMenuCount>{menuItem.count}</SlashMenuCount>
                      </SlashMenuCompactRow>
                    ) : (
                      <SlashMenuCompactRow>
                        <SlashMenuTitle>{menuItem.title}</SlashMenuTitle>
                        <SlashMenuPill>{t('moduleChat.slash.quick')}</SlashMenuPill>
                      </SlashMenuCompactRow>
                    )}
                  </SlashMenuItem>
                ))
              ) : (
                <SlashMenuEmpty>
                  {normalizedSlashQuery
                    ? t('moduleChat.slash.emptyNoMatch')
                    : activeSlashModule
                      ? t('moduleChat.slash.emptyCategory')
                      : t('moduleChat.slash.emptyBrowse')}
                </SlashMenuEmpty>
              )}
            </SlashMenu>
          )}
          <InputToolbar>
            <InputToolbarLeft>
              {extraInputToolbarLeft}
              <Tooltip title={t('moduleChat.addAttachment')}>
                <ToolbarBtn onClick={handleAttachFile} disabled={isAwaitingSessionRequest}>
                  <Paperclip size={14} />
                </ToolbarBtn>
              </Tooltip>
              <ScreenshotAskButton
                as={ToolbarBtn}
                iconSize={14}
                disabled={isAwaitingSessionRequest}
                onClick={screenshotAsk.start}
              />
              <Dropdown
                trigger={['click']}
                disabled={isAwaitingSessionRequest}
                menu={{
                  selectedKeys: [reasoningEffortSetting],
                  items: [
                    {
                      key: 'default',
                      label: t('moduleChat.reasoningEffort.default', '默认（跟随模型）'),
                      onClick: () => handleChangeReasoningEffort('default')
                    },
                    {
                      key: 'off',
                      label: t('moduleChat.reasoningEffort.off', '关（尽量不推理）'),
                      onClick: () => handleChangeReasoningEffort('off')
                    },
                    {
                      key: 'minimal',
                      label: t('moduleChat.reasoningEffort.minimal', '极低（minimal）'),
                      onClick: () => handleChangeReasoningEffort('minimal')
                    },
                    {
                      key: 'low',
                      label: t('moduleChat.reasoningEffort.low', '低（更快更省）'),
                      onClick: () => handleChangeReasoningEffort('low')
                    },
                    {
                      key: 'medium',
                      label: t('moduleChat.reasoningEffort.medium', '中'),
                      onClick: () => handleChangeReasoningEffort('medium')
                    },
                    {
                      key: 'high',
                      label: t('moduleChat.reasoningEffort.high', '高（更强更耗额度）'),
                      onClick: () => handleChangeReasoningEffort('high')
                    },
                    {
                      key: 'xhigh',
                      label: t('moduleChat.reasoningEffort.xhigh', '极高（xhigh）'),
                      onClick: () => handleChangeReasoningEffort('xhigh')
                    },
                    {
                      key: 'max',
                      label: t('moduleChat.reasoningEffort.max', '最大（max）'),
                      onClick: () => handleChangeReasoningEffort('max')
                    },
                    { type: 'divider' },
                    {
                      key: 'hint',
                      disabled: true,
                      label: (
                        <ReasoningMenuHint>
                          {t('moduleChat.reasoningEffort.hint', '按模型能力生效，不支持的档位自动按默认处理')}
                        </ReasoningMenuHint>
                      )
                    }
                  ]
                }}>
                <Tooltip
                  title={t('moduleChat.reasoningEffort.tooltip', {
                    defaultValue: '推理力度：{{level}}（更高≈更强推理，但消耗更多 token/额度）',
                    level: reasoningEffortLabel
                  })}>
                  <ReasoningEffortBtn
                    $active={reasoningEffortSetting !== 'default' && reasoningEffortSetting !== 'off'}
                    disabled={isAwaitingSessionRequest}>
                    <Sparkle size={13} />
                    <span>{reasoningEffortLabel}</span>
                    <CaretDown size={9} weight="bold" />
                  </ReasoningEffortBtn>
                </Tooltip>
              </Dropdown>
            </InputToolbarLeft>
            <InputToolbarRight>
              <Tooltip title={t('moduleChat.slashTriggerTooltip')}>
                <SlashTriggerBtn
                  onClick={handleSlashTriggerClick}
                  disabled={isAwaitingSessionRequest}
                  aria-label="Slash reference">
                  <SlashTriggerText>/</SlashTriggerText>
                </SlashTriggerBtn>
              </Tooltip>
              <InputOptimizationButton
                size={30}
                status={moduleChatInputOptimization.status}
                disabled={!moduleChatInputOptimization.canOptimize || effectiveSessionBusy}
                onOptimize={moduleChatInputOptimization.optimize}
                onRevert={moduleChatInputOptimization.revert}
              />
              {effectiveSessionBusy ? (
                <>
                  <SendBtn onClick={handleSend} disabled={!hasComposerContent} title={t('moduleChat.addToSendQueue')}>
                    <PaperPlaneTilt size={14} weight="fill" />
                  </SendBtn>
                  <Tooltip
                    title={sessionQuestionRequest ? t('moduleChat.rejectAndStop') : t('moduleChat.stopGenerating')}>
                    <StopBtn onClick={handleStopCurrentAction}>
                      <Square size={14} fill="currentColor" />
                    </StopBtn>
                  </Tooltip>
                </>
              ) : (
                <SendBtn onClick={handleSend} disabled={isAwaitingSessionRequest || !hasComposerContent}>
                  <PaperPlaneTilt size={14} weight="fill" />
                </SendBtn>
              )}
            </InputToolbarRight>
          </InputToolbar>
        </InputBox>
        <ContextBar>
          <Tooltip title={contextTooltipTitle}>
            <ContextInfo>
              <ContextUsageRing percent={displayedContextPercent} size={18} />
            </ContextInfo>
          </Tooltip>
          <ContextActions>
            <Tooltip title={t(activeSessionId ? CONTEXT_COMPACTION_TOOLTIP : CONTEXT_COMPACTION_DISABLED_TOOLTIP)}>
              <ToolbarBtn
                type="button"
                disabled={!canCompactModuleChatSession || isCompactingSession}
                onClick={handleCompactModuleChatSession}
                aria-label={t('moduleChat.compactContext')}>
                {isCompactingSession ? (
                  <SpinnerGap className="anticon-spin" size={14} weight="bold" />
                ) : (
                  <Database size={14} weight="bold" />
                )}
              </ToolbarBtn>
            </Tooltip>
            {showDefaultModelSwitch && (
              <MiniDefaultModelButton model={defaultModel} onSelectModel={handleSelectModuleChatModel} size={30} />
            )}
          </ContextActions>
        </ContextBar>
      </InputArea>

      {isDropActive && (
        <DropOverlay>
          <Sparkle size={14} weight="fill" />
          <span>{t('moduleChat.dropToAdd')}</span>
        </DropOverlay>
      )}
      <Modal
        open={!!renameTarget}
        title={t('moduleChat.session.rename', '重命名会话')}
        okText={t('common.save', '保存')}
        cancelText={t('common.cancel')}
        onOk={() => void confirmRenameSession()}
        onCancel={() => setRenameTarget(null)}
        okButtonProps={{ disabled: !renameDraft.trim() }}
        // move keyboard focus into the dialog (the dialog keeps Tab inside itself): an editor behind it,
        // e.g. the Word workbench, must not keep receiving keystrokes while the dialog is open
        afterOpenChange={(open) => {
          if (open) renameInputRef.current?.focus({ cursor: 'all' })
        }}
        destroyOnHidden>
        <Input
          ref={renameInputRef}
          autoFocus
          value={renameDraft}
          maxLength={80}
          placeholder={t('moduleChat.session.renamePlaceholder', '输入新的会话名称')}
          onChange={(event) => setRenameDraft(event.target.value)}
          onPressEnter={() => {
            if (renameDraft.trim()) void confirmRenameSession()
          }}
        />
      </Modal>
    </Container>
  )
}

const Container = styled.div<{ $collapsed?: boolean }>`
  display: flex;
  flex-direction: column;
  flex: ${({ $collapsed }) => ($collapsed ? `0 0 ${MODULE_CHAT_COLLAPSED_WIDTH}px` : '1 1 auto')};
  width: ${({ $collapsed }) => ($collapsed ? `${MODULE_CHAT_COLLAPSED_WIDTH}px` : '100%')};
  min-width: ${({ $collapsed }) => ($collapsed ? `${MODULE_CHAT_COLLAPSED_WIDTH}px` : '0')};
  max-width: ${({ $collapsed }) => ($collapsed ? `${MODULE_CHAT_COLLAPSED_WIDTH}px` : 'none')};
  height: 100%;
  min-height: 0;
  overflow: hidden;
  position: relative;
  background: var(--color-background);
  margin-left: ${({ $collapsed }) => ($collapsed ? 'auto' : 0)};
`

const Header = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 0 12px;
  height: 40px;
  border-bottom: 0.5px solid var(--color-border);
  flex-shrink: 0;
  background: var(--color-background);
`

/* in line with the header above it */
const SelectedContextRow = styled.div`
  padding: 6px 12px 0;
  flex-shrink: 0;
`

const HeaderLeft = styled.div`
  display: flex;
  align-items: center;
  gap: 10px;
`

const HeaderTitle = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
  font-size: 13px;
  color: var(--color-text);
  svg { color: var(--color-primary); }
`

const HeaderRight = styled.div`
  display: flex;
  align-items: center;
  gap: 2px;
`

const HeaderBtn = styled.button`
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-3);
  cursor: pointer;
  transition: all 0.15s;
  &:hover { background: var(--color-background-soft); color: var(--color-text); }
  &:disabled {
    opacity: 0.55;
    cursor: default;
  }
  &:disabled:hover {
    background: transparent;
    color: var(--color-text-3);
  }
`

const FreshSessionNotice = styled.div`
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: 30px;
  padding: 0 12px;
  border-bottom: 0.5px solid var(--color-border);
  background: color-mix(in srgb, var(--color-background) 88%, var(--color-primary) 12%);
  color: var(--color-primary);
  font-size: 12px;
  font-weight: 500;
  flex-shrink: 0;

  body[theme-mode='dark'] & {
    background: color-mix(in srgb, var(--color-background-soft) 78%, var(--color-primary) 22%);
  }
`

const CollapsedPanel = styled.div`
  width: ${MODULE_CHAT_COLLAPSED_WIDTH}px;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 8px 6px;
  border-left: 0.5px solid var(--color-border);
  background: var(--color-background);
`

const CollapsedToggleBtn = styled.button`
  display: flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-3);
  cursor: pointer;
  transition: all 0.15s;

  &:hover {
    background: var(--color-background-soft);
    color: var(--color-text);
  }
`

const CollapsedBrand = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  color: var(--color-primary);
`

const CollapsedBrandText = styled.span`
  font-size: 12px;
  line-height: 1;
  font-weight: 700;
`

const CollapsedBusyDot = styled.span`
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--color-primary);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-primary) 18%, transparent);
`

const QuickPhraseFloatBar = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  margin-bottom: 2px;
  flex-shrink: 0;
`

const QuickPhraseTrack = styled.div`
  display: flex;
  align-items: center;
  flex: 1;
  gap: 6px;
  overflow-x: auto;
  min-width: 0;
  padding: 2px 0;
  margin: -2px 0;
  &::-webkit-scrollbar {
    height: 4px;
  }
`

const QuickPhraseChip = styled.button`
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: var(--color-background);
  color: var(--color-text);
  font-size: 12px;
  line-height: 1;
  padding: 6px 10px;
  cursor: pointer;
  white-space: nowrap;
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.08);
  transition: all 0.15s ease;

  &:hover:not(:disabled) {
    border-color: var(--color-primary);
    color: var(--color-primary);
    background: color-mix(in srgb, var(--color-background) 82%, var(--color-primary) 18%);
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--color-primary) 28%, transparent);
  }

  &:disabled {
    opacity: 0.5;
    cursor: default;
  }
`

const QuickPhraseShuffleBtn = styled.button`
  display: flex;
  align-items: center;
  gap: 4px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: var(--color-background);
  color: var(--color-text-2);
  font-size: 12px;
  padding: 6px 10px;
  cursor: pointer;
  white-space: nowrap;
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.08);
  transition: all 0.15s ease;

  &:hover:not(:disabled) {
    border-color: var(--color-primary);
    color: var(--color-primary);
    background: color-mix(in srgb, var(--color-background) 82%, var(--color-primary) 18%);
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--color-primary) 28%, transparent);
  }

  &:disabled {
    opacity: 0.5;
    cursor: default;
  }
`

const SlashMenu = styled.div`
  border-top: 1px solid var(--color-border);
  padding: 8px 8px 6px;
  max-height: 260px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
  background: rgba(255, 255, 255, 0.02);
`

const SlashMenuHeader = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 4px 4px;
`

const SlashMenuHint = styled.div`
  font-size: 11px;
  color: var(--color-text-3);
  flex: 1;
  min-width: 0;
`

const SlashMenuBackButton = styled.button`
  border: none;
  background: transparent;
  color: var(--color-primary);
  padding: 0;
  font-size: 11px;
  cursor: pointer;
  flex-shrink: 0;
`

const SlashMenuItem = styled.button<{ $active: boolean; $compact?: boolean }>`
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: ${(props) => (props.$compact ? '0' : '2px')};
  width: 100%;
  text-align: left;
  border: 1px solid ${(props) => (props.$active ? 'rgba(59, 130, 246, 0.35)' : 'transparent')};
  background: ${(props) => (props.$active ? 'rgba(59, 130, 246, 0.12)' : 'transparent')};
  color: var(--color-text);
  border-radius: 8px;
  padding: ${(props) => (props.$compact ? '6px 8px' : '8px 10px')};
  cursor: pointer;
  transition: all 0.15s ease;

  &:hover {
    border-color: rgba(59, 130, 246, 0.28);
    background: rgba(59, 130, 246, 0.1);
  }
`

const SlashMenuItemMeta = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
`

const SlashMenuCompactRow = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  gap: 8px;
`

const SlashMenuModule = styled.span`
  font-size: 11px;
  color: var(--color-primary);
  flex-shrink: 0;
`

const SlashMenuTitle = styled.span`
  font-size: 13px;
  font-weight: 500;
`

const SlashMenuSubtitle = styled.span`
  font-size: 11px;
  color: var(--color-text-2);
`

const SlashMenuCount = styled.span`
  font-size: 11px;
  color: var(--color-text-2);
  flex-shrink: 0;
`

const SlashMenuPill = styled.span`
  font-size: 10px;
  color: var(--color-primary);
  border: 1px solid rgba(59, 130, 246, 0.22);
  background: rgba(59, 130, 246, 0.08);
  border-radius: 999px;
  padding: 1px 6px;
  flex-shrink: 0;
`

const SlashMenuDescription = styled.span`
  font-size: 11px;
  color: var(--color-text-3);
  line-height: 1.45;
`

const SlashMenuEmpty = styled.div`
  font-size: 12px;
  color: var(--color-text-3);
  padding: 6px 4px 8px;
`

const DropOverlay = styled.div`
  position: absolute;
  inset: 44px 12px 12px;
  border: 1px dashed var(--color-primary);
  border-radius: 12px;
  background: rgba(54, 126, 255, 0.08);
  color: var(--color-primary);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 500;
  pointer-events: none;
  z-index: 5;
`
const SessionMenuScrollShell = styled.div`
  max-height: min(62vh, 560px);
  overflow-y: auto;
  border-radius: 8px;
  box-shadow:
    0 6px 16px 0 rgba(0, 0, 0, 0.08),
    0 3px 6px -4px rgba(0, 0, 0, 0.12),
    0 9px 28px 8px rgba(0, 0, 0, 0.05);

  .ant-dropdown-menu {
    box-shadow: none;
  }
`

const SessionMenuItem = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 10px;
  padding: 7px 2px;
  min-width: 300px;
  width: min(560px, calc(100vw - 96px));
  max-width: calc(100vw - 96px);
  box-sizing: border-box;
`

const SessionMenuActions = styled.div`
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
`

const SessionMenuMain = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
`

const SessionModuleTag = styled.span`
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--color-background-mute);
  color: var(--color-text-2);
  font-size: 11.5px;
  line-height: 18px;
  white-space: nowrap;
`

const SessionMenuLabel = styled.span<{ $active: boolean }>`
  display: block;
  flex: 1 1 auto;
  min-width: 0;
  max-width: 100%;
  font-size: 13.5px;
  line-height: 1.5;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: ${({ $active }) => ($active ? 'var(--color-primary)' : 'inherit')};
  font-weight: ${({ $active }) => ($active ? 500 : 400)};
`

const SessionMenuMeta = styled.span`
  min-width: 62px;
  color: var(--color-text-3);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  text-align: right;
  white-space: nowrap;
`

const SessionDeleteBtn = styled.button`
  display: flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-3);
  cursor: pointer;
  flex-shrink: 0;
  &:hover { background: var(--color-error); color: white; }
  &:disabled {
    opacity: 0.35;
    cursor: default;
  }
  &:disabled:hover {
    background: transparent;
    color: var(--color-text-3);
  }
`

const SessionRenameBtn = styled(SessionDeleteBtn)`
  &:hover {
    background: var(--color-primary);
    color: white;
  }
`

const MessagesViewport = styled.div`
  position: relative;
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
`

const MessagesArea = styled.div`
  flex: 1;
  width: 100%;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
`

// 子 Agent 卡片 / 查看器从这里取会话所在目录
const ScopedMessagesArea = withOpenCodeSessionScope(MessagesArea)

const ElapsedTimer = styled.div`
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  font-family: 'Cascadia Code', 'Fira Code', 'Consolas', monospace;
  color: var(--color-text-3);
  padding: 2px 8px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.03);
`

const ModuleCompactionStatus = styled(ContextCompactionStatus)`
  align-self: stretch;
`

const EmptyState = styled.div`
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  min-height: 220px;
  padding: 8px 0;
`

const EmptyStatePanel = styled.div<{ $singleTip?: boolean }>`
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: ${({ $singleTip }) => ($singleTip ? '8px' : '10px')};
  width: min(${({ $singleTip }) => ($singleTip ? '320px' : '308px')}, 100%);
  padding: ${({ $singleTip }) => ($singleTip ? '0' : '18px 16px 16px')};
  border-radius: 16px;
  border: ${({ $singleTip }) =>
    $singleTip ? 'none' : '1px solid color-mix(in srgb, var(--color-primary) 18%, var(--color-border) 82%)'};
  background: ${({ $singleTip }) =>
    $singleTip
      ? 'transparent'
      : `linear-gradient(
    180deg,
    color-mix(in srgb, var(--color-primary) 8%, var(--color-background) 92%) 0%,
    var(--color-background-soft) 100%
  )`};
  box-shadow: ${({ $singleTip }) =>
    $singleTip ? 'none' : '0 10px 28px color-mix(in srgb, var(--color-primary) 8%, transparent)'};

  body[theme-mode='dark'] & {
    border-color: ${({ $singleTip }) =>
      $singleTip ? 'transparent' : 'color-mix(in srgb, var(--color-primary) 24%, var(--color-border) 76%)'};
    background: ${({ $singleTip }) =>
      $singleTip
        ? 'transparent'
        : `linear-gradient(
      180deg,
      color-mix(in srgb, var(--color-primary) 14%, var(--color-background-soft) 86%) 0%,
      color-mix(in srgb, var(--color-background-soft) 76%, var(--color-background) 24%) 100%
    )`};
    box-shadow: ${({ $singleTip }) => ($singleTip ? 'none' : '0 16px 36px rgba(0, 0, 0, 0.28)')};
  }
`

const EmptyStateBadge = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 18%, var(--color-border) 82%);
  background: color-mix(in srgb, var(--color-background) 88%, var(--color-primary) 12%);
  color: var(--color-primary);
  font-size: 12px;
  font-weight: 600;

  body[theme-mode='dark'] & {
    background: color-mix(in srgb, var(--color-background-soft) 80%, var(--color-primary) 20%);
  }
`

const EmptyStateTitle = styled.div`
  max-width: 276px;
  font-size: 16px;
  font-weight: 700;
  line-height: 1.45;
  color: var(--color-text);
  text-align: center;
`

const EmptyStateDescription = styled.div`
  max-width: 272px;
  font-size: 12px;
  line-height: 1.75;
  color: var(--color-text-2);
  text-align: center;
`

const EmptyStateTips = styled.div<{ $single?: boolean }>`
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  margin-top: ${({ $single }) => ($single ? '4px' : '2px')};
`

const EmptyStateTip = styled.div<{ $single?: boolean }>`
  position: relative;
  display: flex;
  align-items: ${({ $single }) => ($single ? 'flex-start' : 'flex-start')};
  justify-content: flex-start;
  gap: ${({ $single }) => ($single ? '12px' : '8px')};
  padding: ${({ $single }) => ($single ? '13px 14px 13px 12px' : '9px 10px')};
  border: 1px solid color-mix(in srgb, var(--color-border) 88%, var(--color-primary) 12%);
  border-radius: 12px;
  background: ${({ $single }) =>
    $single
      ? 'linear-gradient(135deg, color-mix(in srgb, var(--color-background) 74%, var(--color-primary) 26%) 0%, color-mix(in srgb, var(--color-background-soft) 92%, var(--color-primary) 8%) 100%)'
      : 'color-mix(in srgb, var(--color-background) 84%, var(--color-primary) 16%)'};
  box-shadow: ${({ $single }) =>
    $single ? '0 8px 18px color-mix(in srgb, var(--color-primary) 12%, transparent)' : 'none'};
  text-align: left;
  overflow: hidden;

  ${({ $single }) =>
    $single
      ? `
    &::after {
      content: '';
      position: absolute;
      top: -18px;
      right: -10px;
      width: 72px;
      height: 72px;
      border-radius: 999px;
      background: color-mix(in srgb, var(--color-primary) 16%, transparent);
      opacity: 0.6;
      pointer-events: none;
    }
  `
      : ''}

  body[theme-mode='dark'] & {
    border-color: color-mix(in srgb, var(--color-border) 76%, var(--color-primary) 24%);
    background: ${({ $single }) =>
      $single
        ? 'linear-gradient(135deg, color-mix(in srgb, var(--color-background-soft) 70%, var(--color-primary) 30%) 0%, color-mix(in srgb, var(--color-background) 84%, var(--color-primary) 16%) 100%)'
        : 'color-mix(in srgb, var(--color-background-soft) 78%, var(--color-primary) 22%)'};
    box-shadow: ${({ $single }) => ($single ? '0 12px 24px rgba(0, 0, 0, 0.22)' : 'none')};
  }
`

const EmptyStateSingleTip = styled.div`
  position: relative;
  width: 100%;
  margin-top: 0;
  padding: 15px 16px 15px 18px;
  border-radius: 14px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 24%, var(--color-border) 76%);
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--color-primary) 4%, var(--color-background) 96%) 0%,
    color-mix(in srgb, var(--color-primary) 6%, var(--color-background-soft) 94%) 100%
  );
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.4),
    0 10px 24px color-mix(in srgb, var(--color-primary) 12%, transparent);
  overflow: hidden;

  &::before {
    content: '';
    position: absolute;
    top: 14px;
    bottom: 14px;
    left: 0;
    width: 3px;
    border-radius: 999px;
    background: linear-gradient(
      180deg,
      color-mix(in srgb, var(--color-primary) 94%, white 6%) 0%,
      color-mix(in srgb, var(--color-primary) 72%, var(--color-primary-active) 28%) 100%
    );
  }

  body[theme-mode='dark'] & {
    border-color: color-mix(in srgb, var(--color-primary) 30%, var(--color-border) 70%);
    background: linear-gradient(
      180deg,
      color-mix(in srgb, var(--color-primary) 18%, var(--color-background-soft) 82%) 0%,
      color-mix(in srgb, var(--color-primary) 10%, var(--color-background) 90%) 100%
    );
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.04),
      0 14px 28px rgba(0, 0, 0, 0.24);
  }
`

const EmptyStateSingleTipHeader = styled.div`
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 10px;
`

const EmptyStateSingleTipLabel = styled.div`
  font-size: 13px;
  font-weight: 700;
  line-height: 1.5;
  color: color-mix(in srgb, var(--color-primary-active) 56%, var(--color-text) 44%);

  body[theme-mode='dark'] & {
    color: color-mix(in srgb, var(--color-primary) 46%, white 54%);
  }
`

const EmptyStateSingleTipText = styled.div`
  position: relative;
  z-index: 1;
  padding-left: 38px;
  margin-top: 8px;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.78;
  color: color-mix(in srgb, var(--color-text) 86%, var(--color-text-2) 14%);
  text-align: left;

  body[theme-mode='dark'] & {
    color: color-mix(in srgb, var(--color-text) 92%, var(--color-text-2) 8%);
  }
`

const EmptyStateTipIcon = styled.span`
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 30px;
  width: 30px;
  height: 30px;
  border-radius: 11px;
  border: 1px solid color-mix(in srgb, white 76%, var(--color-primary) 24%);
  background: linear-gradient(
    180deg,
    rgba(255, 255, 255, 0.98) 0%,
    color-mix(in srgb, white 84%, var(--color-primary) 16%) 100%
  );
  color: color-mix(in srgb, var(--color-primary-active) 58%, var(--color-text) 42%);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.86),
    0 8px 18px color-mix(in srgb, var(--color-primary) 18%, transparent);

  body[theme-mode='dark'] & {
    border-color: color-mix(in srgb, var(--color-primary) 28%, rgba(255, 255, 255, 0.08) 72%);
    background: linear-gradient(
      180deg,
      color-mix(in srgb, var(--color-background-soft) 78%, white 22%) 0%,
      color-mix(in srgb, var(--color-background-soft) 72%, var(--color-primary) 28%) 100%
    );
    color: color-mix(in srgb, white 84%, var(--color-primary) 16%);
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.08),
      0 10px 20px rgba(0, 0, 0, 0.24);
  }
`

const EmptyStateTipText = styled.span<{ $single?: boolean }>`
  position: relative;
  z-index: 1;
  flex: 1;
  font-size: 12px;
  line-height: ${({ $single }) => ($single ? '1.75' : '1.65')};
  color: ${({ $single }) => ($single ? 'var(--color-text)' : 'var(--color-text-2)')};
  text-align: left;
  font-weight: ${({ $single }) => ($single ? '500' : '400')};
`

const EmptyStateTipIndex = styled.span`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 18px;
  width: 18px;
  height: 18px;
  border-radius: 999px;
  background: var(--color-primary-bg);
  color: var(--color-primary);
  font-size: 11px;
  font-weight: 700;
`

const DatahubEmptyGuideList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  margin-top: 2px;
`

const DatahubEmptyGuideRow = styled.div`
  display: flex;
  align-items: flex-start;
  gap: 9px;
  width: 100%;
  padding: 9px 10px;
  border: 1px solid color-mix(in srgb, var(--color-border) 84%, var(--color-primary) 16%);
  border-radius: 12px;
  background: color-mix(in srgb, var(--color-background) 86%, var(--color-primary) 14%);
  text-align: left;

  body[theme-mode='dark'] & {
    border-color: color-mix(in srgb, var(--color-border) 74%, var(--color-primary) 26%);
    background: color-mix(in srgb, var(--color-background-soft) 80%, var(--color-primary) 20%);
  }
`

const DatahubEmptyGuideIcon = styled.span`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 24px;
  width: 24px;
  height: 24px;
  border-radius: 999px;
  background: var(--color-primary-bg);
  color: var(--color-primary);
  margin-top: 1px;
`

const DatahubEmptyGuideText = styled.span`
  flex: 1;
  min-width: 0;
  color: var(--color-text-2);
  font-size: 12px;
  line-height: 1.68;
`

const DatahubEmptySlashDemo = styled.span`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 24px;
  width: 24px;
  height: 24px;
  border-radius: 7px;
  border: 1px solid color-mix(in srgb, var(--color-border) 70%, var(--color-primary) 30%);
  background: color-mix(in srgb, var(--color-background) 76%, var(--color-primary) 24%);
  color: var(--color-primary);
  font-size: 15px;
  font-weight: 800;
  line-height: 1;
  margin-top: 1px;

  body[theme-mode='dark'] & {
    background: color-mix(in srgb, var(--color-background-soft) 70%, var(--color-primary) 30%);
  }
`

const DatahubEmptyInlineCode = styled.span`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  margin: 0 3px;
  border-radius: 5px;
  background: color-mix(in srgb, var(--color-background) 78%, var(--color-primary) 22%);
  color: var(--color-primary);
  font-size: 12px;
  font-weight: 800;
  vertical-align: -1px;
`

const DatahubEmptyImageModeDemo = styled.span`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  border-radius: 999px;
  border: 1px solid rgba(168, 85, 247, 0.42);
  background: linear-gradient(135deg, rgba(168, 85, 247, 0.18), rgba(59, 130, 246, 0.18));
  color: var(--color-text);
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
  margin-top: 1px;
`

const UserContent = styled.div`
  white-space: pre-wrap;
  word-break: break-word;
  user-select: text;
`

const UserMessageBody = styled.div`
  width: 100%;
  min-width: 0;
`

const ModuleInlineEditorRow = styled.div`
  display: flex;
  width: 100%;
  min-width: 0;
  justify-content: flex-end;
`

const ModuleChatUserMessageActions = styled.div`
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  max-width: 100%;
`

const ModuleChatMessageActionButton = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 25px;
  flex: 0 0 auto;
  min-width: 0;
  padding: 0 9px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 24%, var(--color-border) 76%);
  border-radius: 8px;
  background: color-mix(in srgb, var(--chat-background-user) 88%, var(--color-primary) 12%);
  color: color-mix(in srgb, var(--color-text-2) 70%, var(--color-primary) 30%);
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
  line-height: 23px;
  letter-spacing: 0;
  transition:
    background 0.16s ease,
    border-color 0.16s ease,
    color 0.16s ease,
    opacity 0.16s ease;

  &:hover:not(:disabled) {
    border-color: color-mix(in srgb, var(--color-primary) 48%, var(--color-border) 52%);
    background: color-mix(in srgb, var(--chat-background-user) 74%, var(--color-primary) 26%);
    color: var(--color-primary);
  }

  svg {
    flex: 0 0 auto;
  }

  span {
    min-width: 0;
    white-space: nowrap;
  }

  &:disabled {
    cursor: default;
    opacity: 0.58;
  }
`

const MdContent = styled.div`
  font-size: 13px;
  line-height: 1.6;
  word-break: break-word;
  user-select: text;
  p { margin: 0 0 8px; &:last-child { margin-bottom: 0; } }
  ul, ol { margin: 4px 0; padding-left: 20px; }
  li { margin: 2px 0; }
  code { background: rgba(0,0,0,0.06); padding: 1px 4px; border-radius: 3px; font-size: 12px; }
  pre { background: rgba(0,0,0,0.06); padding: 8px; border-radius: 6px; overflow-x: auto; margin: 8px 0; }
  pre code { background: none; padding: 0; }
  table {
    display: block;
    width: max-content;
    min-width: 100%;
    max-width: 100%;
    margin: 8px 0;
    overflow-x: auto;
    overflow-y: hidden;
    border-collapse: collapse;
    -webkit-overflow-scrolling: touch;
  }
  th, td {
    border: 1px solid var(--color-border);
    padding: 4px 8px;
    font-size: 12px;
    min-width: 92px;
    vertical-align: top;
    word-break: normal;
    white-space: normal;
  }
  th { background: rgba(0,0,0,0.04); }
  blockquote { margin: 4px 0; padding-left: 12px; border-left: 3px solid var(--color-border); color: var(--color-text-2); }
  strong { font-weight: 600; }
  a { color: var(--color-primary); }
  .katex-display {
    margin: 8px 0;
    overflow-x: auto;
    overflow-y: hidden;
  }
  .katex {
    font-size: 1em;
    white-space: normal;
  }

  /* Tool status blocks */
  .tool-status {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 10px;
    margin: 4px 0;
    border-radius: 6px;
    font-size: 12px;
    font-family: 'Cascadia Code', 'Fira Code', 'Consolas', monospace;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.06);
    min-height: 28px;
    code {
      background: none;
      padding: 0;
      font-size: 11px;
      color: var(--color-text-2);
      word-break: break-all;
    }
  }
  .tool-icon {
    flex-shrink: 0;
    width: 14px;
    height: 14px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .tool-icon.done {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: #00b96b;
    position: relative;
    &::after {
      content: '';
      display: block;
      width: 4px;
      height: 7px;
      border: solid white;
      border-width: 0 1.5px 1.5px 0;
      transform: rotate(45deg);
      margin-top: -1px;
    }
  }
  .tool-icon.running {
    width: 14px;
    height: 14px;
    border: 2px solid rgba(255, 255, 255, 0.1);
    border-top-color: var(--color-primary);
    border-radius: 50%;
    animation: tool-spin 0.8s linear infinite;
  }
  @keyframes tool-spin {
    to { transform: rotate(360deg); }
  }
  .tool-label {
    font-weight: 500;
    white-space: nowrap;
    color: var(--color-text);
  }
`

const RollbackBtn = styled.button`
  position: absolute;
  top: 2px;
  right: 2px;
  width: 20px;
  height: 20px;
  border: none;
  border-radius: 4px;
  background: rgba(0, 0, 0, 0.1);
  color: white;
  font-size: 12px;
  cursor: pointer;
  opacity: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: opacity 0.15s;
  &:hover { background: rgba(0, 0, 0, 0.25); }
`

const ActionApplyArea = styled.div`
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid var(--color-border);
  display: flex;
  justify-content: flex-start;
`

const ThinkingIndicator = styled.div`
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  margin-top: 10px;
  border: 1px solid color-mix(in srgb, var(--color-border) 74%, var(--color-primary) 26%);
  border-radius: 999px;
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--color-background) 88%, white 12%) 0%,
    color-mix(in srgb, var(--color-background-soft) 94%, var(--color-primary) 6%) 100%
  );
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.58),
    0 10px 24px color-mix(in srgb, var(--color-primary) 10%, transparent);
  overflow: hidden;

  &::before {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(
      110deg,
      transparent 18%,
      color-mix(in srgb, white 84%, var(--color-primary) 16%) 45%,
      transparent 72%
    );
    animation: messageLoadingWave 1.8s ease-in-out infinite;
  }

  > * {
    position: relative;
    z-index: 1;
  }

  body[theme-mode='dark'] & {
    border-color: color-mix(in srgb, var(--color-primary) 30%, var(--color-border) 70%);
    background: linear-gradient(
      135deg,
      color-mix(in srgb, var(--color-background-soft) 82%, var(--color-primary) 18%) 0%,
      color-mix(in srgb, var(--color-background) 90%, var(--color-primary) 10%) 100%
    );
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.06),
      0 14px 28px rgba(0, 0, 0, 0.28);

    &::before {
      background: linear-gradient(110deg, transparent 18%, rgba(255, 255, 255, 0.14) 45%, transparent 72%);
    }
  }

  @keyframes messageLoadingWave {
    from {
      transform: translateX(-120%);
    }
    to {
      transform: translateX(120%);
    }
  }
`

const ThinkingLabel = styled.span`
  font-size: 12px;
  font-weight: 500;
  color: var(--color-text-2);
  animation: hintFadeIn 0.5s ease-in-out;
  @keyframes hintFadeIn {
    0% { opacity: 0; transform: translateY(4px); }
    100% { opacity: 1; transform: translateY(0); }
  }
`

const ThinkingDots = styled.div`
  display: flex;
  gap: 4px;
  align-items: center;
  span {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: linear-gradient(135deg, var(--color-primary), rgba(59, 130, 246, 0.55));
    box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.12);
    opacity: 0.55;
    animation: thinkingBounce 1.4s infinite ease-in-out both;
    &:nth-child(1) { animation-delay: -0.32s; }
    &:nth-child(2) { animation-delay: -0.16s; }
    &:nth-child(3) { animation-delay: 0s; }
  }

  body[theme-mode='dark'] & span {
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-primary) 18%, transparent);
  }

  @keyframes thinkingBounce {
    0%, 80%, 100% { transform: scale(0.6); opacity: 0.4; }
    40% { transform: scale(1); opacity: 1; }
  }
`

const InputArea = styled.div`
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px 8px;
  border-top: 0.5px solid var(--color-border);
  flex-shrink: 0;
`

const ModulePinnedTodoSlot = styled.div`
  &:empty {
    display: none;
  }
`

const FollowupQueueDock = styled.div`
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
  min-width: 0;
  padding: 7px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--color-border) 78%, var(--color-primary) 22%);
  background: color-mix(in srgb, var(--color-background-soft) 88%, var(--color-primary) 12%);
`

const FollowupQueueHeader = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 2px;
  color: var(--color-text-3);
  font-size: 11px;
  line-height: 1.4;

  strong {
    color: var(--color-primary);
    font-size: 11px;
  }
`

const FollowupQueueItem = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 6px 7px;
  border-radius: 7px;
  background: color-mix(in srgb, var(--color-background) 90%, transparent);
`

const FollowupQueueText = styled.div`
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-text-2);
  font-size: 12px;
  line-height: 1.5;
`

const FollowupQueueActions = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
`

const FollowupQueueButton = styled.button`
  height: 24px;
  padding: 0 8px;
  border: 1px solid color-mix(in srgb, var(--color-border) 82%, var(--color-primary) 18%);
  border-radius: 6px;
  background: var(--color-background);
  color: var(--color-text-2);
  cursor: pointer;
  font-size: 11px;
  line-height: 22px;

  &:hover:not(:disabled) {
    color: var(--color-primary);
    border-color: color-mix(in srgb, var(--color-primary) 46%, var(--color-border) 54%);
  }

  &:disabled {
    cursor: default;
    opacity: 0.55;
  }
`

const FollowupQueueIconButton = styled(FollowupQueueButton)`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  padding: 0;
`

const InputBox = styled.div`
  position: relative;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-background-soft);
  overflow: hidden;
  transition: border-color 0.15s;
  &:focus-within {
    border-color: var(--color-primary);
  }
  textarea {
    resize: none !important;
    border: none !important;
    background: transparent !important;
    box-shadow: none !important;
    padding: 10px 12px 4px !important;
    font-size: 13px !important;
    &:focus {
      box-shadow: none !important;
    }
  }
`

const InputResizeHandle = styled.div`
  position: absolute;
  top: -3px;
  left: 0;
  right: 0;
  height: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: row-resize;
  color: var(--color-icon);
  opacity: 0.38;
  transition: opacity 0.2s;
  z-index: 1;

  &:hover {
    opacity: 1;
  }

  svg {
    transform: rotate(90deg);
  }
`

const InputToolbar = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 6px 6px;
`

const InputToolbarLeft = styled.div`
  display: flex;
  align-items: center;
  gap: 2px;
`

const InputToolbarRight = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
`

const ToolbarBtn = styled.button<{ $active?: boolean }>`
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 6px;
  background: ${(props) => (props.$active ? 'var(--color-primary-bg)' : 'transparent')};
  color: ${(props) => (props.$active ? 'var(--color-primary)' : 'var(--color-text-3)')};
  cursor: pointer;
  font-size: 12px;
  transition: all 0.15s;
  &:hover:not(:disabled) { background: rgba(255,255,255,0.08); color: var(--color-text); }
  &:disabled { opacity: 0.4; cursor: default; }
`

/** 推理力度选择器：文字化展示当前档位，带下拉箭头以示可选 */
const ReasoningEffortBtn = styled(ToolbarBtn)`
  width: auto;
  gap: 3px;
  padding: 0 7px;
  white-space: nowrap;

  > span {
    font-size: 11px;
    line-height: 1;
  }
`

const ReasoningMenuHint = styled.span`
  font-size: 11px;
  color: var(--color-text-3);
  white-space: normal;
  display: inline-block;
  max-width: 200px;
`

const SlashTriggerBtn = styled(ToolbarBtn)`
  width: 30px;
  height: 30px;
  border-radius: 8px;
  border: 1px solid rgba(15, 23, 42, 0.08);
  background: rgba(255, 255, 255, 0.04);

  &:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.08);
  }
`

const SlashTriggerText = styled.span`
  font-size: 15px;
  line-height: 1;
  font-weight: 700;
`

const SendBtn = styled.button`
  display: flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border: none;
  border-radius: 8px;
  background: var(--color-primary);
  color: white;
  cursor: pointer;
  flex-shrink: 0;
  transition: opacity 0.15s;
  &:hover:not(:disabled) { opacity: 0.85; }
  &:disabled { opacity: 0.35; cursor: default; }
`

const ContextBar = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 4px;
`

const ContextActions = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 8px;
`

const ContextInfo = styled.div`
  display: flex;
  align-items: center;
  cursor: help;
`

const StopBtn = styled.button`
  display: flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border: none;
  border-radius: 8px;
  background: var(--color-error, #ff4d4f);
  color: white;
  cursor: pointer;
  flex-shrink: 0;
  transition: opacity 0.15s;
  &:hover { opacity: 0.85; }
`

const AttachmentPreview = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 4px 0;
`

const AttachmentChip = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 6px;
  background: var(--color-background-soft);
  border: 1px solid var(--color-border);
  font-size: 11px;
  color: var(--color-text-2);
  max-width: 240px;
`

/** The whole picture, letterboxed, so that a wide screenshot does not shrink to a blur of its middle. */
const AttachmentThumb = styled.img`
  display: block;
  height: 22px;
  min-width: 16px;
  max-width: 40px;
  border-radius: 3px;
  object-fit: contain;
  background: var(--color-background);
  box-shadow: 0 0 0 1px var(--color-border);
  flex-shrink: 0;
`

const AttachmentName = styled.span`
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`

const AttachmentRemoveBtn = styled.button`
  display: flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: var(--color-text-3);
  cursor: pointer;
  flex-shrink: 0;
  &:hover { background: var(--color-error); color: white; }
`

export default ModuleChatPanel
export type { ChatMode, PlanChatMessage, PlanStep }
