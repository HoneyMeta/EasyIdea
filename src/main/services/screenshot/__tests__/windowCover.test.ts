import { EventEmitter } from 'node:events'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { watchWindowCover } from '../windowCover'

class FakeWindow extends EventEmitter {
  destroyed = false
  isDestroyed() {
    return this.destroyed
  }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('watchWindowCover', () => {
  it('waits for a covered window to be shown again', async () => {
    const win = new FakeWindow()
    const cover = watchWindowCover(win)
    win.emit('hide')
    expect(cover.covered).toBe(true)

    let done = false
    const waiting = cover.uncovered(10_000).then(() => (done = true))
    await Promise.resolve()
    expect(done).toBe(false)
    win.emit('show')
    await waiting
    expect(done).toBe(true)
    expect(cover.covered).toBe(false)
  })

  it('lets listeners registered earlier (WindowService) handle the show first', async () => {
    const win = new FakeWindow()
    const order: string[] = []
    win.on('show', () => order.push('window service'))
    const cover = watchWindowCover(win)
    win.emit('hide')
    const waiting = cover.uncovered(10_000).then(() => order.push('screenshot'))
    win.emit('show')
    await waiting
    expect(order).toEqual(['window service', 'screenshot'])
  })

  it('can start as covered, for a window that is about to be shown', async () => {
    const win = new FakeWindow()
    const cover = watchWindowCover(win, { covered: true })
    expect(cover.covered).toBe(true)
    const waiting = cover.uncovered(10_000)
    win.emit('show')
    await expect(waiting).resolves.toBeUndefined()
  })

  it('does not wait when the window was not covered, or was shown again already', async () => {
    const win = new FakeWindow()
    const cover = watchWindowCover(win)
    await expect(cover.uncovered(10_000)).resolves.toBeUndefined()
    win.emit('hide')
    win.emit('show')
    await expect(cover.uncovered(10_000)).resolves.toBeUndefined()
  })

  it('gives up after the timeout', async () => {
    vi.useFakeTimers()
    const win = new FakeWindow()
    const cover = watchWindowCover(win)
    win.emit('hide')
    const waiting = cover.uncovered(500)
    await vi.advanceTimersByTimeAsync(500)
    await expect(waiting).resolves.toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stops listening, releasing anyone still waiting', async () => {
    const win = new FakeWindow()
    const cover = watchWindowCover(win)
    win.emit('hide')
    const waiting = cover.uncovered(10_000)
    cover.stop()
    await expect(waiting).resolves.toBeUndefined()
    expect(win.listenerCount('hide')).toBe(0)
    expect(win.listenerCount('show')).toBe(0)
  })

  it('does nothing without a window (not macOS) or with a destroyed one', async () => {
    const none = watchWindowCover(null)
    expect(none.covered).toBe(false)
    await expect(none.uncovered(10)).resolves.toBeUndefined()
    none.stop()

    const win = new FakeWindow()
    win.destroyed = true
    const cover = watchWindowCover(win)
    win.emit('hide')
    expect(cover.covered).toBe(false)
  })
})
