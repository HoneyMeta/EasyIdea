import { describe, expect, it } from 'vitest'

import { getMcpServerType, safeValidateMcpConfig } from '../mcp'

const parseOne = (server: Record<string, unknown>) => {
  const result = safeValidateMcpConfig({ mcpServers: { demo: server } })
  return result.success
    ? { ok: true as const, server: result.data.mcpServers.demo }
    : { ok: false as const, error: result.error }
}

describe('MCP config schema', () => {
  it('guesses the transport from the URL suffix', () => {
    expect(getMcpServerType('https://host/mcp')).toBe('streamableHttp')
    expect(getMcpServerType('https://host/sse')).toBe('sse')
    expect(getMcpServerType('https://host/mcp/')).toBe('sse')
  })

  it('fills in stdio and an unknown install source when they are missing', () => {
    const parsed = parseOne({ command: 'npx', args: ['-y', 'pkg'], env: { A: '1' } })
    expect(parsed).toEqual({
      ok: true,
      server: { type: 'stdio', command: 'npx', args: ['-y', 'pkg'], env: { A: '1' }, installSource: 'unknown' }
    })
    expect(parseOne({ name: 'n', command: 'x', url: 'https://a/mcp' })).toMatchObject({ server: { type: 'stdio' } })
  })

  it('takes the transport of a URL-only entry from baseUrl, then url, unless a type is given', () => {
    expect(parseOne({ url: 'https://a/mcp' })).toMatchObject({ ok: true, server: { type: 'streamableHttp' } })
    expect(parseOne({ url: 'https://a/mcp', baseUrl: 'https://a/events' })).toMatchObject({
      ok: true,
      server: { type: 'sse' }
    })
    expect(parseOne({ url: 'https://a/mcp', type: 'sse' })).toMatchObject({ ok: true, server: { type: 'sse' } })
  })

  it('maps any type mentioning http to streamableHttp and rejects unknown types', () => {
    expect(parseOne({ type: 'http', url: 'https://a/x' })).toMatchObject({ server: { type: 'streamableHttp' } })
    expect(parseOne({ type: 'streamable-http' })).toMatchObject({ server: { type: 'streamableHttp' } })
    expect(parseOne({ type: 'websocket' }).ok).toBe(false)
  })

  it('only lets built-in servers run in memory', () => {
    const custom = parseOne({ name: 'my-server', type: 'inMemory' })
    expect(custom.ok).toBe(false)
    if (!custom.ok) {
      expect(custom.error.issues[0].message).toBe(
        'Server type is inMemory but this is not a builtin MCP server, which is not allowed'
      )
    }
    expect(parseOne({ name: '@easyidea/fetch', type: 'inMemory' })).toMatchObject({ ok: true })
    expect(parseOne({ type: 'inMemory' })).toMatchObject({ ok: true })
  })

  it('reads numeric timeouts given as strings and rejects other strings', () => {
    expect(parseOne({ command: 'x', timeout: '30' })).toMatchObject({ server: { timeout: 30 } })
    expect(parseOne({ command: 'x', timeout: 45 })).toMatchObject({ server: { timeout: 45 } })
    expect(parseOne({ command: 'x', timeout: 'soon' }).ok).toBe(false)
    expect(parseOne({ command: 'x', timeout: '' }).ok).toBe(false)
  })

  it('rejects unknown fields and wrong value types', () => {
    expect(parseOne({ command: 'x', unknownField: true }).ok).toBe(false)
    expect(parseOne({ command: 'x', args: 'not-a-list' }).ok).toBe(false)
    expect(parseOne({ command: 'x', env: { A: 1 } }).ok).toBe(false)
    expect(safeValidateMcpConfig({ servers: {} }).success).toBe(false)
  })

  it('keeps every optional field it knows', () => {
    const full = {
      id: 'i',
      name: 'n',
      description: 'd',
      registryUrl: 'r',
      command: 'c',
      args: ['a'],
      headers: { H: 'v' },
      provider: 'p',
      providerUrl: 'pu',
      logoUrl: 'l',
      tags: ['t'],
      longRunning: true,
      dxtVersion: '1',
      dxtPath: '/x',
      reference: 'ref',
      searchKey: 'k',
      configSample: { command: 'npx', args: [], env: { B: '2' } },
      disabledTools: ['t1'],
      disabledAutoApproveTools: ['t2'],
      shouldConfig: false,
      isActive: true,
      installSource: 'registry',
      isTrusted: true,
      trustedAt: 1,
      installedAt: 2
    }
    expect(parseOne(full)).toEqual({ ok: true, server: { ...full, type: 'stdio' } })
    expect(parseOne({ installSource: 'elsewhere' }).ok).toBe(false)
    expect(parseOne({ configSample: { command: 'npx' } }).ok).toBe(false)
  })
})
