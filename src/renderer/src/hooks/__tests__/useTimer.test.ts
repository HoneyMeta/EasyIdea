import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useTimer } from '../useTimer'

describe('useTimer', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('runs a keyed timeout once, replacing an earlier one with the same key', () => {
    const { result } = renderHook(() => useTimer())
    const first = vi.fn()
    const second = vi.fn()
    result.current.setTimeoutTimer('k', first, 100)
    result.current.setTimeoutTimer('k', second, 100)
    vi.advanceTimersByTime(100)
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('keeps timeouts with different keys apart and cancels by key or by the returned function', () => {
    const { result } = renderHook(() => useTimer())
    const a = vi.fn()
    const b = vi.fn()
    const c = vi.fn()
    result.current.setTimeoutTimer('a', a, 50)
    const cancelB = result.current.setTimeoutTimer('b', b, 50)
    result.current.setTimeoutTimer('c', c, 50)
    cancelB()
    result.current.clearTimeoutTimer('c')
    vi.advanceTimersByTime(50)
    expect([a.mock.calls.length, b.mock.calls.length, c.mock.calls.length]).toEqual([1, 0, 0])
  })

  it('repeats keyed intervals until cleared', () => {
    const { result } = renderHook(() => useTimer())
    const tick = vi.fn()
    const other = vi.fn()
    result.current.setIntervalTimer('poll', tick, 10)
    vi.advanceTimersByTime(35)
    expect(tick).toHaveBeenCalledTimes(3)
    result.current.setIntervalTimer('poll', other, 10)
    vi.advanceTimersByTime(10)
    expect(tick).toHaveBeenCalledTimes(3)
    expect(other).toHaveBeenCalledTimes(1)
    result.current.clearIntervalTimer('poll')
    const stop = result.current.setIntervalTimer('again', tick, 10)
    stop()
    vi.advanceTimersByTime(100)
    expect(other).toHaveBeenCalledTimes(1)
    expect(tick).toHaveBeenCalledTimes(3)
  })

  it('cancels everything still pending when the component unmounts', () => {
    const { result, unmount } = renderHook(() => useTimer())
    const later = vi.fn()
    result.current.setTimeoutTimer('t', later, 100)
    result.current.setIntervalTimer('i', later, 10)
    unmount()
    vi.advanceTimersByTime(1000)
    expect(later).not.toHaveBeenCalled()
  })

  it('keeps its functions stable across renders', () => {
    const { result, rerender } = renderHook(() => useTimer())
    const before = result.current
    rerender()
    expect(result.current.setTimeoutTimer).toBe(before.setTimeoutTimer)
    expect(result.current.clearIntervalTimer).toBe(before.clearIntervalTimer)
  })
})
