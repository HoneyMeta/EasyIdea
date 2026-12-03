/**
 * easyidea://mcp/install?servers=<base64 JSON>
 *
 * The JSON may be `{ "mcpServers": { "<name>": {...} } }`, a list of servers, or one server. Each is
 * sent to the renderer as an inactive, untrusted server for the user to review.
 */
import { loggerService } from '@logger'
import { nanoid } from '@reduxjs/toolkit'
import { IpcChannel } from '@shared/IpcChannel'
import type { MCPServer } from '@types'

import { windowService } from '../WindowService'

const log = loggerService.withContext('DeepLink:mcpInstall')

function offerServer(server: MCPServer, receivedAt: number) {
  const main = windowService.getMainWindow()
  if (!main || main.isDestroyed()) return
  main.webContents.send(IpcChannel.Mcp_AddServer, {
    ...server,
    id: server.id ?? nanoid(),
    installSource: 'protocol',
    isTrusted: false,
    isActive: false,
    trustedAt: undefined,
    installedAt: server.installedAt ?? receivedAt
  } satisfies MCPServer)
}

/** Normalise the three accepted shapes to a list; keyed servers take their key as default name. */
function serversIn(config: unknown): MCPServer[] {
  const keyed = (config as { mcpServers?: Record<string, MCPServer> })?.mcpServers
  if (keyed) return Object.entries(keyed).map(([name, server]) => Object.assign(server, { name: server.name || name }))
  return Array.isArray(config) ? (config as MCPServer[]) : [config as MCPServer]
}

export function handleMcpInstallLink(url: URL) {
  if (url.pathname !== '/install') {
    log.error(`Unknown MCP protocol URL: ${url}`)
    return
  }

  const encoded = new URLSearchParams(url.search).get('servers')
  if (encoded) {
    try {
      const text = Buffer.from(encoded, 'base64').toString('utf8')
      log.debug(`install MCP servers from urlschema: ${text}`)
      const receivedAt = Date.now()
      for (const server of serversIn(JSON.parse(text))) offerServer(server, receivedAt)
    } catch (error) {
      log.error('Invalid MCP install link:', error as Error)
    }
  }
  const main = windowService.getMainWindow()
  if (main && !main.isDestroyed()) main.show()
}
