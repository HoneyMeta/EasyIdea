import { indexMindMap } from '@renderer/services/mindMap/tree'
import type { MindMapNodeRecord } from '@renderer/types/mindMap'
import { describe, expect, it } from 'vitest'

import { AREA_PADDING, estimateNodeSize, layoutMindMap } from '../layout'

const row = (id: string, parentId: string, extra: Partial<MindMapNodeRecord> = {}): MindMapNodeRecord => ({
  id,
  mapId: 'm',
  parentId,
  order: 0,
  title: id,
  kind: 'topic',
  createdAt: 1,
  updatedAt: 1,
  ...extra
})

const index = indexMindMap([
  row('a', ''),
  row('a1', 'a'),
  row('a2', 'a', { order: 1, collapsed: true }),
  row('q1', 'a2', { kind: 'question' }),
  row('q2', 'a2', { kind: 'question', order: 1 }),
  row('b', '', { order: 1 })
])

describe('mind map layout', () => {
  it('lays each tree out left to right and stacks the trees', () => {
    const layout = layoutMindMap(index)
    const at = (id: string) => layout.nodes.find((node) => node.id === id)!
    expect(at('a').x).toBe(AREA_PADDING)
    expect(at('a1').x).toBeGreaterThan(at('a').x + at('a').width)
    expect(at('a1').y).toBeLessThan(at('a2').y)
    // the parent sits in the middle of its children
    const middle = (at('a1').y + at('a1').height / 2 + at('a2').y + at('a2').height / 2) / 2
    expect(at('a').y + at('a').height / 2).toBeCloseTo(middle)
    expect(at('b').tree).toBe(1)
    expect(layout.areas).toHaveLength(2)
    expect(layout.areas[1].y).toBeGreaterThan(layout.areas[0].y + layout.areas[0].height)
  })

  it('hides the children of a folded node and counts them, unless the node is forced open', () => {
    const folded = layoutMindMap(index)
    expect(folded.nodes.map((node) => node.id)).not.toContain('q1')
    expect(folded.nodes.find((node) => node.id === 'a2')?.hidden).toBe(2)
    const open = layoutMindMap(index, new Set(['a2']))
    expect(open.nodes.map((node) => node.id)).toEqual(expect.arrayContaining(['q1', 'q2']))
    expect(open.edges.map((edge) => edge.id)).toContain('a2->q1')
  })

  it('makes question leaves smaller than topics and roots', () => {
    const root = estimateNodeSize({ title: 'Root', kind: 'topic' }, 0)
    const topic = estimateNodeSize({ title: 'Root', kind: 'topic' }, 1)
    const question = estimateNodeSize({ title: 'Root', kind: 'question' }, 2)
    expect(root.height).toBeGreaterThan(topic.height)
    expect(topic.height).toBeGreaterThan(question.height)
    expect(estimateNodeSize({ title: '很长很长的中文标题很长很长的中文标题', kind: 'topic' }, 1).width).toBeGreaterThan(
      topic.width
    )
  })

  it('leaves room for the lock mark of a locked topic only where locks are shown', () => {
    const plain = estimateNodeSize({ title: '引言写法', kind: 'topic' }, 1)
    const locked = { title: '引言写法', kind: 'topic' as const, locked: true }
    expect(estimateNodeSize(locked, 1).width).toBe(plain.width)
    expect(estimateNodeSize(locked, 1, true).width).toBeGreaterThan(plain.width)
    const lockedIndex = indexMindMap([row('r', ''), row('t', 'r', { locked: true })])
    const width = (showLocks: boolean) =>
      layoutMindMap(lockedIndex, new Set(), showLocks).nodes.find((node) => node.id === 't')!.width
    expect(width(true)).toBeGreaterThan(width(false))
  })
})
