import type { ModuleType } from '@renderer/services/CrossModuleService'
import { type Assistant, type MCPServer, type ProjectModuleKey } from '@renderer/types'

type ResearchClawRequestedStep = 'idea' | 'coding' | 'writing' | 'report' | null | undefined

type ResearchClawActiveModule =
  | 'idea'
  | 'coding'
  | 'writing'
  | 'report'
  | 'browser_research'
  | 'datahub'
  | 'references'
  | 'authors'
  | 'journals'
  | 'skills'
  | null
  | undefined

const PROJECT_ROUTE_PATTERN = /^\/project\/[^/]+\/([^/?#]+)/i
const PROJECT_MODULE_KEYS = new Set<ProjectModuleKey>([
  'research',
  'idea',
  'coding',
  'writing',
  'report',
  'datahub',
  'references',
  'authors',
  'journals',
  'git'
])
const CROSS_TOOL_MODULE_KEYS = new Set<ModuleType>([
  'idea',
  'coding',
  'writing',
  'report',
  'datahub',
  'references',
  'git'
])
function dedupeServers(servers: MCPServer[]): MCPServer[] {
  const deduped = new Map<string, MCPServer>()

  for (const server of servers) {
    const key = server.id || server.name || server.baseUrl || server.command || JSON.stringify(server.args || [])
    if (key && !deduped.has(key)) {
      deduped.set(key, server)
    }
  }

  return Array.from(deduped.values())
}

function parseRouteModule(currentRoute?: string | null): string | null {
  const match = currentRoute?.match(PROJECT_ROUTE_PATTERN)
  return match?.[1] || null
}

function toProjectModuleKey(moduleName?: string | null): ProjectModuleKey | null {
  if (!moduleName) return null
  if (moduleName === 'browser_research' || moduleName === 'skills') return 'research'
  return PROJECT_MODULE_KEYS.has(moduleName as ProjectModuleKey) ? (moduleName as ProjectModuleKey) : null
}

export function resolveResearchClawModuleKey(options: {
  requestedStep?: ResearchClawRequestedStep
  activeModule?: ResearchClawActiveModule
  currentRoute?: string | null
}): ProjectModuleKey {
  if (options.requestedStep) {
    return options.requestedStep
  }

  const activeModuleKey = toProjectModuleKey(options.activeModule)
  if (activeModuleKey) {
    return activeModuleKey
  }

  const routeModuleKey = toProjectModuleKey(parseRouteModule(options.currentRoute))
  if (routeModuleKey) {
    return routeModuleKey
  }

  return 'research'
}

export function resolveResearchClawCrossToolTargetModule(options: {
  activeModule?: ResearchClawActiveModule
  currentRoute?: string | null
  moduleKey?: ProjectModuleKey
}): ModuleType | undefined {
  const moduleCandidates = [
    options.moduleKey || null,
    options.activeModule || null,
    parseRouteModule(options.currentRoute)
  ]

  for (const candidate of moduleCandidates) {
    if (candidate && CROSS_TOOL_MODULE_KEYS.has(candidate as ModuleType)) {
      return candidate as ModuleType
    }
  }

  return undefined
}

export function resolveResearchClawAssistantMcpConfig(
  _baseAssistant: Pick<Assistant, 'mcpMode' | 'mcpServers'>,
  availableServers: MCPServer[]
): Pick<Assistant, 'mcpMode' | 'mcpServers'> {
  return {
    mcpMode: 'manual',
    mcpServers: dedupeServers(availableServers.filter((server) => server.isActive))
  }
}
