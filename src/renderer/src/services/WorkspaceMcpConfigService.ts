import { loggerService } from '@logger'
import {
  getMcpServerType,
  type MCPServer,
  type MCPServerInstallSource,
  type McpServerType,
  safeValidateMcpConfig,
  type WorkspaceMcpSource
} from '@renderer/types'

import { joinWorkspacePath, resolveWorkspaceRoot } from './WorkspaceInstructionService'

const logger = loggerService.withContext('WorkspaceMcpConfigService')

function buildCommandKey(server: Pick<MCPServer, 'command' | 'args'>): string {
  if (!server.command?.trim()) {
    return ''
  }
  return [server.command.trim(), ...(server.args || [])].join(' ')
}

export function getWorkspaceMcpConflictKey(
  server: Pick<MCPServer, 'id' | 'name' | 'baseUrl' | 'command' | 'args'>
): string {
  const commandKey = buildCommandKey(server)
  return [server.id, server.name, server.baseUrl, commandKey].find((value) => Boolean(value?.trim()))?.trim() || ''
}

export function mergeWorkspaceMcpServers(configuredServers: MCPServer[], workspaceServers: MCPServer[]): MCPServer[] {
  const mergedServers = [...configuredServers]
  const knownConflictKeys = new Set(
    configuredServers.map((server) => getWorkspaceMcpConflictKey(server)).filter((key) => key.length > 0)
  )

  for (const workspaceServer of workspaceServers) {
    const conflictKey = getWorkspaceMcpConflictKey(workspaceServer)
    if (conflictKey && knownConflictKeys.has(conflictKey)) {
      continue
    }

    mergedServers.push(workspaceServer)
    if (conflictKey) {
      knownConflictKeys.add(conflictKey)
    }
  }

  return mergedServers
}

function toMcpServer(alias: string, config: Record<string, any>): MCPServer {
  const baseUrl =
    typeof config.baseUrl === 'string' ? config.baseUrl : typeof config.url === 'string' ? config.url : undefined
  const command = typeof config.command === 'string' ? config.command : undefined
  const explicitType = typeof config.type === 'string' ? (config.type as McpServerType) : undefined
  const resolvedType =
    baseUrl && (!explicitType || (explicitType === 'stdio' && !command))
      ? getMcpServerType(baseUrl)
      : explicitType || (command ? 'stdio' : undefined)

  return {
    id: typeof config.id === 'string' && config.id.trim() ? config.id.trim() : alias,
    name: typeof config.name === 'string' && config.name.trim() ? config.name.trim() : alias,
    origin: 'workspace-mcp',
    type: resolvedType,
    description: typeof config.description === 'string' ? config.description : undefined,
    baseUrl,
    command,
    registryUrl: typeof config.registryUrl === 'string' ? config.registryUrl : undefined,
    args: Array.isArray(config.args) ? config.args.filter((value) => typeof value === 'string') : undefined,
    env: config.env && typeof config.env === 'object' ? config.env : undefined,
    headers: config.headers && typeof config.headers === 'object' ? config.headers : undefined,
    provider: typeof config.provider === 'string' ? config.provider : undefined,
    providerUrl: typeof config.providerUrl === 'string' ? config.providerUrl : undefined,
    logoUrl: typeof config.logoUrl === 'string' ? config.logoUrl : undefined,
    tags: Array.isArray(config.tags) ? config.tags.filter((value) => typeof value === 'string') : undefined,
    longRunning: typeof config.longRunning === 'boolean' ? config.longRunning : undefined,
    timeout: typeof config.timeout === 'number' ? config.timeout : undefined,
    reference: typeof config.reference === 'string' ? config.reference : undefined,
    searchKey: typeof config.searchKey === 'string' ? config.searchKey : undefined,
    configSample: config.configSample,
    disabledTools: Array.isArray(config.disabledTools)
      ? config.disabledTools.filter((value) => typeof value === 'string')
      : undefined,
    disabledAutoApproveTools: Array.isArray(config.disabledAutoApproveTools)
      ? config.disabledAutoApproveTools.filter((value) => typeof value === 'string')
      : undefined,
    shouldConfig: typeof config.shouldConfig === 'boolean' ? config.shouldConfig : undefined,
    isActive: typeof config.isActive === 'boolean' ? config.isActive : true,
    installSource:
      typeof config.installSource === 'string'
        ? (config.installSource as MCPServerInstallSource)
        : ('protocol' as MCPServerInstallSource)
  }
}

export const WorkspaceMcpConfigService = {
  async load(options: { projectId?: string; workspaceRoot?: string }): Promise<WorkspaceMcpSource | null> {
    const workspaceRoot = await resolveWorkspaceRoot(options)
    if (!workspaceRoot) {
      return null
    }

    const configPath = joinWorkspacePath(workspaceRoot, '.mcp.json')
    let content: string
    try {
      content = await window.api.fs.readText(configPath)
    } catch {
      return null
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(content)
    } catch (error) {
      logger.warn('Failed to parse workspace .mcp.json', {
        configPath,
        error: error instanceof Error ? error.message : String(error)
      })
      return null
    }

    const result = safeValidateMcpConfig(parsed)
    if (!result.success) {
      logger.warn('Workspace .mcp.json failed schema validation', {
        configPath,
        error: result.error.message
      })
      return null
    }

    const servers = Object.entries(result.data.mcpServers).map(([alias, serverConfig]) =>
      toMcpServer(alias, serverConfig as Record<string, any>)
    )

    return {
      workspaceRoot,
      configPath,
      servers
    }
  }
}
