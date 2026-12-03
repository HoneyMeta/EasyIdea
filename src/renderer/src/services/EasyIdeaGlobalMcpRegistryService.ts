import { type CrossToolDef, getCrossToolDefinitions } from '@renderer/pages/project/cross-generate/crossGenerateTools'
import {
  BuiltInSkillService,
  ensureBuiltInModuleSkills,
  isBuiltInModuleSkill
} from '@renderer/services/BuiltInSkillService'
import { PROJECT_WORKBENCH_MCP_TOOLS } from '@renderer/services/ProjectWorkbenchMcpTools'
import { ScopedSkillService } from '@renderer/services/ScopedSkillService'
import { SkillBindingService } from '@renderer/services/SkillBindingService'
import store from '@renderer/store'
import { hubMCPServer, resolveBuiltinMCPServers } from '@renderer/store/mcp'
import type {
  BuiltinMCPServer,
  MCPCallToolResponse,
  MCPServer,
  MCPTool,
  ProjectModuleKey,
  ScopedInstalledSkill,
  SkillBinding
} from '@renderer/types'
import {
  EASYIDEA_GLOBAL_MCP_GROUP_IDS,
  type EasyIdeaGlobalMcpAvailability,
  type EasyIdeaGlobalMcpCallToolResult,
  type EasyIdeaGlobalMcpGroup,
  type EasyIdeaGlobalMcpGroupId,
  type EasyIdeaGlobalMcpToolDetail,
  type EasyIdeaGlobalMcpToolSummary,
  type EasyIdeaGlobalRegistryMode,
  type EasyIdeaGlobalSkillCatalogDetail,
  type EasyIdeaGlobalSkillCatalogItem
} from '@shared/easyideaDomainMcp'

export type EasyIdeaDomainProjectToolDefinition = {
  description: string
  name: string
  parameters?: Record<string, string>
}

type RegistryEntry = {
  availability: EasyIdeaGlobalMcpAvailability
  description: string
  examples?: string[]
  groupId: EasyIdeaGlobalMcpGroupId
  parameters: Record<string, string>
  rawToolName: string
  serverId: string
  serverName: string
  sourceType: 'builtin' | 'domain'
  toolId: string
}

type BuiltinRegistryToolSnapshot = {
  availability: EasyIdeaGlobalMcpAvailability
  tools: MCPTool[]
}

type BuiltinServerCacheEntry = {
  key: string
  snapshot: BuiltinRegistryToolSnapshot
}

type SkillCatalogEntry = EasyIdeaGlobalSkillCatalogDetail

const BUILTIN_CACHE_TTL_MS = 30_000
const EASYIDEA_SKILL_CATALOG_ITEM_ID_PREFIX = 'skill:'
const EASYIDEA_OFFICIAL_SKILL_PROVIDERS = new Set(['easyidea', 'easyidea-builtin', 'easyidea-official'])
const EASYIDEA_OFFICIAL_SKILL_SOURCE_PREFIXES = [
  'easyidea-builtin:',
  'marketplace:skill:easyidea/',
  'marketplace:skill:honeymeta/',
  'marketplace:skill:easyidea-official/'
]

export const EASYIDEA_GLOBAL_REGISTRY_TOOL_DEFINITIONS: EasyIdeaDomainProjectToolDefinition[] = [
  {
    name: 'mcp_list_groups',
    description: 'List EasyIdea official MCP groups or official skill groups for cross-module discovery.',
    parameters: {
      mode: 'string - Optional registry mode: "mcp" or "skills". Defaults to "mcp".'
    }
  },
  {
    name: 'mcp_list_tools',
    description: 'List registered MCP tools or official skills for the requested EasyIdea groups.',
    parameters: {
      groupIds: `array - Requested group IDs. Allowed values: ${EASYIDEA_GLOBAL_MCP_GROUP_IDS.join(', ')}`,
      mode: 'string - Optional registry mode: "mcp" or "skills". Defaults to "mcp".'
    }
  },
  {
    name: 'mcp_get_tool_details',
    description: 'Fetch detailed metadata for specific registered MCP tools or official skills.',
    parameters: {
      toolIds: 'array - Stable tool IDs returned by mcp_list_tools, or skill item IDs when mode="skills".',
      mode: 'string - Optional registry mode: "mcp" or "skills". Defaults to "mcp".'
    }
  },
  {
    name: 'mcp_call_tool',
    description: 'Proxy-call a registered EasyIdea official MCP tool by stable tool ID with raw arguments.',
    parameters: {
      toolId: 'string - Stable tool ID returned by mcp_list_tools',
      arguments: 'object - Raw argument object passed directly to the target MCP tool'
    }
  }
]

const EASYIDEA_GLOBAL_REGISTRY_TOOL_NAMES = new Set(EASYIDEA_GLOBAL_REGISTRY_TOOL_DEFINITIONS.map((tool) => tool.name))

const GROUP_METADATA: Record<EasyIdeaGlobalMcpGroupId, { description: string; label: string }> = {
  project: {
    label: '项目',
    description: 'Project selection, creation, and research browser entry tools.'
  },
  idea: {
    label: '灵感',
    description: 'Idea map reading and mutation tools.'
  },
  coding: {
    label: '编程',
    description: 'Coding workspace reading, file mutation, and code generation helpers.'
  },
  writing: {
    label: '写作',
    description: 'Writing, LaTeX, and manuscript management tools.'
  },
  report: {
    label: '报告',
    description: 'Report and slide generation or editing tools.'
  },
  datahub: {
    label: '图表',
    description: 'DataHub item creation, update, and rendering tools.'
  },
  references: {
    label: '文献',
    description: 'Reference retrieval, reader jobs, and literature helpers.'
  },
  authors: {
    label: '作者',
    description: 'Author directory tools.'
  },
  journals: {
    label: '期刊',
    description: 'Journal matching and submission preparation tools.'
  },
  skills: {
    label: 'Skills',
    description: 'Skill-related tools.'
  },
  office: {
    label: 'Office',
    description: 'DOCX, PDF, PPTX, and XLSX deterministic file tools.'
  },
  git: {
    label: 'Git',
    description: 'Git-oriented tools.'
  },
  system: {
    label: '系统',
    description: 'File, terminal, and EasyIdea official builtin MCP tools.'
  }
}

function buildDomainToolId(rawToolName: string) {
  return `domain:easyidea-domain:${rawToolName}`
}

function buildBuiltinToolId(serverId: string, rawToolName: string) {
  return `builtin:${serverId}:${rawToolName}`
}

function buildSkillCatalogItemId(
  scope: EasyIdeaGlobalSkillCatalogItem['scope'],
  filename: string,
  groupId: EasyIdeaGlobalMcpGroupId
) {
  return `${EASYIDEA_SKILL_CATALOG_ITEM_ID_PREFIX}${scope}:${filename}:${groupId}`
}

export function isEasyIdeaSkillCatalogItemId(itemId: string): boolean {
  return String(itemId || '')
    .trim()
    .startsWith(EASYIDEA_SKILL_CATALOG_ITEM_ID_PREFIX)
}

function parseRegistryToolId(toolId: string) {
  const domainPrefix = 'domain:easyidea-domain:'
  const builtinPrefix = 'builtin:'
  if (toolId.startsWith(domainPrefix)) {
    return {
      rawToolName: toolId.slice(domainPrefix.length),
      serverId: 'easyidea-domain',
      sourceType: 'domain' as const
    }
  }

  if (toolId.startsWith(builtinPrefix)) {
    const rest = toolId.slice(builtinPrefix.length)
    const separatorIndex = rest.lastIndexOf(':')
    if (separatorIndex <= 0) {
      return null
    }
    return {
      rawToolName: rest.slice(separatorIndex + 1),
      serverId: rest.slice(0, separatorIndex),
      sourceType: 'builtin' as const
    }
  }

  return null
}

function toStringRecord(value: Record<string, string> | undefined): Record<string, string> {
  return value ? { ...value } : {}
}

function normalizeGroupIds(groupIds?: string[]): EasyIdeaGlobalMcpGroupId[] {
  const normalized = (groupIds || []).filter((groupId): groupId is EasyIdeaGlobalMcpGroupId =>
    EASYIDEA_GLOBAL_MCP_GROUP_IDS.includes(groupId as EasyIdeaGlobalMcpGroupId)
  )
  return Array.from(new Set(normalized))
}

function classifyDomainToolGroup(rawToolName: string): EasyIdeaGlobalMcpGroupId {
  if (rawToolName === 'browser_open_research' || rawToolName.startsWith('project_')) {
    return 'project'
  }
  if (rawToolName === 'search_papers' || rawToolName.startsWith('references_')) {
    return 'references'
  }
  if (rawToolName.startsWith('idea_')) return 'idea'
  if (rawToolName.startsWith('coding_')) return 'coding'
  if (rawToolName.startsWith('writing_')) return 'writing'
  if (rawToolName.startsWith('report_')) return 'report'
  if (rawToolName.startsWith('datahub_')) return 'datahub'
  if (rawToolName.startsWith('authors_')) return 'authors'
  if (rawToolName.startsWith('journals_')) return 'journals'
  if (rawToolName.startsWith('skills_')) return 'skills'
  if (rawToolName.startsWith('office_')) return 'office'
  if (rawToolName.startsWith('git_')) return 'git'
  if (rawToolName.startsWith('file_') || rawToolName.startsWith('terminal_')) return 'system'
  return 'system'
}

function normalizeSkillToolName(rawToolName: string): string {
  const normalized = String(rawToolName || '').trim()
  return normalized.startsWith('easyidea-domain_') ? normalized.slice('easyidea-domain_'.length) : normalized
}

function normalizeProvider(value?: string): string {
  return String(value || '').trim()
}

function isEasyIdeaOfficialSkillSource(sourcePath?: string): boolean {
  const normalizedSourcePath = String(sourcePath || '')
    .trim()
    .toLowerCase()
  return EASYIDEA_OFFICIAL_SKILL_SOURCE_PREFIXES.some((prefix) => normalizedSourcePath.startsWith(prefix))
}

export function isEasyIdeaOfficialSkillCatalogCandidate(input: {
  binding?: Pick<SkillBinding, 'provider'>
  filename: string
  sourcePath?: string
}): boolean {
  if (isBuiltInModuleSkill(input.filename, input.sourcePath)) {
    return true
  }

  const normalizedProvider = normalizeProvider(input.binding?.provider).toLowerCase()
  if (normalizedProvider && EASYIDEA_OFFICIAL_SKILL_PROVIDERS.has(normalizedProvider)) {
    return true
  }

  return isEasyIdeaOfficialSkillSource(input.sourcePath)
}

function mapProjectModuleKeyToGroup(moduleKey: ProjectModuleKey): EasyIdeaGlobalMcpGroupId | null {
  switch (moduleKey) {
    case 'research':
      return 'project'
    case 'idea':
    case 'coding':
    case 'writing':
    case 'report':
    case 'datahub':
    case 'references':
    case 'authors':
    case 'git':
    case 'journals':
      return moduleKey
    case 'all':
      return 'skills'
    default:
      return null
  }
}

function dedupeGroupIds(groupIds: Array<EasyIdeaGlobalMcpGroupId | null | undefined>): EasyIdeaGlobalMcpGroupId[] {
  return Array.from(new Set(groupIds.filter((groupId): groupId is EasyIdeaGlobalMcpGroupId => Boolean(groupId))))
}

function resolveSkillGroupIds(input: {
  binding?: Pick<SkillBinding, 'moduleKeys'>
  installed: Pick<ScopedInstalledSkill, 'metadata'>
  moduleKeysFromDefinition?: ProjectModuleKey[]
}): EasyIdeaGlobalMcpGroupId[] {
  const bindingGroups = dedupeGroupIds(
    (input.binding?.moduleKeys || []).map((moduleKey) => mapProjectModuleKeyToGroup(moduleKey))
  )
  const definitionGroups = dedupeGroupIds(
    (input.moduleKeysFromDefinition || []).map((moduleKey) => mapProjectModuleKeyToGroup(moduleKey))
  )
  const inferredGroups = dedupeGroupIds(
    (input.installed.metadata.tools || []).map((toolName) => classifyDomainToolGroup(normalizeSkillToolName(toolName)))
  )
  const groups = dedupeGroupIds([...bindingGroups, ...definitionGroups, ...inferredGroups])
  return groups.length > 0 ? groups : ['skills']
}

function domainToolToRegistryEntry(tool: EasyIdeaDomainProjectToolDefinition | CrossToolDef): RegistryEntry {
  const rawToolName = tool.name
  return {
    availability: { status: 'available' },
    description: tool.description || '',
    groupId: classifyDomainToolGroup(rawToolName),
    parameters: 'parameters' in tool ? toStringRecord(tool.parameters) : {},
    rawToolName,
    serverId: 'easyidea-domain',
    serverName: 'EasyIdea Domain',
    sourceType: 'domain',
    toolId: buildDomainToolId(rawToolName)
  }
}

function extractBuiltinToolParameters(tool: MCPTool): Record<string, string> {
  const properties =
    tool.inputSchema && typeof tool.inputSchema === 'object' && tool.inputSchema.properties
      ? (tool.inputSchema.properties as Record<string, Record<string, unknown>>)
      : {}

  return Object.fromEntries(
    Object.entries(properties).map(([key, schema]) => {
      const description = typeof schema?.description === 'string' ? schema.description.trim() : ''
      const type = typeof schema?.type === 'string' ? schema.type : 'unknown'
      return [key, description || type]
    })
  )
}

function buildBuiltinServerCacheKey(server: MCPServer) {
  return JSON.stringify({
    args: server.args || [],
    command: server.command || '',
    env: server.env || {},
    id: server.id,
    isActive: server.isActive,
    timeout: server.timeout || 0
  })
}

function availabilityFromError(server: MCPServer, error: unknown): EasyIdeaGlobalMcpAvailability {
  const message = error instanceof Error ? error.message : String(error)
  const serverInactiveReason = !server.isActive ? 'Builtin MCP server is currently disabled.' : ''
  const serverConfigReason = server.shouldConfig ? 'Builtin MCP server still requires local configuration.' : ''
  return {
    status: 'unavailable',
    unavailableReason: [serverInactiveReason, serverConfigReason, message].filter(Boolean).join(' ')
  }
}

function builtinToolToRegistryEntry(server: MCPServer, tool: MCPTool): RegistryEntry {
  return {
    availability: { status: 'available' },
    description: tool.description || '',
    groupId: 'system',
    parameters: extractBuiltinToolParameters(tool),
    rawToolName: tool.name,
    serverId: server.id,
    serverName: server.name,
    sourceType: 'builtin',
    toolId: buildBuiltinToolId(server.id, tool.name)
  }
}

function builtinPlaceholderEntry(server: MCPServer, availability: EasyIdeaGlobalMcpAvailability): RegistryEntry {
  return {
    availability,
    description: `Official EasyIdea builtin MCP server placeholder for ${server.name}.`,
    groupId: 'system',
    parameters: {},
    rawToolName: '$unavailable',
    serverId: server.id,
    serverName: server.name,
    sourceType: 'builtin',
    toolId: buildBuiltinToolId(server.id, '$unavailable')
  }
}

function dedupeEntries(entries: RegistryEntry[]): RegistryEntry[] {
  const byToolId = new Map<string, RegistryEntry>()
  for (const entry of entries) {
    if (!byToolId.has(entry.toolId)) {
      byToolId.set(entry.toolId, entry)
    }
  }
  return Array.from(byToolId.values())
}

async function fetchBuiltinServerTools(server: MCPServer): Promise<BuiltinRegistryToolSnapshot> {
  try {
    const tools = await window.api.mcp.listTools(server)
    return {
      availability: { status: 'available' },
      tools
    }
  } catch (error) {
    return {
      availability: availabilityFromError(server, error),
      tools: []
    }
  }
}

export function isEasyIdeaGlobalRegistryToolName(toolName: string): boolean {
  return EASYIDEA_GLOBAL_REGISTRY_TOOL_NAMES.has(String(toolName || '').trim())
}

export function listEasyIdeaGlobalRegistryToolDefinitions(): EasyIdeaDomainProjectToolDefinition[] {
  return EASYIDEA_GLOBAL_REGISTRY_TOOL_DEFINITIONS.map((tool) => ({
    ...tool,
    parameters: toStringRecord(tool.parameters)
  }))
}

export function listEasyIdeaOfficialBuiltinServers(): BuiltinMCPServer[] {
  const state = store.getState() as { mcp?: { builtinOverrides?: Parameters<typeof resolveBuiltinMCPServers>[0] } }
  const resolvedBuiltinServers = resolveBuiltinMCPServers(state.mcp?.builtinOverrides || {})
  const officialServers = resolvedBuiltinServers.filter((server) => server.provider === 'EasyIdea')
  const servers = officialServers.some((server) => server.id === hubMCPServer.id)
    ? officialServers
    : [hubMCPServer, ...officialServers]
  return servers
}

class EasyIdeaGlobalMcpRegistryService {
  private builtinToolCache = new Map<string, BuiltinServerCacheEntry>()

  private getDomainEntries() {
    const domainEntries = [
      ...EASYIDEA_DOMAIN_PROJECT_MANAGEMENT_TOOLS.map(domainToolToRegistryEntry),
      ...getCrossToolDefinitions({ includeAllWriteTools: true, includeTerminal: true }).map(domainToolToRegistryEntry)
    ]
    return dedupeEntries(domainEntries)
  }

  private async getBuiltinSnapshot(server: MCPServer): Promise<BuiltinRegistryToolSnapshot> {
    const cacheKey = buildBuiltinServerCacheKey(server)
    const existing = this.builtinToolCache.get(server.id)
    if (existing && existing.key === cacheKey) {
      return existing.snapshot
    }

    const snapshot = await fetchBuiltinServerTools(server)
    this.builtinToolCache.set(server.id, { key: cacheKey, snapshot })
    globalThis.setTimeout(() => {
      const current = this.builtinToolCache.get(server.id)
      if (current?.key === cacheKey) {
        this.builtinToolCache.delete(server.id)
      }
    }, BUILTIN_CACHE_TTL_MS)
    return snapshot
  }

  private async getBuiltinEntries() {
    const servers = listEasyIdeaOfficialBuiltinServers()
    const snapshots = await Promise.all(
      servers.map(async (server) => ({
        server,
        snapshot: await this.getBuiltinSnapshot(server)
      }))
    )

    const entries = snapshots.flatMap(({ server, snapshot }) => {
      if (snapshot.tools.length === 0) {
        return [builtinPlaceholderEntry(server, snapshot.availability)]
      }
      return snapshot.tools.map((tool) => builtinToolToRegistryEntry(server, tool))
    })

    return dedupeEntries(entries)
  }

  private async getRegistryEntries() {
    return [...this.getDomainEntries(), ...(await this.getBuiltinEntries())]
  }

  private async getSkillEntries(projectIdHint?: string): Promise<SkillCatalogEntry[]> {
    await ensureBuiltInModuleSkills()

    const builtInDefinitions = new Map(
      BuiltInSkillService.listDefinitions().map((definition) => [definition.filename, definition])
    )
    const [globalInstalled, projectInstalled, globalBindings, projectBindings] = await Promise.all([
      ScopedSkillService.listInstalled({ scope: 'global' }),
      projectIdHint
        ? ScopedSkillService.listInstalled({ projectId: projectIdHint, scope: 'project' })
        : Promise.resolve([]),
      SkillBindingService.listGlobalBindings(),
      projectIdHint ? SkillBindingService.listProjectBindings(projectIdHint) : Promise.resolve([])
    ])

    const bindingByScopedKey = new Map<string, SkillBinding>()
    for (const binding of [...globalBindings, ...projectBindings]) {
      bindingByScopedKey.set(`${binding.scope}:${binding.filename}`, binding)
    }

    const installedSkills = [
      ...projectInstalled.map((installed) => ({ installed, scope: 'project' as const })),
      ...globalInstalled.map((installed) => ({ installed, scope: 'global' as const }))
    ]

    const entries: SkillCatalogEntry[] = []
    for (const { installed, scope } of installedSkills) {
      const binding = bindingByScopedKey.get(`${scope}:${installed.filename}`)
      if (
        !isEasyIdeaOfficialSkillCatalogCandidate({
          binding,
          filename: installed.filename,
          sourcePath: installed.metadata.sourcePath
        })
      ) {
        continue
      }

      const definition = builtInDefinitions.get(installed.filename)
      const groupIds = resolveSkillGroupIds({
        binding,
        installed,
        moduleKeysFromDefinition: definition?.moduleKeys
      })
      const provider =
        normalizeProvider(binding?.provider) ||
        (isBuiltInModuleSkill(installed.filename, installed.metadata.sourcePath) ? 'easyidea-builtin' : 'EasyIdea')
      const toolHints = Array.from(new Set([...(definition?.tools || []), ...(installed.metadata.tools || [])]))
      const moduleKeys = binding?.moduleKeys?.length ? binding.moduleKeys : definition?.moduleKeys || []
      const active = binding?.enabled === true
      const origin: SkillCatalogEntry['origin'] = isBuiltInModuleSkill(
        installed.filename,
        installed.metadata.sourcePath
      )
        ? 'builtin'
        : scope

      for (const groupId of groupIds) {
        entries.push({
          active,
          description: installed.metadata.description || definition?.description || '',
          format: 'skill',
          groupId,
          inventoryOnly: !active,
          itemId: buildSkillCatalogItemId(scope, installed.filename, groupId),
          moduleKeys,
          name: installed.metadata.name || definition?.name || installed.filename,
          origin,
          provider,
          scope,
          sourcePath: installed.metadata.sourcePath,
          toolHints
        })
      }
    }

    const deduped = new Map<string, SkillCatalogEntry>()
    for (const entry of entries) {
      if (!deduped.has(entry.itemId)) {
        deduped.set(entry.itemId, entry)
      }
    }
    return Array.from(deduped.values())
  }

  async listGroups(
    mode: EasyIdeaGlobalRegistryMode = 'mcp',
    projectIdHint?: string
  ): Promise<EasyIdeaGlobalMcpGroup[]> {
    const entries = mode === 'skills' ? await this.getSkillEntries(projectIdHint) : await this.getRegistryEntries()
    return EASYIDEA_GLOBAL_MCP_GROUP_IDS.map((groupId) => ({
      description: GROUP_METADATA[groupId].description,
      groupId,
      label: GROUP_METADATA[groupId].label,
      toolCount: entries.filter((entry) => entry.groupId === groupId).length
    }))
  }

  async listTools(
    groupIds?: string[],
    mode: EasyIdeaGlobalRegistryMode = 'mcp',
    projectIdHint?: string
  ): Promise<EasyIdeaGlobalMcpToolSummary[] | EasyIdeaGlobalSkillCatalogItem[]> {
    const normalizedGroupIds = normalizeGroupIds(groupIds)
    if (mode === 'skills') {
      const entries = await this.getSkillEntries(projectIdHint)
      return entries
        .filter((entry) => normalizedGroupIds.length === 0 || normalizedGroupIds.includes(entry.groupId))
        .map(({ active, description, format, groupId, inventoryOnly, itemId, name, origin, provider, scope }) => ({
          active,
          description,
          format,
          groupId,
          inventoryOnly,
          itemId,
          name,
          origin,
          provider,
          scope
        }))
    }

    const entries = await this.getRegistryEntries()
    return entries
      .filter((entry) => normalizedGroupIds.length === 0 || normalizedGroupIds.includes(entry.groupId))
      .map((entry) => ({
        availability: entry.availability,
        description: entry.description,
        groupId: entry.groupId,
        rawToolName: entry.rawToolName,
        serverId: entry.serverId,
        serverName: entry.serverName,
        sourceType: entry.sourceType,
        toolId: entry.toolId
      }))
  }

  async getToolDetails(
    toolIds: string[],
    mode: EasyIdeaGlobalRegistryMode = 'mcp',
    projectIdHint?: string
  ): Promise<EasyIdeaGlobalMcpToolDetail[] | EasyIdeaGlobalSkillCatalogDetail[]> {
    if (mode === 'skills') {
      const wanted = new Set((toolIds || []).map((toolId) => String(toolId || '').trim()).filter(Boolean))
      const entries = await this.getSkillEntries(projectIdHint)
      return entries.filter((entry) => wanted.size === 0 || wanted.has(entry.itemId))
    }

    const wanted = new Set((toolIds || []).map((toolId) => String(toolId || '').trim()).filter(Boolean))
    const entries = await this.getRegistryEntries()
    return entries
      .filter((entry) => wanted.size === 0 || wanted.has(entry.toolId))
      .map((entry) => ({
        ...entry
      }))
  }

  async callTool(input: {
    args: Record<string, unknown>
    callBuiltinTool: (
      server: MCPServer,
      toolName: string,
      args: Record<string, unknown>
    ) => Promise<MCPCallToolResponse>
    callDomainTool: (toolName: string, args: Record<string, unknown>) => Promise<unknown>
    mode?: EasyIdeaGlobalRegistryMode
    toolId: string
  }): Promise<EasyIdeaGlobalMcpCallToolResult> {
    if (input.mode === 'skills' || isEasyIdeaSkillCatalogItemId(input.toolId)) {
      return {
        ok: false,
        reason: 'Skills registry items are query-only and cannot be executed via mcp_call_tool.',
        toolId: input.toolId
      }
    }

    const parsed = parseRegistryToolId(input.toolId)
    if (!parsed) {
      return {
        ok: false,
        reason: `Unknown EasyIdea global MCP toolId: ${input.toolId}`,
        toolId: input.toolId
      }
    }

    if (parsed.sourceType === 'domain') {
      try {
        const value = await input.callDomainTool(parsed.rawToolName, input.args)
        return {
          ok: true,
          serverId: parsed.serverId,
          toolId: input.toolId,
          value
        }
      } catch (error) {
        return {
          ok: false,
          reason: error instanceof Error ? error.message : String(error),
          serverId: parsed.serverId,
          toolId: input.toolId
        }
      }
    }

    const server = listEasyIdeaOfficialBuiltinServers().find((candidate) => candidate.id === parsed.serverId)
    if (!server) {
      return {
        ok: false,
        reason: `Builtin MCP server not found: ${parsed.serverId}`,
        serverId: parsed.serverId,
        toolId: input.toolId
      }
    }

    const snapshot = await this.getBuiltinSnapshot(server)
    if (snapshot.availability.status !== 'available') {
      return {
        ok: false,
        reason: snapshot.availability.unavailableReason || `Builtin MCP server is unavailable: ${server.name}`,
        serverId: parsed.serverId,
        toolId: input.toolId
      }
    }

    if (parsed.rawToolName === '$unavailable') {
      return {
        ok: false,
        reason: snapshot.availability.unavailableReason || `Builtin MCP server is unavailable: ${server.name}`,
        serverId: parsed.serverId,
        toolId: input.toolId
      }
    }

    const tool = snapshot.tools.find((candidate) => candidate.name === parsed.rawToolName)
    if (!tool) {
      return {
        ok: false,
        reason: `Builtin MCP tool not found on server ${server.name}: ${parsed.rawToolName}`,
        serverId: parsed.serverId,
        toolId: input.toolId
      }
    }

    try {
      const value = await input.callBuiltinTool(server, tool.name, input.args)
      return {
        ok: true,
        serverId: parsed.serverId,
        toolId: input.toolId,
        value
      }
    } catch (error) {
      return {
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
        serverId: parsed.serverId,
        toolId: input.toolId
      }
    }
  }
}

export const EASYIDEA_DOMAIN_PROJECT_MANAGEMENT_TOOLS: EasyIdeaDomainProjectToolDefinition[] = [
  {
    name: 'project_list',
    description:
      'List current EasyIdea projects so the session can decide whether to reuse an existing project or create a new one.'
  },
  {
    name: 'project_create',
    description:
      'Create a real EasyIdea project, optionally opening a target module right after creation. If you organize or generate initial project files after this call, finish by calling git_commit_checkpoint to create the first meaningful archive.',
    parameters: {
      projectName: 'string - The exact project name to create in EasyIdea',
      description: 'string - Optional short project description',
      major: 'string - Optional major or academic background',
      researchDirection: 'string - Optional specific research direction',
      language: 'string - Optional project language, usually zh',
      template: 'string - Optional project template, usually custom',
      forceDuplicate: 'boolean - Create another project even if the exact same name already exists',
      openAfterCreate: 'boolean - Whether to open the created/reused project after completion, defaults to true',
      module: 'string - Optional module to open after creation',
      existingProjectPath:
        'string - Optional absolute path to an already-organized existing folder. When provided, register THIS folder as the project root as-is (no new folder is created), instead of scaffolding a new empty project under research-projects. Use after in-place organizing a user folder.',
      deferInitialArchive:
        'boolean - Use true when project_create must run before file organization; call git_commit_checkpoint after all files are moved/generated to create the meaningful first archive.'
    }
  },
  {
    name: 'project_open',
    description: 'Open or switch to an EasyIdea project and optionally focus a specific module.',
    parameters: {
      projectId: 'string - Optional project ID to open',
      projectName: 'string - Optional exact project name to open when projectId is unknown',
      module: 'string - Optional module to focus, defaults to idea'
    }
  },
  {
    name: 'browser_open_research',
    description: 'Open a browser research entry, for example Google Scholar or a specific research URL.',
    parameters: {
      query: 'string - Optional Scholar search query',
      url: 'string - Optional direct URL to open instead of search query'
    }
  },
  ...PROJECT_WORKBENCH_MCP_TOOLS
]

export const easyIdeaGlobalMcpRegistryService = new EasyIdeaGlobalMcpRegistryService()
