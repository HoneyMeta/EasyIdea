import { buildFunctionCallToolName } from '@shared/mcp'
import type { MCPServer, MCPTool } from '@types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@main/services/mcp/configuredServers', () => ({ readConfiguredServers: vi.fn() }))
vi.mock('@main/services/WindowService', () => ({ windowService: { getMainWindow: vi.fn(() => null) } }))

import { readConfiguredServers } from '@main/services/mcp/configuredServers'
import { runWithMcpRequestContext } from '@main/services/mcp/McpRequestContext'
import mcpService from '@main/services/MCPService'

const servers = (...list: Array<Partial<MCPServer> & { id: string }>) =>
  vi.mocked(readConfiguredServers).mockResolvedValue(list.map((s) => ({ name: s.id, isActive: true, ...s })))

const tool = (serverId: string, name: string, id = `${serverId}__${name}`): MCPTool => ({
  id,
  name,
  serverId,
  serverName: serverId,
  inputSchema: { type: 'object', properties: {}, required: [] },
  type: 'mcp'
})

/** Replaces the network round-trip: each server reports the tools listed for it here. */
function serverTools(byServer: Record<string, MCPTool[]>) {
  return vi.spyOn(mcpService as any, 'fetchTools').mockImplementation(async (server: any) => byServer[server.id] ?? [])
}

describe('McpService tool aggregation for the hub', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => vi.restoreAllMocks())

  it('drops the tools a server has disabled', async () => {
    servers({ id: 'docs', disabledTools: ['delete_page'] }, { id: 'mail' })
    const fetch = serverTools({
      docs: [tool('docs', 'read_page'), tool('docs', 'delete_page')],
      mail: [tool('mail', 'send')]
    })

    const names = (await mcpService.listAllActiveServerTools()).map((t) => t.name)

    expect(fetch).toHaveBeenCalledTimes(2)
    expect(names).toEqual(['read_page', 'send'])
  })

  it('skips inactive servers and servers outside allowedServerIds', async () => {
    servers({ id: 'docs' }, { id: 'mail' }, { id: 'off', isActive: false })
    const fetch = serverTools({ docs: [tool('docs', 'a')], mail: [tool('mail', 'b')], off: [tool('off', 'c')] })

    const result = await mcpService.listAllActiveServerTools({ allowedServerIds: ['mail', 'off'] })

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(result.map((t) => t.serverId)).toEqual(['mail'])
  })

  it('keeps only allowedToolIds when given', async () => {
    servers({ id: 'mail' })
    serverTools({ mail: [tool('mail', 'send', 'keep-me'), tool('mail', 'purge', 'drop-me')] })

    const result = await mcpService.listAllActiveServerTools({ allowedToolIds: ['keep-me'] })

    expect(result.map((t) => t.id)).toEqual(['keep-me'])
  })

  it('takes the allow-lists from the request context when no filter is passed', async () => {
    servers({ id: 'docs' }, { id: 'mail' })
    serverTools({ docs: [tool('docs', 'a')], mail: [tool('mail', 'b')] })

    const result = await runWithMcpRequestContext({ allowedServerIds: ['docs'] }, () =>
      mcpService.listAllActiveServerTools()
    )

    expect(result.map((t) => t.serverId)).toEqual(['docs'])
  })

  it('leaves out a server whose listing fails', async () => {
    servers({ id: 'docs' }, { id: 'broken' })
    vi.spyOn(mcpService as any, 'fetchTools').mockImplementation(async (server: any) => {
      if (server.id === 'broken') throw new Error('offline')
      return [tool('docs', 'a')]
    })

    expect((await mcpService.listAllActiveServerTools()).map((t) => t.serverId)).toEqual(['docs'])
  })
})

describe('McpService.callToolById', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => vi.restoreAllMocks())

  it('splits serverId__toolName and forwards the call', async () => {
    servers({ id: 'docs', name: 'Docs' })
    const call = vi.spyOn(mcpService, 'callTool').mockResolvedValue({ content: [] } as any)

    await mcpService.callToolById('docs__read__page', { page: 1 }, 'call-1')

    expect(call).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'read__page', args: { page: 1 }, callId: 'call-1' })
    )
    expect(call.mock.calls[0][0].server.id).toBe('docs')
  })

  it('rejects ids without a server part and unknown servers', async () => {
    servers({ id: 'docs' })
    await expect(mcpService.callToolById('justatool', {})).rejects.toThrow('Invalid tool ID format')
    await expect(mcpService.callToolById('ghost__x', {})).rejects.toThrow('Server not found: ghost')
  })

  it('refuses a tool that the session allow-list does not contain', async () => {
    servers({ id: 'alpha', name: 'Alpha' })
    const call = vi.spyOn(mcpService, 'callTool').mockResolvedValue({ content: [] } as any)

    await expect(
      runWithMcpRequestContext(
        { allowedServerIds: ['alpha'], allowedToolIds: [buildFunctionCallToolName('Alpha', 'allowed_tool')] },
        () => mcpService.callToolById('alpha__blocked_tool', {})
      )
    ).rejects.toThrow('Tool is not allowed in this session')
    expect(call).not.toHaveBeenCalled()
  })
})

describe('McpService.abortTool', () => {
  it('reports false for a call id it does not know', () => {
    expect(mcpService.abortTool('never-started')).toBe(false)
  })
})
