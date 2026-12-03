/**
 * Chat messages and their content blocks, as stored in Redux and Dexie.
 *
 * A message only lists the ids of its blocks; each block is a separate
 * record whose `type` says what it holds. All string values below
 * (enum values, field names) are persisted and must not change.
 */
import type { ProviderMetadata } from 'ai'

import type {
  FileMetadata,
  GenerateImageResponse,
  MCPServer,
  MCPToolResponse,
  MemoryItem,
  Metrics,
  Model,
  NormalToolResponse,
  Usage,
  WebSearchResponse,
  WebSearchSource
} from '.'
import type { SerializedError } from './error'
import type { SelectedSkillReference } from './plugin'

/** What a block holds. */
export enum MessageBlockType {
  /** Placeholder before the first chunk tells what the block will be. */
  UNKNOWN = 'unknown',
  MAIN_TEXT = 'main_text',
  /** Model reasoning (e.g. Claude thinking, OpenAI o-series). */
  THINKING = 'thinking',
  TRANSLATION = 'translation',
  IMAGE = 'image',
  CODE = 'code',
  /** One tool call, MCP or built-in. */
  TOOL = 'tool',
  FILE = 'file',
  ERROR = 'error',
  /** Sources behind an answer: web search, grounding, knowledge, memories. */
  CITATION = 'citation',
  VIDEO = 'video'
}

/** Lifecycle of a block while its content streams in. */
export enum MessageBlockStatus {
  PENDING = 'pending',
  PROCESSING = 'processing',
  STREAMING = 'streaming',
  SUCCESS = 'success',
  ERROR = 'error',
  PAUSED = 'paused'
}

/** Fields every block has. */
export interface BaseMessageBlock {
  id: string
  /** Id of the message the block belongs to. */
  messageId: string
  type: MessageBlockType
  createdAt: string
  updatedAt?: string
  status: MessageBlockStatus
  model?: Model
  metadata?: Record<string, any>
  /** Serialised error (never a live Error object, so it can be stored). */
  error?: SerializedError
}

/** The fields each kind of block adds to the base fields. */
interface BlockFields {
  [MessageBlockType.UNKNOWN]: unknown
  [MessageBlockType.MAIN_TEXT]: {
    content: string
    /** Citation blocks (or sources) this text refers to. */
    citationReferences?: Array<Partial<{ citationBlockId: string; citationBlockSource: WebSearchSource }>>
  }
  [MessageBlockType.THINKING]: { content: string; thinking_millsec: number }
  [MessageBlockType.TRANSLATION]: {
    content: string
    /** `sourceBlockId` is the block that was translated. */
    targetLanguage: string
  } & Partial<Record<'sourceBlockId' | 'sourceLanguage', string>>
  [MessageBlockType.CODE]: Record<'content' | 'language', string>
  [MessageBlockType.IMAGE]: {
    /** `url` for a generated or linked image, `file` for an uploaded one. */
    url?: string
    file?: FileMetadata
    metadata?: BaseMessageBlock['metadata'] &
      Partial<{ prompt: string; negativePrompt: string; generateImageResponse: GenerateImageResponse }>
  }
  [MessageBlockType.TOOL]: {
    toolId: string
    toolName?: string
    arguments?: Record<string, any>
    content?: object | string
    metadata?: BaseMessageBlock['metadata'] & { rawMcpToolResponse?: NormalToolResponse | MCPToolResponse }
  }
  [MessageBlockType.FILE]: { file: FileMetadata }
  [MessageBlockType.ERROR]: unknown
  [MessageBlockType.CITATION]: Partial<{ response: WebSearchResponse; memories: MemoryItem[] }>
  /** `url` for a generated or linked video, `filePath` for an uploaded one. */
  [MessageBlockType.VIDEO]: Partial<Record<'url' | 'filePath', string>>
}

/** The block whose `type` is `K`. */
type BlockOf<K extends MessageBlockType> = BaseMessageBlock & { type: K } & BlockFields[K]

export type PlaceholderMessageBlock = BlockOf<MessageBlockType.UNKNOWN>
export type MainTextMessageBlock = BlockOf<MessageBlockType.MAIN_TEXT>
export type ThinkingMessageBlock = BlockOf<MessageBlockType.THINKING>
export type TranslationMessageBlock = BlockOf<MessageBlockType.TRANSLATION>
export type CodeMessageBlock = BlockOf<MessageBlockType.CODE>
export type ImageMessageBlock = BlockOf<MessageBlockType.IMAGE>
export type ToolMessageBlock = BlockOf<MessageBlockType.TOOL>
export type FileMessageBlock = BlockOf<MessageBlockType.FILE>
export type ErrorMessageBlock = BlockOf<MessageBlockType.ERROR>
export type CitationMessageBlock = BlockOf<MessageBlockType.CITATION>
export type VideoMessageBlock = BlockOf<MessageBlockType.VIDEO>

/** Any block. */
export type MessageBlock = { [K in MessageBlockType]: BlockOf<K> }[MessageBlockType]

/** User messages are complete as soon as they exist. */
export enum UserMessageStatus {
  SUCCESS = 'success'
}

export enum AssistantMessageStatus {
  PROCESSING = 'processing',
  PENDING = 'pending',
  SEARCHING = 'searching',
  SUCCESS = 'success',
  PAUSED = 'paused',
  ERROR = 'error'
}

/** A chat message: metadata plus the ids of its blocks, in display order. */
export type Message = Record<'id' | 'assistantId' | 'topicId' | 'createdAt', string> &
  /** For replies, `askId` is the id of the user message they answer. */
  Partial<Record<'updatedAt' | 'modelId' | 'askId', string>> & {
    role: 'system' | 'user' | 'assistant'
    status: AssistantMessageStatus | UserMessageStatus
    model?: Model
    /** `clear` marks a context reset in the conversation. */
    type?: 'clear'
    /** `useful` marks the answer the user picked among several replies. */
    useful?: boolean
    /** Models @-mentioned for this question. */
    mentions?: Model[]
    selectedSkills?: SelectedSkillReference[]
    /** @deprecated MCP servers are no longer stored per message. */
    enabledMCPs?: Array<MCPServer>
    usage?: Usage
    metrics?: Metrics
    /** How several replies to one question are laid out, and which one a folded layout shows. */
    multiModelMessageStyle?: 'fold' | 'horizontal' | 'vertical' | 'grid'
    foldSelected?: boolean
    blocks: Array<MessageBlock['id']>
    /** Raw provider metadata of the reply (not yet split per block). */
    providerMetadata?: ProviderMetadata
  }

/** Aggregated result of the legacy completion clients. */
export type Response = Partial<{
  text: string
  reasoning_content: string
  usage: Usage
  metrics: Metrics
  webSearch: WebSearchResponse
  mcpToolResponse: MCPToolResponse[]
  generateImage: GenerateImageResponse
  error: ResponseError
}>

/** Loosely typed: at runtime this may be an Error subclass instance. */
export type ResponseError = Record<string, any>
