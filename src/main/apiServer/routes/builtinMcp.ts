/**
 * EasyIdea's own MCP endpoints on the API server, each at `ALL <prefix>/mcp`:
 *
 * - `/v1/easyidea-domain/mcp`: the project/domain tools project chat gives OpenCode;
 * - `/v1/researchclaw-remote-notify/mcp`: lets a remote ResearchClaw run post progress back to the chat
 *   it came from (DingTalk and other channels).
 *
 * Both services read per-request settings from the HTTP headers (project id, working directory, remote
 * channel, ...), so every delivery runs inside the service's header scope.
 */
import { easyIdeaDomainMcpService } from '@main/services/EasyIdeaDomainMcpService'
import { researchClawRemoteNotifyMcpService } from '@main/services/ResearchClawRemoteNotifyMcpService'
import type { Server } from '@modelcontextprotocol/sdk/server/index.js'
import type { Request, Response, Router } from 'express'
import express from 'express'

import { loggerService } from '../../services/LoggerService'
import { McpSessionHost, plainHeaders } from '../mcp/sessionHost'

const log = loggerService.withContext('ApiServerBuiltinMcp')

interface BuiltinMcpEndpoint {
  /** Used in logs and in the error message, e.g. "EasyIdea domain". */
  label: string
  /** `error.code` of the 500 reply. */
  failureCode: string
  createServer: () => Server
  runWithRequestHeaders: <T>(headers: Record<string, string>, work: () => T) => T
  onSessionClosed?: (sessionId: string) => void
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

function builtinMcpRouter(endpoint: BuiltinMcpEndpoint): Router {
  const sessions = new McpSessionHost(endpoint.label, endpoint.onSessionClosed)

  const serve = async (req: Request, res: Response) => {
    try {
      const headers = plainHeaders(req)
      await sessions.deliver(req, res, {
        open: endpoint.createServer,
        within: (deliver) => endpoint.runWithRequestHeaders(headers, deliver)
      })
    } catch (error) {
      const what = `Failed to handle ${endpoint.label} MCP request`
      log.error(what, { error })
      const detail = { message: `${what}: ${errorText(error)}`, type: 'internal_error', code: endpoint.failureCode }
      res.status(500).json({ success: false, error: detail })
    }
  }
  return express.Router().all('/mcp', serve)
}

export const builtinMcpRoutes = {
  easyIdeaDomain: builtinMcpRouter({
    label: 'EasyIdea domain',
    failureCode: 'easyidea_domain_mcp_failed',
    createServer: () => easyIdeaDomainMcpService.createServer(),
    runWithRequestHeaders: (headers, work) => easyIdeaDomainMcpService.runWithRequestHeaders(headers, work),
    // The domain service keeps a per-session context override; drop it with the session.
    onSessionClosed: (sessionId) => easyIdeaDomainMcpService.clearSessionContextOverride(sessionId)
  }),
  researchClawRemoteNotify: builtinMcpRouter({
    label: 'ResearchClaw remote notify',
    failureCode: 'researchclaw_remote_notify_mcp_failed',
    createServer: () => researchClawRemoteNotifyMcpService.createServer(),
    runWithRequestHeaders: (headers, work) => researchClawRemoteNotifyMcpService.runWithRequestHeaders(headers, work)
  })
}
