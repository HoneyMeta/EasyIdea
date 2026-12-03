import { loggerService } from '@logger'
import { nanoid } from '@reduxjs/toolkit'
import logo from '@renderer/assets/images/providers/302ai.webp'
import type { MCPServer } from '@renderer/types'

import {
  convertAll,
  jsonHeaders,
  type McpSyncSource,
  nothingOffered,
  sorted,
  statusFailure,
  syncFailed,
  type SyncResult
} from './common'

const log = loggerService.withContext('McpSync:302ai')

const LIST = 'https://api.302.ai/mcp/v1/mcps/list?baseUrl=https://api.302.ai/custom-mcp/mcp'

/** 302.AI already answers with server records; only the id and missing names are filled in. */
const toServer = (entry: MCPServer): MCPServer => ({
  id: `@302ai/${entry.name}`,
  name: entry.name || `302ai Server ${nanoid()}`,
  description: entry.description || '',
  type: entry.type,
  baseUrl: entry.baseUrl,
  isActive: entry.isActive,
  provider: entry.provider,
  providerUrl: entry.providerUrl,
  tags: entry.tags,
  logoUrl: entry.logoUrl
})

async function sync(token: string, known: MCPServer[]): Promise<SyncResult> {
  try {
    const response = await fetch(LIST, { method: 'GET', headers: jsonHeaders({ 'x-api-key': token }) })
    if (!response.ok) return statusFailure(ai302, response.status)

    const body = await response.json()
    const entries: MCPServer[] = body.mcps || []
    if (entries.length === 0) return nothingOffered()
    return sorted(convertAll(entries, toServer, 'McpSync:302ai'), known)
  } catch (error) {
    log.error('302.AI sync failed', error as Error)
    return syncFailed(String(error))
  }
}

export const ai302: McpSyncSource = {
  key: '302ai',
  label: '302.AI',
  logo,
  logoAlt: '302AI',
  discoverUrl: 'https://302.ai',
  apiKeyUrl: 'https://dash.302.ai/apis/list',
  tokenKey: 'ai302_token',
  sync
}
