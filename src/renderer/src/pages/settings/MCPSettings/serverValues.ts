import type { MCPServer } from '@renderer/types'
import { parseKeyValueString } from '@renderer/utils/env'

/** Plain text fields the form shows as they are stored ('' when missing). */
const TEXT_FIELDS = ['baseUrl', 'command', 'registryUrl', 'provider', 'providerUrl', 'logoUrl'] as const

/** The fields of the server form, as the inputs hold them (lists and maps as multi-line text). */
export type ServerFormValues = Pick<MCPServer, 'name' | 'description' | 'longRunning' | 'tags'> &
  Partial<Record<(typeof TEXT_FIELDS)[number], string>> & {
    transport: MCPServer['type']
    args?: string
    env?: string
    headers?: string
    timeout?: number | string
  }

export interface Mirror {
  name: string
  url: string
}

const mirrorList = (rows: [string, string][]): Mirror[] => rows.map(([name, url]) => ({ name, url }))

/** Package mirrors offered for npm launchers; `custom` asks for an address. */
export const NPM_MIRRORS = mirrorList([
  ['淘宝 NPM Mirror', 'https://registry.npmmirror.com'],
  ['自定义', 'custom']
])

/** Package indexes offered for uv / uvx. */
export const PIP_MIRRORS = mirrorList([
  ['清华大学', 'https://pypi.tuna.tsinghua.edu.cn/simple'],
  ['阿里云', 'http://mirrors.aliyun.com/pypi/simple/'],
  ['中国科学技术大学', 'https://mirrors.ustc.edu.cn/pypi/simple/'],
  ['华为云', 'https://repo.huaweicloud.com/repository/pypi/simple/'],
  ['腾讯云', 'https://mirrors.cloud.tencent.com/pypi/simple/']
])

/** The mirror list that fits a launch command (uv before npx/bun), or none. */
export function mirrorsFor(command = ''): Mirror[] | undefined {
  if (command.includes('uv')) return PIP_MIRRORS
  if (command.includes('npx') || command.includes('bun')) return NPM_MIRRORS
  return undefined
}

/** True when the stored registry is an address of the user's own rather than one of `mirrors`. */
export const isCustomRegistry = (registryUrl: string | undefined, mirrors: Mirror[] | undefined) =>
  !!mirrors && !!registryUrl && !mirrors.some((mirror) => mirror.url === registryUrl)

/** Older servers have no type: a URL means SSE, otherwise stdio. */
export const transportOf = (server: MCPServer): MCPServer['type'] => server.type || (server.baseUrl ? 'sse' : 'stdio')

/** `KEY=value` lines for a map; '' when there is none. */
const asLines = (pairs?: Record<string, string>) =>
  Object.entries(pairs ?? {})
    .map((pair) => pair.join('='))
    .join('\n')

/** The form's starting values for a stored server. */
export function toFormValues(server: MCPServer): ServerFormValues {
  const texts = Object.fromEntries(TEXT_FIELDS.map((field) => [field, server[field] || '']))
  const { name, description, longRunning, timeout, tags = [] } = server
  const args = server.args ?? []
  return {
    ...texts,
    name,
    description,
    longRunning,
    timeout,
    tags,
    transport: transportOf(server),
    args: args.join('\n'),
    env: asLines(server.env),
    headers: asLines(server.headers)
  }
}

/** A timeout typed into the form, in seconds; anything that is not a positive number keeps the old one. */
function seconds(value: number | string | undefined, previous?: number): number | undefined {
  if (value === undefined || value === '') return previous
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : previous
}

export type EditedServer = Omit<MCPServer, 'isActive'>

/**
 * The server as the form describes it. Details the form leaves out keep what was stored, and an
 * empty env or headers text does not clear them; whether it runs is for the caller to add.
 */
export function fromFormValues(server: MCPServer, values: ServerFormValues): EditedServer {
  const next: EditedServer & { isActive?: boolean } = { ...server }
  delete next.isActive
  const { name, description, registryUrl, longRunning, transport } = values
  Object.assign(next, { name, description, registryUrl, longRunning })
  next.type = transport || server.type
  next.timeout = seconds(values.timeout, server.timeout)
  for (const field of ['provider', 'providerUrl', 'logoUrl', 'tags'] as const) {
    ;(next as Record<string, unknown>)[field] = values[field] ?? server[field]
  }

  const byUrl: MCPServer['type'][] = ['sse', 'streamableHttp']
  if (byUrl.includes(transport)) {
    next.baseUrl = values.baseUrl
  } else {
    next.command = values.command
    next.args = (values.args ?? '').split('\n').filter((line) => line.trim() !== '')
  }
  if (values.env) next.env = parseKeyValueString(values.env)
  if (values.headers) next.headers = parseKeyValueString(values.headers)
  return next
}
