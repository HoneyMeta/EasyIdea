import { describe, expect, it } from 'vitest'

import { snapshotOf, undoChange, undoConflict, WorkingTree } from '../ops'
import { idMaker, leaf, MAP, node } from './fixtures'

const rows = () => [
  node('a', '', 'Writing', { order: 0 }),
  node('b', 'a', 'Introductions', { order: 0 }),
  leaf('q1', 'b', 'How to open', { order: 0 }),
  node('c', '', 'Statistics', { order: 1, locked: true })
]

const tree = (nodes = rows()) => new WorkingTree(nodes, MAP, 100, idMaker())

describe('WorkingTree', () => {
  it('adds topics after a sibling or at the end, and refuses bad parents', () => {
    const working = tree()
    const end = working.add({ parentId: 'a', title: 'Methods' })
    expect(end).toMatchObject({ id: 'n1', parentId: 'a', order: 1, kind: 'topic', createdAt: 100 })
    const between = working.add({ parentId: '', title: 'Middle', afterId: 'a' })
    expect(between).toMatchObject({ order: 0.5 })
    expect(working.add({ parentId: 'missing', title: 'x' })).toBe('unknown parent missing')
    expect(working.add({ parentId: 'q1', title: 'x' })).toBe('a question cannot have children')
    expect(working.add({ parentId: '', title: '   ' })).toBe('empty title')
  })

  it('keeps the AI off locked nodes but lets the user change them, locking what the user touches', () => {
    const working = tree()
    expect(working.rename('c', 'Stats')).toBe('node c is locked')
    expect(working.move('c', 'a')).toBe('node c is locked')
    expect(working.rename('c', 'Stats', { asUser: true })).toBe(true)
    expect(working.rename('b', 'Openings', { asUser: true })).toBe(true)
    expect(working.get('b')).toMatchObject({ title: 'Openings', locked: true, updatedAt: 100 })
    expect(working.rename('missing', 'x')).toBe('unknown node missing')
  })

  it('refuses cycles, question roots and question parents when moving', () => {
    const working = tree()
    expect(working.move('a', 'b')).toBe('a node cannot move into its own subtree')
    expect(working.move('a', 'a')).toBe('a node cannot move into its own subtree')
    expect(working.move('q1', '')).toBe('a question cannot be a root')
    expect(working.move('b', 'q1')).toBe('a question cannot have children')
    expect(working.move('b', 'nowhere')).toBe('unknown parent nowhere')
    expect(working.move('b', '')).toBe(true)
    expect(working.get('b')).toMatchObject({ parentId: '', order: 2 })
  })

  it('deletes whole subtrees, but the AI never one holding a locked node', () => {
    const working = tree([...rows(), node('d', 'c', 'Tests'), node('e', 'a', 'Mine', { locked: true })])
    expect(working.remove('a')).toBe('node a holds a locked node')
    expect(working.remove('c')).toBe('node c holds a locked node')
    expect(working.remove('b')).toBe(true)
    expect(working.has('q1')).toBe(false)
    expect(working.remove('a', { asUser: true })).toBe(true)
    expect(working.diff().remove.sort()).toEqual(['a', 'b', 'e', 'q1'])
  })

  it('folds without locking or touching the change time, and diffs only what changed', () => {
    const working = tree()
    expect(working.setCollapsed('a', true)).toBe(true)
    expect(working.get('a')).toMatchObject({ collapsed: true, updatedAt: 1 })
    expect(working.get('a')?.locked).toBeUndefined()
    working.rename('b', 'Openings')
    expect(working.diff().put.map((row) => row.id)).toEqual(['a', 'b'])
    expect(tree().diff()).toEqual({ put: [], remove: [] })
  })

  it('tolerates rows whose parent is missing or that form a loop', () => {
    const working = tree([node('x', 'gone', 'Orphan'), node('y', 'z', 'Y'), node('z', 'y', 'Z')])
    // every row stays reachable: a missing parent or a loop makes a row a root
    expect(working.index.children.get('')?.map((row) => row.id)).toEqual(['x', 'y', 'z'])
    expect(working.isWithin('y', 'z')).toBe(true)
    expect(working.move('x', 'y')).toBe(true)
  })
})

describe('undo snapshots', () => {
  const before = rows()
  const change = () => {
    const working = tree(before)
    working.rename('b', 'Openings')
    working.add({ parentId: 'b', title: 'New leaf', kind: 'question' })
    working.remove('q1')
    return working.diff()
  }
  const snapshot = () =>
    snapshotOf({ id: 's1', mapId: MAP, kind: 'place', label: 'q', now: 100, beforeRows: before, change: change() })
  const afterChange = () => {
    const current = new Map(before.map((row) => [row.id, row]))
    const applied = change()
    for (const id of applied.remove) current.delete(id)
    for (const row of applied.put) current.set(row.id, row)
    return current
  }

  it('records the rows before, the rows written and the rows created', () => {
    const taken = snapshot()
    expect(taken.before.map((row) => row.id).sort()).toEqual(['b', 'q1'])
    expect(taken.createdIds).toEqual(['n1'])
    expect(taken.touched.map((entry) => entry.id).sort()).toEqual(['b', 'n1'])
  })

  it('undoes a change nothing has touched since', () => {
    const current = afterChange()
    expect(undoConflict(snapshot(), current)).toBeNull()
    const undo = undoChange(snapshot(), current)
    expect(undo.remove).toEqual(['n1'])
    expect(undo.put.find((row) => row.id === 'b')?.title).toBe('Introductions')
    expect(undo.put.some((row) => row.id === 'q1')).toBe(true)
  })

  it('refuses when a row it wrote changed later, a deleted row is back or something was added below a new row', () => {
    const changed = afterChange()
    changed.set('b', { ...changed.get('b')!, title: 'Renamed by hand', updatedAt: 200 })
    expect(undoConflict(snapshot(), changed)).toBe('node b was changed later')

    const gone = afterChange()
    gone.delete('n1')
    expect(undoConflict(snapshot(), gone)).toBe('node n1 was deleted later')

    const back = afterChange()
    back.set('q1', before[2])
    expect(undoConflict(snapshot(), back)).toBe('node q1 exists again')

    const below = afterChange()
    below.set('later', node('later', 'n1', 'Added later'))
    expect(undoConflict(snapshot(), below)).toBe('node later was added later')
  })

  it('refuses to bring back a row whose parent is gone', () => {
    const working = tree(before)
    working.remove('q1')
    const taken = snapshotOf({
      id: 's2',
      mapId: MAP,
      kind: 'edit',
      label: '',
      now: 100,
      beforeRows: before,
      change: working.diff()
    })
    const current = new Map(before.filter((row) => row.id !== 'q1' && row.id !== 'b').map((row) => [row.id, row]))
    expect(undoConflict(taken, current)).toBe('the parent of q1 is gone')
  })
})
