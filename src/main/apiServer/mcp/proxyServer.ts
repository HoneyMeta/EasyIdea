/**
 * An MCP server that stands in for one of the user's configured MCP servers.
 *
 * OpenCode only speaks to MCP servers over the network, so project chat reaches EasyIdea's in-process
 * servers (and any other configured one) through `/v1/mcps/:server_id/mcp`. Tool listing and tool calls
 * are forwarded to the real server through MCPService, which owns the connections.
 */
import mcpService from '@main/services/MCPService'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { MCPServer } from '@types'

import { loggerService } from '../../services/LoggerService'
import { readConfiguredServers } from '../../services/mcp/configuredServers'

const log = loggerService.withContext('ApiServerMcpProxy')

/** The request field the proxy route stamps with the target server's id. */
export const TARGET_SERVER_META = 'serverId'

type WithMeta = { params?: { _meta?: Record<string, unknown> } }

export function createProxyServer(target: MCPServer): Server {
  const proxy = new Server({ name: target.name, version: '0.1.0' }, { capabilities: { tools: {} } })

  /** The connection for the server a request names (by id or name), falling back to this proxy's target. */
  const connectionFor = async (request: WithMeta) => {
    const wanted = String(request.params?._meta?.[TARGET_SERVER_META] ?? target.id)
    const configured = (await readConfiguredServers()).find((server) => server.id === wanted || server.name === wanted)
    if (!configured) throw new Error(`Server not found: ${wanted}`)
    return mcpService.initClient(configured)
  }

  proxy.setRequestHandler(ListToolsRequestSchema, async (request) => {
    log.debug('Forwarding tools/list', { target: target.id })
    return (await connectionFor(request)).listTools()
  })
  proxy.setRequestHandler(CallToolRequestSchema, async (request) => {
    log.debug('Forwarding tools/call', { target: target.id, tool: request.params.name })
    return (await connectionFor(request)).callTool(request.params)
  })
  return proxy
}
