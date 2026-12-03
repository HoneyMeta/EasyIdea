import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  describeSubagentActivity,
  formatBadgeCount,
  resetSubagentLimitForTest,
  updateSubagentLimit,
  useSubagentLimit
} from '../useSubagentLimit'

describe('sub-agent activity', () => {
  it('shows the running count while anything runs', () => {
    expect(describeSubagentActivity({ running: 3, total: 10 }, 4)).toEqual({
      atLimit: false,
      badge: 3,
      running: 3,
      state: 'running',
      total: 10
    })
  })

  it('falls back to a quiet total when idle, and to nothing when empty', () => {
    expect(describeSubagentActivity({ running: 0, total: 5 }, 4)).toMatchObject({ badge: 5, state: 'idle' })
    expect(describeSubagentActivity({ running: 0, total: 0 }, 4)).toMatchObject({ badge: 0, state: 'empty' })
    expect(describeSubagentActivity(undefined, 4)).toMatchObject({ badge: 0, running: 0, state: 'empty', total: 0 })
  })

  it('reports reaching the limit, with the limit clamped to 1-16', () => {
    expect(describeSubagentActivity({ running: 4, total: 6 }, 4).atLimit).toBe(true)
    expect(describeSubagentActivity({ running: 5, total: 6 }, 4).atLimit).toBe(true)
    expect(describeSubagentActivity({ running: 3, total: 6 }, 4).atLimit).toBe(false)
    expect(describeSubagentActivity({ running: 1, total: 1 }, 0).atLimit).toBe(true)
    expect(describeSubagentActivity({ running: 16, total: 16 }, 99).atLimit).toBe(true)
    // a stale total never shows fewer than are running
    expect(describeSubagentActivity({ running: 2, total: 1 }, 4).total).toBe(2)
  })

  it('caps the badge text', () => {
    expect(formatBadgeCount(7)).toBe('7')
    expect(formatBadgeCount(120)).toBe('99+')
  })
})

describe('useSubagentLimit', () => {
  const originalApi = (window as any).api
  const getSubagentLimit = vi.fn(async () => 6)
  const setSubagentLimit = vi.fn(async (value: number) => Math.min(16, Math.max(1, value)))

  beforeEach(() => {
    resetSubagentLimitForTest()
    getSubagentLimit.mockClear()
    setSubagentLimit.mockClear()
    ;(window as any).api = { ...originalApi, openCodeAgents: { getSubagentLimit, setSubagentLimit } }
  })

  afterEach(() => {
    vi.useRealTimers()
    resetSubagentLimitForTest()
    ;(window as any).api = originalApi
  })

  it('loads the saved limit once and keeps every control in sync', async () => {
    const settingsPage = renderHook(() => useSubagentLimit())
    const mapHeader = renderHook(() => useSubagentLimit())
    // default until the saved value arrives
    expect(settingsPage.result.current.limit).toBe(4)

    await waitFor(() => expect(settingsPage.result.current.limit).toBe(6))
    expect(mapHeader.result.current.limit).toBe(6)
    expect(getSubagentLimit).toHaveBeenCalledTimes(1)

    act(() => mapHeader.result.current.setLimit(8))
    expect(settingsPage.result.current.limit).toBe(8)
    await waitFor(() => expect(setSubagentLimit).toHaveBeenCalledWith(8))
  })

  it('clamps, ignores empty input and saves only the last value', async () => {
    resetSubagentLimitForTest(4)
    vi.useFakeTimers()
    const { result } = renderHook(() => useSubagentLimit())

    act(() => {
      updateSubagentLimit(null)
      updateSubagentLimit('')
    })
    expect(result.current.limit).toBe(4)

    act(() => {
      updateSubagentLimit(1)
      updateSubagentLimit(12)
      updateSubagentLimit(40)
    })
    expect(result.current.limit).toBe(16)
    expect(setSubagentLimit).not.toHaveBeenCalled()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(350)
    })
    expect(setSubagentLimit).toHaveBeenCalledTimes(1)
    expect(setSubagentLimit).toHaveBeenCalledWith(16)
  })

  it('takes the value the main process actually saved', async () => {
    resetSubagentLimitForTest(4)
    setSubagentLimit.mockImplementationOnce(async () => 3)
    vi.useFakeTimers()
    const { result } = renderHook(() => useSubagentLimit())

    act(() => updateSubagentLimit(5))
    expect(result.current.limit).toBe(5)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350)
    })
    expect(result.current.limit).toBe(3)
  })
})
