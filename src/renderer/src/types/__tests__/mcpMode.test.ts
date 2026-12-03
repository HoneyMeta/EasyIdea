import { describe, expect, it } from 'vitest'

import { type Assistant, getEffectiveMcpMode, type MCPServer } from '..'

const server = { id: 's', name: 'S', isActive: true } as MCPServer

describe('getEffectiveMcpMode', () => {
  it.each([
    [{ mcpMode: 'auto' }, 'auto'],
    [{ mcpMode: 'manual' }, 'manual'],
    [{ mcpMode: 'disabled' }, 'disabled'],
    // a chosen mode wins over the server list
    [{ mcpMode: 'disabled', mcpServers: [server] }, 'disabled'],
    [{ mcpMode: 'auto', mcpServers: [server] }, 'auto'],
    // assistants from before modes existed
    [{ mcpServers: [server] }, 'manual'],
    [{ mcpServers: [] }, 'disabled'],
    [{}, 'disabled']
  ])('%j -> %s', (assistant, mode) => {
    expect(getEffectiveMcpMode(assistant as Assistant)).toBe(mode)
  })
})
