/**
 * Events of a streamed model response, as produced by the AI-core adapters
 * and consumed by the message stream callbacks. Every chunk is
 * `{ type: ChunkType.X, ...payload }`; the payloads are listed once in
 * {@link ChunkPayloads}; pick one chunk type with `Extract<Chunk, { type: ChunkType.X }>`.
 */
import type {
  ExternalToolResult,
  MCPTool,
  MCPToolResponse,
  NormalToolResponse,
  ToolUseResponse,
  WebSearchResponse
} from '.'
import type { Response, ResponseError } from './newMessage'
import type { SdkToolCall } from './sdk'

export enum ChunkType {
  BLOCK_CREATED = 'block_created',
  BLOCK_IN_PROGRESS = 'block_in_progress',
  EXTERNEL_TOOL_IN_PROGRESS = 'externel_tool_in_progress',
  WEB_SEARCH_IN_PROGRESS = 'web_search_in_progress',
  WEB_SEARCH_COMPLETE = 'web_search_complete',
  MCP_TOOL_CREATED = 'mcp_tool_created',
  MCP_TOOL_PENDING = 'mcp_tool_pending',
  MCP_TOOL_IN_PROGRESS = 'mcp_tool_in_progress',
  MCP_TOOL_COMPLETE = 'mcp_tool_complete',
  /** Tool-call arguments arriving piece by piece. */
  MCP_TOOL_STREAMING = 'mcp_tool_streaming',
  EXTERNEL_TOOL_COMPLETE = 'externel_tool_complete',
  LLM_RESPONSE_CREATED = 'llm_response_created',
  LLM_RESPONSE_IN_PROGRESS = 'llm_response_in_progress',
  TEXT_START = 'text.start',
  TEXT_DELTA = 'text.delta',
  TEXT_COMPLETE = 'text.complete',
  AUDIO_START = 'audio.start',
  AUDIO_DELTA = 'audio.delta',
  AUDIO_COMPLETE = 'audio.complete',
  IMAGE_CREATED = 'image.created',
  IMAGE_DELTA = 'image.delta',
  IMAGE_COMPLETE = 'image.complete',
  THINKING_START = 'thinking.start',
  THINKING_DELTA = 'thinking.delta',
  THINKING_COMPLETE = 'thinking.complete',
  LLM_WEB_SEARCH_IN_PROGRESS = 'llm_websearch_in_progress',
  LLM_WEB_SEARCH_COMPLETE = 'llm_websearch_complete',
  LLM_RESPONSE_COMPLETE = 'llm_response_complete',
  BLOCK_COMPLETE = 'block_complete',
  ERROR = 'error',
  SEARCH_IN_PROGRESS_UNION = 'search_in_progress_union',
  SEARCH_COMPLETE_UNION = 'search_complete_union',
  VIDEO_SEARCHED = 'video.searched',
  IMAGE_SEARCHED = 'image.searched'
}

type ToolResponses = MCPToolResponse[] | NormalToolResponse[]
type NoPayload = Record<never, never>

/** Payload of each chunk type (everything except `type`). */
interface ChunkPayloads {
  /** Block bookkeeping; carries no content. */
  [ChunkType.BLOCK_CREATED]: NoPayload
  [ChunkType.BLOCK_IN_PROGRESS]: { response?: Response }
  /** Every block has been produced (mostly for non-streaming responses). */
  [ChunkType.BLOCK_COMPLETE]: { response?: Response; error?: ResponseError }

  /** External tools: web search, knowledge bases, MCP servers. */
  [ChunkType.EXTERNEL_TOOL_IN_PROGRESS]: NoPayload
  [ChunkType.EXTERNEL_TOOL_COMPLETE]: { external_tool: ExternalToolResult }
  [ChunkType.WEB_SEARCH_IN_PROGRESS]: NoPayload
  [ChunkType.WEB_SEARCH_COMPLETE]: { web_search: WebSearchResponse; chunk_id?: number }
  /** Knowledge-base and/or web search, reported together. */
  [ChunkType.SEARCH_IN_PROGRESS_UNION]: NoPayload
  [ChunkType.SEARCH_COMPLETE_UNION]: NoPayload

  /** The model asked for tool calls. */
  [ChunkType.MCP_TOOL_CREATED]: {
    tool_calls?: SdkToolCall[]
    tool_use_responses?: (Omit<ToolUseResponse, 'tool'> & { tool: MCPTool })[]
  }
  [ChunkType.MCP_TOOL_PENDING]: { responses: ToolResponses }
  [ChunkType.MCP_TOOL_IN_PROGRESS]: { responses: ToolResponses }
  [ChunkType.MCP_TOOL_COMPLETE]: { responses: ToolResponses }
  [ChunkType.MCP_TOOL_STREAMING]: { responses: (MCPToolResponse | NormalToolResponse)[] }

  /** Response lifecycle; `created` announces the block type about to start. */
  [ChunkType.LLM_RESPONSE_CREATED]: { response?: Response }
  [ChunkType.LLM_RESPONSE_IN_PROGRESS]: { response?: Response }
  /** End of the stream. */
  [ChunkType.LLM_RESPONSE_COMPLETE]: { response?: Response }

  [ChunkType.TEXT_START]: { chunk_id?: number }
  [ChunkType.TEXT_DELTA]: { text: string; chunk_id?: number }
  [ChunkType.TEXT_COMPLETE]: { text: string; chunk_id?: number }

  [ChunkType.AUDIO_START]: NoPayload
  [ChunkType.AUDIO_DELTA]: { audio: string }
  [ChunkType.AUDIO_COMPLETE]: NoPayload

  [ChunkType.IMAGE_CREATED]: NoPayload
  [ChunkType.IMAGE_DELTA]: { image: { type: 'base64'; images: string[] } }
  [ChunkType.IMAGE_COMPLETE]: { image?: { type: 'url' | 'base64'; images: string[] } }

  [ChunkType.THINKING_START]: NoPayload
  [ChunkType.THINKING_DELTA]: { text: string; thinking_millsec?: number }
  [ChunkType.THINKING_COMPLETE]: { text: string; thinking_millsec?: number }

  /** Search done by the model itself (built-in web search). */
  [ChunkType.LLM_WEB_SEARCH_IN_PROGRESS]: NoPayload
  [ChunkType.LLM_WEB_SEARCH_COMPLETE]: { llm_web_search: WebSearchResponse }

  [ChunkType.ERROR]: { error: ResponseError }

  /** Media found by a knowledge-base search. */
  [ChunkType.VIDEO_SEARCHED]: { video?: { type: 'url' | 'path'; content: string }; metadata?: Record<string, any> }
  [ChunkType.IMAGE_SEARCHED]: { content: string; metadata: Record<string, any> }
}

/** The chunk whose `type` is `K`. */
type ChunkOf<K extends ChunkType> = { type: K } & ChunkPayloads[K]

/** Any chunk. */
export type Chunk = { [K in ChunkType]: ChunkOf<K> }[ChunkType]
