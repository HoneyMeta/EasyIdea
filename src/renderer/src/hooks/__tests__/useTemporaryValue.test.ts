import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useTemporaryValue } from '../useTemporaryValue'

const later = (ms: number) => act(() => vi.advanceTimersByTime(ms))

describe('useTemporaryValue', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('holds a value for the given time, then goes back to the resting value', () => {
    const { result } = renderHook(() => useTemporaryValue('idle', 1000))
    expect(result.current[0]).toBe('idle')
    act(() => result.current[1]('busy'))
    expect(result.current[0]).toBe('busy')
    later(999)
    expect(result.current[0]).toBe('busy')
    later(1)
    expect(result.current[0]).toBe('idle')
  })

  it('waits two seconds when no time is given', () => {
    const { result } = renderHook(() => useTemporaryValue(false))
    act(() => result.current[1](true))
    later(1999)
    expect(result.current[0]).toBe(true)
    later(1)
    expect(result.current[0]).toBe(false)
  })

  it('restarts the wait on every new value, also when it repeats', () => {
    const { result } = renderHook(() => useTemporaryValue('idle', 1000))
    act(() => result.current[1]('first'))
    later(600)
    act(() => result.current[1]('second'))
    later(600)
    expect(result.current[0]).toBe('second')
    act(() => result.current[1]('second'))
    later(900)
    expect(result.current[0]).toBe('second')
    later(100)
    expect(result.current[0]).toBe('idle')
  })

  it('sets the resting value at once without a timer', () => {
    const { result } = renderHook(() => useTemporaryValue('idle', 1000))
    act(() => result.current[1]('busy'))
    act(() => result.current[1]('idle'))
    expect(result.current[0]).toBe('idle')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('reverts on the next tick with a zero duration', () => {
    const { result } = renderHook(() => useTemporaryValue('idle', 0))
    act(() => result.current[1]('busy'))
    expect(result.current[0]).toBe('busy')
    later(0)
    expect(result.current[0]).toBe('idle')
  })

  it('works with objects, comparing by reference', () => {
    const resting = { state: 'idle' }
    const { result } = renderHook(() => useTemporaryValue(resting, 500))
    act(() => result.current[1]({ state: 'idle' }))
    expect(vi.getTimerCount()).toBe(1)
    later(500)
    expect(result.current[0]).toBe(resting)
  })

  it('stops its timer when unmounted', () => {
    const { result, unmount } = renderHook(() => useTemporaryValue('idle', 1000))
    act(() => result.current[1]('busy'))
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
