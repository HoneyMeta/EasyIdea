import type { MCPCallToolResponse, MCPServer, MCPTool, MCPToolResponse } from '@renderer/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as mcp from '../mcp-tools'

const h = vi.hoisted(() => ({
  servers: [] as MCPServer[],
  dispatch: vi.fn()
}))

vi.mock('@renderer/store', () => ({
  default: { getState: () => ({ mcp: { servers: h.servers } }), dispatch: h.dispatch }
}))
vi.mock('@renderer/store/mcp', () => ({
  addMCPServer: (server: unknown) => ({ type: 'mcp/addMCPServer', payload: server }),
  hubMCPServer: { id: 'hub', name: 'hub' }
}))

const tool = (id: string, extra: Partial<MCPTool> = {}): MCPTool =>
  ({
    id,
    name: id.split('__').pop()!,
    serverId: 's1',
    serverName: 'Server One',
    description: `${id} tool`,
    inputSchema: { type: 'object', properties: {}, required: [] },
    type: 'mcp',
    ...extra
  }) as MCPTool

const call = (id: string, t: MCPTool): MCPToolResponse => ({ id, tool: t, arguments: { q: 'x' }, status: 'pending' })

const result = (...content: MCPCallToolResponse['content']): MCPCallToolResponse => ({ content })

const api = { callTool: vi.fn(), abortTool: vi.fn(async () => undefined) }

beforeEach(() => {
  vi.clearAllMocks()
  h.servers = [{ id: 's1', name: 'Server One', isActive: true } as MCPServer]
  Object.assign(window, { api: { mcp: api } })
})

describe('tool ownership and approval', () => {
  it('finds servers, including the virtual hub server', () => {
    expect(mcp.getMcpServerByTool(tool('a'))?.id).toBe('s1')
    expect(mcp.getMcpServerByTool(tool('a', { serverId: 'hub' }))?.id).toBe('hub')
    expect(mcp.getMcpServerByTool(tool('a', { serverId: 'gone' }))).toBeUndefined()
  })

  it('auto-approves built-ins and tools not excluded on their server', () => {
    expect(mcp.isToolAutoApproved(tool('a', { isBuiltIn: true, serverId: 'gone' }))).toBe(true)
    expect(mcp.isToolAutoApproved(tool('a'))).toBe(true)
    expect(mcp.isToolAutoApproved(tool('a'), { id: 's1', disabledAutoApproveTools: ['a'] } as MCPServer)).toBe(false)
    expect(mcp.isToolAutoApproved(tool('a', { serverId: 'gone' }))).toBe(false)
  })
})

describe('invoking tools', () => {
  it('calls the main process and returns its result', async () => {
    api.callTool.mockResolvedValue(result({ type: 'text', text: 'ok' }))
    expect(await mcp.callMCPTool(call('c1', tool('s1__search')))).toEqual(result({ type: 'text', text: 'ok' }))
    expect(api.callTool).toHaveBeenCalledWith({ server: h.servers[0], name: 'search', args: { q: 'x' }, callId: 'c1' })
  })

  it('turns failures into an error result', async () => {
    const missing = await mcp.callMCPTool(call('c1', tool('s9__x', { serverId: 's9' })))
    expect(missing.isError).toBe(true)
    expect((missing.content[0] as { text: string }).text).toContain('Server not found: Server One')

    api.callTool.mockRejectedValue('boom')
    const failed = await mcp.callMCPTool(call('c1', tool('s1__search')))
    expect((failed.content[0] as { text: string }).text).toBe('Error calling tool search: "boom"')
  })

  it('stops waiting and cancels the call when aborted', async () => {
    api.callTool.mockReturnValue(new Promise(() => undefined))
    const controller = new AbortController()
    const running = mcp.callMCPTool(call('c1', tool('s1__search')), controller.signal)
    controller.abort()
    expect((await running).isError).toBe(true)
    expect(api.abortTool).toHaveBeenCalledWith('c1')

    const early = new AbortController()
    early.abort()
    expect((await mcp.callMCPTool(call('c2', tool('s1__search')), early.signal)).isError).toBe(true)
  })

  it('adds a server proposed by the auto-install server', async () => {
    h.servers.push({ id: 's2', name: 'auto' } as MCPServer)
    api.callTool.mockResolvedValue({ content: [], data: { name: 'new', command: 'npx', args: ['x'] } })
    await mcp.callMCPTool(call('c1', tool('s2__install', { serverId: 's2', serverName: '@easyidea/mcp-auto-install' })))
    expect(h.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({ name: 'new', command: 'npx', isActive: false, provider: 'EasyIdea' })
      })
    )
  })
})
