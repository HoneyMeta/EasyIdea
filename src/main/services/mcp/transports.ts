/**
 * Builds the SDK transport for one MCP server configuration:
 * - built-in servers run in this process and are wired up through an in-memory pair (except the
 *   auto-installer, which is a normal stdio server, and nowledge-mem, a local HTTP service);
 * - `baseUrl` servers use Streamable HTTP or SSE, with OAuth when the server asks for it;
 * - `command` servers are spawned over stdio.
 */
import { createBuiltinServer } from '@main/mcpServers/factory'
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import { defaultAppHeaders } from '@shared/utils'
import { type BuiltinMCPServer, BuiltinMCPServerNames, isBuiltinMCPServer, type MCPServer } from '@types'
import { net } from 'electron'

import { redactForLog, serverLogger } from './logging'
import type { DesktopOAuthProvider } from './oauth/provider'
import { type DxtConfigResolver, planStdioLaunch } from './stdioLaunch'

/** Transports that can run the OAuth authorization-code flow. */
export type OAuthCapableTransport = SSEClientTransport | StreamableHTTPClientTransport

export interface TransportDeps {
  oauth: DesktopOAuthProvider
  resolveDxt: DxtConfigResolver
  /** Receives whatever a stdio server writes to stderr (stdout carries the protocol). */
  onStderr: (text: string) => void
}

const NOWLEDGE_MEM_ENDPOINT = 'http://127.0.0.1:14242/mcp'

/** Electron's network stack honours the app's proxy settings, so every HTTP transport goes through it. */
const electronFetch = (url: string | URL, init?: RequestInit) => net.fetch(String(url), init)

async function inMemory(server: BuiltinMCPServer): Promise<Transport> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  const builtin = createBuiltinServer(server.name, [...(server.args ?? [])], server.env ?? {})
  try {
    await builtin.connect(serverSide)
  } catch (error) {
    serverLogger(server).error('Error starting in-memory server', error as Error)
    throw new Error(`Failed to start in-memory server: ${(error as Error).message}`)
  }
  serverLogger(server).debug('In-memory server started')
  return clientSide
}

function remote(server: MCPServer, oauth: DesktopOAuthProvider): Transport {
  const endpoint = new URL(server.baseUrl!)
  const requestInit = { headers: { ...defaultAppHeaders(), ...server.headers } }
  switch (server.type) {
    case 'streamableHttp': {
      const options = { fetch: electronFetch, requestInit, authProvider: oauth }
      serverLogger(server).debug('Streamable HTTP transport', { options: redactForLog(options) })
      return new StreamableHTTPClientTransport(endpoint, options)
    }
    case 'sse':
      return new SSEClientTransport(endpoint, {
        eventSourceInit: { fetch: electronFetch },
        requestInit,
        authProvider: oauth
      })
    default:
      throw new Error('Invalid server type')
  }
}

async function stdio(server: MCPServer, deps: TransportDeps): Promise<Transport> {
  const plan = await planStdioLaunch(server, deps.resolveDxt)
  const transport = new StdioClientTransport({ ...plan, stderr: 'pipe' })
  transport.stderr?.on('data', (chunk: Buffer | string) => deps.onStderr(chunk.toString()))
  return transport
}

export async function openTransport(server: MCPServer, deps: TransportDeps): Promise<Transport> {
  if (isBuiltinMCPServer(server)) {
    if (server.name === BuiltinMCPServerNames.nowledgeMem) {
      serverLogger(server).debug(`Using StreamableHTTPClientTransport for ${server.name}`)
      return new StreamableHTTPClientTransport(new URL(NOWLEDGE_MEM_ENDPOINT), {
        fetch: electronFetch,
        requestInit: { headers: { ...defaultAppHeaders(), APP: 'EasyIdea' } },
        authProvider: deps.oauth
      })
    }
    if (server.name !== BuiltinMCPServerNames.mcpAutoInstall) {
      serverLogger(server).debug('Using in-memory transport')
      return inMemory(server)
    }
  }
  if (server.baseUrl) return remote(server, deps.oauth)
  if (server.command) return stdio(server, deps)
  throw new Error('Either baseUrl or command must be provided')
}
