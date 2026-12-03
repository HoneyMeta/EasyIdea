import { RouteActivityProvider } from '@renderer/context/RouteActivityContext'
import type { SkillMarketplaceEntry } from '@renderer/types'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { useMarketplaceSearch } from '../useMarketplaceSearch'

const entry = (name: string) => ({ name }) as SkillMarketplaceEntry
const paymentRequired = () => Promise.reject(new Error('HTTP 402'))

/** The skills page as the project layout keeps it: on screen, or mounted in the background. */
function renderSearch(fetchEntries: (query: string) => Promise<SkillMarketplaceEntry[]>, active: boolean) {
  const notifyFailure = vi.fn()
  const state = { active }
  const wrapper = ({ children }: { children: ReactNode }) => (
    <RouteActivityProvider value={state.active}>{children}</RouteActivityProvider>
  )
  const view = renderHook(() => useMarketplaceSearch(fetchEntries, notifyFailure), { wrapper })
  const setActive = (value: boolean) => {
    state.active = value
    view.rerender()
  }
  return { ...view, notifyFailure, setActive }
}

describe('useMarketplaceSearch', () => {
  it('shows the results of a search', async () => {
    const { result } = renderSearch(async () => [entry('pdf')], true)
    await act(() => result.current.search('pdf'))
    expect(result.current.entries).toEqual([entry('pdf')])
    expect(result.current.failed).toBe(false)
    expect(result.current.loading).toBe(false)
  })

  it('reports a failed search while the skills page is on screen and keeps it as failed', async () => {
    const { result, notifyFailure } = renderSearch(paymentRequired, true)
    await act(() => result.current.search(''))
    expect(notifyFailure).toHaveBeenCalledTimes(1)
    expect(result.current.failed).toBe(true)
  })

  it('does not put its error over another page when the search fails in the background', async () => {
    const { result, notifyFailure, setActive } = renderSearch(paymentRequired, true)
    setActive(false)
    await act(() => result.current.search(''))
    expect(notifyFailure).not.toHaveBeenCalled()
    // the skills page still says so when the user comes back
    setActive(true)
    expect(result.current.failed).toBe(true)
  })

  it('lets only the latest search change the results', async () => {
    let finishSlow: (entries: SkillMarketplaceEntry[]) => void = () => undefined
    const fetchEntries = vi.fn((query: string) =>
      query === 'slow'
        ? new Promise<SkillMarketplaceEntry[]>((resolve) => (finishSlow = resolve))
        : Promise.resolve([entry('fast')])
    )
    const { result } = renderSearch(fetchEntries, true)
    let slow: Promise<unknown> = Promise.resolve()
    act(() => {
      slow = result.current.search('slow')
    })
    await act(() => result.current.search('fast'))
    await act(async () => {
      finishSlow([entry('stale')])
      await slow
    })
    expect(result.current.entries).toEqual([entry('fast')])
  })
})
