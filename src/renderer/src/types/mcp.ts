import * as z from 'zod'

import { isBuiltinMCPServerName } from '.'

/*
 * Validation for MCP server JSON pasted or imported by the user (Settings → MCP, the JSON
 * editor, a workspace `.mcp.json`). The accepted shape is `{ mcpServers: { <alias>: config } }`.
 */

const TRANSPORTS = ['stdio', 'sse', 'streamableHttp', 'inMemory'] as const

/**
 * Transport type. Any spelling that mentions "http" (`http`, `streamable-http`, ...) means
 * streamable HTTP; a missing type becomes `stdio`. `inMemory` is reserved for built-in servers.
 */
const transportSchema = z
  .string()
  .default('stdio')
  .transform((raw) => (raw.includes('http') ? 'streamableHttp' : raw))
  .pipe(z.enum(TRANSPORTS))

export type McpServerType = (typeof TRANSPORTS)[number]

const installSourceSchema = z.enum(['builtin', 'manual', 'protocol', 'registry', 'unknown']).default('unknown')

export type MCPServerInstallSource = z.output<typeof installSourceSchema>

const stringMap = () => z.record(z.string(), z.string())

const configSampleSchema = z.object({ command: z.string(), args: z.array(z.string()), env: stringMap().optional() })

export type MCPConfigSample = z.infer<typeof configSampleSchema>

/** Seconds; a numeric string such as "30" is read as a number, any other string is rejected. */
const timeoutSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Number(value)) ? Number(value) : value),
  z.number().optional()
)

const optionalText = z.string().optional()
const optionalList = z.array(z.string()).optional()
const optionalFlag = z.boolean().optional()
const optionalTime = z.number().optional()

/**
 * Every key a server entry may carry; anything else is an error. The order is the order of the
 * parsed output, which ends up in the stored server and in the JSON editor.
 * `baseUrl` wins over its alias `url`; `dxt*` describe an unpacked extension package.
 */
const serverEntryShape = {
  id: optionalText,
  name: optionalText,
  type: transportSchema.optional(),
  description: optionalText,
  url: optionalText,
  baseUrl: optionalText,
  command: optionalText,
  registryUrl: optionalText,
  args: optionalList,
  env: stringMap().optional(),
  headers: stringMap().optional(),
  provider: optionalText,
  providerUrl: optionalText,
  logoUrl: optionalText,
  tags: optionalList,
  longRunning: optionalFlag,
  timeout: timeoutSchema,
  dxtVersion: optionalText,
  dxtPath: optionalText,
  reference: optionalText,
  searchKey: optionalText,
  configSample: configSampleSchema.optional(),
  disabledTools: optionalList,
  disabledAutoApproveTools: optionalList,
  shouldConfig: optionalFlag,
  isActive: optionalFlag,
  installSource: installSourceSchema.optional(),
  isTrusted: optionalFlag,
  trustedAt: optionalTime,
  installedAt: optionalTime
}

const IN_MEMORY_NOT_BUILTIN = 'Server type is inMemory but this is not a builtin MCP server, which is not allowed'

const serverEntrySchema = z
  .strictObject(serverEntryShape)
  .refine((entry) => entry.type !== 'inMemory' || !entry.name || isBuiltinMCPServerName(entry.name), {
    message: IN_MEMORY_NOT_BUILTIN
  })

/**
 * Parses `{ mcpServers: { ... } }`. An entry that gives no type but a URL and no command gets
 * its transport from the URL (see `getMcpServerType`); otherwise a missing type means `stdio`.
 */
export function safeValidateMcpConfig(config: unknown) {
  const result = z.object({ mcpServers: z.record(z.string(), serverEntrySchema) }).safeParse(config)
  if (!result.success) return result

  const raw = (config as { mcpServers: Record<string, Record<string, unknown> | undefined> }).mcpServers
  for (const [alias, entry] of Object.entries(result.data.mcpServers)) {
    const given = raw[alias]
    const url = entry.baseUrl ?? entry.url
    if (given?.type === undefined && url && !entry.command) entry.type = getMcpServerType(url)
  }
  return result
}

/** A URL ending in `/mcp` is a streamable-HTTP endpoint; anything else is taken as SSE. */
export function getMcpServerType(url: string): McpServerType {
  return url.endsWith('/mcp') ? 'streamableHttp' : 'sse'
}
