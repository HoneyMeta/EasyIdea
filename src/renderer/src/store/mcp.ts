import { loggerService } from '@logger'
import { createSlice, type PayloadAction } from '@reduxjs/toolkit'
import {
  type BuiltinMCPServer,
  type BuiltinMCPServerName,
  BuiltinMCPServerNames as Names,
  isBuiltinMCPServerName,
  type MCPConfig,
  type MCPServer
} from '@renderer/types'
import type { BuiltinMcpOverride } from '@shared/mcpMarketplace'

/*
 * MCP servers in the store.
 *
 * Built-in servers are defined in code and never stored as such. What the user changed about
 * one is kept in `builtinOverrides[name]`, holding only the fields that differ from the code
 * default, so new defaults reach users who never touched a server. `servers` holds the user's
 * own servers; an entry carrying a built-in name is never kept there.
 */

const log = loggerService.withContext('Store:MCP')

export const getBuiltinMCPServerId = (name: string) => `builtin:${name}`

// ---------------------------------------------------------------------------------------------
// Built-in catalogue
// ---------------------------------------------------------------------------------------------

/** A built-in server as it would look in the list, with the fixed identity fields applied. */
const builtinEntry = (
  name: BuiltinMCPServerName,
  fields: Partial<MCPServer> & Pick<MCPServer, 'isActive'>
): BuiltinMCPServer => ({
  provider: 'EasyIdea',
  ...fields,
  name,
  id: getBuiltinMCPServerId(name),
  type: 'inMemory',
  installSource: 'builtin',
  isTrusted: true
})

/** Name, on by default?, and anything else the server needs (placeholders are shown to the user). */
const CATALOGUE: Array<[BuiltinMCPServerName, boolean, Partial<MCPServer>?]> = [
  [
    Names.mcpAutoInstall,
    false,
    {
      reference: 'https://officialsite.honeymeta.com/docs/advanced-basic/mcp/auto-install',
      command: 'npx',
      args: ['-y', '@mcpmarket/mcp-auto-install', 'connect', '--json']
    }
  ],
  [
    Names.memory,
    true,
    {
      reference: 'https://github.com/modelcontextprotocol/servers/tree/main/src/memory',
      env: { MEMORY_FILE_PATH: 'YOUR_MEMORY_FILE_PATH' },
      shouldConfig: true
    }
  ],
  [Names.sequentialThinking, true],
  [Names.braveSearch, false, { env: { BRAVE_API_KEY: 'YOUR_API_KEY' }, shouldConfig: true }],
  [Names.fetch, true],
  [Names.academicSearch, false],
  [Names.citationQa, false],
  [Names.filesystem, false, { args: ['/Users/username/Desktop', '/path/to/other/allowed/dir'], shouldConfig: true }],
  [Names.difyKnowledge, false, { env: { DIFY_KEY: 'YOUR_DIFY_KEY' }, shouldConfig: true }],
  [Names.python, false],
  [
    Names.didiMCP,
    false,
    { reference: 'https://mcp.didichuxing.com/', env: { DIDI_API_KEY: 'YOUR_DIDI_API_KEY' }, shouldConfig: true }
  ],
  [Names.browser, false],
  [Names.playwright, false],
  [Names.latexInstaller, true],
  [Names.researchIndexInspector, false],
  [Names.nowledgeMem, false, { reference: 'https://mem.nowledge.co/', provider: 'Nowledge' }],
  [Names.remoteWorkspace, false]
]

export const builtinMCPServers: BuiltinMCPServer[] = CATALOGUE.map(([name, isActive, fields]) =>
  builtinEntry(name, { isActive, ...fields })
)

/** The tool hub; handled by the main process, not listed with the other built-ins. */
export const hubMCPServer: BuiltinMCPServer = { ...builtinEntry(Names.hub, { isActive: true }), id: 'hub' }

const defaultsByName = new Map<string, BuiltinMCPServer>(builtinMCPServers.map((server) => [server.name, server]))
const defaultsById = new Map<string, BuiltinMCPServer>(builtinMCPServers.map((server) => [server.id, server]))

// ---------------------------------------------------------------------------------------------
// Overrides
// ---------------------------------------------------------------------------------------------

/** The fields a user may change on a built-in server. */
const OVERRIDABLE = [
  'isActive',
  'env',
  'args',
  'headers',
  'disabledTools',
  'disabledAutoApproveTools',
  'timeout',
  'longRunning',
  'providerUrl',
  'logoUrl',
  'tags',
  'description',
  'installedAt',
  'trustedAt',
  'shouldConfig'
] as const satisfies ReadonlyArray<keyof BuiltinMcpOverride>

/** The overridable fields of `edited` that differ (by JSON) from the code default. */
function overrideFor(edited: MCPServer, defaults: BuiltinMCPServer): BuiltinMcpOverride {
  const changed: Record<string, unknown> = {}
  for (const field of OVERRIDABLE) {
    if (JSON.stringify(edited[field]) !== JSON.stringify(defaults[field])) changed[field] = edited[field]
  }
  return changed as BuiltinMcpOverride
}

const withoutBuiltins = (servers: MCPServer[]) => servers.filter((server) => !isBuiltinMCPServerName(server.name))

export const resolveBuiltinMCPServers = (overrides: Record<string, BuiltinMcpOverride> = {}): BuiltinMCPServer[] =>
  builtinMCPServers.map((defaults) => ({
    ...defaults,
    ...overrides[defaults.name],
    // identity is not overridable
    id: defaults.id,
    name: defaults.name,
    type: 'inMemory',
    installSource: 'builtin',
    isTrusted: true
  }))

/** Everything the user sees in the MCP list: built-ins (with their overrides) first, then their own. */
export const resolveEffectiveMCPServers = (
  servers: MCPServer[],
  overrides: Record<string, BuiltinMcpOverride> = {}
): MCPServer[] => [...resolveBuiltinMCPServers(overrides), ...withoutBuiltins(servers)]

// ---------------------------------------------------------------------------------------------
// Slice
// ---------------------------------------------------------------------------------------------

export const initialState: MCPConfig = {
  servers: [],
  builtinOverrides: {},
  isUvInstalled: true,
  isBunInstalled: true
}

/** Puts back any field an older or damaged stored state got wrong. */
function repair(state: MCPConfig) {
  if (!Array.isArray(state.servers)) state.servers = []
  if (typeof state.builtinOverrides !== 'object' || state.builtinOverrides === null) state.builtinOverrides = {}
  if (typeof state.isUvInstalled !== 'boolean') state.isUvInstalled = true
  if (typeof state.isBunInstalled !== 'boolean') state.isBunInstalled = true
}

/** A case reducer that repairs the state before applying `change`. */
const repairing =
  <P>(change: (state: MCPConfig, payload: P) => void) =>
  (state: MCPConfig, action: PayloadAction<P>) => {
    repair(state)
    change(state, action.payload)
  }

/** Saves an edited built-in server as its override; returns false when `server` is not built-in. */
function saveBuiltinEdit(state: MCPConfig, server: MCPServer): boolean {
  if (!isBuiltinMCPServerName(server.name)) return false
  const defaults = defaultsByName.get(server.name)
  if (defaults) state.builtinOverrides[server.name] = overrideFor(server, defaults)
  return true
}

const mcpSlice = createSlice({
  name: 'mcp',
  initialState,
  reducers: {
    /** Replaces the whole list; built-in entries in it become overrides, other overrides stay. */
    setMCPServers: repairing((state, servers: MCPServer[]) => {
      for (const server of servers) {
        const defaults = defaultsByName.get(server.name)
        if (defaults) state.builtinOverrides[server.name] = overrideFor(server, defaults)
      }
      state.servers = withoutBuiltins(servers)
    }),
    addMCPServer: repairing((state, server: MCPServer) => {
      if (saveBuiltinEdit(state, server)) return
      state.servers = [server, ...withoutBuiltins(state.servers)]
    }),
    updateMCPServer: repairing((state, server: MCPServer) => {
      if (saveBuiltinEdit(state, server)) return
      const at = state.servers.findIndex((existing) => existing.id === server.id)
      if (at >= 0) state.servers[at] = server
    }),
    deleteMCPServer: repairing((state, id: string) => {
      if (defaultsById.has(id)) {
        log.warn('Refused to delete builtin MCP server from renderer store', { id })
        return
      }
      state.servers = withoutBuiltins(state.servers).filter((server) => server.id !== id)
    }),
    setMCPServerActive: repairing((state, { id, isActive }: { id: string; isActive: boolean }) => {
      const defaults = defaultsById.get(id)
      if (defaults) {
        state.builtinOverrides[defaults.name] = { ...state.builtinOverrides[defaults.name], isActive }
        return
      }
      const server = state.servers.find((existing) => existing.id === id)
      if (server) server.isActive = isActive
    }),
    setIsUvInstalled: repairing((state, installed: boolean) => {
      state.isUvInstalled = installed
    }),
    setIsBunInstalled: repairing((state, installed: boolean) => {
      state.isBunInstalled = installed
    })
  }
})

export const {
  setMCPServers,
  addMCPServer,
  updateMCPServer,
  deleteMCPServer,
  setMCPServerActive,
  setIsUvInstalled,
  setIsBunInstalled
} = mcpSlice.actions

export default mcpSlice.reducer
