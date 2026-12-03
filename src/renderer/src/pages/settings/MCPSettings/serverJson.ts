import type { MCPServer } from '@renderer/types'
import { safeValidateMcpConfig } from '@renderer/types'
import { parseJSON } from '@renderer/utils'
import { formatZodError } from '@renderer/utils/error'

/**
 * The `{ "mcpServers": { "<alias>": { ... } } }` format of Claude Desktop and most MCP READMEs,
 * read for the import dialog (one server) and the list editor (all user servers).
 */

type Entry = Partial<MCPServer> & { url?: string }

/** Validates JSON text; `null` from the parser goes to the schema too, so bad text gets the schema's message. */
function readConfig(text: string, invalidTitle: string): { entries: Record<string, Entry> } | { error: string } {
  const parsed = parseJSON(text)
  const { data, error } = safeValidateMcpConfig(parsed)
  if (error) return { error: formatZodError(error, invalidTitle) }
  return { entries: data.mcpServers as Record<string, Entry> }
}

export interface SingleImportMessages {
  invalid: string
  several: string
}

/** Exactly one server from pasted JSON; its alias becomes the name when it has none. */
export function readOneServer(text: string, messages: SingleImportMessages): { server: Entry } | { error: string } {
  const source = text.trim()
  if (parseJSON(source) === null) return { error: messages.invalid }
  const read = readConfig(source, messages.invalid)
  if ('error' in read) return read

  const aliases = Object.keys(read.entries)
  if (aliases.length > 1) return { error: messages.several }
  if (aliases.length === 0) return { error: messages.invalid }

  const [alias] = aliases
  const server = read.entries[alias]
  if (!server.name) server.name = alias
  return { server }
}

/**
 * The whole user list from the editor text: keys are server ids. Entries start inactive and named
 * after their key, but whatever the entry says wins.
 */
export function readServerList(text: string, invalidTitle: string): MCPServer[] {
  const read = readConfig(text, invalidTitle)
  if ('error' in read) throw new Error(read.error)
  return Object.entries(read.entries).map(
    ([id, entry]) => ({ id, isActive: false, name: entry.name || id, ...entry }) as MCPServer
  )
}

/** The editor text for the user list: every server under its id, without the id itself. */
export function writeServerList(servers: MCPServer[]): string {
  const entries = Object.fromEntries(servers.map(({ id, ...rest }) => [id, rest]))
  return JSON.stringify({ mcpServers: entries }, null, 2)
}

/** The parts of a .dxt manifest an MCP server is built from. */
export type DxtManifest = { name: string } & Partial<
  Record<'dxt_version' | 'display_name' | 'description' | 'long_description' | 'icon' | 'homepage', string>
> & {
    author?: { name?: string }
    repository?: { url?: string }
    keywords?: string[]
    server: { mcp_config: { command: string; args: string[]; env?: Record<string, string> } }
  }

/**
 * Arguments of a DXT server: `${__dirname}` points at the unpacked folder, and options that need a
 * user_config value are dropped for now (the app has no form for them).
 */
export function dxtArguments(args: string[], folder: string): string[] {
  return args
    .map((arg) =>
      arg
        .replace(/\$\{__dirname\}/g, folder)
        .replace(/--[^=]*=\$\{user_config\.[^}]+\}/g, '')
        .trim()
    )
    .filter((arg) => arg !== '' && arg !== '--' && arg !== '=' && !arg.startsWith('--='))
}

export function dxtServer(manifest: DxtManifest, folder: string, id: string, now: number): MCPServer {
  const { command, args, env } = manifest.server.mcp_config
  const { display_name, long_description, icon, homepage, repository, author, keywords } = manifest
  const shown = { name: display_name || manifest.name, description: manifest.description || long_description || '' }
  const origin = { provider: author?.name, providerUrl: homepage || repository?.url, tags: keywords }
  const trust = { installSource: 'manual' as const, isTrusted: true, installedAt: now, trustedAt: now }
  return {
    id,
    ...shown,
    type: 'stdio',
    baseUrl: '',
    command,
    args: dxtArguments(args, folder),
    env: env || {},
    isActive: false,
    dxtVersion: manifest.dxt_version,
    dxtPath: folder,
    logoUrl: icon ? `${folder}/${icon}` : undefined,
    ...origin,
    ...trust
  }
}
