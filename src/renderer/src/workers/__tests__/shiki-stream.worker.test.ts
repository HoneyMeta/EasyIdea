import { beforeAll, describe, expect, it, vi } from 'vitest'

/*
 * Drives the worker's message handler in-process with the real shiki: requests go in through
 * `self.onmessage`, replies are read from `self.postMessage`.
 */

vi.mock('@logger', () => {
  const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  return { loggerService: { initWindowSource: () => ({ withContext: () => log }), withContext: () => log } }
})

type Reply = { id: number; type: string; result?: any; error?: string }

const replies: Reply[] = []
let nextId = 1

async function send(request: Record<string, unknown>): Promise<Reply> {
  const id = nextId++
  await (self.onmessage as unknown as (event: { data: unknown }) => Promise<void>)({ data: { id, ...request } })
  const reply = replies.find((candidate) => candidate.id === id)
  if (!reply) throw new Error(`no reply to ${id}`)
  return reply
}

const text = (lines: Array<Array<{ content: string }>>) =>
  lines.map((line) => line.map((t) => t.content).join('')).join('\n')

beforeAll(async () => {
  vi.spyOn(self, 'postMessage').mockImplementation(((message: Reply) => {
    replies.push(message)
  }) as typeof self.postMessage)
  await import('../shiki-stream.worker')
})

describe('shiki stream worker', () => {
  it('rejects work before it is initialised, and bad requests', async () => {
    expect(
      await send({ type: 'highlight', callerId: 'a', chunk: 'x', language: 'js', theme: 'one-light' })
    ).toMatchObject({ type: 'error', error: 'Highlighter not initialized' })
    expect(await send({ type: 'init', languages: ['javascript'] })).toMatchObject({
      type: 'error',
      error: 'Missing required init parameters'
    })
    expect(await send({ type: 'resize' })).toMatchObject({ type: 'error', error: 'Unknown command: resize' })
    expect(await send({ type: 'cleanup' })).toMatchObject({ type: 'error', error: 'Missing callerId for cleanup' })
  })

  it('initialises and highlights chunks per caller', async () => {
    expect(await send({ type: 'init', languages: ['javascript'], themes: ['one-light'] })).toEqual(
      expect.objectContaining({ type: 'init-result', result: { success: true } })
    )
    expect(
      await send({ type: 'highlight', callerId: 'a', chunk: '', language: 'javascript', theme: 'one-light' })
    ).toMatchObject({ type: 'error', error: 'Missing required highlight parameters' })

    const first = await send({
      type: 'highlight',
      callerId: 'a',
      chunk: 'const a = 1\n',
      language: 'javascript',
      theme: 'one-light'
    })
    expect(first.type).toBe('highlight-result')
    expect(text(first.result.lines)).toContain('const a = 1')
    expect(first.result.lines[0].some((token: { color?: string }) => !!token.color)).toBe(true)
    expect(typeof first.result.recall).toBe('number')

    const next = await send({
      type: 'highlight',
      callerId: 'a',
      chunk: 'let b = 2',
      language: 'javascript',
      theme: 'one-light'
    })
    expect(text(next.result.lines)).toContain('let b = 2')
  })

  it('falls back to plain text for unknown languages and to one-light for unknown themes', async () => {
    const reply = await send({
      type: 'highlight',
      callerId: 'b',
      chunk: 'hello',
      language: 'no-such-lang',
      theme: 'no-such-theme'
    })
    expect(reply.type).toBe('highlight-result')
    expect(text(reply.result.lines)).toContain('hello')
  })

  it('loads other bundled languages on demand', async () => {
    const reply = await send({
      type: 'highlight',
      callerId: 'c',
      chunk: 'x = 1\n',
      language: 'python',
      theme: 'one-light'
    })
    expect(text(reply.result.lines)).toContain('x = 1')
  })

  it('forgets a caller and shuts down', async () => {
    expect(await send({ type: 'cleanup', callerId: 'a' })).toMatchObject({
      type: 'cleanup-result',
      result: { success: true }
    })
    expect(await send({ type: 'dispose' })).toMatchObject({ type: 'dispose-result', result: { success: true } })
    expect(
      await send({ type: 'highlight', callerId: 'a', chunk: 'x', language: 'javascript', theme: 'one-light' })
    ).toMatchObject({ type: 'error', error: 'Highlighter not initialized' })
  })
})
