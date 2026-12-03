import { afterEach, describe, expect, it, vi } from 'vitest'

const { netFetch } = vi.hoisted(() => ({ netFetch: vi.fn() }))
vi.mock('electron', () => ({ net: { fetch: netFetch }, app: { getPath: () => '/fake', on: vi.fn() } }))

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { Server } from '@modelcontextprotocol/sdk/server/index.js'

import BraveSearchServer from '../brave-search'
import DiDiMcpServer from '../didi-mcp'
import FetchServer from '../fetch'
import ThinkingServer from '../sequentialthinking'

async function connect(server: Server) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  await server.connect(serverSide)
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(clientSide)
  return client
}

const THINK = 'sequentialthinking'
const firstText = (result: unknown) => (result as { content: Array<{ text: string }> }).content[0].text
const jsonResponse = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })

afterEach(() => {
  vi.unstubAllGlobals()
  netFetch.mockReset()
})

describe('sequential thinking', () => {
  it('counts thoughts and branches, raising the estimate when exceeded', async () => {
    const client = await connect(new ThinkingServer().server)
    await client.callTool({
      name: THINK,
      arguments: { thought: 'first', thoughtNumber: 1, totalThoughts: 2, nextThoughtNeeded: true }
    })
    const reply = JSON.parse(
      firstText(
        await client.callTool({
          name: THINK,
          arguments: {
            thought: 'alt',
            thoughtNumber: 3,
            totalThoughts: 2,
            nextThoughtNeeded: false,
            branchFromThought: 1,
            branchId: 'b'
          }
        })
      )
    )
    expect(reply).toEqual({
      thought: 'alt',
      thoughtNumber: 3,
      totalThoughts: 3,
      nextThoughtNeeded: false,
      branches: ['b'],
      thoughtHistoryLength: 2
    })
  })

  it('answers invalid input with a failed status', async () => {
    const client = await connect(new ThinkingServer().server)
    const result = await client.callTool({ name: THINK, arguments: { thought: 'x', thoughtNumber: 1 } })
    expect(result.isError).toBe(true)
    expect(JSON.parse(firstText(result))).toEqual({
      error: 'Invalid totalThoughts: must be a number',
      status: 'failed'
    })
  })
})

describe('didi', () => {
  it('forwards only the tool parameters and drops empty optional ones', async () => {
    const remote = vi.fn(async () => jsonResponse({ result: { ok: 1 } }))
    vi.stubGlobal('fetch', remote)
    const client = await connect(new DiDiMcpServer('k').server)

    const text = firstText(
      await client.callTool({ name: 'taxi_cancel_order', arguments: { order_id: 'o1', reason: '', extra: 'x' } })
    )

    expect(JSON.parse(text)).toEqual({ ok: 1 })
    const [url, init] = remote.mock.calls[0] as unknown as [string, { body: string }]
    expect(url).toBe('http://mcp.didichuxing.com/mcp-servers?key=k')
    expect(JSON.parse(init.body)).toMatchObject({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { name: 'taxi_cancel_order', arguments: { order_id: 'o1' } }
    })
  })

  it('lists required parameters only where the tool has them', async () => {
    const { tools } = await (await connect(new DiDiMcpServer('k').server)).listTools()
    expect(tools).toHaveLength(7)
    expect(tools.find((t) => t.name === 'taxi_query_order')?.inputSchema.required).toBeUndefined()
    expect(tools.find((t) => t.name === 'maps_textsearch')?.inputSchema.required).toEqual(['keywords', 'city'])
  })
})

describe('brave search', () => {
  it('formats web results and passes count and offset', async () => {
    netFetch.mockResolvedValue(jsonResponse({ web: { results: [{ title: 'T', description: 'D', url: 'https://u' }] } }))
    const client = await connect(new BraveSearchServer('key').server)

    const text = firstText(
      await client.callTool({ name: 'brave_web_search', arguments: { query: 'q', count: 50, offset: 2 } })
    )

    expect(text).toBe('Title: T\nDescription: D\nURL: https://u')
    const url = new URL(netFetch.mock.calls[0][0])
    expect([url.searchParams.get('count'), url.searchParams.get('offset')]).toEqual(['20', '2'])
    expect(netFetch.mock.calls[0][1].headers['X-Subscription-Token']).toBe('key')
  })

  it('refuses to start without a key', () => {
    expect(() => new BraveSearchServer('')).toThrow('BRAVE_API_KEY is required')
  })
})

describe('fetch server', () => {
  it('returns visible text without scripts and styles', async () => {
    netFetch.mockResolvedValue(
      new Response(
        '<html><head><style>p{}</style></head><body><p>Hello</p><script>x()</script>  <p>world</p></body></html>'
      )
    )
    const client = await connect(new FetchServer().server)
    const text = firstText(await client.callTool({ name: 'fetch_txt', arguments: { url: 'https://example.com/' } }))
    expect(text).toBe('Hello world')
    expect(netFetch.mock.calls[0][1].headers['User-Agent']).toMatch(/Chrome/)
  })

  it('reports HTTP failures as an error result', async () => {
    netFetch.mockResolvedValue(new Response('nope', { status: 503 }))
    const client = await connect(new FetchServer().server)
    const result = await client.callTool({ name: 'fetch_html', arguments: { url: 'https://example.com/' } })
    expect(result.isError).toBe(true)
    expect(firstText(result)).toBe('Failed to fetch https://example.com/: HTTP error: 503')
  })
})
