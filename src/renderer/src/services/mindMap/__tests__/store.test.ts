import type { MindMapSnapshotRecord } from '@renderer/types/mindMap'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@renderer/databases', () => ({ db: {} }))

const { settingsFrom, snapshotsToDrop, SNAPSHOTS_KEPT, withMindMapLock } = await import('../store')

const snapshot = (id: string, kind: MindMapSnapshotRecord['kind'], createdAt: number): MindMapSnapshotRecord => ({
  id,
  mapId: 'daily',
  createdAt,
  kind,
  label: '',
  touched: [],
  before: [],
  createdIds: [],
  questionsBefore: []
})

describe('mind map store', () => {
  it('starts with recording and auto-filing on and restructuring off, and ignores bad stored values', () => {
    expect(settingsFrom(undefined)).toEqual({ recordQuestions: true, autoPlace: true, autoRestructure: false })
    expect(settingsFrom({ autoPlace: false, autoRestructure: 'yes', other: 1 })).toEqual({
      recordQuestions: true,
      autoPlace: false,
      autoRestructure: false
    })
  })

  it('keeps the newest snapshots of AI changes and of edits separately', () => {
    const snapshots = [
      ...Array.from({ length: 12 }, (_, at) => snapshot(`ai${at}`, at % 2 ? 'place' : 'restructure', at)),
      ...Array.from({ length: 11 }, (_, at) => snapshot(`edit${at}`, 'edit', 100 + at))
    ]
    expect(SNAPSHOTS_KEPT).toBe(10)
    expect(snapshotsToDrop(snapshots).sort()).toEqual(['ai0', 'ai1', 'edit0'])
  })

  it('runs locked work one after another, also after a failure', async () => {
    const order: string[] = []
    const slow = withMindMapLock(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
      order.push('slow')
      throw new Error('failed')
    })
    const fast = withMindMapLock(async () => {
      order.push('fast')
      return 'done'
    })
    await expect(slow).rejects.toThrow('failed')
    await expect(fast).resolves.toBe('done')
    expect(order).toEqual(['slow', 'fast'])
  })
})
