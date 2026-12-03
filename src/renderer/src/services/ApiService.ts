/**
 * Model calls of the chat surfaces. Chat turns go through OpenCode: the conversation is turned
 * into an OpenCode request (system prompt, messages and attachments, MCP servers including the
 * built-in EasyIdea ones) and the reply is relayed as stream chunks. Also here: topic naming,
 * API key checks and rotation, provider model lists and the provider "check" request.
 */
import { loggerService } from '@logger'
import { ToolCallChunkHandler } from '@renderer/aiCore/chunk/handleToolCallChunk'
import { isDedicatedImageGenerationModel, isEmbeddingModel } from '@renderer/config/models'
import { getStoreSetting } from '@renderer/hooks/useSettings'
import i18n from '@renderer/i18n'
import store from '@renderer/store'
import { hubMCPServer } from '@renderer/store/mcp'
import type { Assistant, MCPServer, Model, ProjectModuleKey, Provider } from '@renderer/types'
import { type FetchChatCompletionParams, getEffectiveMcpMode, isSystemProvider } from '@renderer/types'
import type { StreamTextParams } from '@renderer/types/aiCoreTypes'
import { type Chunk, ChunkType } from '@renderer/types/chunk'
import type { Message, ResponseError } from '@renderer/types/newMessage'
import { removeSpecialCharactersForTopicName, uuid } from '@renderer/utils'
import { abortCompletion, readyToAbort } from '@renderer/utils/abortController'
import { isAbortError } from '@renderer/utils/error'
import { purifyMarkdownImages } from '@renderer/utils/markdown'
import { findFileBlocks, findImageBlocks, getMainTextContent } from '@renderer/utils/messageUtils/find'
import { containsSupportedVariables, replacePromptVariables } from '@renderer/utils/prompt'
import { NOT_SUPPORT_API_KEY_PROVIDER_TYPES, NOT_SUPPORT_API_KEY_PROVIDERS } from '@renderer/utils/provider'
import { isOpenCodeCapableProvider } from '@shared/config/opencode'
import {
  EASYIDEA_DOMAIN_MCP_CLIENT_TIMEOUT_SECONDS,
  EASYIDEA_DOMAIN_MCP_SERVER_ID,
  EASYIDEA_DOMAIN_WORKING_DIRECTORY_HEADER,
  type EasyIdeaDomainSessionContext
} from '@shared/easyideaDomainMcp'
import type { OpenCodeMemoryConversationConfig } from '@shared/openCodeMemory'
import {
  RESEARCH_CLAW_REMOTE_NOTIFY_CHANNEL_HEADER,
  RESEARCH_CLAW_REMOTE_NOTIFY_CONVERSATION_ID_HEADER,
  RESEARCH_CLAW_REMOTE_NOTIFY_MCP_ROUTE_SEGMENT,
  RESEARCH_CLAW_REMOTE_NOTIFY_MCP_SERVER_ID,
  RESEARCH_CLAW_REMOTE_NOTIFY_MCP_SERVER_NAME
} from '@shared/researchClawRemoteNotify'
import { isEmpty, takeRight } from 'lodash'

import type { ModernAiProviderConfig } from '../aiCore/index_new'
import AiProviderNew from '../aiCore/index_new'
import { toFileRenderUri } from './AssetReferenceService'
import { getDefaultAssistant, getDefaultModel, getProviderByModel, getQuickModel } from './AssistantService'
import { ConversationService } from './ConversationService'
import { EasyIdeaAiService } from './EasyIdeaAiService'
import { appendEasyIdeaUserLanguageInstruction } from './EasyIdeaLanguagePromptService'
import {
  buildAssistantOpenCodeSurfaceKey,
  buildResearchClawOpenCodeSurfaceKey,
  resolveOpenCodeAgentForChatMode
} from './OpenCodeChatModeService'
import {
  buildOpenCodeModelId,
  openCodeConversationBridge,
  type OpenCodeConversationChunk,
  type OpenCodeConversationEvent,
  type OpenCodeConversationFilePart,
  type OpenCodeConversationMcpServer
} from './OpenCodeConversationBridge'
import { appendOpenCodeInteractionDirective } from './OpenCodeInteractionDirectiveService'
import {
  appendOpenCodeSessionNamingPrompt,
  isGenericOpenCodeSessionTitle,
  prependOpenCodeSessionRenameFirstPrompt
} from './OpenCodeSessionNamingPromptService'

const log = loggerService.withContext('ApiService')

const STREAMABLE_HTTP = 'streamableHttp' as const

/** Message counts per OpenCode conversation key, to notice a conversation that got shorter. */
const openCodeConversationMessageCounts = new Map<string, number>()

type RenderablePart = { type: 'text'; text: string } | { type: 'image'; image: string } | OpenCodeConversationFilePart
type OpenCodeRenderableContent = string | RenderablePart[]
type OpenCodeRenderableMessage = { role: 'user' | 'assistant'; content: OpenCodeRenderableContent }
type OpenCodeChatPayload = {
  agent?: string
  conversationKey?: string
  memory?: OpenCodeMemoryConversationConfig
  mcpServers: OpenCodeConversationMcpServer[]
  messages: OpenCodeRenderableMessage[]
  sessionId?: string
  sessionTitle?: string
  systemPrompt: string
  workingDirectory?: string
}

type OpenCodeFetchChatCompletionParams = FetchChatCompletionParams & {
  onOpenCodeChunk?: (chunk: OpenCodeConversationChunk) => void
  onOpenCodeEvent?: (event: OpenCodeConversationEvent) => void
}

type ChunkReceiver = (chunk: Chunk) => void | Promise<void>

type OpenCodeMcpResolution = {
  /** Manual mode picked servers OpenCode cannot run (no transport, or tool restrictions). */
  hasUnsupportedManualServers: boolean
  servers: OpenCodeConversationMcpServer[]
}

type ChatSurface = 'assistant' | 'research-claw'

const isChatSurface = (surface?: string): surface is ChatSurface =>
  surface === 'assistant' || surface === 'research-claw'

// The session id and key are no longer sent as headers (OpenCode would reload for every session);
// the prompt registers them instead, see domainContext.
function patchDomainMcpSessionHeaders(servers: OpenCodeConversationMcpServer[], input: { workingDirectory?: string }) {
  const workingDirectory = input.workingDirectory?.trim()
  if (!workingDirectory) return servers
  const encoded = encodeURIComponent(workingDirectory)
  return servers.map((server) =>
    server.id === EASYIDEA_DOMAIN_MCP_SERVER_ID
      ? { ...server, headers: { ...server.headers, [EASYIDEA_DOMAIN_WORKING_DIRECTORY_HEADER]: encoded } }
      : server
  )
}

const hasEasyIdeaDomainMcpServer = (servers: OpenCodeConversationMcpServer[]) =>
  servers.some((server) => server.id === EASYIDEA_DOMAIN_MCP_SERVER_ID)

/** `.png` for `png` and `.png`; empty for nothing. */
function normalizeFileExtension(ext?: string) {
  const value = String(ext || '').trim()
  return !value || value.startsWith('.') ? value : `.${value}`
}

/** The folder of a file path (either separator), or undefined for a bare name. */
function extractWorkingDirectory(filePath?: string): string | undefined {
  if (!filePath) return undefined
  const path = filePath.trim().replace(/[/]+$/, '')
  const cut = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'))
  return cut <= 0 ? undefined : path.slice(0, cut)
}

/** The explicit working directory, else the folder of the newest attached file. */
function resolveOpenCodeWorkingDirectory(
  uiMessages?: Message[],
  explicitWorkingDirectory?: string
): string | undefined {
  if (typeof explicitWorkingDirectory === 'string' && explicitWorkingDirectory.trim()) {
    return explicitWorkingDirectory.trim()
  }
  for (const uiMessage of [...(uiMessages ?? [])].reverse()) {
    for (const block of findFileBlocks(uiMessage)) {
      const folder = extractWorkingDirectory(block.file?.path)
      if (folder) return folder
    }
  }
  return undefined
}

/** A single text part collapses to its string; no parts give an empty string. */
const collapseParts = (parts: RenderablePart[]): OpenCodeRenderableContent => {
  if (!parts.length) return ''
  return parts.length === 1 && parts[0].type === 'text' ? parts[0].text : parts
}

const textOf = (record: Record<string, unknown>) =>
  typeof record.text === 'string' ? record.text : typeof record.inputText === 'string' ? record.inputText : undefined

/**
 * Model-message content in OpenCode form. Null when it holds something OpenCode cannot take
 * (an image that is not a data URL, a file without url and mime type).
 */
function normalizeOpenCodeContent(content: unknown): OpenCodeRenderableContent | null {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return null

  const parts: RenderablePart[] = []
  for (const raw of content) {
    if (!raw || typeof raw !== 'object') continue
    const record = raw as Record<string, unknown>
    switch (record.type) {
      case 'text': {
        if (typeof record.text === 'string' && record.text) parts.push({ type: 'text', text: record.text })
        break
      }
      case 'image': {
        const image = typeof record.image === 'string' ? record.image : undefined
        if (!image?.startsWith('data:')) return null
        parts.push({ type: 'image', image })
        break
      }
      case 'file': {
        const url =
          typeof record.url === 'string' ? record.url : typeof record.data === 'string' ? record.data : undefined
        const mime =
          typeof record.mime === 'string'
            ? record.mime
            : typeof record.mimeType === 'string'
              ? record.mimeType
              : undefined
        const filename = typeof record.filename === 'string' ? record.filename : undefined
        if (url?.startsWith('data:') && mime?.startsWith('image/')) parts.push({ type: 'image', image: url })
        else if (url && mime) parts.push({ type: 'file', url, mime, ...(filename ? { filename } : {}) })
        else return null
        break
      }
      default: {
        const text = textOf(record)
        if (text) parts.push({ type: 'text', text })
      }
    }
  }
  return collapseParts(parts)
}

/** A configured MCP server in the form OpenCode takes; null when it has no url and no command. */
function toOpenCodeConversationMcpServer(server: MCPServer): OpenCodeConversationMcpServer | null {
  const { id, name, timeout, type } = server
  if (server.baseUrl)
    return { baseUrl: server.baseUrl, headers: server.headers, id, name, oauth: server.oauth, timeout, type }
  if (server.command) return { args: server.args, command: server.command, env: server.env, id, name, timeout, type }
  return null
}

const convertible = (servers: MCPServer[]) =>
  servers.map(toOpenCodeConversationMcpServer).filter((server): server is OpenCodeConversationMcpServer => !!server)

/**
 * The MCP servers for this turn: none of the configured ones when MCP is off, every active one
 * (but the hub) in auto mode, the assistant's picks in manual mode; then the caller's servers.
 */
function resolveOpenCodeMcpServers(assistant: Assistant, explicitServers: MCPServer[] = []): OpenCodeMcpResolution {
  const mcpMode = getEffectiveMcpMode(assistant)
  if (mcpMode === 'disabled') return { hasUnsupportedManualServers: false, servers: convertible(explicitServers) }

  const active = ((store.getState().mcp.servers || []) as MCPServer[]).filter((server) => server.isActive)
  const picked = new Set((assistant.mcpServers || []).map((server) => server.id))
  const inScope =
    mcpMode === 'auto'
      ? active.filter((server) => server.id !== hubMCPServer.id)
      : active.filter((s) => picked.has(s.id))

  let hasUnsupportedManualServers = false
  const servers: OpenCodeConversationMcpServer[] = []
  for (const server of inScope) {
    const restricted = !!(server.disabledTools?.length || server.disabledAutoApproveTools?.length)
    const converted = toOpenCodeConversationMcpServer(server)
    if (converted && !restricted) servers.push(converted)
    else if (mcpMode === 'manual') hasUnsupportedManualServers = true
  }
  for (const extra of convertible(explicitServers)) {
    if (!servers.some((server) => server.id === extra.id)) servers.push(extra)
  }
  return { hasUnsupportedManualServers, servers }
}

/** Built-in MCP servers the local API server exposes to project and ResearchClaw turns. */
const BUILTIN_EASYIDEA_SERVERS = [
  'memory',
  'sequentialthinking',
  'fetch',
  'academic-search',
  'citation-qa',
  'latex-installer'
].map((name) => ({ id: `builtin:@easyidea/${name}`, name: `@easyidea/${name}` }))

/** Running local API server (started on demand): where to reach it and its key. */
async function localApiServer() {
  let status = await window.api.apiServer.getStatus().catch(() => null)
  if (!status?.running) {
    await window.api.apiServer.start().catch(() => undefined)
    status = await window.api.apiServer.getStatus().catch(() => null)
  }
  const config = status?.config
  return { base: `http://${config?.host || '127.0.0.1'}:${config?.port || 23333}/v1`, apiKey: config?.apiKey || '' }
}

/** Adds `headers` to server `id` (turning OAuth off), or adds the server built by `create`. */
function mergeServer(
  servers: OpenCodeConversationMcpServer[],
  id: string,
  headers: Record<string, string>,
  create: () => OpenCodeConversationMcpServer
) {
  const existing = servers.find((server) => server.id === id)
  if (!existing) {
    servers.push(create())
    return undefined
  }
  existing.headers = { ...existing.headers, ...headers }
  existing.oauth = false
  return existing
}

/**
 * The turn's MCP servers plus what the chat surfaces need from the local API server: the
 * built-in EasyIdea servers, the EasyIdea domain server (with project, surface and working
 * directory headers) and, for remote ResearchClaw conversations, the notify server.
 */
async function enrichOpenCodeMcpServers(input: {
  readonly assistant: Assistant
  explicitServers?: MCPServer[]
  projectId?: string
  moduleKey?: ProjectModuleKey
  remoteChannel?: 'feishu' | 'dingtalk'
  remoteConversationId?: string
  sessionId?: string
  surface?: ChatSurface
  surfaceSessionKey?: string
  workingDirectory?: string
}): Promise<OpenCodeMcpResolution> {
  const resolution = resolveOpenCodeMcpServers(input.assistant, input.explicitServers)
  const projectId = input.projectId?.trim()
  const moduleKey = input.moduleKey?.trim()
  if (!isChatSurface(input.surface) && !projectId && !moduleKey) return resolution

  const { base, apiKey } = await localApiServer()
  const keyHeader: Record<string, string> = apiKey ? { 'x-api-key': apiKey } : {}
  const servers = [...resolution.servers]

  if (input.surface === 'research-claw' || projectId || moduleKey) {
    for (const builtin of BUILTIN_EASYIDEA_SERVERS) {
      mergeServer(servers, builtin.id, keyHeader, () => ({
        ...builtin,
        type: STREAMABLE_HTTP,
        // the id holds ':' and '/'; unencoded it never matches /v1/mcps/:server_id/mcp
        baseUrl: `${base}/mcps/${encodeURIComponent(builtin.id)}/mcp`,
        headers: { ...keyHeader },
        oauth: false
      }))
    }
  }

  // per-turn context (module, session) goes into the prompt, not headers, see domainContext
  const domainHeaders: Record<string, string> = { ...keyHeader }
  if (projectId) domainHeaders['x-ei-project-id'] = projectId
  if (input.surface?.trim()) domainHeaders['x-ei-session-surface'] = input.surface.trim()
  const workingDirectory = input.workingDirectory?.trim()
  if (workingDirectory) domainHeaders[EASYIDEA_DOMAIN_WORKING_DIRECTORY_HEADER] = encodeURIComponent(workingDirectory)
  const domain = mergeServer(servers, EASYIDEA_DOMAIN_MCP_SERVER_ID, domainHeaders, () => ({
    id: EASYIDEA_DOMAIN_MCP_SERVER_ID,
    name: 'EasyIdea Domain',
    type: STREAMABLE_HTTP,
    baseUrl: `${base}/easyidea-domain/mcp`,
    headers: { ...domainHeaders },
    oauth: false,
    timeout: EASYIDEA_DOMAIN_MCP_CLIENT_TIMEOUT_SECONDS
  }))
  if (domain) {
    const own = typeof domain.timeout === 'number' && domain.timeout > 0 ? domain.timeout : 0
    domain.timeout = Math.max(own, EASYIDEA_DOMAIN_MCP_CLIENT_TIMEOUT_SECONDS)
  }

  const channel = input.remoteChannel?.trim()
  const conversationId = input.remoteConversationId?.trim()
  if (channel && conversationId) {
    const notifyHeaders = {
      [RESEARCH_CLAW_REMOTE_NOTIFY_CHANNEL_HEADER]: channel,
      [RESEARCH_CLAW_REMOTE_NOTIFY_CONVERSATION_ID_HEADER]: conversationId,
      ...keyHeader
    }
    mergeServer(servers, RESEARCH_CLAW_REMOTE_NOTIFY_MCP_SERVER_ID, notifyHeaders, () => ({
      id: RESEARCH_CLAW_REMOTE_NOTIFY_MCP_SERVER_ID,
      name: RESEARCH_CLAW_REMOTE_NOTIFY_MCP_SERVER_NAME,
      type: STREAMABLE_HTTP,
      baseUrl: `${base}/${RESEARCH_CLAW_REMOTE_NOTIFY_MCP_ROUTE_SEGMENT}/mcp`,
      headers: { ...notifyHeaders },
      oauth: false
    }))
  }

  return { hasUnsupportedManualServers: resolution.hasUnsupportedManualServers, servers }
}

/**
 * A UI message as OpenCode content: its text, images (data URLs; stored images are read as
 * base64) and attached files (as file URIs). Null when an image cannot be sent.
 */
async function normalizeUiMessageToOpenCodeContent(uiMessage: Message): Promise<OpenCodeRenderableContent | null> {
  const parts: RenderablePart[] = []
  const text = getMainTextContent(uiMessage).trim()
  if (text) parts.push({ type: 'text', text })

  for (const imageBlock of findImageBlocks(uiMessage)) {
    if (typeof imageBlock.url === 'string' && imageBlock.url.startsWith('data:')) {
      parts.push({ type: 'image', image: imageBlock.url })
      continue
    }
    const stored = imageBlock.file
    const image =
      stored?.id && stored?.ext
        ? await window.api.file.base64Image(stored.id + normalizeFileExtension(stored.ext))
        : null
    if (!image?.data) return null
    parts.push({ type: 'image', image: image.data })
  }

  for (const fileBlock of findFileBlocks(uiMessage)) {
    const path = fileBlock.file?.path
    if (path)
      parts.push({ type: 'file', filename: fileBlock.file?.name, mime: 'text/plain', url: toFileRenderUri(path) })
  }
  return collapseParts(parts)
}

const hasOpenCodeRenderableUiAttachments = (uiMessages?: Message[]) =>
  (uiMessages || []).some((m) => findImageBlocks(m).length > 0 || findFileBlocks(m).length > 0)

const hasContent = (content: OpenCodeRenderableContent) =>
  typeof content === 'string' ? content.trim().length > 0 : content.length > 0

/**
 * The OpenCode request body for a turn. System texts join the assistant prompt; messages come
 * from the direct prompt, else from the UI messages when they carry attachments, else from the
 * model messages. Null when some content cannot be sent or nothing is left to send.
 */
async function buildOpenCodeChatPayload(input: {
  readonly assistant: Assistant
  chatMode?: 'vibe' | 'plan'
  mcpServers: OpenCodeConversationMcpServer[]
  memory?: OpenCodeMemoryConversationConfig
  messages?: StreamTextParams['messages']
  prompt?: string
  sessionId?: string
  surface?: ChatSurface
  surfaceSessionKey?: string
  topicId?: string
  readonly uiMessages?: Message[]
  workingDirectory?: string
}): Promise<OpenCodeChatPayload | null> {
  const systemParts = [input.assistant.prompt].filter(
    (part): part is string => typeof part === 'string' && !!part.trim()
  )
  const turns: OpenCodeRenderableMessage[] = []
  const modelMessages = (input.messages ?? []) as Array<{ role?: string; content?: unknown }>

  /** Adds a system message's text; false when it is not plain text. */
  const takeSystem = (content: unknown) => {
    const normalized = normalizeOpenCodeContent(content)
    if (normalized === null || Array.isArray(normalized)) return false
    if (normalized.trim()) systemParts.push(normalized.trim())
    return true
  }
  const takeUiMessages = async () => {
    for (const uiMessage of input.uiMessages ?? []) {
      if (uiMessage.role !== 'user' && uiMessage.role !== 'assistant') continue
      const content = await normalizeUiMessageToOpenCodeContent(uiMessage)
      if (content === null) return false
      if (hasContent(content)) turns.push({ role: uiMessage.role, content })
    }
    return true
  }

  if (input.prompt) {
    turns.push({ role: 'user', content: input.prompt })
  } else if (hasOpenCodeRenderableUiAttachments(input.uiMessages) && input.uiMessages?.length) {
    for (const modelMessage of modelMessages) {
      if (modelMessage.role === 'system' && !takeSystem(modelMessage.content)) return null
    }
    if (!(await takeUiMessages())) return null
  } else if (modelMessages.length) {
    for (const modelMessage of modelMessages) {
      const role = typeof modelMessage.role === 'string' ? modelMessage.role : ''
      if (role === 'system') {
        if (!takeSystem(modelMessage.content)) return null
        continue
      }
      if (role !== 'user' && role !== 'assistant') continue
      const content = normalizeOpenCodeContent(modelMessage.content)
      if (content === null) return null
      if (hasContent(content)) turns.push({ role, content })
    }
  } else if (input.uiMessages?.length && !(await takeUiMessages())) {
    return null
  }
  if (!turns.length) return null

  const topicId = input.topicId?.trim() || input.uiMessages?.find((m) => !!m.topicId)?.topicId?.trim()
  const chatMode = input.chatMode === 'plan' ? 'plan' : 'vibe'
  const surfaceKey = input.surfaceSessionKey?.trim()
  const conversationKey =
    surfaceKey ||
    (topicId
      ? input.surface === 'research-claw'
        ? buildResearchClawOpenCodeSurfaceKey(topicId, chatMode)
        : buildAssistantOpenCodeSurfaceKey(topicId, chatMode)
      : undefined)

  let sessionTitle: string | undefined
  if (input.surface === 'research-claw') {
    const assistant = input.assistant
    const scope = input.surfaceSessionKey || topicId || 'default'
    sessionTitle = [
      'EasyIdea',
      'researchclaw',
      assistant.id || 'researchclaw-shared',
      scope,
      assistant.name || '科研Claw'
    ].join(' · ')
  } else if (input.surface === 'assistant' && topicId) {
    sessionTitle = [input.assistant.name || 'Assistant', topicId].join(' · ')
  }

  const joinedSystem = systemParts.join('\n\n').trim()
  return {
    agent: resolveOpenCodeAgentForChatMode(chatMode),
    conversationKey,
    memory: input.memory,
    mcpServers: input.mcpServers,
    messages: turns,
    sessionId: input.sessionId?.trim() || topicId,
    sessionTitle,
    systemPrompt: isChatSurface(input.surface)
      ? appendEasyIdeaUserLanguageInstruction(joinedSystem, i18n.resolvedLanguage || i18n.language)
      : joinedSystem,
    workingDirectory: resolveOpenCodeWorkingDirectory(input.uiMessages, input.workingDirectory)
  }
}

/** The OpenCode session's current title, or `fallbackTitle` when it has none or cannot be read. */
async function resolveOpenCodeSessionTitle(input: {
  fallbackTitle?: string
  sessionId?: string
  workingDirectory?: string
}) {
  const sessionId = input.sessionId?.trim()
  if (!sessionId) return input.fallbackTitle
  const session = await openCodeConversationBridge
    .getSession({ sessionId, workingDirectory: input.workingDirectory })
    .catch(() => null)
  return (typeof session?.title === 'string' ? session.title.trim() : '') || input.fallbackTitle
}

/** Starts the OpenCode conversation afresh when it got shorter (messages were deleted or edited). */
async function prepareOpenCodeConversation(conversationKey: string | undefined, messageCount: number) {
  if (!conversationKey) return
  const before = openCodeConversationMessageCounts.get(conversationKey)
  if (typeof before === 'number' && messageCount < before) await openCodeConversationBridge.reset(conversationKey)
  openCodeConversationMessageCounts.set(conversationKey, messageCount)
}

/** Tool events of the OpenCode run, as provider-executed tool calls for the tool blocks. */
function relayOpenCodeToolChunk(toolHandler: ToolCallChunkHandler, chunk: OpenCodeConversationChunk) {
  const { toolCallId, toolName, input, providerMetadata } = chunk
  if (!toolCallId || !toolName) return
  const common = { input, providerExecuted: true, providerMetadata, toolCallId, toolName }
  if (chunk.type === 'tool-call') toolHandler.handleToolCall({ type: 'tool-call', ...common } as any)
  else if (chunk.type === 'tool-result')
    toolHandler.handleToolResult({ type: 'tool-result', ...common, output: chunk.output } as any)
  else if (chunk.type === 'tool-error')
    toolHandler.handleToolError({ type: 'tool-error', ...common, error: chunk.error } as any)
}

/** OpenCode reports no usage; the reply gets zero counts. */
const buildOpenCodeChatResponse = (text: string) => ({
  metrics: { completion_tokens: 0, time_completion_millsec: 0, time_first_token_millsec: 0 },
  text,
  usage: { completion_tokens: 0, prompt_tokens: 0, total_tokens: 0 }
})

/**
 * Runs one chat turn through OpenCode and relays it as chunks: created, text start/deltas/
 * complete (when there is text), block complete and response complete. Throws when OpenCode,
 * the provider, the model type or the MCP selection cannot be used, or the request fails.
 */
async function tryOpenCodeChat(input: {
  agentOverride?: string
  readonly assistant: Assistant
  baseProvider: Provider
  chatMode?: 'vibe' | 'plan'
  messages?: StreamTextParams['messages']
  onChunkReceived: ChunkReceiver
  onOpenCodeChunk?: (chunk: OpenCodeConversationChunk) => void
  onOpenCodeEvent?: (event: OpenCodeConversationEvent) => void
  prompt?: string
  requestOptions?: FetchChatCompletionParams['requestOptions']
  sessionId?: string
  memory?: OpenCodeMemoryConversationConfig
  readonly mcpServers?: MCPServer[]
  projectId?: string
  moduleKey?: ProjectModuleKey
  remoteChannel?: 'feishu' | 'dingtalk'
  remoteConversationId?: string
  workingDirectory?: string
  surface?: ChatSurface
  surfaceSessionKey?: string
  topicId?: string
  readonly uiMessages?: Message[]
}): Promise<boolean> {
  const model = input.assistant.model || getDefaultModel()
  if (!openCodeConversationBridge.canUse()) {
    throw new Error('OpenCode conversation API is unavailable in the current environment.')
  }
  if (!isOpenCodeCapableProvider(input.baseProvider)) {
    const label = input.baseProvider.name || input.baseProvider.id || 'unknown'
    throw new Error(`Provider ${label} does not support OpenCode.`)
  }
  if (isDedicatedImageGenerationModel(model) || isEmbeddingModel(model)) {
    throw new Error('The selected model type is not supported by OpenCode chat.')
  }

  const { surface, onChunkReceived } = input
  const workingDirectory = resolveOpenCodeWorkingDirectory(input.uiMessages, input.workingDirectory)
  const mcp = await enrichOpenCodeMcpServers({
    assistant: input.assistant,
    explicitServers: input.mcpServers,
    projectId: input.projectId,
    moduleKey: input.moduleKey,
    remoteChannel: input.remoteChannel,
    remoteConversationId: input.remoteConversationId,
    sessionId: input.sessionId,
    surface,
    surfaceSessionKey: input.surfaceSessionKey,
    workingDirectory
  })
  if (mcp.hasUnsupportedManualServers) throw new Error('Selected manual MCP servers are not OpenCode-compatible.')

  const payload = await buildOpenCodeChatPayload({ ...input, mcpServers: mcp.servers, workingDirectory })
  if (!payload) throw new Error('Unable to build a valid OpenCode chat payload from the current messages.')

  const sessionId = payload.sessionId
  let mcpServers = payload.mcpServers
  let currentSessionTitle = sessionId ? payload.sessionTitle : '新会话'
  if (payload.conversationKey && sessionId) {
    mcpServers = patchDomainMcpSessionHeaders(payload.mcpServers, { workingDirectory: payload.workingDirectory })
    currentSessionTitle = await resolveOpenCodeSessionTitle({
      fallbackTitle: payload.sessionTitle,
      sessionId,
      workingDirectory: payload.workingDirectory
    })
  }

  // with the EasyIdea domain server the chat surfaces may name their session
  const namesSession = hasEasyIdeaDomainMcpServer(mcpServers) && isChatSurface(surface)
  const surfaceLabel = surface === 'research-claw' ? 'ResearchClaw mini window' : 'general assistant'
  const naming = {
    currentTitle: currentSessionTitle,
    sessionId,
    surface,
    surfaceLabel,
    surfaceSessionKey: payload.conversationKey
  }
  let systemPrompt = namesSession
    ? appendOpenCodeSessionNamingPrompt(payload.systemPrompt, { ...naming, hasExistingSession: Boolean(sessionId) })
    : payload.systemPrompt
  if (namesSession && payload.messages.length <= 1 && isGenericOpenCodeSessionTitle(currentSessionTitle)) {
    const reason = 'The current assistant session is new or still uses a generic title before this user turn.'
    systemPrompt = prependOpenCodeSessionRenameFirstPrompt(systemPrompt, { ...naming, reason })
  }
  systemPrompt = appendOpenCodeInteractionDirective(systemPrompt, { chatMode: input.chatMode, surface })

  let textStarted = false
  const startText = async () => {
    if (textStarted) return
    textStarted = true
    await onChunkReceived({ type: ChunkType.TEXT_START })
  }
  const toolHandler = new ToolCallChunkHandler((chunk) => {
    void onChunkReceived(chunk)
  }, [])

  await onChunkReceived({ type: ChunkType.LLM_RESPONSE_CREATED })
  try {
    await prepareOpenCodeConversation(payload.conversationKey, payload.messages.length)
    let domainContext: EasyIdeaDomainSessionContext | undefined
    if (hasEasyIdeaDomainMcpServer(mcpServers)) {
      // loaded on demand: the domain tool list pulls in a large dependency graph
      const { listHiddenDomainToolNamesForModule } = await import('@renderer/services/EasyIdeaDomainMcpRendererService')
      domainContext = {
        hiddenToolNames: listHiddenDomainToolNamesForModule(input.moduleKey),
        moduleKey: input.moduleKey?.trim() || undefined,
        projectId: input.projectId?.trim() || undefined,
        surface,
        surfaceSessionKey: payload.conversationKey
      }
    }

    const result = await openCodeConversationBridge.generate({
      agent: input.agentOverride || payload.agent,
      abortSignal: input.requestOptions?.signal,
      conversationKey: payload.conversationKey,
      domainContext,
      enableWebSearch: input.assistant.enableWebSearch,
      mcpServers,
      messages: payload.messages,
      modelId: buildOpenCodeModelId(model.id, input.baseProvider.id || model.provider),
      memory: payload.memory,
      sessionId,
      sessionTitle: payload.sessionTitle,
      onChunk: (chunk) => {
        input.onOpenCodeChunk?.(chunk)
        relayOpenCodeToolChunk(toolHandler, chunk)
      },
      onEvent: input.onOpenCodeEvent,
      onText: async (text) => {
        await startText()
        await onChunkReceived({ type: ChunkType.TEXT_DELTA, text })
      },
      systemPrompt,
      workingDirectory: payload.workingDirectory
    })

    if (result.text) await startText()
    if (textStarted) await onChunkReceived({ type: ChunkType.TEXT_COMPLETE, text: result.text })
    const response = buildOpenCodeChatResponse(result.text)
    await onChunkReceived({ type: ChunkType.BLOCK_COMPLETE, response })
    await onChunkReceived({ type: ChunkType.LLM_RESPONSE_COMPLETE, response })
    return true
  } catch (failure) {
    if (isAbortError(failure) || failure instanceof Error) throw failure
    throw new Error(String(failure))
  }
}

/**
 * Prepares the conversation of a chat turn (filters, context window, prompt variables) and runs
 * it through OpenCode. Every failure is reported as an ERROR chunk.
 */
export async function transformMessagesAndFetch(
  request: {
    messages: Message[]
    readonly assistant: Assistant
    /** The reply being written (for the caller's bookkeeping). */
    assistantMsgId: string
    agentOverride?: string
    chatMode?: 'vibe' | 'plan'
    onOpenCodeChunk?: (chunk: OpenCodeConversationChunk) => void
    onOpenCodeEvent?: (event: OpenCodeConversationEvent) => void
    projectId?: string
    moduleKey?: ProjectModuleKey
    readonly mcpServers?: MCPServer[]
    memory?: OpenCodeMemoryConversationConfig
    remoteChannel?: 'feishu' | 'dingtalk'
    remoteConversationId?: string
    sessionId?: string
    workingDirectory?: string
    topicId?: string
    options: { signal?: AbortSignal; timeout?: number; headers?: Record<string, string> }
    surface?: ChatSurface
    surfaceSessionKey?: string
  },
  onChunkReceived: ChunkReceiver
) {
  const { messages, assistant, options, ...turn } = request
  try {
    const prepared = await ConversationService.prepareMessagesForModel(messages, assistant)
    // the assistant object is the per-turn copy; its prompt gets the variables filled in
    const filledPrompt = await replacePromptVariables(assistant.prompt, assistant.model?.name)
    assistant.prompt = filledPrompt
    const conversation = { messages: prepared.modelMessages, uiMessages: prepared.uiMessages }
    await fetchChatCompletion({ ...turn, ...conversation, assistant, requestOptions: options, onChunkReceived })
  } catch (failure) {
    await onChunkReceived({ type: ChunkType.ERROR, error: failure as any })
  }
}

/** One chat turn through OpenCode with the assistant's model and its provider. */
export async function fetchChatCompletion(params: OpenCodeFetchChatCompletionParams) {
  const { assistant, topicId } = params
  const turnModel = assistant.model || getDefaultModel()
  log.info('Chat turn', {
    assistant: assistant.id,
    topic: topicId,
    model: turnModel.id,
    messages: params.messages?.length || 0,
    directPrompt: params.prompt
  })
  await tryOpenCodeChat({ ...params, surface: params.surface, baseProvider: getProviderByModel(turnModel) })
}

/** Topic title from the model; null when the request fails or the title comes back empty. */
async function generateSummaryText(input: { model: Model; systemPrompt: string; userPrompt: string }) {
  try {
    const result = await EasyIdeaAiService.generate({ ...input, allowLegacyFallback: false, stream: false })
    return result.error ? null : removeSpecialCharactersForTopicName(result.text) || null
  } catch {
    return null
  }
}

/**
 * Names a topic from its last five messages (text without images, attached file names) with
 * the quick model and the topic naming prompt.
 */
export async function fetchMessagesSummary({ messages, assistant }: { messages: Message[]; assistant: Assistant }) {
  const namingModel = getQuickModel() || assistant?.model || getDefaultModel()
  let namingPrompt = (getStoreSetting('topicNamingPrompt') as string) || i18n.t('prompts.title')
  if (namingPrompt && containsSupportedVariables(namingPrompt)) {
    namingPrompt = await replacePromptVariables(namingPrompt, namingModel.name)
  }
  const recent = takeRight(messages, 5).map((entry) => {
    const attached = findFileBlocks(entry).map((block) => block.file.origin_name)
    // key order is part of the prompt text
    return {
      role: entry.role,
      mainText: purifyMarkdownImages(getMainTextContent(entry)),
      files: attached.length > 0 ? attached : undefined
    }
  })
  return generateSummaryText({ model: namingModel, systemPrompt: namingPrompt, userPrompt: JSON.stringify(recent) })
}

/** Providers that need no API key: system providers on the no-key list and no-key provider types. */
const needsNoKey = (candidate: Provider) =>
  NOT_SUPPORT_API_KEY_PROVIDER_TYPES.includes(candidate.type) ||
  (isSystemProvider(candidate) && NOT_SUPPORT_API_KEY_PROVIDERS.includes(candidate.id))

/** True when the provider can be called: it has a key or needs none (the EasyIdea provider never does). */
export function hasApiKey(candidate: Provider): boolean {
  if (!candidate) return false
  return candidate.id === 'easyidea' || needsNoKey(candidate) || !isEmpty(candidate.apiKey)
}

/**
 * The next of a provider's comma-separated API keys, remembered per provider in keyv
 * (`provider:<id>:last_used_key`). One key is used as is; no key gives an empty string.
 */
function nextApiKey(target: Provider): string {
  const keys = (target.apiKey || '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
  if (keys.length <= 1) return keys[0] ?? ''

  const memoKey = `provider:${target.id}:last_used_key`
  const lastUsed = window.keyv.get(memoKey)
  if (!lastUsed) {
    window.keyv.set(memoKey, keys[0])
    return keys[0]
  }
  const at = keys.indexOf(lastUsed)
  if (at === -1) log.debug('The remembered key is gone; starting over with the first key', { provider: target.id })
  const next = keys[(at + 1) % keys.length]
  window.keyv.set(memoKey, next)
  return next
}

/** The provider's models, listed with the next of its API keys; empty when listing fails. */
export async function fetchModels(target: Provider): Promise<Model[]> {
  const client = new AiProviderNew({ ...target, apiKey: nextApiKey(target) })
  try {
    return await client.models()
  } catch (failure) {
    log.error(`Listing the models of ${target.name || target.id} failed`, failure as Error)
    return []
  }
}

/** Throws (with a toast) when the provider lacks a needed key, a host or any model. */
export function checkApiProvider(target: Provider) {
  const missing = (labelKey: string) => {
    const text = i18n.t(labelKey)
    window.toast.error(text)
    throw new Error(text)
  }
  if (!needsNoKey(target) && !target.apiKey) missing('message.error.enter.api.label')
  if (!target.apiHost && target.type !== 'vertexai') missing('message.error.enter.api.host')
  if (isEmpty(target.models)) missing('message.error.enter.model')
}

/** Every feature of a request switched off; the API check needs none. */
const allOff = <K extends string>(names: K[]) =>
  Object.fromEntries(names.map((name) => [name, false])) as Record<K, false>

/** Resolves when `work` does; rejects with 'Timeout' after `ms`. */
async function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject('Timeout'), ms)
  })
  try {
    return await Promise.race([work, deadline])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Validates a provider/model pair with a minimal request: an embedding for embedding models
 * (failing after `timeoutMs`), else a one-word chat request that is stopped at its first chunk.
 * Throws when the request fails or times out.
 */
export async function checkApi(target: Provider, model: Model, timeoutMs = 15000) {
  checkApiProvider(target)
  const client = new AiProviderNew(model, target)
  const probe = getDefaultAssistant()
  probe.model = model
  // some providers reject an empty system prompt
  probe.prompt = 'test'

  if (isEmbeddingModel(model)) {
    await withDeadline(client.getEmbeddingDimensions(model), timeoutMs)
    return
  }

  const stopKey = uuid()
  const params: StreamTextParams = { system: probe.prompt, prompt: 'hi', abortSignal: readyToAbort(stopKey) }
  let reportedError: ResponseError | undefined
  const config: ModernAiProviderConfig = {
    streamOutput: true,
    ...allOff([
      'enableReasoning',
      'isSupportedToolUse',
      'isImageGenerationEndpoint',
      'enableWebSearch',
      'enableGenerateImage',
      'isPromptToolUse',
      'enableUrlContext'
    ]),
    assistant: probe,
    callType: 'check',
    // any chunk but an error proves the request works; stop there
    onChunk(chunk: Chunk) {
      if (chunk.type === ChunkType.ERROR) reportedError = chunk.error
      else abortCompletion(stopKey)
    }
  }
  try {
    await client.completions(model.id, params, config)
  } catch (failure) {
    if (!isAbortError(failure) && !isAbortError(reportedError)) throw reportedError ?? failure
  }
}
