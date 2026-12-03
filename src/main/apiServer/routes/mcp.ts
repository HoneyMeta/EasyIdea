/**
 * `ALL /v1/mcps/:server_id/mcp`: one configured MCP server, served over Streamable HTTP.
 *
 * Project chat lists EasyIdea's built-in servers (and the user's in-memory ones) to OpenCode with this
 * URL. The `x-ei-*` headers narrow what the forwarded calls may touch (see McpRequestContext).
 */
import type { Request, Response } from 'express'
import express from 'express'

import { loggerService } from '../../services/LoggerService'
import { readConfiguredServers } from '../../services/mcp/configuredServers'
import { type McpRequestContextValue, runWithMcpRequestContext } from '../../services/mcp/McpRequestContext'
import { createProxyServer, TARGET_SERVER_META } from '../mcp/proxyServer'
import { McpSessionHost, sessionIdOf } from '../mcp/sessionHost'

const log = loggerService.withContext('ApiServerMCPRoutes')

const CONTEXT_HEADERS = {
  allowedServerIds: 'x-ei-allowed-server-ids',
  allowedToolIds: 'x-ei-allowed-tool-ids',
  skillWorkdir: 'x-ei-skill-workdir',
  surface: 'x-ei-session-surface'
} as const

const headerText = (req: Request, name: string) => String(req.headers[name] ?? '').trim()

const headerList = (req: Request, name: string) =>
  headerText(req, name)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)

function requestContext(req: Request): McpRequestContextValue {
  return {
    allowedServerIds: headerList(req, CONTEXT_HEADERS.allowedServerIds),
    allowedToolIds: headerList(req, CONTEXT_HEADERS.allowedToolIds),
    skillWorkdir: headerText(req, CONTEXT_HEADERS.skillWorkdir) || undefined,
    surface: headerText(req, CONTEXT_HEADERS.surface) || undefined
  }
}

const UNKNOWN_SERVER = {
  success: false,
  error: { message: 'MCP server not found', type: 'not_found', code: 'server_not_found' }
}

const sessions = new McpSessionHost('MCP proxy')

async function serveConfiguredServer(req: Request, res: Response): Promise<void> {
  const serverId = req.params.server_id
  const target = (await readConfiguredServers()).find((server) => server.id === serverId)
  if (!target) {
    log.warn('Request for an MCP server that is not configured', { serverId })
    res.status(404).json(UNKNOWN_SERVER)
    return
  }

  // These proxies never push server-initiated messages: 405 tells a client to skip the SSE stream
  // (OpenCode logs anything else as a transport error). DELETE ends the client's session.
  if (req.method === 'GET') {
    res.status(405).set('Allow', 'POST, DELETE').end()
    return
  }
  if (req.method === 'DELETE') {
    const closed = await sessions.close(sessionIdOf(req))
    res.status(closed ? 200 : 404).end()
    return
  }

  const context = requestContext(req)
  log.debug('MCP proxy request', {
    serverId,
    sessionId: sessionIdOf(req),
    allowedServerIds: context.allowedServerIds,
    allowedToolIdsCount: context.allowedToolIds?.length ?? 0,
    surface: context.surface
  })
  await sessions.deliver(req, res, {
    open: () => createProxyServer(target),
    decorate: (message) => {
      message.params._meta = { ...message.params._meta, [TARGET_SERVER_META]: target.id }
    },
    within: (deliver) => runWithMcpRequestContext(context, deliver)
  })
}

export const mcpRoutes = express.Router()
mcpRoutes.all('/:server_id/mcp', serveConfiguredServer)
