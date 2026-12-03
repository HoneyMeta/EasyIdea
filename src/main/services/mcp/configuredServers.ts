import { loggerService } from '@logger'
import type { MCPServer } from '@types'

import { reduxService } from '../ReduxService'

const log = loggerService.withContext('MCPService:servers')

/**
 * The MCP servers the renderer currently has configured. The renderer may expose
 * `window.getEffectiveMCPServers()` (which merges project-level servers); otherwise the plain `mcp.servers`
 * slice is used. An unreachable renderer yields an empty list.
 */
export async function readConfiguredServers(): Promise<MCPServer[]> {
  try {
    const servers = await reduxService.select<MCPServer[]>(
      'window.getEffectiveMCPServers ? window.getEffectiveMCPServers() : state.mcp.servers'
    )
    return servers ?? []
  } catch (error) {
    log.error('Failed to read MCP servers from the renderer store', error as Error)
    return []
  }
}
