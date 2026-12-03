import { DEFAULT_LANGUAGES, DEFAULT_THEMES, getHighlighter } from '@renderer/utils/shiki'
import type { ThemedToken } from 'shiki/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { StreamTokenizer } from '../ShikiStreamTokenizer'

/** A stand-in for shiki-stream.worker: answers with real tokens, or fails on request. */
const fake = vi.hoisted(() => ({
  created: 0,
  messages: [] as any[],
  failInit: 0,
  failHighlightFor: new Set<string>(),
  silentHighlight: false,
  terminated: 0
}))

vi.mock('../../workers/shiki-stream.worker?worker', () => {
  class FakeShikiWorker {
    onmessage: ((event: { data: unknown }) => void) | null = null
    private tokenizers = new Map<string, StreamTokenizer>()
    constructor() {
      fake.created++
    }
    postMessage(message: any) {
      fake.messages.push(message)
      const reply = (data: object) => setTimeout(() => this.onmessage?.({ data: { id: message.id, ...data } }), 0)
      void (async () => {
        if (message.type === 'init') {
          if (fake.failInit > 0) {
            fake.failInit--
            return reply({ type: 'error', error: 'init failed' })
          }
          return reply({ type: 'init-result', result: { success: true } })
        }
        if (message.type === 'highlight') {
          if (fake.silentHighlight) return
          if (fake.failHighlightFor.has(message.callerId)) return reply({ type: 'error', error: 'boom' })
          const key = `${message.callerId}-${message.language}-${message.theme}`
          if (!this.tokenizers.has(key)) {
            const highlighter = await getHighlighter()
            this.tokenizers.set(key, new StreamTokenizer({ highlighter, lang: message.language, theme: message.theme }))
          }
          const { recall, stable, unstable } = await this.tokenizers.get(key)!.enqueue(message.chunk)
          return reply({
            type: 'highlight-result',
            result: { lines: [...stable, ...unstable], recall, viaWorker: true }
          })
        }
        return reply({ type: `${message.type}-result`, result: { success: true } })
      })()
    }
    terminate() {
      fake.terminated++
    }
  }
  return { default: FakeShikiWorker }
})

const THEME = 'one-light'
const realWorker = globalThis.Worker

async function freshService() {
  vi.resetModules()
  return (await import('../ShikiStreamService')).shikiStreamService
}

/** What a code block shows after applying a result. */
const apply = (shown: ThemedToken[][], { lines, recall }: { lines: ThemedToken[][]; recall: number }) =>
  recall === -1 ? lines : [...shown.slice(0, shown.length - recall), ...lines]

const text = (lines: ThemedToken[][]) => lines.map((line) => line.map((token) => token.content).join(''))

/** What is drawn for each token; offsets are relative to the piece that produced them. */
const look = (lines: ThemedToken[][]) =>
  lines.map((line) => line.map(({ content, color, fontStyle }) => ({ content, color, fontStyle })))

/** The tokens of `code` highlighted in one go. */
async function oneShot(code: string, lang: 'typescript' | 'python' = 'typescript') {
  return look((await getHighlighter()).codeToTokens(code, { lang, theme: THEME }).tokens)
}

const CODE = 'const a = 1\n/* note\n   more */\nfunction f() {\n  return `x${a}`\n}'

beforeEach(() => {
  Object.assign(fake, { created: 0, messages: [], failInit: 0, silentHighlight: false, terminated: 0 })
  fake.failHighlightFor.clear()
})

afterEach(() => {
  vi.useRealTimers()
  globalThis.Worker = realWorker
})

describe('ShikiStreamService on the main thread', () => {
  beforeEach(() => {
    // @ts-expect-error simulate an environment without Web Workers
    globalThis.Worker = undefined
  })

  it('adds only what grew and ends with the one-shot tokens', async () => {
    const service = await freshService()
    let shown: ThemedToken[][] = []
    for (let end = 4; end < CODE.length + 4; end += 4) {
      const result = await service.highlightStreamingCode(CODE.slice(0, end), 'typescript', THEME, 'block')
      expect(result.recall).not.toBe(-1)
      shown = apply(shown, result)
    }
    expect(look(shown)).toEqual(await oneShot(CODE))
    expect(fake.created).toBe(0)
  })

  it('returns nothing for unchanged code', async () => {
    const service = await freshService()
    await service.highlightStreamingCode('let x', 'typescript', THEME, 'block')
    expect(await service.highlightStreamingCode('let x', 'typescript', THEME, 'block')).toEqual({
      lines: [],
      recall: 0
    })
    expect(await service.highlightStreamingCode('', 'typescript', THEME, 'empty')).toEqual({ lines: [], recall: 0 })
  })

  it.each([
    ['an edit of the same length', 'const b = 1\nlet y'],
    ['a shorter text', 'const a'],
    ['a text that does not start with the previous one', 'x' + CODE]
  ])('starts over on %s', async (_label, changed) => {
    const service = await freshService()
    await service.highlightStreamingCode(CODE.slice(0, 20), 'typescript', THEME, 'block')
    const result = await service.highlightStreamingCode(changed, 'typescript', THEME, 'block')
    expect(result.recall).toBe(-1)
    expect(look(result.lines)).toEqual(await oneShot(changed))
  })

  it('keeps blocks apart and forgets one block on cleanup', async () => {
    const service = await freshService()
    await service.highlightStreamingCode('/* open', 'typescript', THEME, 'a')
    await service.highlightStreamingCode('let y', 'typescript', THEME, 'b')

    // block b is unaffected by the open comment of block a
    const b = await service.highlightStreamingCode('let y\nlet z', 'typescript', THEME, 'b')
    expect(text(b.lines)).toEqual(['let y', 'let z'])
    expect(look(b.lines)).toEqual(await oneShot('let y\nlet z'))

    service.cleanupTokenizers('a')
    // a forgotten block highlights its whole text again, as a first result
    const a = await service.highlightStreamingCode('/* open\nstill', 'typescript', THEME, 'a')
    expect(a.recall).toBe(0)
    expect(look(a.lines)).toEqual(await oneShot('/* open\nstill'))
  })

  it('treats another language or theme as a new block', async () => {
    const service = await freshService()
    await service.highlightStreamingCode('x = 1', 'typescript', THEME, 'block')
    const python = await service.highlightStreamingCode('x = 1', 'python', THEME, 'block')
    expect(python.recall).toBe(0)
    expect(look(python.lines)).toEqual(await oneShot('x = 1', 'python'))
  })

  it('reads the pre attributes of a theme', async () => {
    const service = await freshService()
    const properties = await service.getShikiPreProperties('typescript', THEME)
    expect(properties.class).toContain('shiki')
    expect(properties.style).toMatch(/background-color/)
  })

  it('works again after dispose', async () => {
    const service = await freshService()
    await service.highlightStreamingCode('let a', 'typescript', THEME, 'block')
    service.dispose()
    const again = await service.highlightStreamingCode('let a', 'typescript', THEME, 'block')
    expect(again.recall).toBe(0)
    expect(text(again.lines)).toEqual(['let a'])
  })
})

describe('ShikiStreamService with the worker', () => {
  beforeEach(() => {
    globalThis.Worker = class {} as unknown as typeof Worker
  })

  const highlights = () => fake.messages.filter((message) => message.type === 'highlight')

  it('starts the worker with the default grammars and sends only the new text', async () => {
    const service = await freshService()
    await service.highlightStreamingCode('let a', 'typescript', THEME, 'block')
    const second = await service.highlightStreamingCode('let a = 2', 'typescript', THEME, 'block')

    expect(fake.messages[0]).toMatchObject({ type: 'init', languages: DEFAULT_LANGUAGES, themes: DEFAULT_THEMES })
    expect(highlights().map((message) => message.chunk)).toEqual(['let a', ' = 2'])
    expect(highlights()[1]).toMatchObject({ callerId: 'block', language: 'typescript', theme: THEME })
    expect(second).toMatchObject({ recall: 1, viaWorker: true })
  })

  it('lets callers that arrive during start-up wait for the same worker', async () => {
    const service = await freshService()
    const results = await Promise.all(
      ['a', 'b', 'c'].map((block) => service.highlightStreamingCode('let x', 'typescript', THEME, block))
    )
    expect(fake.created).toBe(1)
    expect(results.every((result: any) => result.viaWorker)).toBe(true)
  })

  it('keeps a block on the main thread after its worker request failed', async () => {
    const service = await freshService()
    fake.failHighlightFor.add('bad')
    const failed: any = await service.highlightStreamingCode('let a', 'typescript', THEME, 'bad')
    expect(failed.viaWorker).toBeUndefined()
    expect(text(failed.lines)).toEqual(['let a'])

    fake.failHighlightFor.clear()
    const later: any = await service.highlightStreamingCode('let a = 1', 'typescript', THEME, 'bad')
    expect(later.viaWorker).toBeUndefined()
    expect(highlights().filter((message) => message.callerId === 'bad')).toHaveLength(1)

    const other: any = await service.highlightStreamingCode('let b', 'typescript', THEME, 'good')
    expect(other.viaWorker).toBe(true)
  })

  it('moves a block to the main thread when the worker does not answer in time', async () => {
    const service = await freshService()
    await service.highlightStreamingCode('let a', 'typescript', THEME, 'slow')
    vi.useFakeTimers()
    fake.silentHighlight = true
    const pending = service.highlightStreamingCode('let a = 1', 'typescript', THEME, 'slow')
    await vi.advanceTimersByTimeAsync(30_000)
    const result: any = await pending
    expect(result.viaWorker).toBeUndefined()
    expect(text(result.lines)).toEqual([' = 1'])
  })

  it('stops trying after two failed starts', async () => {
    const service = await freshService()
    fake.failInit = 5
    for (const code of ['a', 'ab', 'abc', 'abcd']) {
      const result: any = await service.highlightStreamingCode(code, 'typescript', THEME, 'block')
      expect(result.viaWorker).toBeUndefined()
    }
    expect(fake.created).toBe(2)
    expect(fake.terminated).toBe(2)
  })

  it('tells the worker about cleanup and dispose', async () => {
    const service = await freshService()
    await service.highlightStreamingCode('let a', 'typescript', THEME, 'block')
    service.cleanupTokenizers('block')
    expect(fake.messages.at(-1)).toMatchObject({ type: 'cleanup', callerId: 'block' })

    service.dispose()
    expect(fake.messages.at(-1)).toMatchObject({ type: 'dispose' })
    expect(fake.terminated).toBe(1)

    // a new worker is started on the next request
    await service.highlightStreamingCode('let a', 'typescript', THEME, 'block')
    expect(fake.created).toBe(2)
  })
})
