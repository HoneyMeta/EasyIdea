/**
 * The API server's routes end to end over real HTTP: keyed access, the ResearchClaw bridge behind
 * /v1/chat/completions, the MCP proxy for configured servers and EasyIdea's own MCP endpoints.
 */
import { createServer, type Server as HttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const KEY = 'cs-sk-test-key'

const mocks = vi.hoisted(() => ({
  processIncomingText: vi.fn(),
  readConfiguredServers: vi.fn(),
  initClient: vi.fn(),
  domainHeaders: [] as Record<string, string>[],
  domainClosed: vi.fn(),
  notifyHeaders: [] as Record<string, string>[]
}))

vi.mock('../config', () => ({ config: { get: async () => ({ apiKey: KEY }) } }))
vi.mock('@main/services/ResearchClawRemoteCommandService', () => ({
  researchClawRemoteCommandService: { processIncomingText: mocks.processIncomingText }
}))
vi.mock('@main/services/mcp/configuredServers', () => ({ readConfiguredServers: mocks.readConfiguredServers }))
vi.mock('@main/services/MCPService', () => ({ default: { initClient: mocks.initClient } }))

/** A one-tool MCP server standing in for EasyIdea's in-process ones. */
function toyServer(name: string, onCall?: () => void) {
  const server = new Server({ name, version: '1.0.0' }, { capabilities: { tools: {} } })
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [{ name: `${name}_tool`, inputSchema: { type: 'object' as const } }]
  }))
  server.setRequestHandler(CallToolRequestSchema, async () => {
    onCall?.()
    return { content: [{ type: 'text' as const, text: `${name} done` }] }
  })
  return server
}

vi.mock('@main/services/EasyIdeaDomainMcpService', () => ({
  easyIdeaDomainMcpService: {
    createServer: () => toyServer('domain'),
    runWithRequestHeaders: (headers: Record<string, string>, work: () => unknown) => {
      mocks.domainHeaders.push(headers)
      return work()
    },
    clearSessionContextOverride: mocks.domainClosed
  }
}))
vi.mock('@main/services/ResearchClawRemoteNotifyMcpService', () => ({
  researchClawRemoteNotifyMcpService: {
    createServer: () => toyServer('notify'),
    runWithRequestHeaders: (headers: Record<string, string>, work: () => unknown) => {
      mocks.notifyHeaders.push(headers)
      return work()
    }
  }
}))

import { createApiApp } from '../app'

let http: HttpServer
let base: string

beforeAll(async () => {
  http = createServer(createApiApp())
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', () => resolve()))
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`
})

afterAll(async () => {
  http.closeAllConnections()
  await new Promise<void>((resolve) => http.close(() => resolve()))
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.domainHeaders.length = 0
  mocks.notifyHeaders.length = 0
})

const keyed = (extra: Record<string, string> = {}) => ({ 'x-api-key': KEY, ...extra })
const postJson = (path: string, body: unknown, headers: Record<string, string> = keyed()) =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body)
  })

/** The JSON payloads of an SSE body, `[DONE]` included as a string. */
const eventsOf = (text: string) =>
  text
    .split('\n\n')
    .filter((block) => block.startsWith('data: '))
    .map((block) => block.slice('data: '.length))
    .map((data) => (data === '[DONE]' ? data : JSON.parse(data)))

describe('public endpoints', () => {
  it('reports health and identity without a key', async () => {
    const health = await fetch(`${base}/health`)
    expect(health.status).toBe(200)
    expect(health.headers.get('x-request-id')).toBeTruthy()
    expect(await health.json()).toMatchObject({ status: 'ok', timestamp: expect.any(String) })

    expect(await (await fetch(`${base}/`)).json()).toEqual({
      name: 'EasyIdea API',
      version: '1.0.0',
      endpoints: { health: 'GET /health' }
    })
  })

  it('keys everything under /v1', async () => {
    const response = await postJson('/v1/chat/completions', { model: 'researchclaw-bridge' }, {})
    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'Unauthorized: missing credentials' })
    const bearer = await postJson('/v1/chat/completions', {}, { authorization: 'Bearer wrong' })
    expect(bearer.status).toBe(403)
  })

  it('no longer serves the removed OpenAI/Anthropic proxy routes', async () => {
    expect((await fetch(`${base}/v1/models`, { headers: keyed() })).status).toBe(404)
    expect((await postJson('/v1/messages', {})).status).toBe(404)
    expect((await fetch(`${base}/api-docs.json`)).status).toBe(404)
  })
})

describe('POST /v1/chat/completions (ResearchClaw bridge)', () => {
  const ask = (text: string) => ({ role: 'user', content: text })

  it('answers with a chat.completion built from the ResearchClaw reply', async () => {
    mocks.processIncomingText.mockResolvedValue('任务已开始')
    const response = await postJson('/v1/chat/completions', {
      model: 'researchclaw-bridge',
      user: ' conv-7 ',
      messages: [ask('old'), { role: 'assistant', content: 'ok' }, ask('  run the survey  ')]
    })
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body).toMatchObject({
      object: 'chat.completion',
      model: 'researchclaw-bridge',
      choices: [{ index: 0, message: { role: 'assistant', content: '任务已开始' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
    })
    expect(body.id).toMatch(/^chatcmpl-\d+$/)
    expect(mocks.processIncomingText).toHaveBeenCalledWith(
      'dingtalk',
      'run the survey',
      { id: 'conv-7', senderName: 'OpenClaw AI 员工' },
      { waitForRemoteExecution: true, waitTimeoutMs: 600_000 }
    )
  })

  it('accepts the provider/model form and flattens content parts', async () => {
    mocks.processIncomingText.mockResolvedValue('ok')
    await postJson('/v1/chat/completions', {
      model: 'easyidea-researchclaw-bridge/researchclaw-bridge',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'undefined\nfirst' },
            { type: 'image_url', image_url: { url: 'x' } },
            { type: 'file' },
            { type: 'input_text', text: 'second' },
            { type: 'unknown', text: 'ignored' }
          ]
        }
      ]
    })
    const [, text, conversation] = mocks.processIncomingText.mock.calls[0]
    expect(text).toBe('first\n\n[图片]\n\n[附件]\n\nsecond')
    expect(conversation.id).toMatch(/^openclaw-\d+$/)
  })

  it('replies without calling ResearchClaw when no user text can be found', async () => {
    const response = await postJson('/v1/chat/completions', {
      model: 'researchclaw-bridge',
      messages: [{ role: 'user', content: [{ type: 'unknown' }] }]
    })
    expect((await response.json()).choices[0].message.content).toBe('未从本次请求中提取到有效的用户文本。')
    expect(mocks.processIncomingText).not.toHaveBeenCalled()
  })

  it('rejects malformed messages with 400 validation_failed', async () => {
    const response = await postJson('/v1/chat/completions', {
      model: 'researchclaw-bridge',
      messages: [{ role: 'user' }, null]
    })
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      error: {
        message: 'Message 0: content is required; Message 1: role is required; Message 1: content is required',
        type: 'invalid_request_error',
        code: 'validation_failed'
      }
    })
  })

  it('refuses models other than the bridge', async () => {
    const response = await postJson('/v1/chat/completions', { model: 'openai:gpt-4o', messages: [ask('hi')] })
    expect(response.status).toBe(400)
    expect((await response.json()).error).toMatchObject({ type: 'invalid_request_error', code: 'model_not_available' })
  })

  it('maps ResearchClaw failures by their message', async () => {
    mocks.processIncomingText.mockRejectedValueOnce(new Error('connection reset'))
    const upstream = await postJson('/v1/chat/completions', { model: 'researchclaw-bridge', messages: [ask('a')] })
    expect(upstream.status).toBe(502)
    expect((await upstream.json()).error).toEqual({
      message: 'connection reset',
      type: 'server_error',
      code: 'upstream_error'
    })

    mocks.processIncomingText.mockRejectedValueOnce(new Error('boom'))
    const other = await postJson('/v1/chat/completions', { model: 'researchclaw-bridge', messages: [ask('a')] })
    expect(other.status).toBe(500)
    expect((await other.json()).error.code).toBe('internal_error')
  })

  it('streams a working notice, the answer, a stop chunk and [DONE]', async () => {
    mocks.processIncomingText.mockResolvedValue('  done  ')
    const response = await postJson('/v1/chat/completions', {
      model: 'researchclaw-bridge',
      stream: true,
      messages: [ask('go')]
    })
    expect(response.headers.get('content-type')).toBe('text/event-stream; charset=utf-8')
    const events = eventsOf(await response.text())
    expect(events).toHaveLength(4)
    const [notice, answer, stop, done] = events
    expect(notice).toMatchObject({
      object: 'chat.completion.chunk',
      model: 'researchclaw-bridge',
      choices: [
        { index: 0, delta: { role: 'assistant', content: 'EasyIdea 正在处理，请稍候…\n\n' }, finish_reason: null }
      ]
    })
    expect(answer.choices[0]).toEqual({ index: 0, delta: { content: 'done' }, finish_reason: null })
    expect(stop.choices[0]).toEqual({ index: 0, delta: {}, finish_reason: 'stop' })
    expect(new Set([notice.id, answer.id, stop.id]).size).toBe(1)
    expect(done).toBe('[DONE]')
  })

  it('streams the error text (or a fallback notice) when ResearchClaw fails', async () => {
    mocks.processIncomingText.mockRejectedValueOnce(new Error('远程执行超时'))
    const failed = eventsOf(
      await (
        await postJson('/v1/chat/completions', { model: 'researchclaw-bridge', stream: true, messages: [ask('go')] })
      ).text()
    )
    expect(failed[1].choices[0].delta.content).toBe('远程执行超时')

    mocks.processIncomingText.mockRejectedValueOnce({})
    const silent = eventsOf(
      await (
        await postJson('/v1/chat/completions', { model: 'researchclaw-bridge', stream: true, messages: [ask('go')] })
      ).text()
    )
    expect(silent[1].choices[0].delta.content).toBe('科研Claw 处理失败，请稍后回到 EasyIdea 查看详情。')
  })
})

describe('ALL /v1/mcps/:server_id/mcp', () => {
  const memory = { id: 'builtin:@easyidea/memory', name: '@easyidea/memory', type: 'inMemory', isActive: true }
  const url = (id: string) => `${base}/v1/mcps/${encodeURIComponent(id)}/mcp`

  beforeEach(() => {
    mocks.readConfiguredServers.mockResolvedValue([memory])
  })

  it('answers 404 for a server that is not configured', async () => {
    const response = await fetch(url('nope'), { method: 'POST', headers: keyed() })
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({
      success: false,
      error: { message: 'MCP server not found', type: 'not_found', code: 'server_not_found' }
    })
  })

  it('refuses the server-initiated stream with 405 and reports unknown sessions on DELETE', async () => {
    const get = await fetch(url(memory.id), { headers: keyed() })
    expect(get.status).toBe(405)
    expect(get.headers.get('allow')).toBe('POST, DELETE')
    const del = await fetch(url(memory.id), { method: 'DELETE', headers: keyed({ 'mcp-session-id': 'unknown' }) })
    expect(del.status).toBe(404)
  })

  it('forwards tools/list and tools/call to the configured server', async () => {
    const downstream = {
      listTools: vi.fn(async () => ({ tools: [{ name: 'remember', inputSchema: { type: 'object' } }] })),
      callTool: vi.fn(async () => ({ content: [{ type: 'text', text: 'stored' }] }))
    }
    mocks.initClient.mockResolvedValue(downstream)

    const client = new Client({ name: 'test', version: '1.0.0' })
    const transport = new StreamableHTTPClientTransport(new URL(url(memory.id)), {
      requestInit: { headers: keyed({ 'x-ei-allowed-tool-ids': 'a, b' }) }
    })
    await client.connect(transport)
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(['remember'])
    const result = await client.callTool({ name: 'remember', arguments: { text: 'x' } })
    expect(result.content).toEqual([{ type: 'text', text: 'stored' }])

    expect(mocks.initClient).toHaveBeenCalledWith(memory)
    expect(downstream.callTool).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'remember', arguments: { text: 'x' }, _meta: { serverId: memory.id } })
    )

    // DELETE of the live session ends it
    const sessionId = transport.sessionId
    expect(sessionId).toBeTruthy()
    const del = await fetch(url(memory.id), { method: 'DELETE', headers: keyed({ 'mcp-session-id': sessionId! }) })
    expect(del.status).toBe(200)
    await client.close()
  })
})

describe("EasyIdea's own MCP endpoints", () => {
  it('serves the domain tools inside the request-header scope and clears the session context on close', async () => {
    const client = new Client({ name: 'test', version: '1.0.0' })
    const transport = new StreamableHTTPClientTransport(new URL(`${base}/v1/easyidea-domain/mcp`), {
      requestInit: { headers: keyed({ 'X-EI-Project-Id': 'p1' }) }
    })
    await client.connect(transport)
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(['domain_tool'])
    expect(mocks.domainHeaders.at(-1)).toMatchObject({ 'x-ei-project-id': 'p1', 'x-api-key': KEY })

    const sessionId = transport.sessionId!
    await transport.terminateSession()
    await client.close()
    await vi.waitFor(() => expect(mocks.domainClosed).toHaveBeenCalledWith(sessionId))
  })

  it('serves the remote-notify tools', async () => {
    const client = new Client({ name: 'test', version: '1.0.0' })
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${base}/v1/researchclaw-remote-notify/mcp`), {
        requestInit: { headers: keyed() }
      })
    )
    expect((await client.callTool({ name: 'notify_tool', arguments: {} })).content).toEqual([
      { type: 'text', text: 'notify done' }
    ])
    expect(mocks.notifyHeaders.length).toBeGreaterThan(0)
    await client.close()
  })
})
