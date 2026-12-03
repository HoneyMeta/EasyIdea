import { WebSearchSource } from '@renderer/types'
import { MessageBlockType } from '@renderer/types/newMessage'
import { describe, expect, it } from 'vitest'

import reducer, {
  removeManyBlocks,
  selectActiveTodoInfo,
  selectFormattedCitationsByBlockId,
  setMessageBlocksError,
  setMessageBlocksLoading,
  updateOneBlock,
  upsertManyBlocks,
  upsertOneBlock
} from '../messageBlock'
import { newMessagesActions } from '../newMessage'

const empty = () => reducer(undefined, { type: '@init' })
const block = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, messageId: 'm', type: MessageBlockType.MAIN_TEXT, status: 'success', createdAt: '', ...extra }) as any

const citations = (response: unknown, memories?: unknown) => {
  const messageBlocks = reducer(
    empty(),
    upsertOneBlock(block('c', { type: MessageBlockType.CITATION, response, memories }))
  )
  return selectFormattedCitationsByBlockId({ messageBlocks } as any, 'c')
}

describe('messageBlocks slice', () => {
  it('stores blocks as plain data', () => {
    const shared = { k: 1 }
    const cyclic: Record<string, unknown> = { name: 'loop' }
    cyclic.self = cyclic
    const raw = block('b', {
      error: new TypeError('bad'),
      when: new Date(Date.UTC(2026, 0, 2)),
      fn: function named() {},
      map: new Map([['a', new Set([1, 2])]]),
      list: [shared, shared],
      cyclic,
      big: BigInt(7)
    })
    const stored = reducer(empty(), upsertOneBlock(raw)).entities.b as any
    expect(stored.error).toEqual({ name: 'TypeError', message: 'bad', stack: expect.any(String) })
    expect(stored.when).toBe('2026-01-02T00:00:00.000Z')
    expect(stored.fn).toBe('[Function named]')
    expect(stored.map).toEqual({ a: [1, 2] })
    expect(stored.list).toEqual([{ k: 1 }, { k: 1 }])
    expect(stored.cyclic.self).toBe(stored.cyclic)
    expect(stored.big).toBe('7')
  })

  it('updates, removes and tracks the loading state', () => {
    let state = reducer(empty(), upsertManyBlocks([block('a'), block('b')]))
    state = reducer(state, updateOneBlock({ id: 'a', changes: { content: 'x', error: new Error('e') } as any }))
    expect(state.entities.a).toMatchObject({ content: 'x', error: { message: 'e' } })
    state = reducer(state, removeManyBlocks(['b']))
    expect(state.ids).toEqual(['a'])
    state = reducer(state, setMessageBlocksError('boom'))
    expect([state.loadingState, state.error]).toEqual(['failed', 'boom'])
    state = reducer(state, setMessageBlocksLoading('loading'))
    expect([state.loadingState, state.error]).toEqual(['loading', null])
    expect(reducer(state, newMessagesActions.setCurrentTopicId('t')).entities.a).toEqual(state.entities.a)
  })

  it('formats citations of every search source', () => {
    expect(
      citations({
        source: WebSearchSource.GEMINI,
        results: { groundingChunks: [{ web: { uri: 'https://g.dev/a', title: 'A' } }, {}], groundingSupports: ['s'] }
      })
    ).toEqual([
      { number: 1, url: 'https://g.dev/a', title: 'A', metadata: ['s'], showFavicon: true, type: 'websearch' }
    ])

    expect(
      citations({
        source: WebSearchSource.OPENAI_RESPONSE,
        results: [{ url: 'https://o.dev/x' }, { url: 'not a url', title: 'T' }, { url: 'bad' }]
      })
    ).toEqual([
      { number: 1, url: 'https://o.dev/x', hostname: 'o.dev', showFavicon: true, type: 'websearch' },
      { number: 2, url: 'not a url', title: 'T', showFavicon: true, type: 'websearch' },
      { number: 3, url: 'bad', hostname: 'bad', showFavicon: true, type: 'websearch' }
    ])

    expect(
      citations({ source: WebSearchSource.OPENAI, results: [{ url_citation: { url: 'https://c.dev', title: '' } }] })
    ).toEqual([{ number: 1, url: 'https://c.dev', title: '', hostname: 'c.dev', showFavicon: true, type: 'websearch' }])

    expect(citations({ source: WebSearchSource.ANTHROPIC, results: [{ url: 'https://a.dev/p', title: 'P' }] })).toEqual(
      [{ number: 1, url: 'https://a.dev/p', title: 'P', hostname: 'a.dev', showFavicon: true, type: 'websearch' }]
    )

    expect(
      citations({
        source: WebSearchSource.OPENROUTER,
        results: [
          { url: 'https://r.dev/1', providerMetadata: { openrouter: { content: 'body' } } },
          { url: 'nope', title: 'kept?' }
        ]
      })
    ).toEqual([
      { number: 1, url: 'https://r.dev/1', title: 'r.dev', content: 'body', showFavicon: true, type: 'websearch' },
      { number: 2, url: 'nope', hostname: 'nope', showFavicon: true, type: 'websearch' }
    ])

    expect(
      citations({
        source: WebSearchSource.ZHIPU,
        results: [{ link: 'https://z.dev', title: 'Z' }, { url: 'https://z.dev' }]
      })
    ).toEqual([{ number: 1, url: 'https://z.dev', title: 'Z', showFavicon: true, type: 'websearch' }])

    expect(
      citations({
        source: WebSearchSource.WEBSEARCH,
        results: { results: [{ url: 'https://w.dev', title: 'W', content: 'c' }] }
      })
    ).toEqual([{ number: 1, url: 'https://w.dev', title: 'W', content: 'c', showFavicon: true, type: 'websearch' }])

    expect(
      citations({ source: WebSearchSource.AISDK, results: [{ url: 'https://s.dev/q', providerMetadata: { p: 1 } }] })
    ).toEqual([
      {
        number: 1,
        url: 'https://s.dev/q',
        title: 's.dev',
        showFavicon: true,
        type: 'websearch',
        providerMetadata: { p: 1 }
      }
    ])

    expect(citations({ source: WebSearchSource.QWEN, results: [{ url: 'https://q.dev' }] })).toEqual([])
    expect(citations(undefined)).toEqual([])
  })

  it('keeps the title of Perplexity citations, falling back to the host name', () => {
    expect(
      citations({
        source: WebSearchSource.PERPLEXITY,
        results: ['https://p.dev/a', { url: 'https://p.dev/b', title: 'B' }]
      })
    ).toEqual([
      { number: 1, url: 'https://p.dev/a', title: 'p.dev', showFavicon: true, type: 'websearch' },
      { number: 2, url: 'https://p.dev/b', title: 'B', showFavicon: true, type: 'websearch' }
    ])
  })

  it('appends memory references and renumbers after removing duplicates', () => {
    const result = citations(
      {
        source: WebSearchSource.ZHIPU,
        results: [{ url: 'https://1.dev' }, { url: '' }, { url: 'https://1.dev' }, { url: 'https://2.dev' }]
      },
      [{ hash: '0123456789', memory: 'likes tea' }]
    )
    expect(result.map((c) => [c.number, c.url, c.type])).toEqual([
      [1, 'https://1.dev', 'websearch'],
      [2, 'https://2.dev', 'websearch'],
      [3, '', 'memory']
    ])
    expect(result[2]).toMatchObject({ title: 'Memory 01234567', content: 'likes tea', showFavicon: false })
  })

  it('finds the latest open to-do list of a topic', () => {
    const todo = (id: string, todos: unknown[]) =>
      block(id, {
        type: MessageBlockType.TOOL,
        metadata: { rawMcpToolResponse: { tool: { name: 'TodoWrite' }, arguments: { todos } } }
      })
    const open = [
      { content: 'a', status: 'completed' },
      { content: 'b', status: 'pending' },
      { content: 'c', status: 'in_progress' }
    ]
    const messageBlocks = reducer(
      empty(),
      upsertManyBlocks([todo('t1', open), todo('t2', [{ content: 'x', status: 'completed' }]), block('text')])
    )
    const messages = {
      entities: { m1: { id: 'm1', blocks: ['t1', 'text'] }, m2: { id: 'm2', blocks: ['t2'] }, m3: { id: 'm3' } },
      messageIdsByTopic: { topic: ['m1', 'm2', 'm3'], other: [] }
    }
    const root = { messages, messageBlocks } as any
    expect(selectActiveTodoInfo(root, 'topic')).toEqual({
      todos: open,
      activeTodo: open[2],
      completedCount: 1,
      totalCount: 3,
      blockIdsByMessage: { m1: ['t1'], m2: ['t2'] }
    })
    expect(selectActiveTodoInfo(root, 'other')).toBeUndefined()
  })
})
