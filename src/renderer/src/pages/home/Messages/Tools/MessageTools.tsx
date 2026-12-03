/**
 * Picks the card for a tool block: MCP calls get the MCP card; the removed builtin web search (as older
 * saved messages hold it) a status line, or nothing when the provider searched itself; every other
 * tool, including the other `builtin_` ones, the OpenCode tool card.
 *
 * The call sits in `metadata.rawMcpToolResponse` for every kind of tool; the field name is stored data.
 */
import type { NormalToolResponse } from '@renderer/types'
import type { ToolMessageBlock } from '@renderer/types/newMessage'

import { MessageAgentTools } from './MessageAgentTools'
import MessageMcpTool from './MessageMcpTool'
import { MessageWebSearchToolTitle } from './MessageWebSearch'

const WEB_SEARCH_TOOLS = new Set(['builtin_web_search', 'builtin_web_search_preview'])

export default function MessageTools({ block }: { block: ToolMessageBlock }) {
  const call = block.metadata?.rawMcpToolResponse
  if (!call) return null
  if (call.tool.type === 'mcp') return <MessageMcpTool block={block} />

  if (WEB_SEARCH_TOOLS.has(call.tool.name)) {
    return call.tool.type === 'provider' ? null : (
      <MessageWebSearchToolTitle toolResponse={call as NormalToolResponse} />
    )
  }

  return <MessageAgentTools call={call as NormalToolResponse} createdAt={block.createdAt} updatedAt={block.updatedAt} />
}
