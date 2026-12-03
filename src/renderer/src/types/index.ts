/**
 * Shared domain types of the app. The main process imports this module as `@types`, and much
 * of it describes persisted data (assistants, topics, models, MCP servers), so property names
 * and value shapes are a contract: change them only together with a migration.
 */
import type { LanguageModelV2Source } from '@ai-sdk/provider'
import type { WebSearchResultBlock } from '@anthropic-ai/sdk/resources'
import type OpenAI from '@easyidea/openai'
import type { GroundingMetadata, PersonGeneration } from '@google/genai'
import type { BuiltinMcpOverride } from '@shared/mcpMarketplace'
import type { OpenCodeMemoryConversationConfig } from '@shared/openCodeMemory'
import * as z from 'zod'

import type { StreamTextParams } from './aiCoreTypes'
import type { Chunk } from './chunk'
import type { MCPConfigSample, MCPServerInstallSource, McpServerType } from './mcp'
import type { Message } from './newMessage'
import type { ProjectModuleKey } from './skill'
import type { BaseTool, MCPTool } from './tool'

export * from './agent'
export * from './apiServer'
export * from './enterprise'
export * from './file'
export * from './mcp'
export type { Message } from './newMessage'
export * from './note'
export * from './notification'
export * from './ocr'
export * from './plugin'
export * from './provider'
export * from './skill'
export * from './tool'

/** Optional fields `K`, all of type `V`. */
type Maybe<K extends string, V> = Partial<Record<K, V>>

// ---------------------------------------------------------------------------------------------
// Assistants and topics
// ---------------------------------------------------------------------------------------------

/** `disabled`: no MCP tools; `auto`: only the hub server; `manual`: the servers the user picked. */
export type McpMode = 'disabled' | 'auto' | 'manual'

/**
 * Optional on/off capabilities of an assistant. `enableWebSearch` means the model's own web
 * search; URL context exists for Gemini and Anthropic only.
 */
type AssistantSwitches = Maybe<'enableWebSearch' | 'enableUrlContext' | 'enableGenerateImage' | 'enableMemory', boolean>

export type Assistant = AssistantSwitches &
  Record<'id' | 'name' | 'prompt' | 'type', string> &
  /** `content` is the text an assistant acting as a translator works on. */
  Maybe<'emoji' | 'description' | 'content', string> &
  Maybe<'model' | 'defaultModel', Model> & { topics: Topic[] } & Partial<{
    /** Stored partially; read through the defaults of the assistant service. */
    settings: Partial<AssistantSettings>
    messages: AssistantMessage[]
    mcpMode: McpMode
    mcpServers: MCPServer[]
    regularPhrases: QuickPhrase[]
    tags: string[]
    targetLanguage: TranslateLanguage
  }>

/** The MCP mode to use; assistants stored before modes existed are `manual` when they list servers. */
export function getEffectiveMcpMode(assistant: Assistant): McpMode {
  if (assistant.mcpMode) return assistant.mcpMode
  return assistant.mcpServers?.length ? 'manual' : 'disabled'
}

export type AssistantsSortType = 'tags' | 'list'

/** A canned message of an assistant preset. */
export type AssistantMessage = { role: 'user' | 'assistant'; content: string }

/** A user-defined request parameter sent with every call of the assistant. */
export type AssistantSettingCustomParameters = {
  name: string
  /** The declared `type` says how the value was entered; `json` values are objects. */
  value: object | string | number | boolean
  type: 'json' | 'string' | 'number' | 'boolean'
}

/** Model families whose reasoning can be switched or tuned, each with its own option set. */
const reasoningFamilies = [
  'default',
  // OpenAI
  ...['o', 'openai_deep_research', 'gpt5', 'gpt5_1', 'gpt5_codex', 'gpt5_1_codex', 'gpt5_1_codex_max'],
  ...['gpt5_2', 'gpt5pro', 'gpt52pro', 'gpt_oss'],
  // xAI, Google, Alibaba, ByteDance and the rest
  ...['grok', 'grok4_fast', 'gemini2_flash', 'gemini2_pro', 'gemini3_flash', 'gemini3_pro', 'qwen'],
  ...['qwen_thinking', 'doubao', 'doubao_no_auto', 'doubao_after_251015', 'mimo', 'hunyuan', 'zhipu'],
  ...['perplexity', 'deepseek_hybrid', 'kimi_k2_5', 'opus46']
] as const

/**
 * How much a model should reason. The values follow OpenAI's reasoning effort, adapted to other
 * vendors: `none` switches reasoning off (also the "off" of on/off models), `minimal` to `xhigh`
 * are effort levels, `auto` lets the vendor decide (also the "on" of on/off models) and `default`
 * sends no reasoning parameter at all.
 */
export type ReasoningEffortOption = 'auto' | 'default' | NonNullable<OpenAI.ReasoningEffort>
export type ThinkingOption = ReasoningEffortOption
export type ThinkingModelType = (typeof reasoningFamilies)[number]
/** The options offered for each family. */
export type ThinkingOptionConfig = { [Family in ThinkingModelType]: ThinkingOption[] }
export type ReasoningEffortConfig = { [Family in ThinkingModelType]: ReasoningEffortOption[] }

/**
 * Request settings of an assistant. `contextCount` is how many earlier messages go along with a
 * request; `maxTokens`, `temperature` and `topP` are only sent while their `enable*` switch is on.
 * `reasoning_effort_cache` keeps the last real effort (not `default`) chosen for a model with
 * reasoning control, restored when the user switches back to such a model.
 */
export type AssistantSettings = Record<'temperature' | 'topP' | 'contextCount', number> & {
  streamOutput: boolean
  toolUseMode: 'prompt' | 'function'
  reasoning_effort: ReasoningEffortOption
} & Partial<{
    maxTokens: number
    defaultModel: Model
    customParameters: AssistantSettingCustomParameters[]
    reasoning_effort_cache: ReasoningEffortOption
  }> &
  Maybe<'enableMaxTokens' | 'enableTemperature' | 'enableTopP' | 'qwenThinkMode', boolean>

export type AssistantPreset = Omit<Assistant, 'model'> & { group?: string[] }

/** Token usage of a reply; `cost` comes from OpenRouter. */
export type Usage = OpenAI.Completions.CompletionUsage & Maybe<'thoughts_tokens' | 'cost', number>

/** Timing of a reply, in milliseconds (the `millsec` spelling is stored, keep it). */
export type Metrics = Record<'completion_tokens' | 'time_completion_millsec', number> &
  Maybe<'time_first_token_millsec' | 'time_thinking_millsec', number>

export enum TopicType {
  Chat = 'chat',
  Session = 'session'
}

/** A conversation; `createdAt` and `updatedAt` are ISO timestamps. */
export type Topic = Record<'id' | 'assistantId' | 'name' | 'createdAt' | 'updatedAt', string> & {
  type?: TopicType
  messages: Message[]
  pinned?: boolean
  prompt?: string
  /** Set once the user renamed the topic, so automatic naming leaves it alone. */
  isNameManuallyEdited?: boolean
}

// ---------------------------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------------------------

/** What a model can do; `text` is implied for chat models. */
export type ModelType = 'text' | 'vision' | 'reasoning' | 'function_calling' | 'web_search' | 'embedding' | 'rerank'

/** Badges shown next to a model: its capabilities except plain text, plus `free`. */
export type ModelTag = 'free' | Exclude<ModelType, 'text'>

/** API flavours an endpoint can speak; `image-generation` is OpenAI's image endpoint. */
export const EndPointTypeSchema = z.enum([
  'openai',
  'openai-response',
  'anthropic',
  'gemini',
  'image-generation',
  'jina-rerank'
])
export type EndpointType = (typeof EndPointTypeSchema.options)[number]

type ModelPricing = Record<'input_per_million_tokens' | 'output_per_million_tokens', number> &
  Maybe<'currencySymbol', string>

/**
 * A capability the user set by hand: `isUserSelected` true means switched on, false switched off,
 * missing means the built-in detection decides.
 */
export type ModelCapability = { type: ModelType; isUserSelected?: boolean }

export type Model = Record<'id' | 'provider' | 'name' | 'group', string> &
  Maybe<'owned_by' | 'description', string> &
  Maybe<'contextWindow' | 'maxContextTokens', number> &
  Partial<{
    capabilities: ModelCapability[]
    /** @deprecated replaced by `capabilities` */
    type: ModelType[]
    pricing: ModelPricing
    endpoint_type: EndpointType
    supported_endpoint_types: EndpointType[]
    /** Whether the stream sends text as increments rather than the full text so far. */
    supported_text_delta: boolean
  }>

// ---------------------------------------------------------------------------------------------
// App, interface and translation
// ---------------------------------------------------------------------------------------------

export enum ThemeMode {
  light = 'light',
  dark = 'dark',
  system = 'system'
}

/** Interface languages the app ships. */
export type LanguageVarious = 'zh-CN' | 'en-US'

/** A syntax-highlighting theme name; `auto` follows the app theme. */
export type CodeStyleVarious = string

/** What the main process reports about the installation and its folders. */
export type AppInfo = Record<
  | 'version'
  | 'appPath'
  | 'configPath'
  | 'appDataPath'
  | 'resourcesPath'
  | 'filesPath'
  | 'logsPath'
  | 'startupDiagnosticsPath'
  | 'arch'
  | 'installPath',
  string
> &
  Record<'isPackaged' | 'isPortable', boolean>

/** A keyboard shortcut; `shortcut` holds key names such as `['CommandOrControl', 'Shift', 'F']`. */
export type Shortcut = { key: string; shortcut: string[] } & Record<'editable' | 'enabled' | 'system', boolean>

/** Connection details of one model on one provider. */
export type ApiClient = Record<'model' | 'provider' | 'apiKey' | 'baseURL', string> & { apiVersion?: string }

export type GenerateImageParams = Record<'model' | 'prompt' | 'imageSize', string> &
  Maybe<'negativePrompt' | 'seed' | 'quality', string> &
  Maybe<'numInferenceSteps' | 'guidanceScale', number> & { batchSize: number } & Partial<{
    signal: AbortSignal
    promptEnhancement: boolean
    personGeneration: PersonGeneration
  }>

export type GenerateImageResponse = { type: 'url' | 'base64'; images: string[] }

/** A lower-case language tag such as `zh-cn` or `en-us`; any string, so custom languages fit. */
export type TranslateLanguageCode = string

/** A language offered for translation; `langCode` identifies it. */
export type TranslateLanguage = Record<'value' | 'emoji', string> & {
  langCode: TranslateLanguageCode
  label: () => string
}

/** A past translation (Dexie `translate_history`). */
export type TranslateHistory = Record<'id' | 'sourceText' | 'targetText' | 'createdAt', string> &
  Record<'sourceLanguage' | 'targetLanguage', TranslateLanguageCode> & { star?: boolean }

export type CustomTranslateLanguage = Pick<TranslateLanguage, 'langCode' | 'value' | 'emoji'> & { id: string }

export type SidebarIcon = 'projects' | 'mcp' | 'openclaw' | 'git'

/** A Redux action mirrored between windows; `meta.fromSync` marks one replayed from another window. */
export type StoreSyncAction = { type: string; payload: any; meta?: { fromSync?: boolean; source?: string } }

export type MathEngine = 'none' | 'KaTeX' | 'MathJax'

// ---------------------------------------------------------------------------------------------
// Web search and memory
// ---------------------------------------------------------------------------------------------

/** One page found by a search. Saved citation blocks of older chats still hold this shape. */
export type WebSearchProviderResult = Record<'title' | 'content' | 'url', string>

export type WebSearchProviderResponse = { query?: string; results: WebSearchProviderResult[] }

/** A URL source reported by the AI SDK, without its discriminator. */
export type AISDKWebSearchResult = Omit<Extract<LanguageModelV2Source, { sourceType: 'url' }>, 'sourceType'>

/** Search results in whichever shape the source delivered them. */
export type WebSearchResults =
  | any[]
  | GroundingMetadata
  | WebSearchProviderResponse
  | Array<OpenAI.Chat.Completions.ChatCompletionMessage.Annotation.URLCitation>
  | Array<OpenAI.Responses.ResponseOutputText.URLCitation>
  | Array<WebSearchResultBlock>
  | Array<AISDKWebSearchResult>

/** Who produced a set of search results: our own search, or a vendor's built-in search. */
export enum WebSearchSource {
  WEBSEARCH = 'websearch',
  OPENAI = 'openai',
  OPENAI_RESPONSE = 'openai-response',
  OPENROUTER = 'openrouter',
  ANTHROPIC = 'anthropic',
  GEMINI = 'gemini',
  PERPLEXITY = 'perplexity',
  QWEN = 'qwen',
  HUNYUAN = 'hunyuan',
  ZHIPU = 'zhipu',
  GROK = 'grok',
  AISDK = 'ai-sdk'
}

export type WebSearchResponse = { results?: WebSearchResults; source: WebSearchSource }

/** A remembered fact cited by a reply (citation blocks of older chats store it). */
export type MemoryItem = Record<'id' | 'memory', string> &
  Maybe<'hash' | 'createdAt' | 'updatedAt', string> & { score?: number; metadata?: Record<string, any> }

/** What tools and searches contributed to a reply. */
export type ExternalToolResult = Partial<{
  mcpTools: MCPTool[]
  toolUse: MCPToolResponse[]
  webSearch: WebSearchResponse
  memories: MemoryItem[]
}>

// ---------------------------------------------------------------------------------------------
// MCP servers, tools and resources
// ---------------------------------------------------------------------------------------------

/** Optional text fields of an MCP server entry. */
type McpServerTextFields =
  | 'description'
  | 'baseUrl'
  | 'command'
  | 'registryUrl'
  /** Who lists the server (ModelScope, Higress, ...), its page there and its logo. */
  | 'provider'
  | 'providerUrl'
  | 'logoUrl'
  /** Version and unpacked location of a DXT package. */
  | 'dxtVersion'
  | 'dxtPath'
  /** Documentation or home page. */
  | 'reference'
  | 'searchKey'

/** Optional flags of an MCP server entry. */
type McpServerFlags =
  | 'longRunning'
  /** A built-in server that needs configuring before it can run. */
  | 'shouldConfig'
  /** Whether the user confirmed they trust the server. */
  | 'isTrusted'

/** Optional lists of tool names: switched off, and never auto-approved. */
type McpServerToolLists = 'disabledTools' | 'disabledAutoApproveTools'

export interface MCPServer
  extends Maybe<McpServerTextFields, string>,
    Maybe<'trustedAt' | 'installedAt', number>,
    Maybe<McpServerFlags, boolean>,
    Maybe<McpServerToolLists | 'args' | 'tags', string[]>,
    /** `headers` are extra HTTP headers for remote servers. */
    Maybe<'env' | 'headers', Record<string, string>> {
  id: string
  /** Usually unique; used as the server's key. */
  name: string
  origin?: 'workspace-mcp'
  type?: 'inMemory' | McpServerType
  oauth?: false | Record<string, string>
  /** Request timeout in seconds (60 when unset). */
  timeout?: number
  configSample?: MCPConfigSample
  isActive: boolean
  /** builtin, manual, protocol, ... */
  installSource?: MCPServerInstallSource
}

/** `{ key: 'slug' }` becomes `{ key: '@easyidea/slug' }`, keeping the literal types. */
function inEasyIdeaScope<const T extends Record<string, string>>(
  slugs: T
): { readonly [K in keyof T]: `@easyidea/${T[K]}` } {
  return Object.fromEntries(Object.entries(slugs).map(([key, slug]) => [key, `@easyidea/${slug}`])) as {
    readonly [K in keyof T]: `@easyidea/${T[K]}`
  }
}

/** The servers that ship with the app, keyed by a short name. */
export const BuiltinMCPServerNames = inEasyIdeaScope({
  mcpAutoInstall: 'mcp-auto-install',
  memory: 'memory',
  sequentialThinking: 'sequentialthinking',
  braveSearch: 'brave-search',
  fetch: 'fetch',
  academicSearch: 'academic-search',
  citationQa: 'citation-qa',
  filesystem: 'filesystem',
  difyKnowledge: 'dify-knowledge',
  python: 'python',
  didiMCP: 'didi-mcp',
  browser: 'browser',
  playwright: 'playwright',
  latexInstaller: 'latex-installer',
  researchIndexInspector: 'research-index-inspector',
  nowledgeMem: 'nowledge-mem',
  remoteWorkspace: 'remote-workspace',
  hub: 'hub'
})

export type BuiltinMCPServerName = (typeof BuiltinMCPServerNames)[keyof typeof BuiltinMCPServerNames]

export const BuiltinMCPServerNamesArray: BuiltinMCPServerName[] = Object.values(BuiltinMCPServerNames)

const builtinServerNames = new Set<string>(BuiltinMCPServerNamesArray)

export const isBuiltinMCPServerName = (name: string): name is BuiltinMCPServerName => builtinServerNames.has(name)

export type BuiltinMCPServer = MCPServer & { type: 'inMemory'; name: BuiltinMCPServerName }

export const isBuiltinMCPServer = (server: MCPServer): server is BuiltinMCPServer =>
  server.type === 'inMemory' && isBuiltinMCPServerName(server.name)

/** A prompt template an MCP server offers. */
export type MCPPrompt = Record<'id' | 'name' | 'serverId' | 'serverName', string> & {
  description?: string
  arguments?: Array<{ name: string; description?: string; required?: boolean }>
}

/** MCP configuration sent to the main process. */
export type MCPConfig = {
  servers: MCPServer[]
  builtinOverrides: Record<string, BuiltinMcpOverride>
} & Record<'isUvInstalled' | 'isBunInstalled', boolean>

export type MCPToolResponseStatus = 'pending' | 'invoking' | 'streaming' | 'done' | 'error' | 'cancelled'

/** What every tool call record carries. */
interface ToolResponseCore {
  /** Unique per call. */
  id: string
  tool: MCPTool | BaseTool
  arguments: Record<string, unknown> | Array<Record<string, unknown>> | string | undefined
  status: MCPToolResponseStatus
  response?: any
  /** The JSON of the arguments received so far while they stream in. */
  partialArguments?: string
}

/** A call written as text by a model without native tool calling. */
export interface ToolUseResponse extends ToolResponseCore {
  toolUseId: string
}

/** A native tool call; Gemini may leave the id out. */
export interface ToolCallResponse extends ToolResponseCore {
  toolCallId?: string
}

/** A call of an MCP tool; it may also belong to a parent call (sub-agents). */
export interface MCPToolResponse
  extends Omit<ToolUseResponse | ToolCallResponse, 'tool'>,
    Maybe<'toolCallId' | 'toolUseId' | 'parentToolUseId', string> {
  tool: MCPTool
}

/** A call of a built-in tool; these always carry the provider's call id. */
export interface NormalToolResponse extends Omit<ToolCallResponse, 'tool'> {
  tool: BaseTool
  toolCallId: string
  parentToolUseId?: string
}

/** One piece of a tool result: text, binary data (base64) or an embedded resource. */
export type MCPToolResultContent = { type: 'text' | 'image' | 'audio' | 'resource' } & Maybe<
  'text' | 'data' | 'mimeType',
  string
> & { resource?: Maybe<'uri' | 'text' | 'mimeType' | 'blob', string> }

export type MCPCallToolResponse = { content: MCPToolResultContent[]; isError?: boolean }

export interface MCPResource extends Maybe<'description' | 'mimeType' | 'text' | 'blob', string> {
  serverId: string
  serverName: string
  uri: string
  name: string
  size?: number
}

export type GetResourceResponse = { contents: MCPResource[] }

// ---------------------------------------------------------------------------------------------
// Messages and requests
// ---------------------------------------------------------------------------------------------

/** A saved snippet the user can insert into the input box; times are epoch milliseconds. */
export type QuickPhrase = Record<'id' | 'title' | 'content', string> &
  Record<'createdAt' | 'updatedAt', number> & { order?: number }

/** One numbered source a reply cites. */
export type Citation = { number: number; url: string } & Maybe<'title' | 'hostname' | 'content' | 'type', string> & {
    showFavicon?: boolean
    metadata?: Record<string, any>
  }

export type FetchChatCompletionRequestOptions = Partial<{
  signal: AbortSignal
  timeout: number
  headers: Record<string, string>
}>

/** Fields every chat-completion request accepts. */
type ChatCompletionBase = Maybe<
  'agentOverride' | 'topicId' | 'sessionId' | 'projectId' | 'workingDirectory' | 'surfaceSessionKey',
  string
> & {
  assistant: Assistant
  requestOptions?: FetchChatCompletionRequestOptions
  onChunkReceived: (chunk: Chunk) => void | Promise<void>
  uiMessages?: Message[]
  moduleKey?: ProjectModuleKey
  mcpServers?: MCPServer[]
  memory?: OpenCodeMemoryConversationConfig
  chatMode?: 'vibe' | 'plan'
  surface?: 'assistant' | 'research-claw'
  /** Set when the request came in through a chat channel (Feishu, DingTalk). */
  remoteChannel?: 'feishu' | 'dingtalk'
  remoteConversationId?: string
}

/**
 * A request carries either a message list or a plain prompt string, never both. The prompt is
 * kept a plain string on purpose: the SDK's own prompt type also accepts messages, which would
 * make the two cases impossible to tell apart (vercel/ai#8363).
 */
export type FetchChatCompletionParams =
  | (ChatCompletionBase & { messages: StreamTextParams['messages']; prompt?: never })
  | (ChatCompletionBase & { messages?: never; prompt: string })

// ---------------------------------------------------------------------------------------------
// Type helpers
// ---------------------------------------------------------------------------------------------

/** `T` without `undefined` (unlike `NonNullable`, `null` stays). */
export type NotUndefined<T> = T extends undefined ? never : T

/** A colour as written in CSS, checked with {@link isHexColor} where it matters. */
export type HexColor = string

/** `#rgb` or `#rrggbb`, any case. */
export const isHexColor = (value: string): value is HexColor => /^#(?:[0-9a-f]{3}){1,2}$/i.test(value)
