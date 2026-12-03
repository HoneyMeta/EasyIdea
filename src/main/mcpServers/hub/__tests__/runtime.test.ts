import { describe, expect, it, vi } from 'vitest'

vi.mock('../bridge', () => ({
  abortMcpTool: vi.fn(async () => true),
  callMcpTool: vi.fn(async (name: string, params: unknown) => {
    if (name === 'broken__tool') throw new Error('the tool broke')
    return { called: name, with: params }
  })
}))

import { ScriptSandbox } from '../sandbox'

const run = (code: string) => new ScriptSandbox().execute(code)

describe('hub exec sandbox', () => {
  it('returns what the script returns, awaiting promises', async () => {
    expect((await run('return 6 * 7')).result).toBe(42)
    expect((await run('return await new Promise((r) => setTimeout(() => r("later"), 5))')).result).toBe('later')
  })

  it('forwards mcp.callTool to the main thread', async () => {
    const { result, error } = await run('return await mcp.callTool("docsSearch", { q: "x" })')
    expect(error).toBeUndefined()
    expect(result).toEqual({ called: 'docsSearch', with: { q: 'x' } })
  })

  it('collects console output and mcp.log lines', async () => {
    const { result, logs } = await run(`
      console.log('first', { n: 1 })
      console.warn('careful')
      mcp.log('info', 'step', { at: 2 })
      return 'ok'
    `)
    expect(result).toBe('ok')
    expect(logs?.[0]).toMatch(/^\[log\] first \{/)
    expect(logs).toContain('[warn] careful')
    expect(logs?.some((line) => line.startsWith('[info] step'))).toBe(true)
  })

  it('offers parallel and settle helpers', async () => {
    expect((await run('return await parallel(Promise.resolve("a"), Promise.resolve("b"))')).result).toEqual(['a', 'b'])
    const settled = await run(
      'return (await settle(Promise.resolve(1), Promise.reject(new Error("no")))).map((s) => s.status)'
    )
    expect(settled.result).toEqual(['fulfilled', 'rejected'])
  })

  it('reports thrown errors and failing tools as errors', async () => {
    expect(await run('throw new Error("script failed")')).toMatchObject({ error: 'script failed', isError: true })
    const broken = await run('return await mcp.callTool("broken__tool", {})')
    expect(broken).toMatchObject({ result: undefined, error: 'the tool broke', isError: true })
  })
})
