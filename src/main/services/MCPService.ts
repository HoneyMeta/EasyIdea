/**
 * The MCP client side of the main process.
 *
 * One SDK `Client` is kept per server configuration and shared by everything that talks MCP: the renderer
 * (settings page, chat tools) over IPC, the local API server, and the built-in hub server. Tool, prompt and
 * resource listings are cached for a while; a server that announces a change drops its cached lists.
 */
import crypto from 'node:crypto'
import os from 'node:os'
import path from 'node:path'

import { loggerService } from '@logger'
import { getBinaryName } from '@main/utils/process'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import * as protocol from '@modelcontextprotocol/sdk/types.js'
import { nanoid } from '@reduxjs/toolkit'
import { HOME_EASYIDEA_DIR } from '@shared/config/constant'
import type { MCPProgressEvent, MCPServerLogEntry } from '@shared/config/types'
import { IpcChannel } from '@shared/IpcChannel'
import { buildFunctionCallToolName } from '@shared/mcp'
import type { GetResourceResponse, MCPCallToolResponse, MCPPrompt, MCPResource, MCPServer, MCPTool } from '@types'
import { isBuiltinMCPServerName, MCPToolInputSchema, MCPToolOutputSchema } from '@types'
import { app } from 'electron'
import { v4 as uuidv4 } from 'uuid'

import { CacheService } from './CacheService'
import { removeDxtServer, resolveDxtLaunchConfig } from './DxtService'
import { readConfiguredServers } from './mcp/configuredServers'
import { redactForLog, serverLogger } from './mcp/logging'
import { getMcpRequestContext } from './mcp/McpRequestContext'
import { OAuthRedirectListener } from './mcp/oauth/callback'
import { DesktopOAuthProvider } from './mcp/oauth/provider'
import { ServerLogBuffer } from './mcp/ServerLogBuffer'
import { type OAuthCapableTransport, openTransport } from './mcp/transports'
import { windowService } from './WindowService'

const moduleLog = loggerService.withContext('MCPService')

const MINUTE = 60 * 1000
const DEFAULT_CALL_TIMEOUT = MINUTE
const LONG_RUNNING_CEILING = 10 * MINUTE
const SIGN_IN_WINDOW = 5 * MINUTE
/** JSON-RPC "method not found": the server simply does not offer prompts/resources. */
const METHOD_NOT_FOUND = -32601

const cacheKeys = {
  tools: (conn: string) => `mcp:list_tool:${conn}`,
  prompts: (conn: string) => `mcp:list_prompts:${conn}`,
  resources: (conn: string) => `mcp:list_resources:${conn}`,
  prompt: (conn: string, name: string, args?: Record<string, any>) =>
    `mcp:get_prompt:${conn}:${name}:${args ? JSON.stringify(args) : 'no-args'}`,
  resource: (conn: string, uri: string) => `mcp:get_resource:${conn}:${uri}`
}

type ToolCallRequest = { server: MCPServer; name: string; args: any; callId?: string }
type ToolFilter = { allowedServerIds?: string[]; allowedToolIds?: string[] }
type ServerLog = ReturnType<typeof serverLogger>

/**
 * Identifies a connection. Changing any of these fields in the server settings means talking to a different
 * process or endpoint, so it gets a client of its own.
 */
function connectionKey({ id, baseUrl, command, args, registryUrl, env }: MCPServer): string {
  return JSON.stringify([
    id,
    baseUrl ?? null,
    command ?? null,
    Array.isArray(args) ? args : [],
    registryUrl ?? null,
    env ?? null
  ])
}

/** Credentials of OAuth-protected servers are filed under the md5 of their URL. */
const urlHash = (url: string | undefined) =>
  crypto
    .createHash('md5')
    .update(url ?? '')
    .digest('hex')

/** The SDK reports a 401 as UnauthorizedError; some transports only put it in the message. */
function needsSignIn(error: unknown): boolean {
  return error instanceof Error && (error.name === 'UnauthorizedError' || error.message.includes('Unauthorized'))
}

const errorCode = (error: unknown) => (error as { code?: unknown } | null)?.code
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** The fields every listed tool, prompt and resource carries to say where it came from. */
const origin = (server: MCPServer) => ({ serverId: server.id, serverName: server.name })

/** Reads a cached value, or computes and caches it for `ttl` milliseconds. */
async function cached<T>(key: string, ttl: number, compute: () => Promise<T>): Promise<T> {
  const hit = CacheService.get<T>(key)
  if (hit) {
    moduleLog.debug('Served from cache', { cacheKey: key })
    return hit
  }
  const value = await compute()
  CacheService.set(key, value, ttl)
  return value
}

/** Tool arguments may arrive as a JSON string; an empty string means "no arguments". */
function normalizeToolArgs(args: unknown, log: ServerLog): unknown {
  if (typeof args !== 'string') return args
  if (args === '') return {}
  try {
    return JSON.parse(args)
  } catch (error) {
    log.error('args parse error', error as Error, { args })
    return args
  }
}

/** The SDK's tool description with its schemas validated and EasyIdea's identity fields added. */
function describeTool(server: MCPServer, listed: protocol.Tool): MCPTool {
  const { inputSchema, outputSchema } = listed
  return {
    ...listed,
    ...origin(server),
    id: buildFunctionCallToolName(server.name, listed.name),
    inputSchema: MCPToolInputSchema.parse(inputSchema),
    outputSchema: outputSchema === undefined ? undefined : MCPToolOutputSchema.parse(outputSchema),
    type: 'mcp'
  }
}

class McpService {
  private readonly clients = new Map<string, Client>()
  private readonly connecting = new Map<string, Promise<Client>>()
  private readonly runningCalls = new Map<string, AbortController>()
  private readonly logs = new ServerLogBuffer(200)

  // ------------------------------------------------------------------------------------------
  // Connections

  /** The connected client for `server`, connecting (once, even for concurrent callers) when needed. */
  async initClient(server: MCPServer): Promise<Client> {
    const key = connectionKey(server)
    const pending = this.connecting.get(key)
    if (pending) {
      serverLogger(server).silly('Joining a connection attempt already in progress')
      return pending
    }

    const existing = this.clients.get(key)
    if (existing) {
      if (await this.isResponsive(existing, server)) return existing
      this.clients.delete(key)
    }

    const attempt = this.connect(server, key).finally(() => this.connecting.delete(key))
    this.connecting.set(key, attempt)
    return attempt
  }

  private async isResponsive(client: Client, server: MCPServer): Promise<boolean> {
    try {
      const pong = await client.ping({ timeout: 1000 })
      serverLogger(server).debug('Ping result', { ok: !!pong })
      return !!pong
    } catch (error) {
      serverLogger(server).error('Cached connection did not answer a ping', error as Error)
      return false
    }
  }

  private async connect(server: MCPServer, key: string): Promise<Client> {
    const log = serverLogger(server)
    const session = new Client({ name: 'EasyIdea', version: app.getVersion() }, { capabilities: {} })
    const oauth = new DesktopOAuthProvider(urlHash(server.baseUrl))
    const transportFor = () =>
      openTransport(server, {
        oauth,
        resolveDxt: (dxtPath) => resolveDxtLaunchConfig(dxtPath),
        onStderr: (text) => {
          log.debug('Stdio stderr', { data: text })
          this.record(server, { level: 'stderr', message: text.trim(), source: 'stdio' })
        }
      })

    try {
      const first = await transportFor()
      await session.connect(first).catch(async (error: unknown) => {
        if (!needsSignIn(error)) throw error
        log.debug('Server asked for OAuth sign-in')
        await this.signIn(server, session, first as OAuthCapableTransport, oauth, transportFor)
      })
    } catch (error) {
      log.error('Could not connect', error as Error)
      const reason = (error as Error)?.message
      this.record(server, {
        level: 'error',
        message: `Error activating server: ${reason}`,
        data: redactForLog(error),
        source: 'client'
      })
      throw error
    }

    this.record(server, { level: 'info', message: 'Server connected', source: 'client' })
    this.clients.set(key, session)
    this.watchServerNotifications(session, server, key)
    this.dropCachedLists(key)
    log.debug('Connection ready')
    this.record(server, { level: 'info', message: 'Server activated', source: 'client' })
    return session
  }

  /**
   * The server answered 401: the SDK has already opened the sign-in page in the browser. Wait for the redirect
   * on the local callback port, trade the code for tokens and connect again with a fresh transport.
   */
  private async signIn(
    server: MCPServer,
    session: Client,
    transport: OAuthCapableTransport,
    oauth: DesktopOAuthProvider,
    transportFor: () => Promise<Transport>
  ) {
    const log = serverLogger(server)
    const listener = new OAuthRedirectListener(oauth.config.callbackPort, oauth.config.callbackPath)
    try {
      const code = await listener.nextCode(SIGN_IN_WINDOW)
      log.debug('Authorization code received; exchanging it for tokens')
      await transport.finishAuth(code)
      await session.connect(await transportFor())
      log.debug('Signed in')
    } catch (error) {
      log.error('OAuth sign-in failed', error as Error)
      throw new Error(`OAuth authentication failed: ${messageOf(error)}`)
    } finally {
      await listener.close()
    }
  }

  /** Servers announce list changes; the matching cached lists are dropped so the next request refetches. */
  private watchServerNotifications(session: Client, server: MCPServer, key: string) {
    const invalidates = (cacheKey: string) => async () => {
      moduleLog.debug(`${server.name} changed its offer; dropping ${cacheKey.split(':', 2).join(':')}`)
      CacheService.remove(cacheKey)
    }
    const on = session.setNotificationHandler.bind(session)
    try {
      on(protocol.ToolListChangedNotificationSchema, invalidates(cacheKeys.tools(key)))
      on(protocol.PromptListChangedNotificationSchema, invalidates(cacheKeys.prompts(key)))
      on(protocol.ResourceListChangedNotificationSchema, invalidates(cacheKeys.resources(key)))
      on(protocol.ResourceUpdatedNotificationSchema, invalidates(cacheKeys.resources(key)))
      on(protocol.CancelledNotificationSchema, async ({ params }) => {
        moduleLog.debug(`${server.name} cancelled a request`, params)
      })
      on(protocol.LoggingMessageNotificationSchema, async ({ params }) => {
        moduleLog.debug(`${server.name} logged a message`, params)
        const text = params?.message
        if (!text) return
        this.record(server, {
          level: (params.level as MCPServerLogEntry['level']) || 'info',
          message: typeof text === 'string' ? text : JSON.stringify(text),
          data: redactForLog(params.data),
          source: params.logger || 'server'
        })
      })
    } catch (error) {
      serverLogger(server).error('Could not register notification handlers', error as Error)
    }
  }

  private dropCachedLists(key: string) {
    for (const list of [cacheKeys.tools, cacheKeys.prompts, cacheKeys.resources]) CacheService.remove(list(key))
  }

  private async disconnect(key: string) {
    const session = this.clients.get(key)
    if (!session) {
      moduleLog.warn('Nothing to disconnect', { serverKey: key })
      return
    }
    this.clients.delete(key)
    try {
      await session.close()
      moduleLog.debug('Disconnected', { serverKey: key })
    } finally {
      this.dropCachedLists(key)
      this.logs.remove(key)
    }
  }

  async stopServer(server: MCPServer) {
    this.record(server, { level: 'info', message: 'Stopping server', source: 'client' })
    await this.disconnect(connectionKey(server))
  }

  async restartServer(server: MCPServer) {
    const key = connectionKey(server)
    this.record(server, { level: 'info', message: 'Restarting server', source: 'client' })
    await this.disconnect(key)
    this.dropCachedLists(key)
    await this.initClient(server)
  }

  /** Disconnects a user-added server and deletes the unpacked bundle of a DXT server. */
  async removeServer(server: MCPServer) {
    if (server.installSource === 'builtin' || isBuiltinMCPServerName(server.name)) {
      throw new Error('Built-in MCP servers cannot be removed.')
    }
    const key = connectionKey(server)
    if (this.clients.has(key)) await this.disconnect(key)
    if (server.dxtPath) removeDxtServer(server.name)
  }

  /** Closes every connection (app shutdown). */
  async cleanup() {
    for (const key of [...this.clients.keys()]) {
      await this.disconnect(key).catch((error) => moduleLog.error('Failed to close an MCP client', error as Error))
    }
  }

  /** Connects and lists tools; on failure the half-open connection is dropped so the next try starts clean. */
  async checkMcpConnectivity(server: MCPServer): Promise<boolean> {
    const log = serverLogger(server)
    try {
      await (await this.initClient(server)).listTools()
      this.record(server, { level: 'info', message: 'Connectivity check successful', source: 'connectivity' })
      return true
    } catch (error) {
      log.error('Connectivity check failed', error as Error)
      const reason = (error as Error).message
      this.record(server, {
        level: 'error',
        message: `Connectivity check failed: ${reason}`,
        data: redactForLog(error),
        source: 'connectivity'
      })
      await this.disconnect(connectionKey(server))
      return false
    }
  }

  async getServerVersion(server: MCPServer): Promise<string | null> {
    const log = serverLogger(server)
    try {
      const info = (await this.initClient(server)).getServerVersion()
      log.debug('Server reported its implementation', redactForLog(info) as Record<string, unknown>)
      return info?.version || null
    } catch (error) {
      log.error('Could not read the server version', error as Error)
      return null
    }
  }

  // ------------------------------------------------------------------------------------------
  // Server log panel

  /** Adds a line to the server's log buffer and pushes it to an open settings page. */
  private record(server: MCPServer, line: Omit<MCPServerLogEntry, 'timestamp'>) {
    const entry: MCPServerLogEntry = { timestamp: Date.now(), ...line }
    this.logs.append(connectionKey(server), entry)
    windowService.getMainWindow()?.webContents.send(IpcChannel.Mcp_ServerLog, { ...entry, serverId: server.id })
  }

  getServerLogs(server: MCPServer): MCPServerLogEntry[] {
    return this.logs.get(connectionKey(server))
  }

  // ------------------------------------------------------------------------------------------
  // Tools

  private async fetchTools(server: MCPServer): Promise<MCPTool[]> {
    const session = await this.initClient(server)
    try {
      const listed = (await session.listTools()).tools.map((entry) => describeTool(server, entry))
      serverLogger(server).debug(`Server offers ${listed.length} tools`)
      return listed
    } catch (error) {
      serverLogger(server).error('Failed to list tools', error as Error)
      throw error
    }
  }

  /** The server's tools, cached for five minutes. */
  listTools(server: MCPServer): Promise<MCPTool[]> {
    return cached(cacheKeys.tools(connectionKey(server)), 5 * MINUTE, () => this.fetchTools(server))
  }

  async callTool({ server, name, args, callId }: ToolCallRequest): Promise<MCPCallToolResponse> {
    const id = callId || uuidv4()
    const abort = new AbortController()
    this.runningCalls.set(id, abort)
    const { timeout, longRunning } = server

    const log = serverLogger(server, { tool: name, callId: id })
    try {
      log.debug('Calling tool', { args: redactForLog(args) })
      const input = normalizeToolArgs(args, log) as Record<string, unknown>
      const session = await this.initClient(server)
      const reply = await session.callTool({ name, arguments: input }, undefined, {
        onprogress: ({ progress, total }) => {
          const event: MCPProgressEvent = { callId: id, progress: progress / (total || 1) }
          windowService.getMainWindow()?.webContents.send(IpcChannel.Mcp_Progress, event)
        },
        timeout: timeout ? timeout * 1000 : DEFAULT_CALL_TIMEOUT,
        // Progress-based extension only works with servers that send progress notifications.
        resetTimeoutOnProgress: longRunning,
        maxTotalTimeout: longRunning ? LONG_RUNNING_CEILING : undefined,
        signal: abort.signal
      })
      return reply as MCPCallToolResponse
    } catch (error) {
      log.error('Tool call failed', error as Error)
      throw error
    } finally {
      this.runningCalls.delete(id)
    }
  }

  abortTool(callId: string): boolean {
    const running = this.runningCalls.get(callId)
    if (!running) {
      moduleLog.warn('Abort requested for a call that is not running', { callId })
      return false
    }
    running.abort()
    this.runningCalls.delete(callId)
    return true
  }

  /**
   * Every tool of every active server (minus each server's disabled tools), for the hub server. Inside an API
   * request the request's allow-lists apply unless `filter` gives its own. A server that fails is skipped.
   */
  async listAllActiveServerTools(filter?: ToolFilter): Promise<MCPTool[]> {
    const context = getMcpRequestContext()
    const serverIds = filter?.allowedServerIds ?? context?.allowedServerIds
    const toolIds = new Set(filter?.allowedToolIds ?? context?.allowedToolIds ?? [])
    const servers = (await readConfiguredServers()).filter(
      (server) => server.isActive && (!serverIds?.length || serverIds.includes(server.id))
    )

    const outcomes = await Promise.allSettled(
      servers.map(async (server) => {
        const disabled = new Set(server.disabledTools ?? [])
        return (await this.fetchTools(server)).filter((tool) => !disabled.has(tool.name))
      })
    )

    const tools = outcomes.flatMap((outcome, index) => {
      if (outcome.status === 'fulfilled') return outcome.value
      moduleLog.error(`Skipping ${servers[index].name}: its tools could not be listed`, outcome.reason as Error)
      return []
    })
    return toolIds.size > 0 ? tools.filter((tool) => toolIds.has(tool.id)) : tools
  }

  /** Calls `serverId__toolName` (the hub's id format), honouring the current request's allow-lists. */
  async callToolById(toolId: string, params: unknown, callId?: string): Promise<MCPCallToolResponse> {
    const [serverId, ...nameParts] = toolId.split('__')
    if (nameParts.length === 0) throw new Error(`Invalid tool ID format: ${toolId}`)
    const toolName = nameParts.join('__')

    const allowed = getMcpRequestContext()
    const permitted = (id: string) => !allowed?.allowedServerIds?.length || allowed.allowedServerIds.includes(id)
    const server = (await readConfiguredServers()).find((candidate) => candidate.id === serverId && permitted(serverId))
    if (!server) throw new Error(`Server not found: ${serverId}`)

    if (allowed?.allowedToolIds?.length) {
      const canonical = buildFunctionCallToolName(server.name, toolName)
      if (!allowed.allowedToolIds.includes(canonical)) {
        throw new Error(`Tool is not allowed in this session: ${canonical}`)
      }
    }

    return this.callTool({ server, name: toolName, args: params, callId })
  }

  /** Where the MCP dependency installer puts uv and bun. */
  async getInstallInfo() {
    const dir = path.join(os.homedir(), HOME_EASYIDEA_DIR, 'bin')
    const [uv, bun] = await Promise.all([getBinaryName('uv'), getBinaryName('bun')])
    return { dir, uvPath: path.join(dir, uv), bunPath: path.join(dir, bun) }
  }

  // ------------------------------------------------------------------------------------------
  // Prompts and resources

  /** The server's prompts, cached for an hour. Servers without prompt support yield an empty list. */
  async listPrompts(server: MCPServer): Promise<MCPPrompt[]> {
    return cached(cacheKeys.prompts(connectionKey(server)), 60 * MINUTE, async () => {
      const session = await this.initClient(server)
      try {
        const listed = (await session.listPrompts()).prompts
        return listed.map((prompt) => ({ ...prompt, ...origin(server), id: `p${nanoid()}` }))
      } catch (error) {
        if (errorCode(error) !== METHOD_NOT_FOUND) serverLogger(server).error('Failed to list prompts', error as Error)
        return []
      }
    })
  }

  /** One rendered prompt, cached for half an hour per argument set. */
  getPrompt(request: {
    server: MCPServer
    name: string
    args?: Record<string, any>
  }): Promise<protocol.GetPromptResult> {
    const { server, name, args } = request
    return cached(cacheKeys.prompt(connectionKey(server), name, args), 30 * MINUTE, async () =>
      (await this.initClient(server)).getPrompt({ name, arguments: args })
    )
  }

  /** The server's resources, cached for an hour. Servers without resource support yield an empty list. */
  async listResources(server: MCPServer): Promise<MCPResource[]> {
    return cached(cacheKeys.resources(connectionKey(server)), 60 * MINUTE, async () => {
      const session = await this.initClient(server)
      try {
        const listed = (await session.listResources()).resources
        return (Array.isArray(listed) ? listed : []).map((entry) => ({ ...entry, ...origin(server) })) as MCPResource[]
      } catch (error) {
        if (errorCode(error) !== METHOD_NOT_FOUND) {
          serverLogger(server).error('Failed to list resources', error as Error)
        }
        return []
      }
    })
  }

  /** The contents of one resource, cached for half an hour. */
  getResource(request: { server: MCPServer; uri: string }): Promise<GetResourceResponse> {
    const { server, uri } = request
    return cached(cacheKeys.resource(connectionKey(server), uri), 30 * MINUTE, async () => {
      const session = await this.initClient(server)
      try {
        const { contents } = await session.readResource({ uri })
        return { contents: (contents ?? []).map((part) => ({ ...part, ...origin(server) })) } as GetResourceResponse
      } catch (error) {
        serverLogger(server, { uri }).error('Failed to read resource', error as Error)
        throw new Error(`Failed to get resource ${uri} from server: ${server.name}: ${messageOf(error)}`)
      }
    })
  }
}

const mcpService = new McpService()
export default mcpService
