import type { MCPTool } from '@types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const tool = (
  serverId: string,
  serverName: string,
  name: string,
  properties: Record<string, object>,
  required: string[]
) =>
  ({
    id: `${serverId}__${name}`,
    name,
    description: `${serverName} ${name}`,
    serverId,
    serverName,
    inputSchema: { type: 'object', properties, required },
    type: 'mcp'
  }) as MCPTool

const TOOLS = [
  tool('docs', 'Docs', 'search_pages', { text: { type: 'string', description: 'What to look for' } }, ['text']),
  tool('docs', 'Docs', 'get_page', { slug: { type: 'string' } }, ['slug']),
  tool('db', 'Database', 'run_sql', { sql: { type: 'string' } }, ['sql'])
]

/** Echoes the call so tests can see which tool ran with what. */
const echo = async (toolId: string, params: unknown) => ({
  content: [{ type: 'text', text: JSON.stringify({ toolId, params }) }]
})

vi.mock('@main/services/MCPService', () => ({
  default: { listAllActiveServerTools: vi.fn(), callToolById: vi.fn(), abortTool: vi.fn() }
}))
vi.mock('@main/services/contextRuntime/SkillCatalogService', () => ({
  skillCatalogService: { listForSession: vi.fn() }
}))
vi.mock('@main/services/contextRuntime/SkillContentService', () => ({
  skillContentService: { loadByName: vi.fn() }
}))

import { CacheService } from '@main/services/CacheService'
import { skillCatalogService } from '@main/services/contextRuntime/SkillCatalogService'
import { skillContentService } from '@main/services/contextRuntime/SkillContentService'
import { getMcpRequestContext, runWithMcpRequestContext } from '@main/services/mcp/McpRequestContext'
import mcpService from '@main/services/MCPService'

import { HubServer } from '../index'

const skill = {
  name: 'tidy',
  displayName: 'Tidy Up',
  description: 'Cleans things',
  scope: 'project',
  sourcePath: 'skills/tidy',
  skillPath: '/project/.claude/skills/tidy'
}

let hub: HubServer
const call = (handler: string, input: Record<string, unknown>): Promise<any> => (hub as any)[handler](input)
const textOf = (reply: { content: Array<{ text: string }> }) => reply.content[0].text
const listCalls = () => vi.mocked(mcpService.listAllActiveServerTools).mock.calls.length

beforeEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
  CacheService.clear()
  vi.mocked(mcpService.listAllActiveServerTools).mockImplementation(async () => TOOLS)
  vi.mocked(mcpService.callToolById).mockImplementation(echo as any)
  vi.mocked(mcpService.abortTool).mockReturnValue(true)
  vi.mocked(skillCatalogService.listForSession).mockResolvedValue([skill] as any)
  vi.mocked(skillContentService.loadByName).mockResolvedValue({ entry: skill, content: '# Tidy Up\nSteps.\n' } as any)
  hub = new HubServer()
})

afterEach(() => CacheService.clear())

describe('HubServer', () => {
  it('lists every tool under its JavaScript name and id', async () => {
    const page = textOf(await call('handleList', { limit: 100 }))
    expect(page).toContain('Total: 3 tools')
    expect(page).toContain('- docsSearchPages (docs__search_pages): Docs search_pages')
    expect(page).toContain('databaseRunSql (db__run_sql)')
  })

  it('inspects a tool by either name', async () => {
    const byJsName = textOf(await call('handleInspect', { name: 'docsSearchPages' }))
    expect(byJsName).toContain('@param {string} params.text - What to look for (required)')
    expect(byJsName).toContain('function docsSearchPages(params) {}')
    expect(textOf(await call('handleInspect', { name: 'db__run_sql' }))).toContain('function databaseRunSql(params) {}')
    await expect(call('handleInspect', { name: 'nothing' })).rejects.toThrow('Tool not found: nothing')
  })

  it('invokes one tool and runs scripts that call several in parallel', async () => {
    expect(JSON.parse(textOf(await call('handleInvoke', { name: 'docsGetPage', params: { slug: 'a' } })))).toEqual({
      toolId: 'docs__get_page',
      params: { slug: 'a' }
    })

    const exec = await call('handleExec', {
      code: 'return await parallel(mcp.callTool("docsGetPage", { slug: "b" }), mcp.callTool("db__run_sql", { sql: "1" }))'
    })
    expect(JSON.parse(textOf(exec)).result).toEqual([
      { toolId: 'docs__get_page', params: { slug: 'b' } },
      { toolId: 'db__run_sql', params: { sql: '1' } }
    ])
  })

  it('serves skills lazily', async () => {
    expect(textOf(await call('handleSkillList', { query: 'tidy' }))).toBe(
      'Available skills:\n- Tidy Up [project]: Cleans things'
    )
    const loaded = textOf(await call('handleSkillLoad', { name: 'tidy' }))
    expect(loaded).toContain('# Tidy Up\nSteps.\n\n---\nSkill directory: /project/.claude/skills/tidy')
    expect(loaded).toContain('must not trigger nested AI calls inside MCP tools')
    expect(skillContentService.loadByName).toHaveBeenCalledWith('tidy', { workdir: undefined })
  })

  it('requires the name or code parameter', async () => {
    for (const handler of ['handleInspect', 'handleInvoke', 'handleSkillLoad']) {
      await expect(call(handler, {})).rejects.toThrow('name parameter is required')
    }
    await expect(call('handleExec', {})).rejects.toThrow('code parameter is required')
  })

  it('returns script errors as an error result', async () => {
    const reply = await call('handleExec', { code: 'throw new Error("nope")' })
    expect(reply.isError).toBe(true)
    expect(JSON.parse(textOf(reply))).toMatchObject({ error: 'nope', isError: true })
  })

  describe('tool cache', () => {
    it('lists the servers once per minute until invalidated', async () => {
      await call('handleList', {})
      await call('handleList', {})
      expect(listCalls()).toBe(1)
      hub.invalidateCache()
      await call('handleList', {})
      expect(listCalls()).toBe(2)
    })

    it('keeps request contexts apart, names included', async () => {
      vi.mocked(mcpService.listAllActiveServerTools).mockImplementation(async () =>
        TOOLS.filter((t) => getMcpRequestContext()?.allowedServerIds?.includes(t.serverId))
      )
      const docsOnly = await runWithMcpRequestContext({ allowedServerIds: ['docs'] }, () => call('handleList', {}))
      const dbOnly = await runWithMcpRequestContext({ allowedServerIds: ['db'] }, () => call('handleList', {}))

      expect(listCalls()).toBe(2)
      expect(textOf(docsOnly)).toContain('docsGetPage')
      expect(textOf(docsOnly)).not.toContain('databaseRunSql')
      expect(textOf(dbOnly)).toContain('databaseRunSql')
      await expect(
        runWithMcpRequestContext({ allowedServerIds: ['db'] }, () => call('handleInspect', { name: 'docsGetPage' }))
      ).rejects.toThrow('Tool not found')
    })
  })

  it('aborts tool calls still running when a script times out, keeping its logs', async () => {
    vi.useFakeTimers()
    let started!: () => void
    const toolStarted = new Promise<void>((resolve) => (started = resolve))
    vi.mocked(mcpService.callToolById).mockImplementationOnce(() => {
      started()
      return new Promise(() => {})
    })

    const pending = call('handleExec', { code: 'console.log("waiting"); return await mcp.callTool("docsGetPage", {})' })
    await toolStarted
    await vi.advanceTimersByTimeAsync(60_000)
    await vi.runAllTimersAsync()
    const outcome = JSON.parse(textOf(await pending))

    expect(outcome).toMatchObject({ error: 'Execution timed out after 60000ms', isError: true })
    expect(outcome.logs).toContain('[log] waiting')
    expect(mcpService.abortTool).toHaveBeenCalled()
  })
})
