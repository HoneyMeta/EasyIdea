import { IpcChannel } from '@shared/IpcChannel'
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const env = vi.hoisted(() => {
  const listeners = new Map<string, (...args: any[]) => void>()
  ;(globalThis as any).window.electron = {
    ipcRenderer: { on: (channel: string, listener: (...args: any[]) => void) => listeners.set(channel, listener) }
  }
  return {
    listeners,
    state: { mcp: { servers: [] as any[], builtinOverrides: {} as any }, llm: { providers: [] as any } },
    dispatch: vi.fn(),
    navigate: vi.fn()
  }
})

vi.mock('@renderer/config/providers', () => ({
  SYSTEM_PROVIDERS: [],
  EASYIDEA_PROVIDER: { id: 'easyidea', name: 'EasyIdea', models: [{ id: 'm' }] },
  EASYIDEA_ENTERPRISE_PROVIDER: { id: 'easyidea-enterprise', name: 'Ent' }
}))
vi.mock('@renderer/services/NavigationService', () => ({ default: { navigate: env.navigate } }))
vi.mock('@renderer/store', () => ({
  default: { getState: () => env.state, dispatch: env.dispatch },
  useAppSelector: (select: any) => select(env.state),
  useAppDispatch: () => env.dispatch
}))

import { builtinMCPServers } from '@renderer/store/mcp'

import { useMCPServers } from '../useMCPServers'
import { getStoreProviders } from '../useStore'

describe('useMCPServers', () => {
  it('lists built-in servers before the user list', () => {
    env.state.mcp = { servers: [{ id: 'u1', name: 'mine', isActive: true }], builtinOverrides: {} }
    const { result } = renderHook(() => useMCPServers())
    expect(result.current.mcpServers.map((server) => server.id)).toEqual([...builtinMCPServers.map((s) => s.id), 'u1'])
    expect(result.current.builtinMcpServers).toHaveLength(builtinMCPServers.length)
    expect(result.current.userMcpServers).toBe(env.state.mcp.servers)
  })

  it('dispatches the list changes', () => {
    const { result } = renderHook(() => useMCPServers())
    const server = { id: 'u2', name: 'x', isActive: false }
    env.dispatch.mockReset()
    result.current.addMCPServer(server)
    result.current.updateMCPServer(server)
    result.current.deleteMCPServer('u2')
    result.current.updateMcpServers([server])
    expect(env.dispatch.mock.calls.map((call) => call[0].type)).toEqual([
      'mcp/addMCPServer',
      'mcp/updateMCPServer',
      'mcp/deleteMCPServer',
      'mcp/setMCPServers'
    ])
  })

  it('adds a server sent from an install link and opens the settings', () => {
    env.dispatch.mockReset()
    env.listeners.get(IpcChannel.Mcp_AddServer)!({}, { id: 'b', name: 'b' })
    expect(env.dispatch.mock.calls.map((call) => call[0])).toEqual([
      { type: 'mcp/addMCPServer', payload: { id: 'b', name: 'b' } }
    ])
    expect(env.navigate).toHaveBeenCalledWith('/settings/general')
  })
})

describe('getStoreProviders', () => {
  it('skips damaged entries and adds the EasyIdea providers that are missing', () => {
    env.state.llm.providers = [
      { id: 'openai', name: 'OpenAI', models: [] },
      null,
      { name: 'no id' },
      { id: 'easyidea', name: 'Mine' }
    ]
    const providers = getStoreProviders()
    expect(providers.map((provider) => [provider.id, provider.name])).toEqual([
      ['openai', 'OpenAI'],
      ['easyidea', 'Mine'],
      ['easyidea-enterprise', 'Ent']
    ])
    expect(providers[2].models).toEqual([])
    expect(env.state.llm.providers).toHaveLength(4)
  })

  it('copies the default models of an added EasyIdea provider', () => {
    env.state.llm.providers = 'broken'
    const [easyidea] = getStoreProviders()
    expect(easyidea.models).toEqual([{ id: 'm' }])
  })
})
