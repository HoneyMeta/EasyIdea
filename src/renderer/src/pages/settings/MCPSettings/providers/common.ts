import { loggerService } from '@logger'
import type { MCPServer } from '@renderer/types'
import i18next from 'i18next'

/**
 * A marketplace that hands out MCP servers for an API token. The provider page stores the token
 * (in localStorage, under `tokenKey`), calls `sync` and lists what comes back.
 */
export interface McpSyncSource {
  key: string
  /** Either an i18n key starting with `provider.` or a brand name shown as it is. */
  label: string
  logo: string
  logoAlt: string
  discoverUrl: string
  apiKeyUrl: string
  tokenKey: string
  sync: (token: string, known: MCPServer[]) => Promise<SyncResult>
}

export interface SyncResult {
  success: boolean
  /** Shown to the user when the sync fails. */
  message: string
  addedServers: MCPServer[]
  updatedServers: MCPServer[]
  allServers: MCPServer[]
  errorDetails?: string
}

export const readToken = (source: Pick<McpSyncSource, 'tokenKey'>) => localStorage.getItem(source.tokenKey)
export const keepToken = (source: Pick<McpSyncSource, 'tokenKey'>, token: string) =>
  localStorage.setItem(source.tokenKey, token)
export const dropToken = (source: Pick<McpSyncSource, 'tokenKey'>) => localStorage.removeItem(source.tokenKey)

const t = (key: string, options?: Record<string, unknown> | string) => String(i18next.t(key, options as never))

const nothing = (success: boolean, message: string, errorDetails?: string): SyncResult => ({
  success,
  message,
  addedServers: [],
  updatedServers: [],
  allServers: [],
  ...(errorDetails === undefined ? {} : { errorDetails })
})

export const unauthorized = () => nothing(false, t('settings.mcp.sync.unauthorized', 'Sync Unauthorized'))
export const syncFailed = (details?: string) => nothing(false, t('settings.mcp.sync.error'), details)
export const nothingOffered = () => nothing(true, t('settings.mcp.sync.noServersAvailable', 'No MCP servers available'))

/** Sorts the converted servers into new and already added ones (same id) and reports how many came. */
export function sorted(servers: MCPServer[], known: MCPServer[]): SyncResult {
  const knownIds = new Set(known.map((server) => server.id))
  const addedServers = servers.filter((server) => !knownIds.has(server.id))
  const updatedServers = servers.filter((server) => knownIds.has(server.id))
  return {
    success: true,
    message: t('settings.mcp.sync.success', { count: servers.length }),
    addedServers,
    updatedServers,
    allServers: servers
  }
}

/**
 * Turns each fetched entry into a server, skipping entries the converter rejects (it returns null)
 * or fails on; failures are logged under `context`.
 */
export function convertAll<T>(entries: T[], convert: (entry: T) => MCPServer | null, context: string): MCPServer[] {
  const log = loggerService.withContext(context)
  const servers: MCPServer[] = []
  for (const entry of entries) {
    try {
      const server = convert(entry)
      if (server) servers.push(server)
    } catch (error) {
      log.error('Skipping a server that could not be read', error as Error)
    }
  }
  return servers
}

/** The common answer to a failed HTTP status: 401/403 forget the token, anything else is an error. */
export function statusFailure(source: McpSyncSource, status: number): SyncResult {
  if (status === 401 || status === 403) {
    dropToken(source)
    return unauthorized()
  }
  return syncFailed(`Status: ${status}`)
}

export const jsonHeaders = (extra: Record<string, string>) => ({ 'Content-Type': 'application/json', ...extra })
export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` })
