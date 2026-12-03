import { loggerService } from '@logger'
import type { MCPServer } from '@types'

const SECRET_FIELDS = new Set([
  'authorization',
  'Authorization',
  'apiKey',
  'api_key',
  'apikey',
  'token',
  'access_token'
])
const LONGEST_STRING = 300

/**
 * A copy of `value` that is safe to log or show in the server log panel: credential-like fields are masked
 * and long strings are shortened.
 */
export function redactForLog(value: unknown): unknown {
  if (typeof value === 'string') {
    const cut = value.length - LONGEST_STRING
    return cut > 0 ? `${value.slice(0, LONGEST_STRING)}…<${cut} more>` : value
  }
  if (Array.isArray(value)) return value.map(redactForLog)
  if (value && typeof value === 'object') {
    const masked: Record<string, unknown> = {}
    for (const [key, field] of Object.entries(value)) {
      masked[key] = SECRET_FIELDS.has(key) ? '<redacted>' : redactForLog(field)
    }
    return masked
  }
  return value
}

/** How a server is reached, for log context only. */
const transportKind = ({ type, command, baseUrl }: MCPServer) =>
  type || (command ? 'stdio' : baseUrl ? 'http' : 'inmemory')

/** A logger whose every line carries the server's name, id, URL and transport. */
export function serverLogger(server: MCPServer, extra?: Record<string, unknown>) {
  const { name: serverName, id: serverId, baseUrl } = server ?? ({} as Partial<MCPServer>)
  const type = server ? transportKind(server) : undefined
  return loggerService.withContext('MCPService', { serverName, serverId, baseUrl, type, ...extra })
}
