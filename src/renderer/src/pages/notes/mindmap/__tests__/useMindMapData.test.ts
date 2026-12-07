import { describe, expect, it, vi } from 'vitest'

vi.mock('@renderer/databases', () => ({ db: {} }))

const { countWaiting, FILING_GRACE_MS, sortMaps } = await import('../useMindMapData')

describe('mind map data', () => {
  it('counts every pending question when auto-filing is off, only stuck ones when it is on', () => {
    const now = 10 * FILING_GRACE_MS
    const pending = [
      { createdAt: now - 1000 },
      { createdAt: now - 1000, attempts: 1 },
      { createdAt: now - FILING_GRACE_MS - 1 }
    ]
    expect(countWaiting(pending, false, now)).toBe(3)
    expect(countWaiting(pending, true, now)).toBe(2)
  })

  it('lists the daily map first, then the user maps from the oldest', () => {
    const map = (id: string, kind: 'daily' | 'user', createdAt: number) => ({
      id,
      kind,
      title: id,
      createdAt,
      updatedAt: 0
    })
    expect(
      sortMaps([map('b', 'user', 2), map('daily', 'daily', 9), map('a', 'user', 1)]).map((entry) => entry.id)
    ).toEqual(['daily', 'a', 'b'])
  })
})
