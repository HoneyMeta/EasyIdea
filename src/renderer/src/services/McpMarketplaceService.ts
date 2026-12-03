import { loggerService } from '@logger'
import { CacheService } from '@renderer/services/CacheService'
import type {
  McpRegistryEntry,
  McpRegistryEnvironmentVariable,
  McpRegistryInstallOption,
  McpRegistryPackageType,
  McpRegistrySort
} from '@shared/mcpMarketplace'

const logger = loggerService.withContext('McpMarketplaceService')

const REGISTRY_ENDPOINT = 'https://registry.modelcontextprotocol.io/v0/servers'
const REQUEST_TIMEOUT_MS = 30000
const PAGE_CACHE_TTL = 5 * 60 * 1000

interface RegistryHeaderLike {
  name?: string
  description?: string
  isRequired?: boolean
  isSecret?: boolean
  format?: string
}

interface RegistryServerPayload {
  name: string
  title?: string
  description?: string
  version?: string
  websiteUrl?: string
  repository?: { url?: string }
  icons?: Array<{ src?: string }>
  remotes?: Array<{
    type?: 'sse' | 'streamable-http'
    url?: string
    headers?: RegistryHeaderLike[]
  }>
  packages?: Array<{
    registryType?: string
    identifier?: string
    version?: string
    registryBaseUrl?: string
    transport?: { type?: 'stdio' | 'sse' | 'streamable-http' }
    environmentVariables?: RegistryHeaderLike[]
  }>
}

interface RegistryResponseItem {
  server: RegistryServerPayload
  _meta?: {
    ['io.modelcontextprotocol.registry/official']?: {
      status?: string
      publishedAt?: string
      updatedAt?: string
      isLatest?: boolean
    }
  }
}

interface RegistryResponse {
  servers: RegistryResponseItem[]
  metadata?: {
    nextCursor?: string
    count?: number
  }
}

export interface McpMarketplaceQuery {
  cursor?: string
  query?: string
  sort?: McpRegistrySort
  packageType?: 'all' | McpRegistryPackageType
}

export interface McpMarketplacePage {
  entries: McpRegistryEntry[]
  nextCursor: string | null
  totalCount: number
}

const withTimeout = async <T>(promise: Promise<T>, timeoutMs: number): Promise<T> => {
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error('MCP Registry request timeout')), timeoutMs)
  })

  try {
    return await Promise.race([promise, timeoutPromise])
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId)
    }
  }
}

const cacheKeyFor = (query: McpMarketplaceQuery) =>
  `mcp-registry:${JSON.stringify({
    cursor: query.cursor || '',
    query: query.query || '',
    sort: query.sort || 'official',
    packageType: query.packageType || 'all'
  })}`

const buildUrl = (query: McpMarketplaceQuery): string => {
  const url = new URL(REGISTRY_ENDPOINT)
  if (query.cursor) {
    url.searchParams.set('cursor', query.cursor)
  }
  if (query.query) {
    url.searchParams.set('q', query.query)
  }
  return url.toString()
}

const requestJson = async <T>(input: string): Promise<T> => {
  const response = await withTimeout(fetch(input, { method: 'GET' }), REQUEST_TIMEOUT_MS)
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${response.statusText || 'Request failed'}`)
  }
  return response.json() as Promise<T>
}

const normalizeEnvironmentVariables = (items: RegistryHeaderLike[] = []): McpRegistryEnvironmentVariable[] =>
  items
    .filter((item) => typeof item?.name === 'string' && item.name.trim().length > 0)
    .map((item) => ({
      name: item.name!.trim(),
      description: item.description,
      isRequired: item.isRequired,
      isSecret: item.isSecret,
      format: item.format
    }))

const mapPackageType = (registryType?: string): McpRegistryPackageType => {
  switch ((registryType || '').toLowerCase()) {
    case 'npm':
      return 'npm'
    case 'pypi':
      return 'pypi'
    case 'nuget':
      return 'nuget'
    case 'oci':
      return 'oci'
    case 'mcpb':
      return 'mcpb'
    default:
      return 'unknown'
  }
}

const normalizeInstallOptions = (server: RegistryServerPayload): McpRegistryInstallOption[] => {
  const options: McpRegistryInstallOption[] = []

  for (const remote of server.remotes || []) {
    if (!remote?.url) {
      continue
    }

    const transportType = remote.type === 'streamable-http' ? 'streamableHttp' : 'sse'
    options.push({
      id: `remote:${transportType}:${remote.url}`,
      packageType: 'remote',
      label: transportType === 'streamableHttp' ? 'Remote / HTTP' : 'Remote / SSE',
      installable: true,
      transportType,
      url: remote.url,
      environmentVariables: normalizeEnvironmentVariables(remote.headers),
      commandPreview: remote.url
    })
  }

  for (const pkg of server.packages || []) {
    const packageType = mapPackageType(pkg.registryType)
    const transportType = pkg.transport?.type === 'streamable-http' ? 'streamableHttp' : pkg.transport?.type
    const identifier = pkg.identifier
    const version = pkg.version
    const installable = packageType === 'npm' || packageType === 'pypi'
    const label =
      packageType === 'npm' ? 'npm / bunx' : packageType === 'pypi' ? 'PyPI / uvx' : packageType.toUpperCase()
    const commandPreview =
      packageType === 'npm'
        ? `bunx -y ${identifier || ''}${version ? `@${version}` : ''}`.trim()
        : packageType === 'pypi'
          ? `uvx ${identifier || ''}${version ? `==${version}` : ''}`.trim()
          : identifier || label

    options.push({
      id: `${packageType}:${identifier || server.name}:${version || 'latest'}`,
      packageType,
      label,
      installable,
      transportType,
      identifier,
      version,
      registryBaseUrl: pkg.registryBaseUrl,
      environmentVariables: normalizeEnvironmentVariables(pkg.environmentVariables),
      commandPreview,
      unsupportedReason: installable ? undefined : '首版暂不支持直接安装'
    })
  }

  return options
}

const normalizeEntry = (item: RegistryResponseItem): McpRegistryEntry | null => {
  const server = item.server
  if (!server?.name) {
    return null
  }

  const officialMeta = item._meta?.['io.modelcontextprotocol.registry/official']
  const installOptions = normalizeInstallOptions(server)
  const searchText = [
    server.name,
    server.title,
    server.description,
    server.websiteUrl,
    server.repository?.url,
    ...installOptions.map((option) => option.identifier || option.url || option.label)
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()

  return {
    id: server.name,
    name: server.name,
    title: server.title,
    description: server.description,
    version: server.version,
    websiteUrl: server.websiteUrl,
    repositoryUrl: server.repository?.url,
    iconUrl: server.icons?.[0]?.src,
    tags: [],
    installable: installOptions.some((option) => option.installable),
    official: officialMeta?.status === 'active',
    publishedAt: officialMeta?.publishedAt,
    updatedAt: officialMeta?.updatedAt,
    installOptions,
    searchText
  }
}

const preferEntry = (current: McpRegistryEntry, candidate: McpRegistryEntry): McpRegistryEntry => {
  if (candidate.official && !current.official) {
    return candidate
  }
  if (!candidate.official && current.official) {
    return current
  }

  const currentUpdated = Date.parse(current.updatedAt || current.publishedAt || '') || 0
  const candidateUpdated = Date.parse(candidate.updatedAt || candidate.publishedAt || '') || 0
  if (candidateUpdated > currentUpdated) {
    return candidate
  }

  return current
}

export const mergeRegistryEntries = (entries: McpRegistryEntry[]): McpRegistryEntry[] => {
  const byName = new Map<string, McpRegistryEntry>()
  for (const entry of entries) {
    const existing = byName.get(entry.name)
    byName.set(entry.name, existing ? preferEntry(existing, entry) : entry)
  }
  return [...byName.values()]
}

const filterEntries = (entries: McpRegistryEntry[], query: McpMarketplaceQuery): McpRegistryEntry[] => {
  let nextEntries = entries

  if (query.query?.trim()) {
    const keywords = query.query.toLowerCase().split(/\s+/).filter(Boolean)
    nextEntries = nextEntries.filter((entry) => keywords.every((keyword) => entry.searchText.includes(keyword)))
  }

  if (query.packageType && query.packageType !== 'all') {
    nextEntries = nextEntries.filter((entry) =>
      entry.installOptions.some((option) => option.packageType === query.packageType)
    )
  }

  return nextEntries
}

const sortEntries = (entries: McpRegistryEntry[], sort: McpRegistrySort = 'official'): McpRegistryEntry[] => {
  return [...entries].sort((left, right) => {
    if (sort === 'name') {
      return left.name.localeCompare(right.name)
    }

    const leftUpdated = Date.parse(left.updatedAt || left.publishedAt || '') || 0
    const rightUpdated = Date.parse(right.updatedAt || right.publishedAt || '') || 0

    if (sort === 'updated') {
      return rightUpdated - leftUpdated
    }

    if (left.official !== right.official) {
      return left.official ? -1 : 1
    }

    if (rightUpdated !== leftUpdated) {
      return rightUpdated - leftUpdated
    }

    return left.name.localeCompare(right.name)
  })
}

export const fetchMcpMarketplacePage = async (query: McpMarketplaceQuery = {}): Promise<McpMarketplacePage> => {
  const cacheKey = cacheKeyFor(query)
  const cached = CacheService.get<McpMarketplacePage>(cacheKey)
  if (cached) {
    return cached
  }

  try {
    const response = await requestJson<RegistryResponse>(buildUrl(query))
    const normalized = mergeRegistryEntries(
      (response.servers || []).map(normalizeEntry).filter(Boolean) as McpRegistryEntry[]
    )
    const filtered = filterEntries(normalized, query)
    const sorted = sortEntries(filtered, query.sort || 'official')
    const page: McpMarketplacePage = {
      entries: sorted,
      nextCursor: response.metadata?.nextCursor || null,
      totalCount: response.metadata?.count || sorted.length
    }
    CacheService.set(cacheKey, page, PAGE_CACHE_TTL)
    return page
  } catch (error) {
    logger.error('Failed to fetch MCP Registry page', error as Error, query)
    throw error
  }
}
