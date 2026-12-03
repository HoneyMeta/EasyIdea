/**
 * How the hub reaches the real MCP servers: through MCPService, by `serverId__toolName` id. The hub also
 * accepts JavaScript names (`githubSearchRepos`); the name mapping is kept per request context, because API
 * requests can restrict which servers and tools are visible.
 */
import { getMcpRequestContextKey } from '@main/services/mcp/McpRequestContext'
import mcpService from '@main/services/MCPService'
import type { MCPCallToolResponse, MCPTool } from '@types'

import { nameTools, type ToolIdentity, toolIdFor, type ToolNames } from './catalog'

const namesByContext = new Map<string, ToolNames>()

export const listAllTools = (): Promise<MCPTool[]> => mcpService.listAllActiveServerTools()

/** Remembers the names of `tools` for the current request context. */
export function rememberToolNames(tools: ToolIdentity[]): void {
  namesByContext.set(getMcpRequestContextKey(), nameTools(tools))
}

/** The hub addresses tools as `serverId__toolName`. */
export const identityOf = ({ serverId, serverName, name }: MCPTool): ToolIdentity => ({
  id: [serverId, name].join('__'),
  serverName,
  toolName: name
})

export function forgetToolNames(): void {
  namesByContext.delete(getMcpRequestContextKey())
}

async function refreshToolNames(): Promise<ToolNames> {
  rememberToolNames((await listAllTools()).map(identityOf))
  return namesByContext.get(getMcpRequestContextKey())!
}

/** The text of an error result, which becomes the thrown message. */
function failureText(result: MCPCallToolResponse): string {
  const block = result.content?.find((part) => part.type === 'text' && part.text)
  return block?.text ?? 'Tool execution failed'
}

/** What a script gets back from a tool: the first text block (parsed when it is JSON), else the raw content. */
function resultValue(result: MCPCallToolResponse): unknown {
  if (!result.content?.length) return null
  const block = result.content.find((part) => part.type === 'text')
  if (!block?.text) return result.content
  try {
    return JSON.parse(block.text)
  } catch {
    return block.text
  }
}

/**
 * Calls a tool by JavaScript name or by id. An unknown name triggers one refresh of the tool list (servers may
 * have changed) before giving up. Error results are thrown.
 */
export async function callMcpTool(nameOrId: string, params: unknown, callId?: string): Promise<unknown> {
  const known = namesByContext.get(getMcpRequestContextKey()) ?? (await refreshToolNames())
  const toolId = toolIdFor(known, nameOrId) ?? toolIdFor(await refreshToolNames(), nameOrId)
  if (!toolId) throw new Error(`Tool not found: ${nameOrId}`)

  const outcome = await mcpService.callToolById(toolId, params, callId)
  if (outcome.isError) throw new Error(failureText(outcome))
  return resultValue(outcome)
}

export const abortMcpTool = async (callId: string): Promise<boolean> => mcpService.abortTool(callId)
