import { BuiltinMCPServerNames, type MCPServer } from '@renderer/types'
import { describe, expect, it } from 'vitest'

import reducer, {
  addMCPServer,
  builtinMCPServers,
  deleteMCPServer,
  getBuiltinMCPServerId,
  hubMCPServer,
  resolveBuiltinMCPServers,
  resolveEffectiveMCPServers,
  setIsBunInstalled,
  setIsUvInstalled,
  setMCPServerActive,
  setMCPServers,
  updateMCPServer
} from '../mcp'

const start = () => reducer(undefined, { type: '@init' })
const user = (id: string, over: Partial<MCPServer> = {}): MCPServer => ({
  id,
  name: `server-${id}`,
  command: 'npx',
  isActive: true,
  ...over
})
const memoryId = getBuiltinMCPServerId(BuiltinMCPServerNames.memory)
const builtin = (name: string) => builtinMCPServers.find((server) => server.name === name)!

describe('mcp slice', () => {
  it('starts empty with both runtimes assumed present', () => {
    expect(start()).toEqual({ servers: [], builtinOverrides: {}, isUvInstalled: true, isBunInstalled: true })
  })

  it('defines the built-in servers with stable ids and defaults', () => {
    expect(builtinMCPServers.map((server) => server.name)).toEqual([
      BuiltinMCPServerNames.mcpAutoInstall,
      BuiltinMCPServerNames.memory,
      BuiltinMCPServerNames.sequentialThinking,
      BuiltinMCPServerNames.braveSearch,
      BuiltinMCPServerNames.fetch,
      BuiltinMCPServerNames.academicSearch,
      BuiltinMCPServerNames.citationQa,
      BuiltinMCPServerNames.filesystem,
      BuiltinMCPServerNames.difyKnowledge,
      BuiltinMCPServerNames.python,
      BuiltinMCPServerNames.didiMCP,
      BuiltinMCPServerNames.browser,
      BuiltinMCPServerNames.playwright,
      BuiltinMCPServerNames.latexInstaller,
      BuiltinMCPServerNames.researchIndexInspector,
      BuiltinMCPServerNames.nowledgeMem,
      BuiltinMCPServerNames.remoteWorkspace
    ])
    for (const server of builtinMCPServers) {
      expect(server).toMatchObject({
        id: `builtin:${server.name}`,
        type: 'inMemory',
        installSource: 'builtin',
        isTrusted: true
      })
    }
    const active = builtinMCPServers.filter((server) => server.isActive).map((server) => server.name)
    expect(active).toEqual([
      BuiltinMCPServerNames.memory,
      BuiltinMCPServerNames.sequentialThinking,
      BuiltinMCPServerNames.fetch,
      BuiltinMCPServerNames.latexInstaller
    ])
    expect(builtin(BuiltinMCPServerNames.mcpAutoInstall)).toMatchObject({
      command: 'npx',
      args: ['-y', '@mcpmarket/mcp-auto-install', 'connect', '--json'],
      reference: 'https://officialsite.honeymeta.com/docs/advanced-basic/mcp/auto-install'
    })
    expect(builtin(BuiltinMCPServerNames.memory)).toMatchObject({
      env: { MEMORY_FILE_PATH: 'YOUR_MEMORY_FILE_PATH' },
      shouldConfig: true,
      reference: 'https://github.com/modelcontextprotocol/servers/tree/main/src/memory'
    })
    expect(builtin(BuiltinMCPServerNames.braveSearch)).toMatchObject({
      env: { BRAVE_API_KEY: 'YOUR_API_KEY' },
      shouldConfig: true
    })
    expect(builtin(BuiltinMCPServerNames.filesystem)).toMatchObject({
      args: ['/Users/username/Desktop', '/path/to/other/allowed/dir'],
      shouldConfig: true
    })
    expect(builtin(BuiltinMCPServerNames.difyKnowledge)).toMatchObject({
      env: { DIFY_KEY: 'YOUR_DIFY_KEY' },
      shouldConfig: true
    })
    expect(builtin(BuiltinMCPServerNames.didiMCP)).toMatchObject({
      env: { DIDI_API_KEY: 'YOUR_DIDI_API_KEY' },
      shouldConfig: true,
      reference: 'https://mcp.didichuxing.com/'
    })
    expect(builtin(BuiltinMCPServerNames.nowledgeMem)).toMatchObject({
      provider: 'Nowledge',
      reference: 'https://mem.nowledge.co/'
    })
    expect(builtinMCPServers.filter((server) => server.provider !== 'EasyIdea').map((server) => server.name)).toEqual([
      BuiltinMCPServerNames.nowledgeMem
    ])
    expect(hubMCPServer).toEqual({
      id: 'hub',
      name: BuiltinMCPServerNames.hub,
      type: 'inMemory',
      isActive: true,
      provider: 'EasyIdea',
      installSource: 'builtin',
      isTrusted: true
    })
  })

  it('lists the built-in servers first and drops built-in names from the user list', () => {
    const servers = resolveEffectiveMCPServers([user('1'), { ...user('2'), name: BuiltinMCPServerNames.fetch }], {
      [BuiltinMCPServerNames.memory]: { isActive: false, env: { MEMORY_FILE_PATH: '/tmp/m.json' } }
    })
    expect(servers.map((server) => server.id)).toEqual([...builtinMCPServers.map((server) => server.id), '1'])
    expect(servers.find((server) => server.id === memoryId)).toMatchObject({
      isActive: false,
      env: { MEMORY_FILE_PATH: '/tmp/m.json' },
      type: 'inMemory',
      isTrusted: true
    })
    expect(resolveBuiltinMCPServers()).toEqual(builtinMCPServers)
  })

  it('keeps an override from changing a built-in server identity', () => {
    const [memory] = resolveBuiltinMCPServers({
      [BuiltinMCPServerNames.memory]: {
        id: 'x',
        name: 'y',
        type: 'stdio',
        installSource: 'manual',
        isTrusted: false
      } as never
    }).filter((server) => server.name === BuiltinMCPServerNames.memory)
    expect(memory).toMatchObject({ id: memoryId, type: 'inMemory', installSource: 'builtin', isTrusted: true })
  })

  it('moves built-in entries of a full list into overrides holding only what differs', () => {
    const legacyMemory = {
      ...builtin(BuiltinMCPServerNames.memory),
      id: 'legacy-id',
      isActive: false,
      env: { MEMORY_FILE_PATH: '/tmp/legacy.json' }
    }
    const state = reducer(start(), setMCPServers([legacyMemory, user('2')]))
    expect(state.servers).toEqual([user('2')])
    expect(state.builtinOverrides).toEqual({
      [BuiltinMCPServerNames.memory]: { isActive: false, env: { MEMORY_FILE_PATH: '/tmp/legacy.json' } }
    })
  })

  it('keeps earlier overrides of built-ins that a new list leaves out', () => {
    let state = reducer(start(), setMCPServerActive({ id: memoryId, isActive: false }))
    state = reducer(state, setMCPServers([user('1')]))
    expect(state.builtinOverrides[BuiltinMCPServerNames.memory]).toEqual({ isActive: false })
  })

  it('puts new user servers first and saves built-in edits as overrides', () => {
    let state = reducer(start(), addMCPServer(user('1')))
    state = reducer(state, addMCPServer(user('2')))
    expect(state.servers.map((server) => server.id)).toEqual(['2', '1'])
    state = reducer(state, addMCPServer({ ...builtin(BuiltinMCPServerNames.fetch), timeout: 30 }))
    expect(state.servers).toHaveLength(2)
    expect(state.builtinOverrides[BuiltinMCPServerNames.fetch]).toEqual({ timeout: 30 })
  })

  it('updates a user server by id, and a built-in one by name into its override', () => {
    let state = reducer(start(), setMCPServers([user('1'), user('2')]))
    state = reducer(state, updateMCPServer(user('2', { name: 'renamed' })))
    expect(state.servers[1].name).toBe('renamed')
    state = reducer(state, updateMCPServer(user('3')))
    expect(state.servers.map((server) => server.id)).toEqual(['1', '2'])
    state = reducer(
      state,
      updateMCPServer({
        ...builtin(BuiltinMCPServerNames.braveSearch),
        env: { BRAVE_API_KEY: 'real' },
        isTrusted: false
      })
    )
    expect(state.builtinOverrides[BuiltinMCPServerNames.braveSearch]).toEqual({ env: { BRAVE_API_KEY: 'real' } })
  })

  it('refuses to delete a built-in server and deletes user servers by id', () => {
    let state = reducer(start(), setMCPServers([user('1'), user('2')]))
    state = reducer(state, deleteMCPServer(memoryId))
    expect(state.servers).toHaveLength(2)
    state = reducer(state, deleteMCPServer('1'))
    expect(state.servers.map((server) => server.id)).toEqual(['2'])
  })

  it('toggles user and built-in servers', () => {
    let state = reducer(start(), setMCPServers([user('1')]))
    state = reducer(state, setMCPServerActive({ id: '1', isActive: false }))
    state = reducer(state, setMCPServerActive({ id: memoryId, isActive: false }))
    state = reducer(state, setMCPServerActive({ id: 'missing', isActive: false }))
    expect(state.servers[0].isActive).toBe(false)
    expect(state.builtinOverrides[BuiltinMCPServerNames.memory]).toEqual({ isActive: false })
  })

  it('records the runtime checks', () => {
    let state = reducer(start(), setIsUvInstalled(false))
    state = reducer(state, setIsBunInstalled(false))
    expect(state).toMatchObject({ isUvInstalled: false, isBunInstalled: false })
  })

  it('repairs a damaged stored state before changing it', () => {
    const broken = { servers: null, builtinOverrides: 'x', isUvInstalled: 'yes', isBunInstalled: undefined } as never
    expect(reducer(broken, setMCPServerActive({ id: 'missing', isActive: true }))).toEqual({
      servers: [],
      builtinOverrides: {},
      isUvInstalled: true,
      isBunInstalled: true
    })
  })
})
