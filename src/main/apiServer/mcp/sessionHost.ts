/**
 * Serves MCP servers to HTTP clients over the Streamable HTTP transport, one transport per client session.
 *
 * A request carrying a known `mcp-session-id` goes to that session's transport. Any other request gets a
 * fresh server and transport; the transport registers itself under the session id it hands out when the
 * client initialises, and forgets it when it closes. All three MCP endpoints of the API server (the user's
 * servers, EasyIdea's domain tools, ResearchClaw's remote-notify tools) are built on this.
 */
import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

import type { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp'
import type { JSONRPCMessage, JSONRPCRequest } from '@modelcontextprotocol/sdk/types'
import { isJSONRPCRequest, JSONRPCMessageSchema } from '@modelcontextprotocol/sdk/types'
import type { Request, Response } from 'express'

import { loggerService } from '../../services/LoggerService'

const log = loggerService.withContext('ApiServerMcpSessions')

interface Session {
  server: Server
  transport: StreamableHTTPServerTransport
}

/** A JSON-RPC request whose `params` object is guaranteed to exist. */
export type McpRequestMessage = JSONRPCRequest & { params: NonNullable<JSONRPCRequest['params']> }

export interface DeliverOptions {
  /** Builds the MCP server for a request that does not belong to a known session. */
  open: () => Server
  /** Adjusts each JSON-RPC request before the transport sees it. */
  decorate?: (message: McpRequestMessage) => void
  /** Runs the delivery inside some request-scoped context. */
  within?: (deliver: () => Promise<void>) => Promise<void>
}

export function sessionIdOf(req: Request): string | undefined {
  const value = req.headers['mcp-session-id']
  return typeof value === 'string' && value ? value : undefined
}

/** Header names lower-cased, single-valued headers only. */
export function plainHeaders(req: Request): Record<string, string> {
  const singleValued = Object.entries(req.headers).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string'
  )
  return Object.fromEntries(singleValued.map(([name, value]) => [name.toLowerCase(), value]))
}

/**
 * The JSON-RPC messages of a request body (one message or a batch). A bodyless request (OpenCode opens
 * its notification stream with a plain GET) yields `undefined`, which the transport handles itself.
 */
export function readMessages(body: unknown, decorate?: DeliverOptions['decorate']): JSONRPCMessage[] | undefined {
  if (body === undefined) return undefined
  const messages = (Array.isArray(body) ? body : [body]).map((item) => JSONRPCMessageSchema.parse(item))
  messages.filter(isJSONRPCRequest).forEach((request) => {
    request.params ??= {}
    decorate?.(request as McpRequestMessage)
  })
  return messages
}

export class McpSessionHost {
  private readonly sessions = new Map<string, Session>()

  constructor(
    private readonly name: string,
    private readonly onSessionClosed?: (sessionId: string) => void
  ) {}

  /** Hands one HTTP request to the right transport. */
  async deliver(req: Request, res: Response, options: DeliverOptions): Promise<void> {
    const session = await this.sessionFor(sessionIdOf(req), options.open)
    const messages = readMessages(req.body, options.decorate)
    const run = () => session.transport.handleRequest(req as IncomingMessage, res as ServerResponse, messages)
    await (options.within ? options.within(run) : run())
  }

  /** Ends a session at the client's request. Resolves to whether such a session was open. */
  async close(sessionId: string | undefined): Promise<boolean> {
    const session = sessionId ? this.sessions.get(sessionId) : undefined
    if (!sessionId || !session) return false
    this.sessions.delete(sessionId)
    await session.transport
      .close()
      .catch((error: unknown) => log.warn(`Closing a ${this.name} session failed`, { error }))
    return true
  }

  private forget(sessionId: string | undefined): void {
    if (!sessionId) return
    this.sessions.delete(sessionId)
    this.onSessionClosed?.(sessionId)
    log.debug(`${this.name} session closed`, { sessionId })
  }

  private async sessionFor(sessionId: string | undefined, open: () => Server): Promise<Session> {
    const known = sessionId ? this.sessions.get(sessionId) : undefined
    if (known) return known

    const server = open()
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: randomUUID,
      onsessioninitialized: (id) => {
        this.sessions.set(id, { server, transport })
      }
    })
    // Set before connect(): the SDK chains its own close handling after this one.
    transport.onclose = () => this.forget(transport.sessionId)
    await server.connect(transport)
    return { server, transport }
  }
}
