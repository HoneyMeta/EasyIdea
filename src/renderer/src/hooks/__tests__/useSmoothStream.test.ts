import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useSmoothStream } from '../useSmoothStream'

/*
 * Animation frames are driven by hand; each frame is 20 ms after the previous one, more than
 * the default 10 ms between steps, so every frame makes progress.
 */
let frames = new Map<number, FrameRequestCallback>()
let lastId = 0
let clock = 0

function runFrames(limit = 200) {
  for (let i = 0; i < limit && frames.size > 0; i++) {
    const due = [...frames.values()]
    frames.clear()
    clock += 20
    for (const callback of due) callback(clock)
  }
}

function mount(options: { streamDone?: boolean; initialText?: string } = {}) {
  const shown = vi.fn()
  const hook = renderHook(
    (props: { done: boolean }) =>
      useSmoothStream({ onUpdate: shown, streamDone: props.done, initialText: options.initialText }),
    {
      initialProps: { done: options.streamDone ?? false }
    }
  )
  const last = () => shown.mock.calls.at(-1)?.[0]
  return { ...hook, shown, last }
}

beforeEach(() => {
  frames = new Map()
  lastId = 0
  clock = 0
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++lastId, callback)
    return lastId
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
})

afterEach(() => vi.unstubAllGlobals())

describe('useSmoothStream', () => {
  it('reveals queued text over several frames until all of it is shown', () => {
    const { result, shown, last } = mount()
    act(() => {
      result.current.addChunk('abcdefghij')
      runFrames()
    })
    expect(last()).toBe('abcdefghij')
    // a fifth of the queue (at least one character) per step
    expect(shown.mock.calls.map((call) => call[0])).toEqual([
      'ab',
      'abc',
      'abcd',
      'abcde',
      'abcdef',
      'abcdefg',
      'abcdefgh',
      'abcdefghi',
      'abcdefghij'
    ])
  })

  it('never splits a character made of several code points', () => {
    const { result, shown } = mount()
    act(() => {
      result.current.addChunk('👍🏽你好')
      runFrames()
    })
    expect(shown.mock.calls.map((call) => call[0])).toEqual(['👍🏽', '👍🏽你', '👍🏽你好'])
  })

  it('picks up chunks that arrive after the queue ran dry, without a re-render', () => {
    // regression: the loop stops when the queue is empty and used to need the consumer to re-render
    const { result, last } = mount()
    act(() => {
      result.current.addChunk('first')
      runFrames()
    })
    expect(last()).toBe('first')
    act(() => {
      result.current.addChunk(', second')
      runFrames()
    })
    expect(last()).toBe('first, second')
  })

  it('shows chunks at once when the stream is already done (non-streaming message blocks)', () => {
    const { result, shown, last } = mount({ streamDone: true })
    act(() => runFrames())
    shown.mockClear()
    act(() => {
      result.current.addChunk('the whole reply')
      runFrames()
    })
    expect(last()).toBe('the whole reply')
    expect(shown.mock.calls[0][0]).toBe('the whole reply')
  })

  it('flushes everything still queued when the stream ends', () => {
    const { result, rerender, last } = mount()
    act(() => result.current.addChunk('a long reply that is still being typed out'))
    rerender({ done: true })
    act(() => runFrames())
    expect(last()).toBe('a long reply that is still being typed out')
  })

  it('drops the queue on reset and starts from the given text', () => {
    const { result, shown, last } = mount({ initialText: 'old' })
    act(() => {
      result.current.addChunk(' should not appear')
      result.current.reset('fresh')
      runFrames()
    })
    expect(last()).toBe('fresh')
    expect(shown.mock.calls.some((call) => String(call[0]).includes('appear'))).toBe(false)
  })

  it('keeps addChunk and reset stable while the callback changes on every render', () => {
    const { result, rerender } = renderHook(
      (props: { n: number }) => useSmoothStream({ onUpdate: () => props.n, streamDone: false }),
      { initialProps: { n: 0 } }
    )
    const before = result.current
    rerender({ n: 1 })
    expect(result.current.addChunk).toBe(before.addChunk)
    expect(result.current.reset).toBe(before.reset)
  })

  it('stops its frames when unmounted', () => {
    const { result, unmount } = mount()
    act(() => result.current.addChunk('pending text'))
    unmount()
    expect(frames.size).toBe(0)
  })
})
