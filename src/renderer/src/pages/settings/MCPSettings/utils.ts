import { loggerService } from '@logger'
import type { MCPServer } from '@renderer/types'

const log = loggerService.withContext('MCPSettings/utils')

/** The command line a stdio server runs, as shown before it is trusted: command and args, blanks left out. */
export function getCommandPreview(server: MCPServer): string {
  const parts = [server.command, ...(server.args ?? [])]
  return parts.filter((part): part is string => typeof part === 'string' && part.trim() !== '').join(' ')
}

/**
 * Only servers that came from an install link (`installSource: 'protocol'`) and were never
 * trusted need the user's confirmation. On yes the server is saved as trusted (with the time)
 * and returned; on no the result is null. Every other server comes back unchanged.
 */
type Confirm = (server: MCPServer) => Promise<boolean>
type Save = (server: MCPServer) => void

export async function ensureServerTrusted(server: MCPServer, confirm: Confirm, save: Save): Promise<MCPServer | null> {
  const { id, installSource, isTrusted } = server
  log.silly('ensureServerTrusted', { serverId: id, installSource, isTrusted })

  const needsConsent = server.installSource === 'protocol' && !server.isTrusted
  if (!needsConsent) return server
  if (!(await confirm(server))) return null

  const trusted: MCPServer = { ...server, installSource: 'protocol', isTrusted: true, trustedAt: Date.now() }
  save(trusted)
  return trusted
}
