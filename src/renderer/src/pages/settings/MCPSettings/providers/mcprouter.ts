import { loggerService } from '@logger'
import { nanoid } from '@reduxjs/toolkit'
import logo from '@renderer/assets/images/providers/mcprouter.webp'
import type { MCPServer } from '@renderer/types'

import {
  bearer,
  convertAll,
  jsonHeaders,
  type McpSyncSource,
  nothingOffered,
  sorted,
  statusFailure,
  syncFailed,
  type SyncResult
} from './common'

const log = loggerService.withContext('McpSync:mcprouter')

const SITE = 'https://mcprouter.co'

/** A server in MCP Router's catalogue; `server_key` identifies it. */
interface RouterServer {
  server_key: string
  name?: string
  title?: string
  description?: string
  server_url: string
}

const toServer =
  (token: string) =>
  (entry: RouterServer): MCPServer => ({
    id: `@mcprouter/${entry.server_key}`,
    name: entry.title || entry.name || `MCPRouter Server ${nanoid()}`,
    description: entry.description || '',
    type: 'streamableHttp',
    baseUrl: entry.server_url,
    isActive: true,
    provider: 'MCPRouter',
    providerUrl: `${SITE}/${entry.server_key}`,
    logoUrl: '',
    tags: [],
    headers: bearer(token)
  })

async function sync(token: string, known: MCPServer[]): Promise<SyncResult> {
  try {
    const response = await fetch('https://api.mcprouter.to/v1/list-servers', {
      method: 'POST',
      headers: jsonHeaders({
        ...bearer(token),
        'HTTP-Referer': 'https://officialsite.honeymeta.com',
        'X-Title': 'EasyIdea'
      }),
      body: '{}'
    })
    if (!response.ok) return statusFailure(mcprouter, response.status)

    const body = await response.json()
    const entries: RouterServer[] = body.data?.servers || []
    if (entries.length === 0) return nothingOffered()
    return sorted(convertAll(entries, toServer(token), 'McpSync:mcprouter'), known)
  } catch (error) {
    log.error('MCP Router sync failed', error as Error)
    return syncFailed(String(error))
  }
}

export const mcprouter: McpSyncSource = {
  key: 'mcprouter',
  label: 'MCP Router',
  logo,
  logoAlt: 'MCPRouter',
  discoverUrl: SITE,
  apiKeyUrl: `${SITE}/settings/keys`,
  tokenKey: 'mcprouter_token',
  sync
}
