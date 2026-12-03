/**
 * Relays tool calls as EasyIdea tool chunks: a call becomes MCP_TOOL_PENDING, its result or error
 * MCP_TOOL_COMPLETE (with status 'done' or 'error'). Images in an MCP-style result are reported as an
 * image as well. ApiService feeds it the tool events of an OpenCode run.
 *
 * Open calls are kept in one table for all relays, so a result is matched to its call even when
 * another relay reported the call; a call leaves the table with its result or error.
 */
import { loggerService } from '@logger'
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import type { BaseTool, MCPTool, MCPToolResponse, NormalToolResponse } from '@renderer/types'
import type { Chunk } from '@renderer/types/chunk'
import { ChunkType } from '@renderer/types/chunk'
import type { ToolSet, TypedToolCall, TypedToolError, TypedToolResult } from 'ai'

const log = loggerService.withContext('ToolCallChunkHandler')

type OpenCall = { toolCallId: string; toolName: string; args: unknown; tool: BaseTool }

const openCalls = new Map<string, OpenCall>()

/** A tool known only by name: run by the provider, or one of EasyIdea's builtin_ tools. */
const namedTool = (toolCallId: string, name: string, type: 'provider' | 'builtin'): BaseTool =>
  ({ id: toolCallId, name, description: name, type }) as BaseTool

/** `data:` URLs of the images in a result shaped like an MCP CallToolResult. */
function imagesIn(output: unknown): string[] {
  if (!output) return []
  const parsed = CallToolResultSchema.safeParse(output)
  if (!parsed.success) return []
  return parsed.data.content.flatMap((item) =>
    item.type === 'image' ? [`data:${item.mimeType ?? 'image/png'};base64,${item.data}`] : []
  )
}

export class ToolCallChunkHandler {
  /**
   * @param onChunk receives the tool chunks
   * @param mcpTools tools the client runs itself; a call naming one of them reports that tool
   */
  constructor(
    private readonly onChunk: (chunk: Chunk) => void,
    private readonly mcpTools: MCPTool[]
  ) {}

  private toolFor(toolCallId: string, toolName: string, providerExecuted?: boolean): BaseTool {
    if (providerExecuted) return namedTool(toolCallId, toolName, 'provider')
    if (toolName.startsWith('builtin_')) return namedTool(toolCallId, toolName, 'builtin')
    return this.mcpTools.find((candidate) => candidate.id === toolName) ?? namedTool(toolCallId, toolName, 'provider')
  }

  handleToolCall(call: { type: 'tool-call' } & TypedToolCall<ToolSet>): void {
    const { toolCallId, toolName, input, providerExecuted } = call
    if (!toolCallId || !toolName) {
      log.warn('Tool call without an id or a name; ignored')
      return
    }
    const tool = this.toolFor(toolCallId, toolName, providerExecuted)
    // an id that is still open keeps its first entry
    if (!openCalls.has(toolCallId)) openCalls.set(toolCallId, { toolCallId, toolName, args: input, tool })
    const response: MCPToolResponse | NormalToolResponse = {
      id: toolCallId,
      tool,
      arguments: input,
      status: 'pending',
      toolCallId
    }
    this.onChunk({ type: ChunkType.MCP_TOOL_PENDING, responses: [response] })
  }

  handleToolResult(result: { type: 'tool-result' } & TypedToolResult<ToolSet>): void {
    const { toolCallId, input, output } = result
    if (!toolCallId) {
      log.warn('Tool result without a call id; ignored')
      return
    }
    const call = this.takeOpenCall(toolCallId)
    if (!call) return
    const response: MCPToolResponse | NormalToolResponse = {
      id: call.toolCallId,
      tool: call.tool,
      arguments: input,
      status: 'done',
      response: output,
      toolCallId
    }
    this.onChunk({ type: ChunkType.MCP_TOOL_COMPLETE, responses: [response] })
    const images = imagesIn(output)
    if (images.length === 0) return
    this.onChunk({ type: ChunkType.IMAGE_CREATED })
    this.onChunk({ type: ChunkType.IMAGE_COMPLETE, image: { type: 'base64', images } })
  }

  handleToolError(failure: { type: 'tool-error' } & TypedToolError<ToolSet>): void {
    const { toolCallId, input, error } = failure
    const call = this.takeOpenCall(toolCallId)
    if (!call) return
    const response: MCPToolResponse | NormalToolResponse = {
      id: toolCallId,
      tool: call.tool,
      arguments: input,
      status: 'error',
      response: error,
      toolCallId
    }
    this.onChunk({ type: ChunkType.MCP_TOOL_COMPLETE, responses: [response] })
  }

  /** Removes and returns the open call; a call that is not open is logged. */
  private takeOpenCall(toolCallId: string): OpenCall | undefined {
    const call = openCalls.get(toolCallId)
    if (!call) {
      log.warn(`No open tool call ${toolCallId}`)
      return undefined
    }
    openCalls.delete(toolCallId)
    return call
  }
}
