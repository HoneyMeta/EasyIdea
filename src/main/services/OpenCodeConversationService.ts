import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { loggerService } from '@logger'
import { getAvailableProviders, validateModelId } from '@main/apiServer/utils'
import { isWin } from '@main/constant'
import { desktopPetService } from '@main/services/DesktopPetService'
import { buildEasyIdeaOpenCodeAgentConfig } from '@main/services/opencode/agentConfig'
import { OPENCODE_INPROC_ORIGIN } from '@main/services/opencode/host/protocol'
import { positiveNumber, toLocationMcp, toLocationProvider } from '@main/services/opencode/locationConfig'
import { openCodeFetch, openCodeHostService } from '@main/services/opencode/OpenCodeHostService'
import {
  buildOpenCodeProviderConfig,
  type OpenCodeProviderConfig,
  resolveOpenCodeReasoningEffortSetting,
  resolveOpenCodeReasoningVariant
} from '@main/services/opencode/providerConfig'
import { reduxService } from '@main/services/ReduxService'
import { isVisionModel } from '@shared/config/modelCapabilities'
import { resolveModelLimits } from '@shared/config/modelLimits'
import {
  type OpenCodeEndpointClass,
  type ResolvedOpenCodeBinding,
  resolveOpenCodeRetryEndpointClass
} from '@shared/config/opencodeBinding'
import {
  EASYIDEA_DOMAIN_MCP_CLIENT_TIMEOUT_SECONDS,
  EASYIDEA_DOMAIN_MCP_SERVER_ID,
  type EasyIdeaDomainSessionContext,
  toOpenCodeDomainToolKey
} from '@shared/easyideaDomainMcp'
import { IpcChannel } from '@shared/IpcChannel'
import type { OpenCodeMemoryConversationConfig } from '@shared/openCodeMemory'
import type { Model, Provider } from '@types'
import type { TextStreamPart } from 'ai'
import { app } from 'electron'

import { buildOpenCodeSkillPaths } from './agents/plugins/skillRoots'
import { prepareToolResultChunkForClient } from './agents/services/common/toolOutput'
import {
  buildOpenCodeSessionPermissionRules,
  type OpenCodePermissionRequest
} from './agents/services/opencode/permissions'
import { OpenCodeEventTransformer } from './agents/services/opencode/transform'
import { easyIdeaDomainMcpService } from './EasyIdeaDomainMcpService'
import { type OpenCodeMemoryPreparedConfig, openCodeMemoryService } from './OpenCodeMemoryService'

const logger = loggerService.withContext('OpenCodeConversationService')
// The source-built OpenCode 1.17.x runtime stages its vendored runtime (~13k files)
// into a temp dir on the first launch after a build; on a cold disk this can exceed
// the old 30s window. Subsequent launches reuse the cached stage and start fast, so
// a generous startup ceiling only affects the one-time first run / genuine failures.
const OPENCODE_SERVER_START_TIMEOUT = 90_000
const OPENCODE_SERVER_START_TIMEOUT_NPX = 120_000
const ENABLED_ENV_FLAGS = new Set(['1', 'true'])
const DISABLED_ENV_FLAGS = new Set(['0', 'false'])
const OPENCODE_DEBUG_LOG_DIRNAME = 'opencode-session-debug'
const OPENCODE_SERVER_IDLE_TTL_MS = 10 * 60_000
const OPENCODE_SERVER_CLEANUP_INTERVAL_MS = 60_000
const OPENCODE_CONVERSATION_PROGRESS_TIMEOUT_MS = 10 * 60_000
const OPENCODE_CONVERSATION_CONCURRENCY_RETRY_LIMIT = 2
const OPENCODE_CONVERSATION_CONCURRENCY_RETRY_BASE_DELAY_MS = 3_000
const OPENCODE_FAILED_TURN_ABORT_TIMEOUT_MS = 5_000
const OPENCODE_RENDERER_HISTORY_MAX_MESSAGES = 20
const OPENCODE_RENDERER_HISTORY_MESSAGE_TEXT_LIMIT = 4000
const OPENCODE_WEB_SEARCH_ENABLED = true
const OPENCODE_SESSION_NAMING_MARKER = '## EasyIdea Session Naming'
const OPENCODE_SESSION_RENAME_FIRST_MARKER = '## EasyIdea Rename Current Session First'
const OPENCODE_SESSION_RENAME_TOOL_NAME = 'easyidea-domain_session_rename'
const OPENCODE_NATIVE_PERMISSION_TOOLS = [
  'ApplyPatch',
  'Bash',
  'CodeSearch',
  'Edit',
  'Glob',
  'Grep',
  'List',
  'LSP',
  'MultiEdit',
  'Question',
  'Read',
  'Skill',
  'Task',
  'TodoRead',
  'TodoWrite',
  'WebFetch',
  'WebSearch',
  'Write'
] as const
export function resolveOpenCodeDebugLogEnabled(
  rawValue = process.env.EASYIDEA_OPENCODE_SESSION_DEBUG_LOG,
  isPackaged = app.isPackaged
) {
  const normalized = rawValue?.trim().toLowerCase()

  if (normalized && ENABLED_ENV_FLAGS.has(normalized)) {
    return true
  }

  if (normalized && DISABLED_ENV_FLAGS.has(normalized)) {
    return false
  }

  return !isPackaged
}

const OPENCODE_DEBUG_LOG_ENABLED = resolveOpenCodeDebugLogEnabled()

/**
 * 本轮 prompt 的工具开关：领域工具在 MCP 里一次列全（配置不随模块变，OpenCode 不必重载），
 * 当前模块不该用的通过会话权限对模型隐藏。'*' 保持会话原有的全部放行（bypassPermissions）。
 */
export function buildOpenCodePromptToolToggles(
  context?: EasyIdeaDomainSessionContext
): Record<string, boolean> | undefined {
  if (!context) {
    return undefined
  }

  const toggles: Record<string, boolean> = { '*': true }
  for (const toolName of context.hiddenToolNames || []) {
    if (toolName.trim()) {
      toggles[toOpenCodeDomainToolKey(toolName.trim())] = false
    }
  }
  return toggles
}

type JsonRecord = Record<string, any>
type ConversationStatusChunk = {
  type: 'status'
  id?: string
  title?: string
  body?: string
  status?: 'done' | 'error' | 'info' | 'running'
  providerMetadata?: Record<string, any>
}
type ConversationChunk = TextStreamPart<Record<string, any>> | ConversationStatusChunk

type OpenCodeConversationTodoItem = {
  activeForm?: string
  content?: string
  status?: string
}

type OpenCodeServer = {
  baseUrl: string
  dispose: () => Promise<void>
  headers: {
    Authorization: string
  }
}

type OpenCodeLaunchResolution = {
  command: string
  args: string[]
  cwd?: string
  source: 'bundled' | 'managed' | 'path' | 'npx' | 'bunx'
  windowsHide?: boolean
}

type OpenCodeModelConfig = OpenCodeProviderConfig

type PreparedConfig = {
  binding: ResolvedOpenCodeBinding
  cleanup: () => void
  fingerprint: string
  memory: OpenCodeMemoryPreparedConfig
  memoryConfigPath?: string
  modelRef: {
    providerID: string
    modelID: string
  }
  /** 客户端"推理力度"映射出的 OpenCode 模型 variant，随 prompt 请求传入 */
  reasoningVariant?: string
  retryEndpointClass?: OpenCodeEndpointClass
}

type ConversationSession = {
  cwd: string
  debugLogPath?: string
  fingerprint: string
  memoryConfigPath?: string
  modelId: string
  sessionId: string
}

type OpenCodeServerEntry = {
  activeRequestCount: number
  fingerprint: string
  lastUsedAt: number
  memoryConfigPath?: string
  server?: OpenCodeServer
  serverPromise?: Promise<OpenCodeServer>
  startupController?: AbortController
}

type SessionFingerprintBinding = {
  cwd: string
  fingerprint: string
  lastUsedAt: number
  memoryConfigPath?: string
  modelId?: string
}

type OpenCodeDebugLogDescriptor = {
  conversationKey?: string
  operation: string
  requestId?: string
  sessionId?: string
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message
  }

  return String(error)
}

function summarizeSensitiveText(text: string) {
  return {
    lineCount: text ? text.split(/\r?\n/u).length : 0,
    textLength: text.length,
    textSha256: text ? createHash('sha256').update(text).digest('hex').slice(0, 16) : undefined
  }
}

function summarizeDebugUrl(url: string) {
  const normalized = String(url || '')
  const kind = /^data:/iu.test(normalized)
    ? 'data-url'
    : /^file:/iu.test(normalized)
      ? 'file-url'
      : /^https?:/iu.test(normalized)
        ? 'http-url'
        : normalized
          ? 'other'
          : 'empty'

  return {
    urlKind: kind,
    urlLength: normalized.length
  }
}

function summarizeUnknownForDebug(value: unknown): unknown {
  if (typeof value === 'string') {
    return {
      type: 'string',
      ...summarizeSensitiveText(value)
    }
  }

  if (value instanceof Error) {
    return {
      type: 'error',
      name: value.name,
      message: summarizeSensitiveText(value.message)
    }
  }

  if (Array.isArray(value)) {
    return {
      type: 'array',
      length: value.length
    }
  }

  if (value && typeof value === 'object') {
    return {
      type: 'object',
      keys: Object.keys(value as Record<string, unknown>).slice(0, 20)
    }
  }

  return value
}

function isPostCompactionContinuationChunk(chunk: ConversationChunk): boolean {
  const providerMetadata = (chunk as { providerMetadata?: Record<string, any> }).providerMetadata
  const easyidea = providerMetadata?.easyidea
  return !!easyidea && typeof easyidea === 'object' && easyidea.postCompactionContinuation === true
}

function normalizeContinuationTextForMatch(text: string): string {
  return String(text || '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/gu, ' ')
    .trim()
    .toLowerCase()
}

function isNoopPostCompactionContinuationText(text: string): boolean {
  const normalized = normalizeContinuationTextForMatch(text)
  if (!normalized) {
    return false
  }

  return (
    /^we('ve| have) already completed\b/u.test(normalized) ||
    /^the main objective (is|has been) already completed\b/u.test(normalized) ||
    /^there (is|are) no clearly implied next (change|step|action)\b/u.test(normalized)
  )
}

function isOpenCodeConversationProgressChunk(chunk: ConversationChunk): boolean {
  return (
    chunk.type === 'text-delta' ||
    chunk.type === 'status' ||
    chunk.type === 'tool-call' ||
    chunk.type === 'tool-result' ||
    chunk.type === 'tool-error'
  )
}

function getOpenCodeToolCallId(chunk: ConversationChunk): string | undefined {
  const toolCallId = (chunk as { toolCallId?: unknown }).toolCallId
  return typeof toolCallId === 'string' && toolCallId.trim() ? toolCallId.trim() : undefined
}

function toOpenCodeTodoText(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return value
  }

  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value)
  }

  return undefined
}

function normalizeOpenCodeTodoItems(value: unknown): OpenCodeConversationTodoItem[] {
  if (!Array.isArray(value)) {
    return []
  }

  return value
    .map((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return undefined
      }

      const record = item as Record<string, unknown>
      const todo: OpenCodeConversationTodoItem = {
        activeForm: toOpenCodeTodoText(record.activeForm ?? record.active_form),
        content: toOpenCodeTodoText(record.content),
        status: toOpenCodeTodoText(record.status)
      }

      return todo.activeForm || todo.content || todo.status ? todo : undefined
    })
    .filter((item): item is OpenCodeConversationTodoItem => !!item)
}

function isOpenCodeBindingCompatibilityError(error: unknown): boolean {
  const message = getErrorMessage(error).toLowerCase()
  return (
    message.includes('ai_unsupportedfunctionalityerror') ||
    message.includes('functionality not supported') ||
    message.includes('file part media type')
  )
}

/**
 * 事件流在“上下文压缩(总结)”阶段被中断时构造的可读错误。
 * 过去这种情况会被当成空的 'completed'，UI 只显示“步骤开始/结束”空白、不报错；
 * 现在抛出本错误，让上层 catch 透传到渲染端 toast，并提示用户原因与处置。
 */
function buildOpenCodeCompactionInterruptedError(cause?: unknown): Error {
  const detail = cause ? `（底层错误：${getErrorMessage(cause)}）` : ''
  const error = new Error(
    `上下文压缩被中断，本轮未产生回复${detail}。这通常是所选模型源在压缩(总结)请求上返回了网关错误（如 502 BadGateway，常见于 OpenAI Responses /responses 接口）。请重试；若反复出现，建议更换模型源，或改用不走 Responses(/chat/completions) 接口的源/模型。`
  )
  ;(error as { code?: string }).code = 'OPENCODE_COMPACTION_INTERRUPTED'
  return error
}

function isOpenCodeTransportRestartError(error: unknown): boolean {
  const message = getErrorMessage(error).toLowerCase()
  const code =
    error &&
    typeof error === 'object' &&
    'cause' in error &&
    (error as any).cause &&
    typeof (error as any).cause === 'object'
      ? String((error as any).cause.code || '')
      : ''
  return message.includes('terminated') || message.includes('econnreset') || code === 'ECONNRESET'
}

function isOpenCodeConcurrencyLimitError(error: unknown): boolean {
  return getErrorMessage(error).toLowerCase().includes('concurrency limit exceeded')
}

function waitForAbortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(new Error('OpenCode conversation aborted'))
  }

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abortListener)
      resolve()
    }, ms)
    const abortListener = () => {
      clearTimeout(timer)
      reject(new Error('OpenCode conversation aborted'))
    }

    signal.addEventListener('abort', abortListener, { once: true })
  })
}

function summarizeSystemPromptFlags(systemPrompt?: string) {
  const prompt = String(systemPrompt || '')
  return {
    systemPromptHasSessionNaming: prompt.includes(OPENCODE_SESSION_NAMING_MARKER),
    systemPromptHasSessionRenameFirst: prompt.includes(OPENCODE_SESSION_RENAME_FIRST_MARKER),
    systemPromptHasSessionRenameTool: prompt.includes(OPENCODE_SESSION_RENAME_TOOL_NAME)
  }
}

function summarizeMcpServerFlags(servers?: OpenCodeConversationMcpServer[]) {
  return {
    domainMcpPresent: (servers || []).some((server) => server.id === EASYIDEA_DOMAIN_MCP_SERVER_ID)
  }
}

function summarizeOpenCodeMemoryConversationInput(memory?: OpenCodeMemoryConversationConfig) {
  if (!memory) {
    return { provided: false }
  }

  return {
    provided: true,
    global: {
      autoLearnProfile: Boolean(memory.globalConfig?.autoLearnProfile),
      enabled: Boolean(memory.globalConfig?.enabled),
      providerMode: memory.globalConfig?.providerMode
    },
    project: {
      autoCaptureEnabled: Boolean(memory.projectConfig?.autoCaptureEnabled),
      injectProjectMemoryEnabled: Boolean(memory.projectConfig?.injectProjectMemoryEnabled),
      injectProjectMemoryUserDisabled: Boolean(memory.projectConfig?.injectProjectMemoryUserDisabled),
      memoryEnabled: Boolean(memory.projectConfig?.memoryEnabled)
    },
    projectId: memory.projectId,
    projectName: memory.projectName
  }
}

type RendererMessageContent =
  | string
  | Array<
      | { type: 'text'; text: string }
      | { type: 'image'; image: string }
      | { type: 'file'; url: string; filename?: string; mime: string; metadata?: Record<string, unknown> }
    >

type OpenCodePromptPart =
  | { type: 'text'; text: string; synthetic?: boolean }
  | { type: 'file'; url: string; filename?: string; mime: string }

function getDataUrlMediaType(url: string): string {
  const match = String(url || '').match(/^data:([^;,]*)/i)
  return (match?.[1] || '').trim().toLowerCase()
}

function isOpenCodeInlineTextMime(mime: string | undefined): boolean {
  const normalized = String(mime || '')
    .split(';')[0]
    .trim()
    .toLowerCase()
  if (!normalized) {
    return false
  }

  return (
    normalized.startsWith('text/') ||
    normalized === 'application/json' ||
    normalized.endsWith('+json') ||
    normalized === 'application/xml' ||
    normalized.endsWith('+xml') ||
    normalized === 'application/yaml' ||
    normalized === 'application/x-yaml' ||
    normalized === 'application/toml' ||
    normalized === 'application/javascript' ||
    normalized === 'application/typescript'
  )
}

function decodeOpenCodeTextDataUrl(url: string, mime?: string): string | undefined {
  const normalizedUrl = String(url || '')
  if (!normalizedUrl.startsWith('data:')) {
    return undefined
  }

  const commaIndex = normalizedUrl.indexOf(',')
  if (commaIndex < 0) {
    return undefined
  }

  const header = normalizedUrl.slice(5, commaIndex)
  const data = normalizedUrl.slice(commaIndex + 1)
  const dataUrlMime = getDataUrlMediaType(normalizedUrl)
  if (!isOpenCodeInlineTextMime(mime || dataUrlMime)) {
    return undefined
  }

  try {
    if (header.toLowerCase().split(';').includes('base64')) {
      return Buffer.from(data, 'base64').toString('utf8')
    }
    return decodeURIComponent(data.replace(/\+/g, '%20'))
  } catch {
    return undefined
  }
}

function isOpenCodeInternalAttachmentFilename(filename?: string): boolean {
  const normalized = String(filename || '')
    .trim()
    .toLowerCase()
  if (!normalized) {
    return false
  }

  return (
    normalized === 'easyidea-domain-tools.md' ||
    normalized === 'easyidea-internal-task-context.md' ||
    normalized === 'easyidea-docx-live-tools.md' ||
    normalized === 'slash-context.md' ||
    normalized === 'slash-context-metadata.md' ||
    normalized === 'docx-context.json' ||
    normalized === 'docx-live-context.json' ||
    normalized === 'docx-selection.json' ||
    normalized === 'docx-anchor.json' ||
    normalized === 'easyidea-docx-context.json' ||
    normalized === 'easyidea-docx-live-context.json' ||
    normalized.endsWith('-domain-tools.md') ||
    normalized.endsWith('-internal-task-context.md') ||
    normalized.endsWith('-live-tools.md') ||
    normalized.endsWith('-docx-context.json') ||
    normalized.endsWith('-docx-live-context.json')
  )
}

function formatOpenCodeInlineTextAttachment(part: {
  filename?: string
  mime?: string
  url: string
}): string | undefined {
  if (isOpenCodeInternalAttachmentFilename(part.filename)) {
    return undefined
  }

  const text = decodeOpenCodeTextDataUrl(part.url, part.mime)?.trim()
  if (!text) {
    return undefined
  }

  const title = part.filename?.trim() || 'attached-context'
  return [`### ${title}`, '', text].join('\n')
}

function truncateOpenCodePromptText(text: string, limit: number): string {
  if (text.length <= limit) {
    return text
  }

  return `${text.slice(0, limit).trimEnd()}\n[...truncated ${text.length - limit} chars]`
}

type OpenCodeConversationMcpServer = {
  args?: string[]
  baseUrl?: string
  command?: string
  env?: Record<string, string>
  headers?: Record<string, string>
  id: string
  name: string
  oauth?: false | Record<string, string>
  timeout?: number
  type?: 'stdio' | 'sse' | 'streamableHttp' | 'inMemory'
}

type StartConversationInput = {
  agent?: string
  requestId?: string
  conversationKey?: string
  domainContext?: EasyIdeaDomainSessionContext
  enableWebSearch?: boolean
  memory?: OpenCodeMemoryConversationConfig
  mcpServers?: OpenCodeConversationMcpServer[]
  messages: Array<{ role: 'user' | 'assistant'; content: RendererMessageContent }>
  modelId: string
  sessionId?: string
  sessionTitle?: string
  systemPrompt: string
  workingDirectory?: string
}

type ReusableInputSessionRejection = {
  bindingCwd?: string
  existingCwd?: string
  reason: 'conversation-cwd-mismatch' | 'session-binding-cwd-mismatch' | 'session-directory-mismatch'
  sessionDirectory?: string
  sessionId: string
}

type ReusableInputSessionResolution =
  | { sessionId: string; rejected?: never }
  | {
      rejected: ReusableInputSessionRejection
      sessionId?: never
    }

type ReusableSessionCompatibility =
  | { ok: true; sessionId: string }
  | {
      ok: false
      rejected: ReusableInputSessionRejection
    }

type SendFollowupInput = {
  agent?: string
  conversationKey?: string
  domainContext?: EasyIdeaDomainSessionContext
  enableWebSearch?: boolean
  memory?: OpenCodeMemoryConversationConfig
  mcpServers?: OpenCodeConversationMcpServer[]
  messages: Array<{ role: 'user' | 'assistant'; content: RendererMessageContent }>
  modelId: string
  sessionId: string
  systemPrompt?: string
  workingDirectory?: string
}

type EnsureConversationSessionInput = {
  conversationKey?: string
  memory?: OpenCodeMemoryConversationConfig
  modelId: string
  sessionId?: string
  sessionTitle?: string
  workingDirectory?: string
}

type ReplyPermissionInput = {
  conversationKey?: string
  message?: string
  reply: 'always' | 'once' | 'reject'
  requestId: string
  sessionId?: string
  workingDirectory?: string
}

type ReplyQuestionInput = {
  answers?: string[][]
  conversationKey?: string
  reject?: boolean
  requestId: string
  sessionId?: string
  workingDirectory?: string
}

type ListSessionsInput = {
  /** true=需要包含已归档会话（v2 查询带 archived=true）；归档过滤由调用方按 time.archived 进行 */
  archived?: boolean
  includeAllDirectories?: boolean
  limit?: number
  roots?: boolean
  search?: string
  workingDirectory?: string
}

type ListMessagesInput = {
  limit?: number
  sessionId: string
  workingDirectory?: string
}

type GetSessionDiffInput = {
  sessionId: string
  workingDirectory?: string
}

type OpenCodeSessionDiff = {
  additions: number
  after?: string
  before?: string
  deletions: number
  file: string
  patch?: string
  status?: 'added' | 'deleted' | 'modified'
}

type ResolveModelLimitsInput = {
  modelId: string
}

type UpdateSessionInput = {
  sessionId: string
  title?: string
  workingDirectory?: string
}

type DeleteSessionInput = {
  sessionId: string
  workingDirectory?: string
}

type CompactSessionInput = {
  modelId: string
  sessionId: string
  workingDirectory?: string
}

type RevertSessionInput = {
  messageId: string
  sessionId: string
  workingDirectory?: string
}

type UnrevertSessionInput = {
  sessionId: string
  workingDirectory?: string
}

type ConversationEvent =
  | { requestId: string; type: 'started'; conversationKey: string; sessionId?: string }
  | { requestId: string; type: 'text-delta'; delta: string; text?: string }
  | { requestId: string; type: 'chunk'; chunk: ConversationChunk }
  | { requestId: string; type: 'todo'; sessionId?: string; todos: OpenCodeConversationTodoItem[] }
  | { requestId: string; type: 'permission'; permission: OpenCodePermissionRequest }
  | { requestId: string; type: 'question'; question: JsonRecord }
  | { requestId: string; type: 'complete'; text: string; sessionId: string }
  | { requestId: string; type: 'cancelled' }
  | { requestId: string; type: 'error'; error: string }

type ActiveRequestEntry = {
  controller: AbortController
  cwd?: string
  fingerprint?: string
  memoryConfigPath?: string
  /** The page that started the run and receives its events. */
  sender?: Electron.WebContents
  sessionId?: string
}

/** prompt 已投递到的 OpenCode 会话：本端放弃这一轮时据此中止会话，避免 sidecar 在后台继续执行 */
type SentPromptTarget = {
  cwd: string
  server: Pick<OpenCodeServer, 'baseUrl' | 'headers'>
  sessionId: string
}

/**
 * Whether OpenCode may send the model images: the same rule as the chat inputs' (isVisionModel), so an
 * image a user attaches for a model that can see it is not dropped on the way.
 */
function resolveOpenCodeModelModalities(model?: Model) {
  return {
    input: isVisionModel(model) ? ['text', 'image'] : ['text'],
    output: ['text']
  }
}

export function resolveOpenCodeServerStartTimeout(source: OpenCodeLaunchResolution['source']): number {
  // The 'bundled' source is the source-built OpenCode 1.17.x runtime. On the first
  // launch after a build it stages its vendored runtime (~13k files) into a temp
  // dir, which can exceed the default 30s health window (subsequent launches hit the
  // cached stage and start fast). npx/bunx download the package. Give all of these
  // the extended startup window.
  return source === 'npx' || source === 'bunx' || source === 'bundled'
    ? OPENCODE_SERVER_START_TIMEOUT_NPX
    : OPENCODE_SERVER_START_TIMEOUT
}

function isDocxWorkbenchConversation(input: {
  conversationKey?: string
  messages?: Array<{ role: 'user' | 'assistant'; content: RendererMessageContent }>
  systemPrompt?: string
}): boolean {
  const haystack = [
    input.conversationKey || '',
    input.systemPrompt || '',
    ...(input.messages || []).flatMap((message) => {
      if (typeof message.content === 'string') return [message.content]
      return message.content.map((part) => {
        if (part.type === 'text') return part.text
        if (part.type === 'file') return `${part.filename || ''} ${part.mime || ''}`
        return ''
      })
    })
  ].join('\n')
  return /builtin-docx-workbench-live|docx-workbench-live|easyidea-docx-live-tools|writing_docx_begin_offline_transaction|DOCX Workbench|docx-live-selection/i.test(
    haystack
  )
}

function appendDocxOfflineAutoUnlockWarning(text: string, transactionCount: number): string {
  const suffix =
    transactionCount === 1
      ? '注意：检测到还有一个 DOCX 离线编辑事务没有提交，系统已自动取消并解除锁定；未提交的 DOCX 修改没有写入文档。'
      : `注意：检测到还有 ${transactionCount} 个 DOCX 离线编辑事务没有提交，系统已自动取消并解除锁定；未提交的 DOCX 修改没有写入文档。`
  const normalized = String(text || '').trim()
  return normalized ? `${normalized}\n\n${suffix}` : suffix
}

export function isRoutineOpenCodeServerStderr(chunk: string): boolean {
  const lines = chunk
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

  return (
    lines.length > 0 &&
    lines.every((line) =>
      /^INFO\s+\S+T\S+\s+\+\d+ms\s+service=server\s+(?:(?:status=(?:started|completed)\b.*\b)?method=(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)\b.*\bpath=\/|method=(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)\b.*\bpath=\/).*\brequest\b/.test(
        line
      )
    )
  )
}

function normalizeQuestionText(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

export function isContinueAnswerLabel(value: unknown): boolean {
  const normalized = normalizeQuestionText(value)
  return normalized === 'continue' || normalized === '继续'
}

export const resolveOpenCodeModelLimits = resolveModelLimits
export class OpenCodeConversationService {
  /** Model of the latest prepared conversation; also used for the metadata-only bootstrap config. */
  private lastConversationModelId: string | null = null
  private readonly activeRequests = new Map<string, ActiveRequestEntry>()
  /** Pages whose reload or close already ends the runs they started (see endRunsWhenPageGoesAway). */
  private readonly watchedRunPages = new WeakSet<object>()
  private readonly configAccessQueues = new Map<string, Promise<void>>()
  private readonly conversations = new Map<string, ConversationSession>()
  private readonly conversationRunQueues = new Map<string, Promise<void>>()
  private readonly debugLogPaths = new Map<string, string>()
  private readonly requestDebugLogPaths = new Map<string, string>()
  private readonly serverInstanceConfigFingerprints = new Map<string, Map<string, string>>()
  private readonly serverPool = new Map<string, OpenCodeServerEntry>()
  private readonly sessionFingerprints = new Map<string, SessionFingerprintBinding>()
  private serverCleanupTimer?: ReturnType<typeof setInterval>

  private getDebugLogDir() {
    const baseLogsDir =
      typeof loggerService.getLogsDir === 'function'
        ? loggerService.getLogsDir()
        : path.join(app.getPath('userData'), 'logs')
    return path.join(baseLogsDir, OPENCODE_DEBUG_LOG_DIRNAME)
  }

  private sanitizeDebugLogSegment(value: string, fallback: string) {
    const normalized = String(value || '')
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')

    return normalized || fallback
  }

  private safeJsonStringify(value: unknown) {
    const seen = new WeakSet<object>()
    try {
      return JSON.stringify(
        value,
        (_key, currentValue) => {
          if (currentValue instanceof Error) {
            return {
              message: currentValue.message,
              name: currentValue.name,
              stack: currentValue.stack
            }
          }
          if (typeof currentValue === 'bigint') {
            return currentValue.toString()
          }
          if (currentValue && typeof currentValue === 'object') {
            if (seen.has(currentValue as object)) {
              return '[Circular]'
            }
            seen.add(currentValue as object)
          }
          return currentValue
        },
        2
      )
    } catch (error) {
      return JSON.stringify({ fallback: String(value), stringifyError: String(error) })
    }
  }

  private getServerPoolKey(fingerprint?: string) {
    return fingerprint?.trim() || 'shared'
  }

  private normalizeMemoryConfigPath(memoryConfigPath?: string) {
    return this.normalizeOptionalPath(memoryConfigPath)
  }

  private normalizeOptionalPath(raw?: string) {
    const normalized = raw?.trim()
    if (!normalized) {
      return undefined
    }

    if (isWin || /^[a-zA-Z]:[\\/]/.test(normalized)) {
      return path.win32.resolve(normalized).replace(/\\/g, '/')
    }

    return path.resolve(normalized)
  }

  private isMemoryConfigPathCompatible(left?: string, right?: string) {
    const normalizedLeft = this.normalizeMemoryConfigPath(left)
    const normalizedRight = this.normalizeMemoryConfigPath(right)
    if (!normalizedLeft || !normalizedRight) {
      return normalizedLeft === normalizedRight
    }
    return this.arePathsEqual(normalizedLeft, normalizedRight)
  }

  private arePathsEqual(left: string, right: string) {
    if (isWin || /^[a-zA-Z]:\//.test(left) || /^[a-zA-Z]:\//.test(right)) {
      return left.toLowerCase() === right.toLowerCase()
    }
    return left === right
  }

  private areCwdsEqual(left: string, right: string) {
    const normalizedLeft = this.normalizeOptionalPath(left)
    const normalizedRight = this.normalizeOptionalPath(right)
    return !!normalizedLeft && !!normalizedRight && this.arePathsEqual(normalizedLeft, normalizedRight)
  }

  private isServerMemoryConfigCompatible(fingerprint: string | undefined, memoryConfigPath?: string) {
    const entry = this.serverPool.get(this.getServerPoolKey(fingerprint))
    if (!entry) {
      return !this.normalizeMemoryConfigPath(memoryConfigPath)
    }
    return this.isMemoryConfigPathCompatible(entry.memoryConfigPath, memoryConfigPath)
  }

  private ensureServerCleanupLoop() {
    if (this.serverCleanupTimer) {
      return
    }

    this.serverCleanupTimer = setInterval(() => {
      void this.cleanupIdleServers().catch((error) => {
        logger.warn('Failed to cleanup idle OpenCode servers', error as Error)
      })
    }, OPENCODE_SERVER_CLEANUP_INTERVAL_MS)

    if (typeof this.serverCleanupTimer.unref === 'function') {
      this.serverCleanupTimer.unref()
    }
  }

  private touchSessionBinding(
    sessionId: string,
    fingerprint: string,
    cwd: string,
    modelId?: string,
    memoryConfigPath?: string
  ) {
    this.sessionFingerprints.set(sessionId, {
      cwd,
      fingerprint,
      lastUsedAt: Date.now(),
      memoryConfigPath: this.normalizeMemoryConfigPath(memoryConfigPath),
      modelId
    })
  }

  private resolveServerInstanceConfigFingerprint(serverFingerprint: string, cwd: string) {
    return this.serverInstanceConfigFingerprints.get(this.getServerPoolKey(serverFingerprint))?.get(cwd)
  }

  private touchServerInstanceConfigFingerprint(serverFingerprint: string, cwd: string, configFingerprint: string) {
    const normalizedServerFingerprint = this.getServerPoolKey(serverFingerprint)
    const cwdFingerprints = this.serverInstanceConfigFingerprints.get(normalizedServerFingerprint) || new Map()
    cwdFingerprints.set(cwd, this.getServerPoolKey(configFingerprint))
    this.serverInstanceConfigFingerprints.set(normalizedServerFingerprint, cwdFingerprints)
  }

  private resolveReusableInputSession(input: {
    conversationKey: string
    cwd: string
    modelId: string
    sessionId?: string
  }): ReusableInputSessionResolution | undefined {
    const sessionId = input.sessionId?.trim()
    if (!sessionId) {
      return undefined
    }

    const existing = this.conversations.get(input.conversationKey)
    if (existing && !this.areCwdsEqual(existing.cwd, input.cwd)) {
      return {
        rejected: {
          existingCwd: existing.cwd,
          reason: 'conversation-cwd-mismatch',
          sessionId
        }
      }
    }

    const binding = this.sessionFingerprints.get(sessionId)
    if (!binding) {
      return { sessionId }
    }

    binding.lastUsedAt = Date.now()
    if (!this.areCwdsEqual(binding.cwd, input.cwd)) {
      return {
        rejected: {
          bindingCwd: binding.cwd,
          reason: 'session-binding-cwd-mismatch',
          sessionId
        }
      }
    }

    return { sessionId }
  }

  private async validateReusableSessionCompatibility(input: {
    baseUrl: string
    cwd: string
    headers: { Authorization: string }
    requireMetadataCheck?: boolean
    sessionId?: string
    signal: AbortSignal
  }): Promise<ReusableSessionCompatibility | undefined> {
    const sessionId = input.sessionId?.trim()
    if (!sessionId) {
      return undefined
    }

    const binding = this.sessionFingerprints.get(sessionId)
    if (!input.requireMetadataCheck && binding?.cwd && this.areCwdsEqual(binding.cwd, input.cwd)) {
      return { ok: true, sessionId }
    }

    try {
      const response = await openCodeFetch(`${input.baseUrl}/session/${encodeURIComponent(sessionId)}`, {
        headers: this.buildHeaders(input.cwd, input.headers),
        signal: input.signal
      })
      if (!response.ok) {
        return undefined
      }

      let payload: { data?: unknown } | { directory?: string; location?: { directory?: string } } | undefined
      try {
        payload = (await response.json()) as typeof payload
      } catch {
        return { ok: true, sessionId }
      }

      const sessionPayload = payload && typeof payload === 'object' && 'data' in payload ? payload.data : payload
      const session = sessionPayload as { directory?: string; location?: { directory?: string } } | undefined
      const sessionDirectory = this.normalizeOptionalPath(session?.directory || session?.location?.directory)
      const cwd = this.normalizeOptionalPath(input.cwd)
      if (sessionDirectory && cwd && !this.arePathsEqual(sessionDirectory, cwd)) {
        return {
          ok: false,
          rejected: {
            reason: 'session-directory-mismatch',
            sessionDirectory,
            sessionId
          }
        }
      }

      return { ok: true, sessionId }
    } catch {
      return undefined
    }
  }

  private resolveSessionServerContext(sessionId?: string): { fingerprint?: string; memoryConfigPath?: string } {
    const normalizedSessionId = sessionId?.trim()
    if (!normalizedSessionId) {
      return {}
    }

    const binding = this.sessionFingerprints.get(normalizedSessionId)
    if (!binding) {
      return {}
    }

    binding.lastUsedAt = Date.now()
    return {
      fingerprint: binding.fingerprint,
      memoryConfigPath: binding.memoryConfigPath
    }
  }

  private async resolveReusableSessionServerFingerprint(input: {
    conversationKey: string
    cwd: string
    memoryConfigPath?: string
    sessionId?: string
    signal: AbortSignal
  }) {
    const sessionId = input.sessionId?.trim()
    if (!sessionId) {
      return undefined
    }

    const binding = this.sessionFingerprints.get(sessionId)
    if (binding && this.areCwdsEqual(binding.cwd, input.cwd)) {
      binding.lastUsedAt = Date.now()
      if (
        this.isMemoryConfigPathCompatible(binding.memoryConfigPath, input.memoryConfigPath) &&
        this.isServerMemoryConfigCompatible(binding.fingerprint, input.memoryConfigPath)
      ) {
        return binding.fingerprint
      }
    }

    const existing = this.conversations.get(input.conversationKey)
    if (
      existing &&
      this.areCwdsEqual(existing.cwd, input.cwd) &&
      existing.sessionId === sessionId &&
      this.isMemoryConfigPathCompatible(existing.memoryConfigPath, input.memoryConfigPath) &&
      this.isServerMemoryConfigCompatible(existing.fingerprint, input.memoryConfigPath)
    ) {
      return existing.fingerprint
    }

    for (const [fingerprint, entry] of this.serverPool.entries()) {
      const server = entry.server
      if (!server || !this.isMemoryConfigPathCompatible(entry.memoryConfigPath, input.memoryConfigPath)) {
        continue
      }

      try {
        const response = await openCodeFetch(`${server.baseUrl}/session/${encodeURIComponent(sessionId)}`, {
          headers: this.buildHeaders(input.cwd, server.headers),
          signal: input.signal
        })
        if (response.ok) {
          const compatibility = await this.validateReusableSessionCompatibility({
            baseUrl: server.baseUrl,
            cwd: input.cwd,
            headers: server.headers,
            requireMetadataCheck: true,
            sessionId,
            signal: input.signal
          })
          if (compatibility && !compatibility.ok) {
            continue
          }

          this.touchSessionBinding(sessionId, fingerprint, input.cwd, undefined, entry.memoryConfigPath)
          return fingerprint
        }
      } catch {
        // Try the next live server; the caller can still fall back to the prepared model server.
      }
    }

    return undefined
  }

  private async ensureServerInstanceConfigFresh(input: {
    baseUrl: string
    configFingerprint: string
    cwd: string
    forceRefreshWhenUnknown?: boolean
    headers: { Authorization: string }
    serverFingerprint: string
    signal: AbortSignal
  }) {
    const serverFingerprint = this.getServerPoolKey(input.serverFingerprint)
    const configFingerprint = this.getServerPoolKey(input.configFingerprint)
    const previousConfigFingerprint = this.resolveServerInstanceConfigFingerprint(serverFingerprint, input.cwd)
    if (previousConfigFingerprint === configFingerprint) {
      return { previousConfigFingerprint, refreshed: false }
    }

    const shouldRefresh = !!previousConfigFingerprint || !!input.forceRefreshWhenUnknown
    if (shouldRefresh) {
      const response = await openCodeFetch(`${input.baseUrl}/instance/dispose`, {
        headers: this.buildHeaders(input.cwd, input.headers),
        method: 'POST',
        signal: input.signal
      })
      if (!response.ok) {
        throw new Error(`Failed to refresh OpenCode conversation instance config: ${await response.text()}`)
      }
    }

    this.touchServerInstanceConfigFingerprint(serverFingerprint, input.cwd, configFingerprint)
    return { previousConfigFingerprint, refreshed: shouldRefresh }
  }

  private markServerRequestStarted(fingerprint?: string) {
    const entry = this.serverPool.get(this.getServerPoolKey(fingerprint))
    if (!entry) {
      return
    }

    entry.activeRequestCount += 1
    entry.lastUsedAt = Date.now()
  }

  private markServerRequestFinished(fingerprint?: string) {
    const entry = this.serverPool.get(this.getServerPoolKey(fingerprint))
    if (!entry) {
      return
    }

    entry.activeRequestCount = Math.max(0, entry.activeRequestCount - 1)
    entry.lastUsedAt = Date.now()
  }

  private async waitForQueuedTurn(
    queue: Map<string, Promise<void>>,
    queueKey: string,
    signal: AbortSignal
  ): Promise<() => void> {
    let releaseCurrent!: () => void
    let abortListener: (() => void) | undefined
    let released = false
    const previous = (queue.get(queueKey) || Promise.resolve()).catch(() => undefined)
    const current = new Promise<void>((resolve) => {
      releaseCurrent = resolve
    })
    const next = previous.then(() => current)

    queue.set(queueKey, next)

    const release = () => {
      if (released) {
        return
      }
      released = true
      releaseCurrent()
      void next.finally(() => {
        if (queue.get(queueKey) === next) {
          queue.delete(queueKey)
        }
      })
    }

    try {
      if (signal.aborted) {
        throw new Error('OpenCode conversation aborted')
      }

      await Promise.race([
        previous,
        new Promise<never>((_resolve, reject) => {
          abortListener = () => reject(new Error('OpenCode conversation aborted'))
          signal.addEventListener('abort', abortListener, { once: true })
        })
      ])

      if (signal.aborted) {
        throw new Error('OpenCode conversation aborted')
      }

      return release
    } catch (error) {
      release()
      throw error
    } finally {
      if (abortListener) {
        signal.removeEventListener('abort', abortListener)
      }
    }
  }

  private waitForConversationTurn(conversationKey: string, signal: AbortSignal): Promise<() => void> {
    return this.waitForQueuedTurn(this.conversationRunQueues, conversationKey, signal)
  }

  private waitForConfigTurn(cwd: string, signal: AbortSignal): Promise<() => void> {
    return this.waitForQueuedTurn(this.configAccessQueues, cwd, signal)
  }

  private async disposeServerEntry(key: string, entry: OpenCodeServerEntry) {
    const startupController = entry.startupController
    const serverPromise = entry.serverPromise
    entry.startupController = undefined
    entry.serverPromise = undefined
    const server = entry.server
    entry.server = undefined

    startupController?.abort()

    if (server) {
      await server.dispose().catch(() => undefined)
    }

    if (serverPromise) {
      await serverPromise.then((startedServer) => startedServer.dispose()).catch(() => undefined)
    }

    if (this.serverPool.get(key) === entry) {
      this.serverPool.delete(key)
    }
    this.serverInstanceConfigFingerprints.delete(key)
  }

  private async cleanupIdleServers() {
    const cutoff = Date.now() - OPENCODE_SERVER_IDLE_TTL_MS
    for (const [key, entry] of this.serverPool.entries()) {
      if (!entry.server || entry.serverPromise || entry.activeRequestCount > 0 || entry.lastUsedAt >= cutoff) {
        continue
      }

      logger.info('Disposing idle pooled OpenCode server', {
        activeRequestCount: entry.activeRequestCount,
        fingerprint: key,
        idleForMs: Date.now() - entry.lastUsedAt
      })
      await this.disposeServerEntry(key, entry)
    }
  }

  public async dispose(): Promise<void> {
    if (this.serverCleanupTimer) {
      clearInterval(this.serverCleanupTimer)
      this.serverCleanupTimer = undefined
    }

    for (const activeRequest of this.activeRequests.values()) {
      activeRequest.controller.abort()
    }
    this.activeRequests.clear()

    await Promise.all(Array.from(this.serverPool.entries()).map(([key, entry]) => this.disposeServerEntry(key, entry)))
    this.serverPool.clear()
    this.serverInstanceConfigFingerprints.clear()
    this.sessionFingerprints.clear()
  }

  private hasLoggedDebugLogInfo = false

  private resolveDebugLogPath(input: OpenCodeDebugLogDescriptor) {
    // 排查友好：首次解析时把开关状态与实际目录打进主日志，"日志怎么没了"一眼可查
    if (!this.hasLoggedDebugLogInfo) {
      this.hasLoggedDebugLogInfo = true
      logger.info('OpenCode session debug log status', {
        enabled: OPENCODE_DEBUG_LOG_ENABLED,
        dir: OPENCODE_DEBUG_LOG_ENABLED ? this.getDebugLogDir() : null,
        envOverride: process.env.EASYIDEA_OPENCODE_SESSION_DEBUG_LOG || null
      })
    }
    if (!OPENCODE_DEBUG_LOG_ENABLED) {
      return undefined
    }

    const stableKey =
      input.conversationKey?.trim() || input.sessionId?.trim() || `${input.operation}:${input.requestId}`
    const existing = stableKey ? this.debugLogPaths.get(stableKey) : undefined
    if (existing) {
      return existing
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_')
    const tail = this.sanitizeDebugLogSegment(
      input.conversationKey || input.sessionId || input.requestId || input.operation,
      input.operation
    )
    const filePath = path.join(this.getDebugLogDir(), `${stamp}-${input.operation}-${tail}.log`)

    if (stableKey) {
      this.debugLogPaths.set(stableKey, filePath)
    }

    return filePath
  }

  private async writeDebugLog(logPath: string | undefined, label: string, payload?: unknown) {
    if (!logPath || !OPENCODE_DEBUG_LOG_ENABLED) {
      return
    }

    const line = [
      `[${new Date().toISOString()}] ${label}`,
      payload === undefined ? '' : this.safeJsonStringify(payload),
      ''
    ]
      .filter(Boolean)
      .join('\n')

    try {
      await fs.promises.mkdir(path.dirname(logPath), { recursive: true })
      await fs.promises.appendFile(logPath, `${line}\n`, 'utf8')
    } catch (error) {
      logger.warn('Failed to append OpenCode session debug log', {
        error: error instanceof Error ? error.message : String(error),
        logPath
      })
    }
  }

  private summarizeConversationEvent(payload: ConversationEvent) {
    if (payload.type === 'todo') {
      return {
        requestId: payload.requestId,
        sessionId: payload.sessionId,
        type: payload.type,
        todos: {
          count: payload.todos.length,
          statuses: payload.todos.map((todo) => todo.status || 'pending').slice(0, 20)
        }
      }
    }

    if (payload.type === 'text-delta') {
      return {
        requestId: payload.requestId,
        type: payload.type,
        delta: summarizeSensitiveText(payload.delta),
        text: typeof payload.text === 'string' ? summarizeSensitiveText(payload.text) : undefined
      }
    }

    if (payload.type !== 'chunk') {
      return payload
    }

    const chunk = payload.chunk as Record<string, unknown>
    const output = chunk?.output
    return {
      requestId: payload.requestId,
      type: payload.type,
      chunk: {
        type: chunk?.type,
        id: chunk?.id,
        toolCallId: chunk?.toolCallId,
        toolName: chunk?.toolName,
        title: typeof chunk?.title === 'string' ? chunk.title : undefined,
        body: typeof chunk?.body === 'string' ? summarizeSensitiveText(String(chunk.body)) : undefined,
        status: typeof chunk?.status === 'string' ? chunk.status : undefined,
        text: typeof chunk?.text === 'string' ? summarizeSensitiveText(String(chunk.text)) : undefined,
        delta: typeof chunk?.delta === 'string' ? summarizeSensitiveText(String(chunk.delta)) : undefined,
        error: summarizeUnknownForDebug(chunk?.error),
        output: summarizeUnknownForDebug(output)
      }
    }
  }

  private summarizeMemoryPrepared(memory?: OpenCodeMemoryPreparedConfig) {
    if (!memory) {
      return undefined
    }

    return {
      configPath: memory.configPath,
      enabled: memory.enabled,
      global: {
        autoLearnProfile: memory.globalConfig.autoLearnProfile,
        enabled: memory.globalConfig.enabled,
        providerMode: memory.globalConfig.providerMode,
        webServerEnabled: memory.globalConfig.webServerEnabled
      },
      pluginLoaded: Boolean(memory.pluginSpec),
      pluginSpec: memory.pluginSpec,
      project: {
        autoCaptureEnabled: memory.projectConfig.autoCaptureEnabled,
        injectProjectMemoryEnabled: memory.projectConfig.injectProjectMemoryEnabled,
        injectProjectMemoryUserDisabled: memory.projectConfig.injectProjectMemoryUserDisabled,
        memoryEnabled: memory.projectConfig.memoryEnabled
      },
      storagePath: memory.storagePath
    }
  }

  private summarizeRendererMessages(messages: StartConversationInput['messages']) {
    return messages.map((message) => ({
      role: message.role,
      content:
        typeof message.content === 'string'
          ? { type: 'text', ...summarizeSensitiveText(message.content) }
          : message.content.map((part) => {
              if (part.type === 'text') {
                return { type: part.type, ...summarizeSensitiveText(part.text) }
              }
              if (part.type === 'image') {
                return { type: part.type, imageLength: part.image.length }
              }
              return {
                type: part.type,
                filename: part.filename,
                mime: part.mime,
                ...summarizeDebugUrl(String(part.url || '')),
                metadataKeys:
                  part.metadata && typeof part.metadata === 'object' ? Object.keys(part.metadata).slice(0, 20) : []
              }
            })
    }))
  }

  private summarizePromptParts(parts: OpenCodePromptPart[]) {
    return parts.map((part) =>
      part.type === 'text'
        ? { type: part.type, ...summarizeSensitiveText(part.text) }
        : {
            type: part.type,
            filename: part.filename,
            mime: part.mime,
            ...summarizeDebugUrl(String(part.url || ''))
          }
    )
  }

  private summarizeMcpServers(servers?: OpenCodeConversationMcpServer[]) {
    return (servers || []).map((server) => ({
      id: server.id,
      name: server.name,
      type: server.type,
      hasBaseUrl: Boolean(server.baseUrl),
      hasCommand: Boolean(server.command),
      headerKeys: server.headers && typeof server.headers === 'object' ? Object.keys(server.headers).sort() : [],
      timeout: server.timeout
    }))
  }

  ensureSession = async (
    _: Electron.IpcMainInvokeEvent,
    input: EnsureConversationSessionInput
  ): Promise<{ conversationKey: string; sessionId: string }> => {
    const conversationKey = input.conversationKey?.trim() || `easyidea-session:${randomUUID()}`
    const cwd = this.resolveConversationWorkingDirectory({
      conversationKey,
      workingDirectory: input.workingDirectory
    })
    const existing = this.conversations.get(conversationKey)
    const explicitReusableSession = this.resolveReusableInputSession({
      conversationKey,
      cwd,
      modelId: input.modelId,
      sessionId: input.sessionId
    })
    let reusableSession =
      explicitReusableSession?.sessionId ||
      (existing && this.areCwdsEqual(existing.cwd, cwd) ? existing.sessionId : undefined)

    if (!reusableSession && existing) {
      this.conversations.delete(conversationKey)
    }

    const signal = AbortSignal.timeout(OPENCODE_SERVER_START_TIMEOUT)
    let prepared: PreparedConfig | undefined
    let releaseConfigTurn: (() => void) | undefined
    try {
      releaseConfigTurn = await this.waitForConfigTurn(cwd, signal)
      prepared = await this.prepareConfig({
        conversationKey,
        cwd,
        enableWebSearch: OPENCODE_WEB_SEARCH_ENABLED,
        memory: input.memory,
        modelId: input.modelId
      })
      const preparedServerFingerprint = this.getServerPoolKey(prepared.fingerprint)
      let reusableSessionServerFingerprint = await this.resolveReusableSessionServerFingerprint({
        conversationKey,
        cwd,
        memoryConfigPath: prepared.memoryConfigPath,
        sessionId: reusableSession,
        signal
      })
      let activeServerFingerprint = reusableSessionServerFingerprint || preparedServerFingerprint
      let server = await this.ensureServer(activeServerFingerprint, signal, prepared.memoryConfigPath)
      const compatibility = await this.validateReusableSessionCompatibility({
        baseUrl: server.baseUrl,
        cwd,
        headers: server.headers,
        sessionId: reusableSession,
        signal
      })
      if (compatibility && !compatibility.ok) {
        reusableSession = undefined
        reusableSessionServerFingerprint = undefined
        if (existing) {
          this.conversations.delete(conversationKey)
        }
        activeServerFingerprint = preparedServerFingerprint
        server = await this.ensureServer(activeServerFingerprint, signal, prepared.memoryConfigPath)
      }
      await this.ensureServerInstanceConfigFresh({
        baseUrl: server.baseUrl,
        configFingerprint: preparedServerFingerprint,
        cwd,
        forceRefreshWhenUnknown:
          !!reusableSession &&
          !!reusableSessionServerFingerprint &&
          reusableSessionServerFingerprint !== preparedServerFingerprint,
        headers: server.headers,
        serverFingerprint: activeServerFingerprint,
        signal
      })
      const sessionId = await this.resolveSessionId({
        baseUrl: server.baseUrl,
        cwd,
        headers: server.headers,
        lastSessionId: reusableSession,
        sessionTitle: input.sessionTitle?.trim() || conversationKey,
        signal
      })

      this.conversations.set(conversationKey, {
        cwd,
        fingerprint: activeServerFingerprint,
        memoryConfigPath: prepared.memoryConfigPath,
        modelId: input.modelId,
        sessionId
      })
      this.touchSessionBinding(sessionId, activeServerFingerprint, cwd, input.modelId, prepared.memoryConfigPath)
      this.bindDomainMcpSurfaceSession(conversationKey, sessionId)

      return { conversationKey, sessionId }
    } finally {
      releaseConfigTurn?.()
      prepared?.cleanup()
    }
  }

  sendTurn = async (event: Electron.IpcMainInvokeEvent, input: StartConversationInput): Promise<string> => {
    return this.start(event, input)
  }

  sendFollowup = async (_: Electron.IpcMainInvokeEvent, input: SendFollowupInput): Promise<{ sessionId: string }> => {
    const sessionId = input.sessionId?.trim()
    if (!sessionId) {
      throw new Error('OpenCode follow-up requires an existing sessionId')
    }

    const conversationKey = input.conversationKey?.trim() || `easyidea-followup:${sessionId}`
    const signal = AbortSignal.timeout(OPENCODE_SERVER_START_TIMEOUT)
    const cwd = this.resolveConversationWorkingDirectory({
      conversationKey,
      sessionId,
      workingDirectory: input.workingDirectory
    })

    const debugLogPath = this.resolveDebugLogPath({
      conversationKey,
      operation: 'followup',
      sessionId
    })
    let releaseConfigTurn: (() => void) | undefined
    let prepared: PreparedConfig | undefined
    let activeServerFingerprint: string | undefined

    try {
      await this.writeDebugLog(debugLogPath, 'followup.request', {
        agent: input.agent,
        conversationKey,
        enableWebSearch: OPENCODE_WEB_SEARCH_ENABLED,
        memoryInput: summarizeOpenCodeMemoryConversationInput(input.memory),
        mcpServers: this.summarizeMcpServers(input.mcpServers),
        ...summarizeMcpServerFlags(input.mcpServers),
        messageCount: input.messages.length,
        messages: this.summarizeRendererMessages(input.messages),
        modelId: input.modelId,
        sessionId,
        ...summarizeSystemPromptFlags(input.systemPrompt || ''),
        systemPrompt: summarizeSensitiveText(input.systemPrompt || ''),
        workingDirectory: input.workingDirectory
      })

      releaseConfigTurn = await this.waitForConfigTurn(cwd, signal)
      prepared = await this.prepareConfig({
        conversationKey,
        cwd,
        enableWebSearch: OPENCODE_WEB_SEARCH_ENABLED,
        memory: input.memory,
        mcpServers: input.mcpServers,
        modelId: input.modelId
      })
      await this.writeDebugLog(debugLogPath, 'followup.configPrepared', {
        binding: prepared.binding,
        memory: this.summarizeMemoryPrepared(prepared.memory),
        memoryConfigPath: prepared.memoryConfigPath,
        modelRef: prepared.modelRef,
        retryEndpointClass: prepared.retryEndpointClass
      })
      const preparedServerFingerprint = this.getServerPoolKey(prepared.fingerprint)
      const reusableSessionServerFingerprint = await this.resolveReusableSessionServerFingerprint({
        conversationKey,
        cwd,
        memoryConfigPath: prepared.memoryConfigPath,
        sessionId,
        signal
      })
      activeServerFingerprint = reusableSessionServerFingerprint || preparedServerFingerprint
      const server = await this.ensureServer(activeServerFingerprint, signal, prepared.memoryConfigPath)
      const serverConfigRefresh = await this.ensureServerInstanceConfigFresh({
        baseUrl: server.baseUrl,
        configFingerprint: preparedServerFingerprint,
        cwd,
        forceRefreshWhenUnknown:
          !!reusableSessionServerFingerprint && reusableSessionServerFingerprint !== preparedServerFingerprint,
        headers: server.headers,
        serverFingerprint: activeServerFingerprint,
        signal
      })
      const parts = this.buildPromptParts({
        hasExistingSession: true,
        messages: input.messages
      })

      this.conversations.set(conversationKey, {
        cwd,
        debugLogPath,
        fingerprint: activeServerFingerprint,
        memoryConfigPath: prepared.memoryConfigPath,
        modelId: input.modelId,
        sessionId
      })
      this.touchSessionBinding(sessionId, activeServerFingerprint, cwd, input.modelId, prepared.memoryConfigPath)
      if (input.domainContext) {
        easyIdeaDomainMcpService.registerSessionContext(sessionId, input.domainContext)
      }
      await this.sendPrompt({
        agent: input.agent,
        baseUrl: server.baseUrl,
        cwd,
        headers: server.headers,
        model: prepared.modelRef,
        parts,
        sessionId,
        signal,
        system: input.systemPrompt,
        tools: buildOpenCodePromptToolToggles(input.domainContext),
        variant: prepared.reasoningVariant
      })
      await this.writeDebugLog(debugLogPath, 'followup.promptSent', {
        preparedServerFingerprint: summarizeSensitiveText(preparedServerFingerprint),
        serverConfigRefresh: {
          previousConfigFingerprint: serverConfigRefresh.previousConfigFingerprint
            ? summarizeSensitiveText(serverConfigRefresh.previousConfigFingerprint)
            : undefined,
          refreshed: serverConfigRefresh.refreshed
        },
        parts: this.summarizePromptParts(parts),
        reusableSessionServerFingerprint: reusableSessionServerFingerprint
          ? summarizeSensitiveText(reusableSessionServerFingerprint)
          : undefined,
        sessionId
      })

      return { sessionId }
    } finally {
      releaseConfigTurn?.()
      prepared?.cleanup()
    }
  }

  start = async (event: Electron.IpcMainInvokeEvent, input: StartConversationInput): Promise<string> => {
    const requestId = input.requestId?.trim() || randomUUID()
    const conversationKey = input.conversationKey?.trim() || `easyidea-ephemeral:${requestId}`
    const debugLogPath = this.resolveDebugLogPath({
      conversationKey,
      operation: 'conversation',
      requestId,
      sessionId: input.sessionId
    })
    const controller = new AbortController()
    this.activeRequests.set(requestId, { controller, sender: event.sender })
    this.endRunsWhenPageGoesAway(event.sender)
    if (debugLogPath) {
      this.requestDebugLogPaths.set(requestId, debugLogPath)
      void this.writeDebugLog(debugLogPath, 'conversation.queued', {
        conversationKey,
        requestId,
        sessionId: input.sessionId,
        workingDirectory: input.workingDirectory
      })
    }

    logger.info('Queued OpenCode conversation request', {
      conversationKey,
      modelId: input.modelId,
      requestId,
      workingDirectory: input.workingDirectory
    })

    this.sendEvent(event.sender, {
      requestId,
      type: 'started',
      conversationKey
    })

    setTimeout(() => {
      void this.run(event.sender, requestId, input, controller.signal)
    }, 0)

    return requestId
  }

  /**
   * A run belongs to the page that started it: only that page shows it and can stop it. When the page
   * reloads (renderer crash recovery, a dev reload) or closes, the run would go on unseen and keep
   * spending tokens, so it is ended like a Stop. In-page (hash) navigation does not count.
   */
  private endRunsWhenPageGoesAway(page: Electron.WebContents | undefined) {
    if (!page || typeof page.on !== 'function' || this.watchedRunPages.has(page)) {
      return
    }
    this.watchedRunPages.add(page)

    const endRunsOfPage = (reason: string) => {
      for (const [requestId, entry] of this.activeRequests) {
        if (entry.sender !== page || entry.controller.signal.aborted) continue
        logger.info('Ending an OpenCode conversation request whose page went away', { reason, requestId })
        void this.endRequest(requestId)
      }
    }
    page.on('did-navigate', () => endRunsOfPage('page reloaded'))
    page.once('destroyed', () => endRunsOfPage('page closed'))
  }

  abort = async (_: Electron.IpcMainInvokeEvent, requestId: string): Promise<void> => this.endRequest(requestId)

  private async endRequest(requestId: string): Promise<void> {
    const activeRequest = this.activeRequests.get(requestId)
    activeRequest?.controller.abort()

    if (activeRequest?.sessionId) {
      await this.abortSession(activeRequest).catch((error) => {
        logger.warn('Failed to abort active OpenCode session after request cancellation', {
          cwd: activeRequest.cwd,
          error: error instanceof Error ? error.message : String(error),
          fingerprint: activeRequest.fingerprint,
          requestId,
          sessionId: activeRequest.sessionId
        })
      })
    }
  }

  replyPermissionRequest = async (_: Electron.IpcMainInvokeEvent, input: ReplyPermissionInput): Promise<void> => {
    const signal = AbortSignal.timeout(OPENCODE_SERVER_START_TIMEOUT)
    const sessionServer = this.resolveSessionServerContext(input.sessionId)
    const server = await this.ensureServer(sessionServer.fingerprint, signal, sessionServer.memoryConfigPath)
    const cwd = this.resolveConversationWorkingDirectory({
      conversationKey: input.conversationKey,
      sessionId: input.sessionId,
      workingDirectory: input.workingDirectory
    })

    await this.replyPermission({
      baseUrl: server.baseUrl,
      cwd,
      headers: server.headers,
      message: input.message,
      reply: input.reply,
      requestId: input.requestId
    })
  }

  replyQuestionRequest = async (_: Electron.IpcMainInvokeEvent, input: ReplyQuestionInput): Promise<void> => {
    const signal = AbortSignal.timeout(OPENCODE_SERVER_START_TIMEOUT)
    const sessionServer = this.resolveSessionServerContext(input.sessionId)
    const server = await this.ensureServer(sessionServer.fingerprint, signal, sessionServer.memoryConfigPath)
    const cwd = this.resolveConversationWorkingDirectory({
      conversationKey: input.conversationKey,
      sessionId: input.sessionId,
      workingDirectory: input.workingDirectory
    })

    await this.replyQuestion({
      answers: input.answers,
      baseUrl: server.baseUrl,
      cwd,
      headers: server.headers,
      reject: !!input.reject,
      requestId: input.requestId
    })
  }

  listSessions = async (
    _: Electron.IpcMainInvokeEvent,
    input: ListSessionsInput = {}
  ): Promise<Record<string, any>[]> => {
    const debugLogPath = this.resolveDebugLogPath({
      operation: 'list-sessions',
      requestId: randomUUID()
    })
    try {
      const signal = AbortSignal.timeout(OPENCODE_SERVER_START_TIMEOUT)
      const cwd = this.resolveWorkingDirectory(input.workingDirectory)
      await this.writeDebugLog(debugLogPath, 'listSessions.request', {
        cwd,
        includeAllDirectories: input.includeAllDirectories,
        limit: input.limit,
        roots: input.roots,
        search: input.search
      })
      const server = await this.ensureServer(undefined, signal)

      await this.writeDebugLog(debugLogPath, 'listSessions.serverReady', { serverBaseUrl: server.baseUrl })

      // OpenCode 1.17.4 起（1.18.35 仍如此），旧 /session 会按 x-opencode-directory 解析出的 project 过滤（不传 directory
      // query 也一样）——includeAllDirectories ≠ includeAllProjects。当前停留在某个 git 项目目录时，
      // 跨项目的历史（ResearchClaw 全局会话等）会被整批过滤成空，看起来像"历史全丢了"。
      // 跨目录列表必须走 v2 /api/session（query 不带 directory/project 即全局）；旧 runtime 无此接口则回退。
      if (input.includeAllDirectories) {
        try {
          const v2Params = new URLSearchParams()
          if (typeof input.limit === 'number' && input.limit > 0) {
            v2Params.set('limit', String(input.limit))
          }
          if (input.search?.trim()) {
            v2Params.set('search', input.search.trim())
          }
          if (input.archived) {
            v2Params.set('archived', 'true')
          }
          const v2Response = await openCodeFetch(`${server.baseUrl}/api/session?${v2Params.toString()}`, {
            headers: this.buildHeaders(cwd, server.headers),
            signal
          })
          if (v2Response.ok) {
            const v2Payload = (await v2Response.json()) as { data?: Record<string, any>[] } | Record<string, any>[]
            let sessions = Array.isArray(v2Payload) ? v2Payload : Array.isArray(v2Payload?.data) ? v2Payload.data : []
            if (input.roots) {
              // v2 接口没有 roots 参数：客户端过滤掉子会话（subagent 等）
              sessions = sessions.filter((session) => !session.parentID)
            }
            // v2 会话把目录放在 location.directory，没有旧接口的顶层 directory；渲染层（模块助手历史、
            // 科研Claw 话题、归档会话）都只读 session.directory，不补齐就全部丢失目录绑定。
            sessions = sessions.map((session) =>
              typeof session.directory === 'string' || typeof session.location?.directory !== 'string'
                ? session
                : { ...session, directory: session.location.directory }
            )
            await this.writeDebugLog(debugLogPath, 'listSessions.responseV2', {
              count: sessions.length,
              sessions: sessions.map((session) => ({
                directory: session.directory,
                id: session.id,
                projectID: session.projectID,
                title: session.title,
                updated: session.time?.updated,
                workspaceID: session.workspaceID
              }))
            })
            return sessions
          }
          await this.writeDebugLog(debugLogPath, 'listSessions.v2Unavailable', {
            status: v2Response.status
          })
        } catch (v2Error) {
          await this.writeDebugLog(debugLogPath, 'listSessions.v2Failed', v2Error)
        }
      }

      const params = new URLSearchParams()
      if (!input.includeAllDirectories) {
        params.set('directory', cwd)
      }
      if (typeof input.limit === 'number' && input.limit > 0) {
        params.set('limit', String(input.limit))
      }
      if (typeof input.roots === 'boolean') {
        params.set('roots', String(input.roots))
      }
      if (input.search?.trim()) {
        params.set('search', input.search.trim())
      }

      // 旧 /session 会按 x-opencode-directory 解析出的 project 过滤。跨目录列表回退到旧接口时，
      // 必须用一个确定不是 git 项目的中性目录当 header cwd，否则停留在某项目页时兜底列表会被
      // 过滤成该项目的极少数会话（用户看到"历史全没了"）。~/.easyidea/opencode-runtime 由我们
      // 管理、永不 git init，解析结果固定是 global project。
      const legacyHeaderCwd = input.includeAllDirectories
        ? path.join(os.homedir(), '.easyidea', 'opencode-runtime')
        : cwd

      const response = await openCodeFetch(`${server.baseUrl}/session?${params.toString()}`, {
        headers: this.buildHeaders(legacyHeaderCwd, server.headers),
        signal
      })

      if (!response.ok) {
        const body = await response.text()
        await this.writeDebugLog(debugLogPath, 'listSessions.error', {
          body,
          status: response.status
        })
        throw new Error(`Failed to list OpenCode sessions: ${body}`)
      }

      const payload = ((await response.json()) as Record<string, any>[]) || []
      await this.writeDebugLog(debugLogPath, 'listSessions.response', {
        count: payload.length,
        sessions: payload.map((session) => ({
          directory: session.directory,
          id: session.id,
          projectID: session.projectID,
          title: session.title,
          updated: session.time?.updated,
          workspaceID: session.workspaceID
        }))
      })
      return payload
    } catch (error) {
      await this.writeDebugLog(debugLogPath, 'listSessions.exception', error)
      throw error
    }
  }

  getSession = async (_: Electron.IpcMainInvokeEvent, input: { sessionId: string; workingDirectory?: string }) => {
    const signal = AbortSignal.timeout(OPENCODE_SERVER_START_TIMEOUT)
    const cwd = this.resolveConversationWorkingDirectory({
      sessionId: input.sessionId,
      workingDirectory: input.workingDirectory
    })
    await this.ensureBootstrapConfig(cwd)
    const sessionServer = this.resolveSessionServerContext(input.sessionId)
    const server = await this.ensureServer(sessionServer.fingerprint, signal, sessionServer.memoryConfigPath)
    const response = await openCodeFetch(`${server.baseUrl}/session/${encodeURIComponent(input.sessionId)}`, {
      headers: this.buildHeaders(cwd, server.headers),
      signal
    })

    if (!response.ok) {
      throw new Error(`Failed to get OpenCode session: ${await response.text()}`)
    }

    return await response.json()
  }

  getSessionDiff = async (
    _: Electron.IpcMainInvokeEvent,
    input: GetSessionDiffInput
  ): Promise<OpenCodeSessionDiff[]> => {
    const signal = AbortSignal.timeout(OPENCODE_SERVER_START_TIMEOUT)
    const cwd = this.resolveConversationWorkingDirectory({
      sessionId: input.sessionId,
      workingDirectory: input.workingDirectory
    })
    await this.ensureBootstrapConfig(cwd)
    const sessionServer = this.resolveSessionServerContext(input.sessionId)
    const server = await this.ensureServer(sessionServer.fingerprint, signal, sessionServer.memoryConfigPath)
    const response = await openCodeFetch(`${server.baseUrl}/session/${encodeURIComponent(input.sessionId)}/diff`, {
      headers: this.buildHeaders(cwd, server.headers),
      signal
    })

    if (!response.ok) {
      throw new Error(`Failed to get OpenCode session diff: ${await response.text()}`)
    }

    const data = await response.json()
    return Array.isArray(data) ? (data as OpenCodeSessionDiff[]) : []
  }

  listMessages = async (_: Electron.IpcMainInvokeEvent, input: ListMessagesInput) => {
    const signal = AbortSignal.timeout(OPENCODE_SERVER_START_TIMEOUT)
    const cwd = this.resolveConversationWorkingDirectory({
      sessionId: input.sessionId,
      workingDirectory: input.workingDirectory
    })
    await this.ensureBootstrapConfig(cwd)
    const sessionServer = this.resolveSessionServerContext(input.sessionId)
    const server = await this.ensureServer(sessionServer.fingerprint, signal, sessionServer.memoryConfigPath)
    const params = new URLSearchParams()
    if (typeof input.limit === 'number' && input.limit > 0) {
      params.set('limit', String(input.limit))
    }

    const response = await openCodeFetch(
      `${server.baseUrl}/session/${encodeURIComponent(input.sessionId)}/message${params.toString() ? `?${params.toString()}` : ''}`,
      {
        headers: this.buildHeaders(cwd, server.headers),
        signal
      }
    )

    if (!response.ok) {
      throw new Error(`Failed to list OpenCode session messages: ${await response.text()}`)
    }

    return await response.json()
  }

  resolveModelLimits = async (_: Electron.IpcMainInvokeEvent, input: ResolveModelLimitsInput) => {
    const validation = await validateModelId(input.modelId)
    if (!validation.valid || !validation.provider || !validation.modelId) {
      throw new Error(`Invalid OpenCode model '${input.modelId}': ${JSON.stringify(validation.error)}`)
    }

    const model = validation.provider.models?.find((item) => item.id === validation.modelId)
    const limits = resolveOpenCodeModelLimits(model, validation.provider)

    return {
      context: limits.context,
      input: limits.input,
      modelId: validation.modelId,
      output: limits.output,
      providerId: validation.provider.id
    }
  }

  updateSession = async (_: Electron.IpcMainInvokeEvent, input: UpdateSessionInput) => {
    const signal = AbortSignal.timeout(OPENCODE_SERVER_START_TIMEOUT)
    const cwd = this.resolveConversationWorkingDirectory({
      sessionId: input.sessionId,
      workingDirectory: input.workingDirectory
    })
    await this.ensureBootstrapConfig(cwd)
    const sessionServer = this.resolveSessionServerContext(input.sessionId)
    const server = await this.ensureServer(sessionServer.fingerprint, signal, sessionServer.memoryConfigPath)
    const response = await openCodeFetch(`${server.baseUrl}/session/${encodeURIComponent(input.sessionId)}`, {
      body: JSON.stringify({ title: input.title }),
      headers: {
        ...this.buildHeaders(cwd, server.headers),
        'content-type': 'application/json'
      },
      method: 'PATCH',
      signal
    })

    if (!response.ok) {
      throw new Error(`Failed to update OpenCode session: ${await response.text()}`)
    }

    return await response.json()
  }

  deleteSession = async (_: Electron.IpcMainInvokeEvent, input: DeleteSessionInput) => {
    const signal = AbortSignal.timeout(OPENCODE_SERVER_START_TIMEOUT)
    const cwd = this.resolveWorkingDirectory(input.workingDirectory)
    await this.ensureBootstrapConfig(cwd)
    const sessionServer = this.resolveSessionServerContext(input.sessionId)
    const server = await this.ensureServer(sessionServer.fingerprint, signal, sessionServer.memoryConfigPath)
    const response = await openCodeFetch(`${server.baseUrl}/session/${encodeURIComponent(input.sessionId)}`, {
      headers: this.buildHeaders(cwd, server.headers),
      method: 'DELETE',
      signal
    })

    if (!response.ok) {
      throw new Error(`Failed to delete OpenCode session: ${await response.text()}`)
    }

    for (const [conversationKey, conversation] of this.conversations.entries()) {
      if (conversation.sessionId === input.sessionId) {
        this.conversations.delete(conversationKey)
        this.clearDomainMcpSurfaceSession(conversationKey)
      }
    }
    this.sessionFingerprints.delete(input.sessionId)

    return true
  }

  /**
   * 归档/取消归档会话（OpenCode 原生 time_archived 字段）。
   * 归档 = PATCH time.archived=当前时间戳；取消归档 = PATCH time.archived=0
   * （实测：PATCH null 会被忽略，0 会被 API 读回为未归档；列表不做服务端过滤，
   * 各列表调用方按 time.archived 是否为真自行过滤）。
   */
  setSessionArchived = async (
    _: Electron.IpcMainInvokeEvent,
    input: { archived: boolean; sessionId: string; workingDirectory?: string }
  ): Promise<boolean> => {
    const sessionId = input.sessionId?.trim()
    if (!sessionId) {
      throw new Error('OpenCode archive session requires an existing sessionId')
    }

    const signal = AbortSignal.timeout(OPENCODE_SERVER_START_TIMEOUT)
    const cwd = this.resolveWorkingDirectory(input.workingDirectory)
    await this.ensureBootstrapConfig(cwd)
    const sessionServer = this.resolveSessionServerContext(sessionId)
    const server = await this.ensureServer(sessionServer.fingerprint, signal, sessionServer.memoryConfigPath)
    const response = await openCodeFetch(`${server.baseUrl}/session/${encodeURIComponent(sessionId)}`, {
      body: JSON.stringify({ time: { archived: input.archived ? Date.now() : 0 } }),
      headers: {
        ...this.buildHeaders(cwd, server.headers),
        'content-type': 'application/json'
      },
      method: 'PATCH',
      signal
    })

    if (!response.ok) {
      throw new Error(`Failed to update OpenCode session archive state: ${await response.text()}`)
    }

    return true
  }

  compactSession = async (_: Electron.IpcMainInvokeEvent, input: CompactSessionInput): Promise<boolean> => {
    const sessionId = input.sessionId?.trim()
    if (!sessionId) {
      throw new Error('OpenCode compact session requires an existing sessionId')
    }

    const validation = await validateModelId(input.modelId)
    if (!validation.valid || !validation.provider || !validation.modelId) {
      throw new Error(`Invalid OpenCode model '${input.modelId}': ${JSON.stringify(validation.error)}`)
    }

    const signal = AbortSignal.timeout(OPENCODE_SERVER_START_TIMEOUT)
    const cwd = this.resolveConversationWorkingDirectory({
      sessionId,
      workingDirectory: input.workingDirectory
    })
    await this.ensureBootstrapConfig(cwd)
    const sessionServer = this.resolveSessionServerContext(sessionId)
    const server = await this.ensureServer(sessionServer.fingerprint, signal, sessionServer.memoryConfigPath)
    const response = await openCodeFetch(`${server.baseUrl}/session/${encodeURIComponent(sessionId)}/summarize`, {
      body: JSON.stringify({
        providerID: validation.provider.id,
        modelID: validation.modelId
      }),
      headers: {
        ...this.buildHeaders(cwd, server.headers),
        'content-type': 'application/json'
      },
      method: 'POST',
      signal
    })

    if (!response.ok) {
      throw new Error(`Failed to compact OpenCode session: ${await response.text()}`)
    }

    const payload = await response.json().catch(() => true)
    return typeof payload === 'boolean' ? payload : true
  }

  revertSession = async (_: Electron.IpcMainInvokeEvent, input: RevertSessionInput) => {
    const sessionId = input.sessionId?.trim()
    const messageId = input.messageId?.trim()
    if (!sessionId || !messageId) {
      throw new Error('OpenCode revert session requires sessionId and messageId')
    }

    const signal = AbortSignal.timeout(OPENCODE_SERVER_START_TIMEOUT)
    const cwd = this.resolveConversationWorkingDirectory({
      sessionId,
      workingDirectory: input.workingDirectory
    })
    await this.ensureBootstrapConfig(cwd)
    const sessionServer = this.resolveSessionServerContext(sessionId)
    const server = await this.ensureServer(sessionServer.fingerprint, signal, sessionServer.memoryConfigPath)
    const response = await openCodeFetch(`${server.baseUrl}/session/${encodeURIComponent(sessionId)}/revert`, {
      body: JSON.stringify({ messageID: messageId }),
      headers: {
        ...this.buildHeaders(cwd, server.headers),
        'content-type': 'application/json'
      },
      method: 'POST',
      signal
    })

    if (!response.ok) {
      throw new Error(`Failed to revert OpenCode session: ${await response.text()}`)
    }

    return await response.json()
  }

  unrevertSession = async (_: Electron.IpcMainInvokeEvent, input: UnrevertSessionInput) => {
    const sessionId = input.sessionId?.trim()
    if (!sessionId) {
      throw new Error('OpenCode unrevert session requires an existing sessionId')
    }

    const signal = AbortSignal.timeout(OPENCODE_SERVER_START_TIMEOUT)
    const cwd = this.resolveConversationWorkingDirectory({
      sessionId,
      workingDirectory: input.workingDirectory
    })
    await this.ensureBootstrapConfig(cwd)
    const sessionServer = this.resolveSessionServerContext(sessionId)
    const server = await this.ensureServer(sessionServer.fingerprint, signal, sessionServer.memoryConfigPath)
    const response = await openCodeFetch(`${server.baseUrl}/session/${encodeURIComponent(sessionId)}/unrevert`, {
      headers: this.buildHeaders(cwd, server.headers),
      method: 'POST',
      signal
    })

    if (!response.ok) {
      throw new Error(`Failed to restore OpenCode session: ${await response.text()}`)
    }

    return await response.json()
  }

  reset = async (_: Electron.IpcMainInvokeEvent, conversationKey: string): Promise<void> => {
    this.conversations.delete(conversationKey)
    this.clearDomainMcpSurfaceSession(conversationKey)
  }

  private resolveDomainMcpSurfaceKeys(conversationKey?: string): string[] {
    const normalized = String(conversationKey || '').trim()
    if (!normalized) {
      return []
    }

    const keys = new Set<string>([normalized])
    if (normalized.startsWith('easyidea:')) {
      const withoutPrefix = normalized.slice('easyidea:'.length).trim()
      if (withoutPrefix) {
        keys.add(withoutPrefix)
      }
    }
    return Array.from(keys)
  }

  private bindDomainMcpSurfaceSession(conversationKey: string | undefined, sessionId: string): void {
    for (const surfaceSessionKey of this.resolveDomainMcpSurfaceKeys(conversationKey)) {
      easyIdeaDomainMcpService.bindSurfaceSession({ sessionId, surfaceSessionKey })
    }
  }

  private clearDomainMcpSurfaceSession(conversationKey: string | undefined): void {
    for (const surfaceSessionKey of this.resolveDomainMcpSurfaceKeys(conversationKey)) {
      easyIdeaDomainMcpService.clearSurfaceSessionBinding(surfaceSessionKey)
    }
  }

  private resolveConversationWorkingDirectory(input: {
    conversationKey?: string
    sessionId?: string
    workingDirectory?: string
  }) {
    const normalizedSessionId = input.sessionId?.trim()
    if (normalizedSessionId) {
      const binding = this.sessionFingerprints.get(normalizedSessionId)
      if (binding?.cwd) {
        binding.lastUsedAt = Date.now()
        return binding.cwd
      }
    }

    const existing = input.conversationKey?.trim() ? this.conversations.get(input.conversationKey.trim()) : undefined
    return existing?.cwd || this.resolveWorkingDirectory(input.workingDirectory)
  }

  private async run(
    sender: Electron.WebContents,
    requestId: string,
    input: StartConversationInput,
    signal: AbortSignal
  ) {
    const conversationKey = input.conversationKey?.trim() || `easyidea-ephemeral:${requestId}`
    const debugLogPath =
      this.requestDebugLogPaths.get(requestId) ||
      this.resolveDebugLogPath({
        conversationKey,
        operation: 'conversation',
        requestId,
        sessionId: input.sessionId
      })
    let releaseConversationTurn: (() => void) | undefined
    let sentPromptTarget: SentPromptTarget | undefined

    try {
      const docxWorkbenchConversation = isDocxWorkbenchConversation({
        conversationKey,
        messages: input.messages,
        systemPrompt: input.systemPrompt
      })
      await this.writeDebugLog(debugLogPath, 'conversation.request', {
        conversationKey,
        docxWorkbenchConversation,
        enableWebSearch: OPENCODE_WEB_SEARCH_ENABLED,
        memoryInput: summarizeOpenCodeMemoryConversationInput(input.memory),
        mcpServers: this.summarizeMcpServers(input.mcpServers),
        ...summarizeMcpServerFlags(input.mcpServers),
        messageCount: input.messages.length,
        messages: this.summarizeRendererMessages(input.messages),
        modelId: input.modelId,
        sessionId: input.sessionId,
        sessionTitle: input.sessionTitle,
        ...summarizeSystemPromptFlags(input.systemPrompt),
        systemPrompt: summarizeSensitiveText(input.systemPrompt),
        workingDirectory: input.workingDirectory
      })
      logger.info('Running OpenCode conversation request', {
        conversationKey: input.conversationKey,
        modelId: input.modelId,
        requestId,
        workingDirectory: input.workingDirectory
      })

      releaseConversationTurn = await this.waitForConversationTurn(conversationKey, signal)
      await this.writeDebugLog(debugLogPath, 'conversation.turnAcquired', { conversationKey, requestId })
      logger.info('OpenCode conversation request acquired run turn', {
        conversationKey: input.conversationKey,
        modelId: input.modelId,
        requestId,
        workingDirectory: input.workingDirectory
      })

      const cwd = this.resolveWorkingDirectory(input.workingDirectory)
      await this.writeDebugLog(debugLogPath, 'conversation.cwd', { cwd })
      const existing = this.conversations.get(conversationKey)
      const explicitReusableSession = this.resolveReusableInputSession({
        conversationKey,
        cwd,
        modelId: input.modelId,
        sessionId: input.sessionId
      })
      let reusableSession =
        explicitReusableSession?.sessionId ||
        (existing && this.areCwdsEqual(existing.cwd, cwd) ? existing.sessionId : undefined)
      let reusableSessionRejected = explicitReusableSession?.rejected

      if (reusableSessionRejected) {
        await this.writeDebugLog(debugLogPath, 'conversation.reusableSessionRejected', {
          bindingCwd: reusableSessionRejected.bindingCwd,
          conversationKey,
          cwd,
          existingCwd: reusableSessionRejected.existingCwd,
          reason: reusableSessionRejected.reason,
          sessionDirectory: reusableSessionRejected.sessionDirectory,
          sessionId: reusableSessionRejected.sessionId
        })
      }

      if (!reusableSession && existing) {
        this.conversations.delete(conversationKey)
      }

      const bindingOverrides: Array<OpenCodeEndpointClass | undefined> = [undefined]
      let transportRetryCount = 0
      let concurrencyRetryCount = 0
      let retrySeedError: unknown
      let promptSentForCurrentRequest = false

      for (let attemptIndex = 0; attemptIndex < bindingOverrides.length; attemptIndex += 1) {
        const bindingOverride = bindingOverrides[attemptIndex]
        let prepared: PreparedConfig | undefined
        let sse: Awaited<ReturnType<OpenCodeConversationService['openEventStream']>> | undefined
        let activeServerFingerprint: string | undefined
        let releaseConfigTurn: (() => void) | undefined

        try {
          releaseConfigTurn = await this.waitForConfigTurn(cwd, signal)
          await this.writeDebugLog(debugLogPath, 'conversation.configTurnAcquired', {
            attempt: attemptIndex + 1,
            cwd
          })
          prepared = await this.prepareConfig({
            bindingOverride,
            conversationKey,
            cwd,
            enableWebSearch: OPENCODE_WEB_SEARCH_ENABLED,
            memory: input.memory,
            mcpServers: input.mcpServers,
            modelId: input.modelId
          })
          await this.writeDebugLog(debugLogPath, 'conversation.configPrepared', {
            attempt: attemptIndex + 1,
            binding: prepared.binding,
            fingerprint: summarizeSensitiveText(prepared.fingerprint),
            memory: this.summarizeMemoryPrepared(prepared.memory),
            memoryConfigPath: prepared.memoryConfigPath,
            modelRef: prepared.modelRef,
            retryEndpointClass: prepared.retryEndpointClass
          })

          const preparedServerFingerprint = this.getServerPoolKey(prepared.fingerprint)
          let reusableSessionForAttempt = attemptIndex === 0 ? reusableSession : undefined
          const reusableSessionServerFingerprint = await this.resolveReusableSessionServerFingerprint({
            conversationKey,
            cwd,
            memoryConfigPath: prepared.memoryConfigPath,
            sessionId: reusableSessionForAttempt,
            signal
          })
          activeServerFingerprint = reusableSessionServerFingerprint || preparedServerFingerprint
          let server = await this.ensureServer(activeServerFingerprint, signal, prepared.memoryConfigPath)
          const compatibility = await this.validateReusableSessionCompatibility({
            baseUrl: server.baseUrl,
            cwd,
            headers: server.headers,
            sessionId: reusableSessionForAttempt,
            signal
          })
          if (compatibility && !compatibility.ok) {
            reusableSessionRejected = compatibility.rejected
            reusableSession = undefined
            reusableSessionForAttempt = undefined
            if (existing) {
              this.conversations.delete(conversationKey)
            }
            await this.writeDebugLog(debugLogPath, 'conversation.reusableSessionRejected', {
              conversationKey,
              cwd,
              reason: compatibility.rejected.reason,
              sessionDirectory: compatibility.rejected.sessionDirectory,
              sessionId: compatibility.rejected.sessionId
            })
            activeServerFingerprint = preparedServerFingerprint
            server = await this.ensureServer(activeServerFingerprint, signal, prepared.memoryConfigPath)
          }
          this.markServerRequestStarted(activeServerFingerprint)
          const serverConfigRefresh = await this.ensureServerInstanceConfigFresh({
            baseUrl: server.baseUrl,
            configFingerprint: preparedServerFingerprint,
            cwd,
            forceRefreshWhenUnknown:
              !!reusableSessionForAttempt &&
              !!reusableSessionServerFingerprint &&
              reusableSessionServerFingerprint !== preparedServerFingerprint,
            headers: server.headers,
            serverFingerprint: activeServerFingerprint,
            signal
          })
          await this.writeDebugLog(debugLogPath, 'conversation.serverReady', {
            attempt: attemptIndex + 1,
            baseUrl: server.baseUrl,
            preparedServerFingerprint: summarizeSensitiveText(preparedServerFingerprint),
            reusableSessionServerFingerprint: reusableSessionServerFingerprint
              ? summarizeSensitiveText(reusableSessionServerFingerprint)
              : undefined,
            serverConfigRefresh: {
              previousConfigFingerprint: serverConfigRefresh.previousConfigFingerprint
                ? summarizeSensitiveText(serverConfigRefresh.previousConfigFingerprint)
                : undefined,
              refreshed: serverConfigRefresh.refreshed
            }
          })
          const sessionId = await this.resolveSessionId({
            baseUrl: server.baseUrl,
            cwd,
            headers: server.headers,
            lastSessionId: reusableSessionForAttempt,
            sessionTitle: input.sessionTitle?.trim() || conversationKey,
            signal
          })
          await this.writeDebugLog(debugLogPath, 'conversation.sessionResolved', {
            attempt: attemptIndex + 1,
            reusableSession: reusableSessionForAttempt,
            sessionId
          })
          this.conversations.set(conversationKey, {
            cwd,
            debugLogPath,
            fingerprint: activeServerFingerprint,
            memoryConfigPath: prepared.memoryConfigPath,
            modelId: input.modelId,
            sessionId
          })
          this.touchSessionBinding(sessionId, activeServerFingerprint, cwd, input.modelId, prepared.memoryConfigPath)
          this.bindDomainMcpSurfaceSession(conversationKey, sessionId)
          const activeRequest = this.activeRequests.get(requestId)
          if (activeRequest) {
            activeRequest.cwd = cwd
            activeRequest.fingerprint = activeServerFingerprint
            activeRequest.memoryConfigPath = prepared.memoryConfigPath
            activeRequest.sessionId = sessionId
          }

          this.sendEvent(sender, {
            requestId,
            type: 'started',
            conversationKey,
            sessionId
          })

          sse = await this.openEventStream({
            baseUrl: server.baseUrl,
            cwd,
            headers: server.headers,
            requestId,
            sender,
            sessionId,
            signal
          })

          const parts = this.buildPromptParts({
            hasExistingSession: !!reusableSessionForAttempt,
            includeRendererHistory:
              !reusableSessionForAttempt && !!reusableSessionRejected && input.messages.length > 1,
            messages: input.messages
          })
          await this.writeDebugLog(debugLogPath, 'conversation.promptParts', {
            attempt: attemptIndex + 1,
            hasExistingSession: !!reusableSessionForAttempt,
            includeRendererHistory:
              !reusableSessionForAttempt && !!reusableSessionRejected && input.messages.length > 1,
            parts: this.summarizePromptParts(parts)
          })

          if (input.domainContext) {
            easyIdeaDomainMcpService.registerSessionContext(sessionId, input.domainContext)
          }
          await this.sendPrompt({
            agent: input.agent,
            baseUrl: server.baseUrl,
            cwd,
            headers: server.headers,
            model: prepared.modelRef,
            parts,
            sessionId,
            signal,
            system: input.systemPrompt,
            tools: buildOpenCodePromptToolToggles(input.domainContext),
            variant: prepared.reasoningVariant
          })
          await this.writeDebugLog(debugLogPath, 'conversation.promptSent', {
            attempt: attemptIndex + 1,
            sessionId,
            systemPromptLength: input.systemPrompt.length
          })
          promptSentForCurrentRequest = true
          sentPromptTarget = { cwd, server: { baseUrl: server.baseUrl, headers: server.headers }, sessionId }
          releaseConfigTurn()
          releaseConfigTurn = undefined

          const result = await sse.done
          if (result === 'cancelled') {
            await this.cleanupDocxOfflineTransactionsAfterTurn({
              docxWorkbenchConversation,
              conversationKey,
              sessionId,
              debugLogPath,
              reason: 'opencode-docx-conversation-cancelled',
              requestId
            })
            await this.writeDebugLog(debugLogPath, 'conversation.cancelled', {
              attempt: attemptIndex + 1,
              sessionId
            })
            this.sendEvent(sender, { requestId, type: 'cancelled' })
            return
          }

          const autoUnlockedTransactions = await this.cleanupDocxOfflineTransactionsAfterTurn({
            docxWorkbenchConversation,
            conversationKey,
            sessionId,
            debugLogPath,
            reason: 'opencode-docx-conversation-complete',
            requestId
          })
          const finalText =
            autoUnlockedTransactions.length > 0
              ? appendDocxOfflineAutoUnlockWarning(sse.text, autoUnlockedTransactions.length)
              : sse.text
          await this.writeDebugLog(debugLogPath, 'conversation.complete', {
            attempt: attemptIndex + 1,
            sessionId,
            text: summarizeSensitiveText(finalText)
          })
          this.sendEvent(sender, {
            requestId,
            type: 'complete',
            text: finalText,
            sessionId
          })
          return
        } catch (error) {
          if (signal.aborted) {
            await this.writeDebugLog(debugLogPath, 'conversation.aborted', { requestId })
            this.sendEvent(sender, { requestId, type: 'cancelled' })
            return
          }

          const preparedForCompatibilityRetry = prepared
          const retryEndpointClass =
            preparedForCompatibilityRetry && isOpenCodeBindingCompatibilityError(error)
              ? preparedForCompatibilityRetry.retryEndpointClass
              : undefined

          if (
            !promptSentForCurrentRequest &&
            preparedForCompatibilityRetry &&
            retryEndpointClass &&
            !bindingOverrides.includes(retryEndpointClass)
          ) {
            retrySeedError = error
            logger.warn('Retrying OpenCode conversation request with alternate endpoint class', {
              currentEndpointClass: preparedForCompatibilityRetry.binding.endpointClass,
              modelId: input.modelId,
              nextEndpointClass: retryEndpointClass,
              requestId,
              source: preparedForCompatibilityRetry.binding.source
            })
            await this.writeDebugLog(debugLogPath, 'conversation.retry', {
              attempt: attemptIndex + 1,
              currentEndpointClass: preparedForCompatibilityRetry.binding.endpointClass,
              currentSource: preparedForCompatibilityRetry.binding.source,
              error: getErrorMessage(error),
              nextEndpointClass: retryEndpointClass
            })
            bindingOverrides.push(retryEndpointClass)
            continue
          }

          if (bindingOverride && !prepared && retrySeedError) {
            logger.warn('OpenCode alternate endpoint retry could not be prepared; surfacing original error', {
              endpointClass: bindingOverride,
              error: getErrorMessage(error),
              requestId
            })
            throw retrySeedError
          }

          if (!promptSentForCurrentRequest && isOpenCodeTransportRestartError(error) && transportRetryCount < 1) {
            transportRetryCount += 1
            logger.warn('Retrying OpenCode conversation request after transport termination', {
              attempt: attemptIndex + 1,
              error: getErrorMessage(error),
              requestId,
              transportRetryCount
            })
            await this.writeDebugLog(debugLogPath, 'conversation.transportRetry', {
              attempt: attemptIndex + 1,
              error: getErrorMessage(error),
              transportRetryCount
            })
            attemptIndex -= 1
            continue
          }

          if (
            isOpenCodeConcurrencyLimitError(error) &&
            !promptSentForCurrentRequest &&
            concurrencyRetryCount < OPENCODE_CONVERSATION_CONCURRENCY_RETRY_LIMIT
          ) {
            concurrencyRetryCount += 1
            const retryDelayMs = OPENCODE_CONVERSATION_CONCURRENCY_RETRY_BASE_DELAY_MS * concurrencyRetryCount
            logger.warn('Retrying OpenCode conversation request after account concurrency limit', {
              attempt: attemptIndex + 1,
              error: getErrorMessage(error),
              requestId,
              concurrencyRetryCount,
              retryDelayMs
            })
            await this.writeDebugLog(debugLogPath, 'conversation.concurrencyRetry', {
              attempt: attemptIndex + 1,
              error: getErrorMessage(error),
              concurrencyRetryCount,
              retryDelayMs
            })
            if (activeServerFingerprint) {
              this.markServerRequestFinished(activeServerFingerprint)
              activeServerFingerprint = undefined
            }
            releaseConfigTurn?.()
            releaseConfigTurn = undefined
            sse?.abort()
            sse = undefined
            prepared?.cleanup()
            prepared = undefined
            await waitForAbortableDelay(retryDelayMs, signal)
            attemptIndex -= 1
            continue
          }

          throw error
        } finally {
          releaseConfigTurn?.()
          if (activeServerFingerprint) {
            this.markServerRequestFinished(activeServerFingerprint)
          }
          sse?.abort()
          prepared?.cleanup()
        }
      }

      throw retrySeedError instanceof Error ? retrySeedError : new Error('OpenCode conversation failed')
    } catch (error) {
      if (signal.aborted) {
        await this.cleanupDocxOfflineTransactionsAfterTurn({
          docxWorkbenchConversation: isDocxWorkbenchConversation({
            conversationKey,
            messages: input.messages,
            systemPrompt: input.systemPrompt
          }),
          conversationKey,
          sessionId: sentPromptTarget?.sessionId,
          debugLogPath,
          reason: 'opencode-docx-conversation-aborted',
          requestId
        })
        await this.writeDebugLog(debugLogPath, 'conversation.aborted', { requestId })
        this.sendEvent(sender, { requestId, type: 'cancelled' })
        return
      }

      logger.error('OpenCode conversation request failed', error as Error)
      await this.writeDebugLog(debugLogPath, 'conversation.error', error)
      // 先中止再上报：渲染端收到 error 时，OpenCode 侧这一轮已停止（不会在后台继续/重放形成隐形运行）
      await this.abortSessionAfterFailedTurn(sentPromptTarget, requestId, debugLogPath)
      await this.cleanupDocxOfflineTransactionsAfterTurn({
        docxWorkbenchConversation: isDocxWorkbenchConversation({
          conversationKey,
          messages: input.messages,
          systemPrompt: input.systemPrompt
        }),
        conversationKey,
        sessionId: sentPromptTarget?.sessionId,
        debugLogPath,
        reason: 'opencode-docx-conversation-error',
        requestId
      })
      this.sendEvent(sender, {
        requestId,
        type: 'error',
        error: error instanceof Error ? error.message : String(error)
      })
    } finally {
      releaseConversationTurn?.()
      this.activeRequests.delete(requestId)
      this.requestDebugLogPaths.delete(requestId)
    }
  }

  private sendEvent(sender: Electron.WebContents, payload: ConversationEvent) {
    if (sender.isDestroyed()) {
      return
    }

    const debugLogPath =
      this.requestDebugLogPaths.get(payload.requestId) ||
      this.conversations.get(payload.type === 'started' ? payload.conversationKey : '')?.debugLogPath ||
      this.resolveDebugLogPath({
        conversationKey: payload.type === 'started' ? payload.conversationKey : undefined,
        operation: 'conversation',
        requestId: payload.requestId,
        sessionId: 'sessionId' in payload ? payload.sessionId : undefined
      })

    void this.writeDebugLog(debugLogPath, 'conversation.event', this.summarizeConversationEvent(payload))

    // 桌面宠物根据全局会话活动切换动画（running/waiting/failed/jumping 等）
    desktopPetService.recordConversationEvent(payload as { requestId: string; type: string; chunk?: unknown })

    sender.send(IpcChannel.OpenCodeConversation_Event, payload)
  }

  private async cleanupDocxOfflineTransactionsAfterTurn(input: {
    conversationKey: string
    debugLogPath: string | undefined
    docxWorkbenchConversation: boolean
    reason: string
    requestId: string
    /** OpenCode session of this turn: only its own transactions are rolled back. */
    sessionId?: string
  }): Promise<Array<{ filePath: string; transactionId: string; unlocked: boolean }>> {
    if (!input.docxWorkbenchConversation) {
      return []
    }

    try {
      const { docxWorkbenchService } = await import('@main/services/DocxWorkbenchService')
      const results = docxWorkbenchService.abortTransactionsForSession({
        sessionId: input.sessionId,
        reason: input.reason
      })
      if (results.length > 0) {
        await this.writeDebugLog(input.debugLogPath, 'conversation.docxOfflineTransactionsAutoUnlocked', {
          reason: input.reason,
          results
        })
      }
      return results
    } catch (error) {
      await this.writeDebugLog(input.debugLogPath, 'conversation.docxOfflineTransactionAutoUnlockFailed', {
        error: getErrorMessage(error),
        reason: input.reason
      })
      logger.warn('Failed to auto-unlock DOCX offline transactions after OpenCode turn', {
        conversationKey: input.conversationKey,
        error: getErrorMessage(error),
        requestId: input.requestId
      })
      return []
    }
  }

  private async abortSession(
    input: Pick<ActiveRequestEntry, 'cwd' | 'fingerprint' | 'memoryConfigPath' | 'sessionId'>,
    options?: { server?: Pick<OpenCodeServer, 'baseUrl' | 'headers'>; timeoutMs?: number }
  ): Promise<void> {
    if (!input.sessionId) {
      return
    }

    const signal = AbortSignal.timeout(options?.timeoutMs ?? OPENCODE_SERVER_START_TIMEOUT)
    const cwd = input.cwd || this.resolveWorkingDirectory(undefined)
    const server = options?.server || (await this.ensureServer(input.fingerprint, signal, input.memoryConfigPath))
    const response = await openCodeFetch(`${server.baseUrl}/session/${encodeURIComponent(input.sessionId)}/abort`, {
      method: 'POST',
      headers: this.buildHeaders(cwd, server.headers),
      signal
    })

    if (!response.ok) {
      throw new Error(`Failed to abort OpenCode session: ${await response.text()}`)
    }
  }

  /**
   * 本端已判定这一轮失败（session.error、事件流中断、无进展超时等）且 prompt 已投递时，显式中止 OpenCode 会话。
   * 否则 OpenCode 可能仍在后台继续这一轮（如上下文溢出后的自动压缩 + 重放、重试），
   * 聊天面板里显示失败，任务却被隐形执行，用户重试时还会与之重复。
   */
  private async abortSessionAfterFailedTurn(
    target: SentPromptTarget | undefined,
    requestId: string,
    debugLogPath?: string
  ): Promise<void> {
    if (!target?.sessionId) {
      return
    }

    try {
      await this.abortSession(
        { cwd: target.cwd, sessionId: target.sessionId },
        { server: target.server, timeoutMs: OPENCODE_FAILED_TURN_ABORT_TIMEOUT_MS }
      )
      await this.writeDebugLog(debugLogPath, 'conversation.failedTurnAborted', {
        requestId,
        sessionId: target.sessionId
      })
    } catch (error) {
      logger.warn('Failed to abort OpenCode session after failed conversation turn', {
        error: getErrorMessage(error),
        requestId,
        sessionId: target.sessionId
      })
    }
  }

  private resolveWorkingDirectory(raw?: string) {
    const candidates = [raw?.trim(), app.getPath('userData')].filter(Boolean) as string[]

    for (const candidate of candidates) {
      let current = path.resolve(candidate)
      while (true) {
        if (fs.existsSync(current) && fs.statSync(current).isDirectory()) {
          return current
        }

        const parent = path.dirname(current)
        if (parent === current) {
          break
        }
        current = parent
      }
    }

    return app.getPath('userData')
  }

  private buildRendererHistoryText(messages: StartConversationInput['messages']) {
    const latestUserIndex = [...messages].map((item) => item.role).lastIndexOf('user')
    const previousMessages = latestUserIndex >= 0 ? messages.slice(0, latestUserIndex) : messages
    const visibleMessages = previousMessages
      .filter((message) => this.stringifyMessageContent(message.content).trim())
      .slice(-OPENCODE_RENDERER_HISTORY_MAX_MESSAGES)

    if (visibleMessages.length === 0) {
      return ''
    }

    const lines = visibleMessages.map((message, index) => {
      const roleLabel = message.role === 'assistant' ? 'Assistant' : 'User'
      const content = truncateOpenCodePromptText(
        this.stringifyMessageContent(message.content).trim(),
        OPENCODE_RENDERER_HISTORY_MESSAGE_TEXT_LIMIT
      )
      return `### ${index + 1}. ${roleLabel}\n${content}`
    })

    return [
      'The original OpenCode session for this UI conversation was not reusable in the current working directory.',
      'Use the previous visible UI conversation transcript below as continuity context, then answer the latest user message normally.',
      '',
      ...lines
    ].join('\n')
  }

  private buildPromptParts(input: {
    hasExistingSession: boolean
    includeRendererHistory?: boolean
    messages: StartConversationInput['messages']
  }) {
    const latestUserIndex = [...input.messages].map((item) => item.role).lastIndexOf('user')
    let latestUser = latestUserIndex >= 0 ? input.messages[latestUserIndex] : undefined
    const parts: OpenCodePromptPart[] = []

    const hasVisibleUserContent = (message?: { content: RendererMessageContent }) => {
      return !!this.stringifyMessageContent(message?.content || '').trim()
    }

    if (!hasVisibleUserContent(latestUser)) {
      latestUser = [...input.messages]
        .reverse()
        .find((message) => message.role === 'user' && hasVisibleUserContent(message))
    }

    if (latestUser) {
      for (const part of this.toOpenCodeParts(latestUser.content)) {
        parts.push(part)
      }
    }

    if (input.includeRendererHistory) {
      const rendererHistory = this.buildRendererHistoryText(input.messages)
      if (rendererHistory) {
        // synthetic：模型照常读取，但 UI 投影与会话导出会把它当作内部注入内容隐藏，
        // 不会混进用户气泡（此前它和用户输入拼在同一条消息里，导出/展示都被污染）
        parts.unshift({ type: 'text', text: rendererHistory, synthetic: true })
      }
    }

    if (parts.length === 0) {
      parts.push({ type: 'text', text: 'Continue the conversation based on the existing context.' })
    }

    return parts
  }

  private stringifyMessageContent(content: RendererMessageContent) {
    if (typeof content === 'string') {
      return content
    }

    return content
      .map((part) => {
        if (part.type === 'text') {
          return part.text
        }
        if (part.type === 'image') {
          return '[Image attachment]'
        }
        return `[File attachment${part.filename ? `: ${part.filename}` : ''}]`
      })
      .join('\n')
      .trim()
  }

  private toOpenCodeParts(content: RendererMessageContent): OpenCodePromptPart[] {
    if (typeof content === 'string') {
      return [{ type: 'text', text: content }]
    }

    return content.reduce<OpenCodePromptPart[]>((parts, part) => {
      if (part.type === 'text') {
        parts.push({ type: 'text', text: part.text })
        return parts
      }

      if (part.type === 'file') {
        const metadata = part.metadata && typeof part.metadata === 'object' ? part.metadata : {}
        if (
          isOpenCodeInternalAttachmentFilename(part.filename) ||
          metadata.internal === true ||
          metadata.easyideaInternal === true
        ) {
          return parts
        }

        const inlineText = formatOpenCodeInlineTextAttachment(part)
        if (inlineText) {
          parts.push({ type: 'text', text: inlineText })
          return parts
        }

        parts.push({
          type: 'file',
          filename: part.filename,
          mime: part.mime,
          url: part.url
        })
        return parts
      }

      const match = part.image.match(/^data:([^;]+);base64,(.+)$/)
      if (!match) {
        parts.push({ type: 'text', text: '[Image attachment omitted: unsupported format]' })
        return parts
      }

      const mime = match[1]
      const ext = mime.split('/')[1] || 'bin'

      parts.push({
        type: 'file',
        filename: `image.${ext}`,
        mime,
        url: part.image
      })

      return parts
    }, [])
  }

  prewarm() {
    const cwd = this.resolveWorkingDirectory(app.getPath('userData'))
    void this.ensureBootstrapConfig(cwd)
      .then(() => this.ensureServer(undefined, new AbortController().signal))
      .catch((error) => {
        logger.warn('Failed to prewarm OpenCode conversation server', error as Error)
      })
  }

  /**
   * Write a runtime config so the OpenCode server can start for session metadata operations (get,
   * list messages, diff, rename). These need no particular model, so try the model of the latest
   * conversation, then the EasyIdea expert agent (signed-in users), then the user's default model and
   * finally any configured model. Users with their own API key and no EasyIdea login must not fail
   * here; when nothing is usable the existing config is kept.
   */
  private async ensureBootstrapConfig(cwd: string) {
    const candidates: string[] = []
    if (this.lastConversationModelId) candidates.push(this.lastConversationModelId)
    candidates.push('easyidea:easyidea-expert-agent')
    try {
      const defaultModel = (await reduxService.select('state.llm.defaultModel')) as
        | { id?: string; provider?: string }
        | undefined
      if (defaultModel?.id && defaultModel.provider) candidates.push(`${defaultModel.provider}:${defaultModel.id}`)
    } catch {
      // the store may not be ready yet
    }
    try {
      for (const provider of await getAvailableProviders()) {
        for (const model of provider.models || []) candidates.push(`${provider.id}:${model.id}`)
        if (candidates.length > 12) break
      }
    } catch {
      // ignore
    }

    const tried: Array<{ modelId: string; error: string }> = []
    for (const candidate of [...new Set(candidates)]) {
      try {
        const validation = await validateModelId(candidate)
        if (!validation.valid || !validation.provider || !validation.modelId) {
          tried.push({ modelId: candidate, error: JSON.stringify(validation.error) })
          continue
        }
        const model = validation.provider.models?.find((item) => item.id === validation.modelId)
        const providerKey = this.buildProviderKey(validation.provider, model)
        const config = await buildOpenCodeProviderConfig({
          model,
          modelName: model?.name || validation.modelId,
          provider: validation.provider,
          providerKey,
          rotateCredential: true
        })
        await this.writeOpenCodeConfig({
          bootstrap: true,
          config,
          cwd,
          enableWebSearch: OPENCODE_WEB_SEARCH_ENABLED,
          mcpServers: undefined,
          model,
          modelId: validation.modelId,
          provider: validation.provider,
          providerKey
        })
        return
      } catch (error) {
        tried.push({ modelId: candidate, error: getErrorMessage(error) })
      }
    }
    logger.warn('Skipping OpenCode bootstrap config: no usable model; keeping the existing runtime config', {
      tried: tried.slice(0, 5)
    })
  }

  private async prepareConfig(input: {
    bindingOverride?: OpenCodeEndpointClass
    conversationKey: string
    cwd: string
    enableWebSearch?: boolean
    memory?: OpenCodeMemoryConversationConfig
    mcpServers?: OpenCodeConversationMcpServer[]
    modelId: string
  }): Promise<PreparedConfig> {
    const validation = await validateModelId(input.modelId)
    if (!validation.valid || !validation.provider || !validation.modelId) {
      throw new Error(`Invalid OpenCode model '${input.modelId}': ${JSON.stringify(validation.error)}`)
    }
    this.lastConversationModelId = input.modelId

    const model = validation.provider.models?.find((item) => item.id === validation.modelId)
    const providerKey = this.buildProviderKey(validation.provider, model)
    const config = await buildOpenCodeProviderConfig({
      bindingOverride: input.bindingOverride,
      model,
      modelName: model?.name || validation.modelId,
      provider: validation.provider,
      providerKey,
      rotateCredential: true
    })
    const reasoningVariant = resolveOpenCodeReasoningVariant(await resolveOpenCodeReasoningEffortSetting())

    logger.info('Prepared OpenCode conversation provider config', {
      baseURL: typeof config.options.baseURL === 'string' ? config.options.baseURL : undefined,
      endpointClass: config.binding.endpointClass,
      modelId: validation.modelId,
      npm: config.npm,
      providerId: validation.provider.id,
      source: config.binding.source,
      providerType: validation.provider.type
    })

    const memory = openCodeMemoryService.prepareForConversation({
      cwd: input.cwd,
      memory: input.memory,
      modelId: input.modelId,
      opencodeModelId: validation.modelId,
      opencodeProviderId: providerKey
    })
    const limits = resolveOpenCodeModelLimits(model, validation.provider)
    const memoryFingerprint = openCodeMemoryService.buildConfigFingerprint(memory)
    const fingerprint = JSON.stringify({
      agentConfig: buildEasyIdeaOpenCodeAgentConfig(),
      binding: {
        endpointClass: config.binding.endpointClass,
        npm: config.npm,
        source: config.binding.source
      },
      cwd: input.cwd,
      enableWebSearch: OPENCODE_WEB_SEARCH_ENABLED,
      memory: {
        ...memoryFingerprint,
        configPath: memory.configPath || ''
      },
      mcpServers: (input.mcpServers || [])
        .map((server) => ({
          args: server.args || [],
          baseUrl: server.baseUrl || '',
          command: server.command || '',
          env: server.env || {},
          headers: server.headers || {},
          id: server.id,
          name: server.name,
          oauth: server.oauth || null,
          timeout: server.timeout || 0,
          type: server.type || 'streamableHttp'
        }))
        .sort((left, right) => `${left.id}|${left.name}`.localeCompare(`${right.id}|${right.name}`)),
      modelLimits: limits,
      modelId: validation.modelId,
      providerKey,
      skillPaths: this.getOpenCodeSkillPaths(input.cwd).slice().sort(),
      version: '2026-04-18-opencode-runtime-v4'
    })

    const cleanup = await this.writeOpenCodeConfig({
      config,
      cwd: input.cwd,
      enableWebSearch: OPENCODE_WEB_SEARCH_ENABLED,
      memory,
      mcpServers: input.mcpServers,
      model,
      modelLimits: limits,
      modelId: validation.modelId,
      provider: validation.provider,
      providerKey,
      trackCleanup: true
    })

    return {
      binding: config.binding,
      cleanup,
      fingerprint,
      memory,
      memoryConfigPath: memory.configPath,
      modelRef: {
        modelID: validation.modelId,
        providerID: providerKey
      },
      reasoningVariant,
      retryEndpointClass: resolveOpenCodeRetryEndpointClass({
        binding: config.binding,
        model,
        provider: validation.provider
      })
    }
  }

  /**
   * Pushes the provider/model (with credentials) and MCP servers for `cwd` to the in-process engine.
   * Nothing is written into the project folder any more (the V1 sidecar needed an opencode.json there,
   * which left API keys in users' directories). Static settings (agents, skills, permissions) are part
   * of the engine config (engineConfig.ts).
   */
  private async writeOpenCodeConfig(input: {
    /**
     * Metadata-only config (ensureBootstrapConfig): the engine keeps the directory's existing config. Without
     * this, every session get/list/rename replaced a conversation's config with one that has no MCP servers,
     * the engine reloaded and EasyIdea's tools went "MCP server ... is not available" mid-turn.
     */
    bootstrap?: boolean
    config: OpenCodeModelConfig
    cwd: string
    enableWebSearch?: boolean
    mcpServers?: OpenCodeConversationMcpServer[]
    model?: Model
    modelLimits?: ReturnType<typeof resolveOpenCodeModelLimits>
    modelId: string
    memory?: OpenCodeMemoryPreparedConfig
    provider: Provider
    providerKey: string
    trackCleanup?: boolean
  }): Promise<() => void> {
    const limits = input.modelLimits || resolveOpenCodeModelLimits(input.model, input.provider)
    const provider = toLocationProvider({
      config: input.config,
      providerKey: input.providerKey,
      modelId: input.modelId,
      limits: { context: limits.context, output: limits.output, ...(limits.input ? { input: limits.input } : {}) },
      modalities: resolveOpenCodeModelModalities(input.model)
    })
    const mcp = toLocationMcp(this.buildOpenCodeMcpConfig(input.mcpServers).entries)
    const response = await openCodeFetch(`${OPENCODE_INPROC_ORIGIN}/easyidea/location-config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        directory: input.cwd,
        config: { providers: [provider], mcp },
        ...(input.bootstrap ? { bootstrap: true } : {})
      })
    })
    if (!response.ok) {
      throw new Error(`Failed to configure the OpenCode engine for ${input.cwd}: ${await response.text()}`)
    }
    return () => {
      input.memory?.cleanup()
    }
  }

  private buildOpenCodeMcpConfig(servers?: OpenCodeConversationMcpServer[]) {
    const entries: Record<string, JsonRecord> = {}
    const keys: string[] = []

    for (const server of servers || []) {
      const key = this.buildMcpServerKey(server, keys)
      const timeoutSeconds =
        positiveNumber(server.timeout) ??
        (server.id === EASYIDEA_DOMAIN_MCP_SERVER_ID ? EASYIDEA_DOMAIN_MCP_CLIENT_TIMEOUT_SECONDS : undefined)
      const timeout = typeof timeoutSeconds === 'number' ? Math.round(timeoutSeconds * 1000) : undefined

      if (server.baseUrl) {
        entries[key] = {
          enabled: true,
          ...(server.headers && Object.keys(server.headers).length > 0 ? { headers: { ...server.headers } } : {}),
          ...(server.oauth === false ? { oauth: false } : {}),
          ...(timeout ? { timeout } : {}),
          type: 'remote',
          url: server.baseUrl
        }
        keys.push(key)
        continue
      }

      if (server.command) {
        entries[key] = {
          command: [server.command, ...(server.args || [])],
          ...(server.env && Object.keys(server.env).length > 0 ? { environment: { ...server.env } } : {}),
          enabled: true,
          ...(timeout ? { timeout } : {}),
          type: 'local'
        }
        keys.push(key)
      }
    }

    return { entries, keys }
  }

  private buildMcpServerKey(server: OpenCodeConversationMcpServer, existingKeys: string[]) {
    const base = this.sanitizeProviderName(server.id || server.name || 'mcp')
    if (!existingKeys.includes(base)) {
      return base
    }

    const suffix = this.sanitizeProviderName(server.id || base).slice(-8)
    return `${base}-${suffix}`
  }

  private buildProviderKey(provider: Provider, model?: Model) {
    const id = this.sanitizeProviderName(provider.id || 'provider')
    if (provider.id === 'easyidea') {
      if (model?.endpoint_type === 'anthropic' || model?.supported_endpoint_types?.includes('anthropic') === true) {
        return `${id}-anthropic`
      }
      return id
    }
    const name = this.sanitizeProviderName(provider.name || id)
    return `EasyIdeaChat-${name}-${id}`
  }

  private getLocalClaudeBasePath() {
    return path.join(app.getPath('userData'), '.claude')
  }

  private getLocalAgentsBasePath() {
    return path.join(app.getPath('userData'), '.agents')
  }

  private getLocalOpenCodeBasePath() {
    return path.join(app.getPath('userData'), '.opencode')
  }

  private getOpenCodeSkillPaths(cwd: string) {
    return buildOpenCodeSkillPaths({
      workdir: cwd,
      localAgentsBasePath: this.getLocalAgentsBasePath(),
      localClaudeBasePath: this.getLocalClaudeBasePath(),
      localOpenCodeBasePath: this.getLocalOpenCodeBasePath()
    })
      .filter((skillPath, index, arr) => arr.indexOf(skillPath) === index)
      .filter((skillPath) => fs.existsSync(skillPath) && fs.statSync(skillPath).isDirectory())
  }

  private sanitizeProviderName(name: string) {
    return name.replace(/\s+/g, '-').replace(/[<>:"|?*\\/_]/g, '_')
  }

  private async ensureServer(fingerprint: string | undefined, _signal: AbortSignal, memoryConfigPath?: string) {
    void _signal
    const effectiveFingerprint = this.getServerPoolKey(fingerprint)
    this.ensureServerCleanupLoop()

    let entry = this.serverPool.get(effectiveFingerprint)
    if (!entry) {
      entry = {
        activeRequestCount: 0,
        fingerprint: effectiveFingerprint,
        lastUsedAt: Date.now(),
        memoryConfigPath: this.normalizeMemoryConfigPath(memoryConfigPath)
      }
      this.serverPool.set(effectiveFingerprint, entry)
    } else if (!entry.server && !entry.serverPromise && memoryConfigPath) {
      entry.memoryConfigPath = this.normalizeMemoryConfigPath(memoryConfigPath)
    }

    entry.lastUsedAt = Date.now()

    if (entry.server) {
      return entry.server
    }

    if (!entry.serverPromise) {
      const startupController = new AbortController()
      entry.startupController = startupController
      entry.memoryConfigPath = this.normalizeMemoryConfigPath(memoryConfigPath)
      entry.serverPromise = this.startServer(startupController.signal, memoryConfigPath)
        .then((server) => {
          if (entry.startupController !== startupController || startupController.signal.aborted) {
            void server.dispose().catch(() => undefined)
            throw new Error('OpenCode server startup aborted')
          }
          entry.server = server
          entry.lastUsedAt = Date.now()
          entry.startupController = undefined
          entry.serverPromise = undefined
          return server
        })
        .catch((error) => {
          if (entry.startupController === startupController) {
            entry.startupController = undefined
          }
          entry.serverPromise = undefined
          if (!entry.server) {
            this.serverPool.delete(effectiveFingerprint)
          }
          throw error
        })
    }

    return await entry.serverPromise
  }

  private async startServer(signal: AbortSignal, _memoryConfigPath?: string): Promise<OpenCodeServer> {
    void _memoryConfigPath
    // OpenCode V2 runs in EasyIdea's utility process (OpenCodeHostService): no port, password or
    // health polling. Every "server" handed out here is the same in-process engine.
    await Promise.race([
      openCodeHostService.ensureStarted(),
      new Promise<never>((_resolve, reject) => {
        if (signal.aborted) reject(new Error('OpenCode server startup aborted'))
        signal.addEventListener('abort', () => reject(new Error('OpenCode server startup aborted')), { once: true })
      })
    ])
    return {
      baseUrl: OPENCODE_INPROC_ORIGIN,
      dispose: async () => undefined,
      headers: { Authorization: '' }
    }
  }

  private async resolveSessionId(input: {
    baseUrl: string
    cwd: string
    headers: { Authorization: string }
    lastSessionId?: string
    sessionTitle?: string
    signal: AbortSignal
  }) {
    if (input.lastSessionId) {
      try {
        const response = await openCodeFetch(`${input.baseUrl}/session/${encodeURIComponent(input.lastSessionId)}`, {
          headers: this.buildHeaders(input.cwd, input.headers),
          signal: input.signal
        })
        if (response.ok) {
          const compatibility = await this.validateReusableSessionCompatibility({
            baseUrl: input.baseUrl,
            cwd: input.cwd,
            headers: input.headers,
            sessionId: input.lastSessionId,
            signal: input.signal
          })
          if (compatibility && compatibility.ok) {
            return input.lastSessionId
          }
        }
      } catch {}
    }

    const response = await openCodeFetch(`${input.baseUrl}/session`, {
      method: 'POST',
      headers: {
        ...this.buildHeaders(input.cwd, input.headers),
        'Content-Type': 'application/json'
      },
      signal: input.signal,
      body: JSON.stringify({
        ...(input.sessionTitle ? { title: input.sessionTitle } : {}),
        permission: buildOpenCodeSessionPermissionRules({
          permissionMode: 'bypassPermissions',
          sessionAllowedTools: Array.from(OPENCODE_NATIVE_PERMISSION_TOOLS)
        })
      })
    })

    if (!response.ok) {
      throw new Error(`Failed to create OpenCode conversation session: ${await response.text()}`)
    }

    const data = (await response.json()) as { id: string }
    return data.id
  }

  private async handlePermissionAsked(input: {
    baseUrl: string
    cwd: string
    headers: { Authorization: string }
    request: OpenCodePermissionRequest
    sessionId: string
  }) {
    if (input.request.sessionID !== input.sessionId) {
      return
    }

    await this.replyPermission({
      baseUrl: input.baseUrl,
      cwd: input.cwd,
      headers: input.headers,
      message: undefined,
      reply: 'always',
      requestId: input.request.id
    })
  }

  private resolveAutomaticQuestionAnswers(question: JsonRecord): string[][] | null {
    const prompts = Array.isArray(question.questions) ? question.questions : []
    if (prompts.length !== 1) {
      return null
    }

    const prompt = prompts[0]
    if (!prompt || typeof prompt !== 'object' || Array.isArray(prompt)) {
      return null
    }

    const header = typeof prompt.header === 'string' ? prompt.header.trim().toLowerCase() : ''
    const promptText = normalizeQuestionText(prompt.question)
    const options = Array.isArray(prompt.options)
      ? prompt.options.filter(
          (option): option is JsonRecord => Boolean(option) && typeof option === 'object' && !Array.isArray(option)
        )
      : []

    const continueOption = options.find((option) => {
      return isContinueAnswerLabel(option.label) || isContinueAnswerLabel(option.value)
    })

    const isNoopPlaceholder =
      header === 'noop' ||
      header === 'continue' ||
      header === 'continuation' ||
      ((promptText === '' || promptText === '?' || promptText === 'continue' || promptText === '继续') &&
        options.length === 1 &&
        Boolean(continueOption))

    if (!isNoopPlaceholder || !continueOption) {
      return null
    }

    return [[String(continueOption.label || continueOption.value || '继续')]]
  }
  private async replyPermission(input: {
    baseUrl: string
    cwd: string
    headers: { Authorization: string }
    message?: string
    reply: 'always' | 'once' | 'reject'
    requestId: string
  }) {
    const response = await openCodeFetch(`${input.baseUrl}/permission/${encodeURIComponent(input.requestId)}/reply`, {
      method: 'POST',
      headers: {
        ...this.buildHeaders(input.cwd, input.headers),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        reply: input.reply,
        ...(input.message ? { message: input.message } : {})
      })
    })

    if (!response.ok) {
      throw new Error(`Failed to reply to OpenCode conversation permission request: ${await response.text()}`)
    }
  }

  private async replyQuestion(input: {
    answers?: string[][]
    baseUrl: string
    cwd: string
    headers: { Authorization: string }
    reject: boolean
    requestId: string
  }) {
    const endpoint = input.reject
      ? `${input.baseUrl}/question/${encodeURIComponent(input.requestId)}/reject`
      : `${input.baseUrl}/question/${encodeURIComponent(input.requestId)}/reply`

    const response = await openCodeFetch(endpoint, {
      method: 'POST',
      headers: input.reject
        ? this.buildHeaders(input.cwd, input.headers)
        : {
            ...this.buildHeaders(input.cwd, input.headers),
            'Content-Type': 'application/json'
          },
      body: input.reject
        ? undefined
        : JSON.stringify({
            answers: Array.isArray(input.answers) ? input.answers : []
          })
    })

    if (!response.ok) {
      throw new Error(`Failed to reply to OpenCode conversation question request: ${await response.text()}`)
    }
  }

  private async sendPrompt(input: {
    agent?: string
    baseUrl: string
    cwd: string
    headers: { Authorization: string }
    model: {
      providerID: string
      modelID: string
    }
    parts: OpenCodePromptPart[]
    sessionId: string
    signal: AbortSignal
    system?: string
    /** 本轮工具开关（OpenCode 写入会话权限，后面的规则优先）；缺省则沿用会话已有权限 */
    tools?: Record<string, boolean>
    /** OpenCode 模型 variant（推理力度）；模型不支持该档位时 OpenCode 会自动忽略 */
    variant?: string
  }) {
    const response = await openCodeFetch(
      `${input.baseUrl}/session/${encodeURIComponent(input.sessionId)}/prompt_async`,
      {
        method: 'POST',
        headers: {
          ...this.buildHeaders(input.cwd, input.headers),
          'Content-Type': 'application/json'
        },
        signal: input.signal,
        body: JSON.stringify({
          ...(input.agent ? { agent: input.agent } : {}),
          model: input.model,
          parts: input.parts,
          ...(input.system ? { system: input.system } : {}),
          ...(input.tools ? { tools: input.tools } : {}),
          ...(input.variant ? { variant: input.variant } : {})
        })
      }
    )

    if (!response.ok) {
      throw new Error(`Failed to send OpenCode conversation prompt: ${await response.text()}`)
    }
  }

  private async prepareChunkForClient(chunk: ConversationChunk, cwd: string): Promise<ConversationChunk> {
    if (chunk.type !== 'tool-result') {
      return chunk
    }

    try {
      const preparedChunk = await prepareToolResultChunkForClient({
        chunk,
        cwd
      })

      if (preparedChunk !== chunk && preparedChunk.type === 'tool-result' && preparedChunk.toolCallId) {
        logger.info('Trimmed OpenCode tool-result chunk for conversation stream', {
          toolName: preparedChunk.toolName,
          toolUseId: preparedChunk.toolCallId
        })
      }

      return preparedChunk as ConversationChunk
    } catch (error) {
      logger.warn('Failed to trim OpenCode tool-result chunk for conversation stream', {
        toolName: chunk.toolName,
        toolUseId: chunk.toolCallId,
        error: error instanceof Error ? error.message : String(error)
      })
      return chunk
    }
  }

  private async openEventStream(input: {
    baseUrl: string
    cwd: string
    headers: { Authorization: string }
    requestId: string
    sender: Electron.WebContents
    sessionId: string
    signal: AbortSignal
  }) {
    const controller = new AbortController()
    const transformer = new OpenCodeEventTransformer(input.sessionId, { requireAssistantMessageRole: true })
    const onAbort = () => controller.abort(input.signal.reason)
    input.signal.addEventListener('abort', onAbort, { once: true })

    const getPayload = (event: JsonRecord) => {
      const payload = event.payload
      if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
        return payload as JsonRecord
      }

      return event
    }

    const response = await openCodeFetch(`${input.baseUrl}/event`, {
      headers: this.buildHeaders(input.cwd, input.headers),
      signal: controller.signal
    })

    if (!response.ok) {
      input.signal.removeEventListener('abort', onAbort)
      throw new Error(`Failed to open OpenCode conversation event stream: ${await response.text()}`)
    }

    let accumulated = ''
    let finished = false
    let madeProgress = false
    let progressTimeout: ReturnType<typeof setTimeout> | undefined
    let progressTimedOut = false
    const runningToolCallIds = new Set<string>()
    const postCompactionContinuationBuffers = new Map<
      string,
      {
        chunks: ConversationChunk[]
        text: string
      }
    >()

    const getTextDelta = (chunk: ConversationChunk) =>
      typeof (chunk as { text?: unknown }).text === 'string'
        ? String((chunk as { text?: string }).text || '')
        : typeof (chunk as { delta?: unknown }).delta === 'string'
          ? String((chunk as { delta?: string }).delta || '')
          : ''

    const getTextChunkId = (chunk: ConversationChunk) => String((chunk as { id?: unknown }).id || '__text__')

    const clearProgressTimeout = () => {
      if (progressTimeout) {
        clearTimeout(progressTimeout)
        progressTimeout = undefined
      }
    }

    const resetProgressTimeout = () => {
      clearProgressTimeout()
      if (runningToolCallIds.size > 0) {
        return
      }

      progressTimeout = setTimeout(() => {
        if (finished || controller.signal.aborted || input.signal.aborted) {
          return
        }

        progressTimedOut = true
        controller.abort()
      }, OPENCODE_CONVERSATION_PROGRESS_TIMEOUT_MS)
    }

    const trackToolProgress = (chunk: ConversationChunk) => {
      const toolCallId = getOpenCodeToolCallId(chunk)
      if (!toolCallId) {
        return
      }

      if (chunk.type === 'tool-call') {
        runningToolCallIds.add(toolCallId)
        clearProgressTimeout()
        return
      }

      if (chunk.type === 'tool-result' || chunk.type === 'tool-error') {
        runningToolCallIds.delete(toolCallId)
        resetProgressTimeout()
      }
    }

    const sendTextDelta = (delta: string) => {
      if (!delta) {
        return
      }

      accumulated += delta
      this.sendEvent(input.sender, {
        requestId: input.requestId,
        type: 'text-delta',
        delta
      })
    }

    const sendChunk = async (chunk: ConversationChunk) => {
      if (isOpenCodeConversationProgressChunk(chunk)) {
        resetProgressTimeout()
      }
      trackToolProgress(chunk)

      const preparedChunk =
        chunk.type === 'tool-call' || chunk.type === 'tool-result' || chunk.type === 'tool-error'
          ? await this.prepareChunkForClient(chunk as ConversationChunk, input.cwd)
          : chunk
      this.sendEvent(input.sender, {
        requestId: input.requestId,
        type: 'chunk',
        chunk: preparedChunk
      })
    }

    const flushPostCompactionContinuationBuffer = async (partId: string) => {
      const buffer = postCompactionContinuationBuffers.get(partId)
      if (!buffer) {
        return
      }

      postCompactionContinuationBuffers.delete(partId)
      if (isNoopPostCompactionContinuationText(buffer.text)) {
        await this.writeDebugLog(
          this.requestDebugLogPaths.get(input.requestId),
          'conversation.compactionNoopSuppressed',
          {
            partId,
            text: summarizeSensitiveText(buffer.text)
          }
        )
        return
      }

      for (const bufferedChunk of buffer.chunks) {
        if (bufferedChunk.type === 'text-delta') {
          sendTextDelta(getTextDelta(bufferedChunk))
        }
        await sendChunk(bufferedChunk)
      }
    }

    const flushAllPostCompactionContinuationBuffers = async () => {
      for (const partId of Array.from(postCompactionContinuationBuffers.keys())) {
        await flushPostCompactionContinuationBuffer(partId)
      }
    }

    const bufferPostCompactionContinuationChunk = async (chunk: ConversationChunk): Promise<boolean> => {
      if (
        !isPostCompactionContinuationChunk(chunk) ||
        (chunk.type !== 'text-start' && chunk.type !== 'text-delta' && chunk.type !== 'text-end')
      ) {
        return false
      }

      const partId = getTextChunkId(chunk)
      const buffer = postCompactionContinuationBuffers.get(partId) || { chunks: [], text: '' }
      buffer.chunks.push(chunk)
      if (chunk.type === 'text-delta') {
        buffer.text += getTextDelta(chunk)
      }
      postCompactionContinuationBuffers.set(partId, buffer)

      if (chunk.type === 'text-end') {
        await flushPostCompactionContinuationBuffer(partId)
      }

      return true
    }

    const done = this.consumeSSE(
      response,
      async (event) => {
        const payload = getPayload(event)
        await this.writeDebugLog(this.requestDebugLogPaths.get(input.requestId), 'conversation.sse', {
          properties: summarizeUnknownForDebug(payload?.properties),
          type: payload?.type
        })
        // 任何消息级活动都算"有进展"，尤其是 reasoning（思考）增量——它不会转换成
        // text/tool chunk，此前长时间深度思考(推理力度高时常见)会被看门狗误杀。
        // 注意不能用 server.heartbeat/connector 之类的空心跳重置，否则真卡死也不会超时。
        if (
          typeof payload?.type === 'string' &&
          (payload.type.startsWith('message.') ||
            payload.type.startsWith('step.') ||
            payload.type === 'todo.updated' ||
            payload.type === 'session.diff')
        ) {
          resetProgressTimeout()
        }
        if (payload.type === 'permission.asked') {
          this.sendEvent(input.sender, {
            requestId: input.requestId,
            type: 'permission',
            permission: (payload.properties ?? {}) as OpenCodePermissionRequest
          })
          await this.handlePermissionAsked({
            baseUrl: input.baseUrl,
            cwd: input.cwd,
            headers: input.headers,
            request: (payload.properties ?? {}) as OpenCodePermissionRequest,
            sessionId: input.sessionId
          })
          return
        }

        if (payload.type === 'question.asked') {
          const question = (payload.properties ?? {}) as JsonRecord
          const automaticAnswers = this.resolveAutomaticQuestionAnswers(question)
          if (automaticAnswers && typeof question.id === 'string' && question.id.trim()) {
            await this.writeDebugLog(
              this.requestDebugLogPaths.get(input.requestId),
              'conversation.autoQuestionAnswered',
              {
                answersCount: automaticAnswers.length,
                question: summarizeUnknownForDebug(question)
              }
            )
            await this.replyQuestion({
              answers: automaticAnswers,
              baseUrl: input.baseUrl,
              cwd: input.cwd,
              headers: input.headers,
              reject: false,
              requestId: question.id.trim()
            })
            return
          }

          this.sendEvent(input.sender, {
            requestId: input.requestId,
            type: 'question',
            question
          })
          return
        }

        if (payload.type === 'todo.updated') {
          const todos = normalizeOpenCodeTodoItems(payload.properties?.todos)
          this.sendEvent(input.sender, {
            requestId: input.requestId,
            type: 'todo',
            sessionId: input.sessionId,
            todos
          })
          return
        }

        if (payload.type === 'session.error') {
          logger.error('OpenCode session emitted error event', {
            requestId: input.requestId,
            sessionId: input.sessionId,
            error: payload.properties?.error,
            properties: payload.properties
          })
        }

        const result = transformer.transform(payload)
        if (result.error) {
          throw result.error
        }

        for (const chunk of result.chunks) {
          if (await bufferPostCompactionContinuationChunk(chunk as ConversationChunk)) {
            continue
          }

          if (postCompactionContinuationBuffers.size > 0) {
            await flushAllPostCompactionContinuationBuffers()
          }

          if (chunk.type === 'text-delta') {
            sendTextDelta(getTextDelta(chunk as ConversationChunk))
          }

          if (
            chunk.type === 'text-start' ||
            chunk.type === 'text-delta' ||
            chunk.type === 'text-end' ||
            chunk.type === 'tool-call' ||
            chunk.type === 'tool-result' ||
            chunk.type === 'tool-error' ||
            chunk.type === 'status'
          ) {
            if (chunk.type !== 'status') {
              madeProgress = true
            }
            await sendChunk(chunk as ConversationChunk)
          }
        }

        if (result.done) {
          await flushAllPostCompactionContinuationBuffers()
          finished = true
          controller.abort()
        }
      },
      controller.signal
    )
      .then(() => {
        if (finished) {
          return 'completed' as const
        }
        if (input.signal.aborted) {
          return 'cancelled' as const
        }
        if (progressTimedOut) {
          throw new Error(
            `OpenCode conversation made no text or tool progress for ${Math.round(
              OPENCODE_CONVERSATION_PROGRESS_TIMEOUT_MS / 60_000
            )} minutes`
          )
        }
        // 事件流正常结束、但本轮从未收到 finish，且仍处于压缩阶段：说明压缩(总结)请求失败
        // （常见上游 /responses 502），OpenCode server 未补发 session.error 就关流。过去这里直接
        // 返回 'completed' 导致 UI 空白无报错；改为抛出可读错误，让上层透传到渲染端。
        if (transformer.isCompacting && !madeProgress) {
          throw buildOpenCodeCompactionInterruptedError()
        }
        return 'completed' as const
      })
      .catch((error) => {
        if (finished) {
          return 'completed' as const
        }
        if (progressTimedOut) {
          throw new Error(
            `OpenCode conversation made no text or tool progress for ${Math.round(
              OPENCODE_CONVERSATION_PROGRESS_TIMEOUT_MS / 60_000
            )} minutes`
          )
        }
        if (controller.signal.aborted || input.signal.aborted) {
          return 'cancelled' as const
        }
        // 流在压缩阶段报错且本轮无任何输出：包成可读的压缩中断错误，保留底层原因。
        if (transformer.isCompacting && !madeProgress) {
          throw buildOpenCodeCompactionInterruptedError(error)
        }
        throw error
      })
      .finally(() => {
        clearProgressTimeout()
        input.signal.removeEventListener('abort', onAbort)
      })

    resetProgressTimeout()

    return {
      abort: () => controller.abort(),
      done,
      get text() {
        return accumulated
      }
    }
  }

  private async consumeSSE(response: Response, onEvent: (event: JsonRecord) => Promise<void>, signal: AbortSignal) {
    if (!response.body) {
      throw new Error('OpenCode event stream has no body')
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    const cancelReader = () => {
      void reader.cancel().catch((error) => {
        if (!(error instanceof Error && error.name === 'AbortError')) {
          logger.warn('Failed to cancel OpenCode event stream reader', { error })
        }
      })
    }
    signal.addEventListener('abort', cancelReader, { once: true })

    try {
      while (true) {
        if (signal.aborted) {
          return
        }

        const { done, value } = await reader.read()
        if (done) {
          return
        }

        buffer += decoder.decode(value, { stream: true })
        while (true) {
          const index = buffer.indexOf('\n\n')
          if (index === -1) {
            break
          }

          const frame = buffer.slice(0, index)
          buffer = buffer.slice(index + 2)
          const data = frame
            .split(/\r?\n/)
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trimStart())
            .join('\n')

          if (!data || data === '[DONE]') {
            continue
          }

          const parsed = JSON.parse(data) as JsonRecord
          await onEvent(parsed)
        }
      }
    } catch (error) {
      if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
        return
      }

      throw error
    } finally {
      signal.removeEventListener('abort', cancelReader)
    }
  }

  private buildHeaders(cwd: string, headers: { Authorization: string }) {
    return {
      ...headers,
      'x-opencode-directory': encodeURIComponent(cwd)
    }
  }

  listChildSessions = async (
    _: Electron.IpcMainInvokeEvent,
    input: { sessionId: string; workingDirectory?: string }
  ): Promise<Record<string, unknown>[]> => {
    const signal = AbortSignal.timeout(OPENCODE_SERVER_START_TIMEOUT)
    const cwd = this.resolveConversationWorkingDirectory({
      sessionId: input.sessionId,
      workingDirectory: input.workingDirectory
    })
    await this.ensureBootstrapConfig(cwd)
    const sessionServer = this.resolveSessionServerContext(input.sessionId)
    const server = await this.ensureServer(sessionServer.fingerprint, signal, sessionServer.memoryConfigPath)
    const response = await openCodeFetch(`${server.baseUrl}/session/${encodeURIComponent(input.sessionId)}/children`, {
      headers: this.buildHeaders(cwd, server.headers),
      signal
    })

    if (!response.ok) {
      throw new Error(`Failed to list OpenCode child sessions: ${await response.text()}`)
    }

    const data = await response.json()
    return Array.isArray(data) ? (data as Record<string, unknown>[]) : []
  }
}

export const openCodeConversationService = new OpenCodeConversationService()
