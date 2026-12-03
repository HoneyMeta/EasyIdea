import { describe, expect, it } from 'vitest'

import { getDifference, getUnion } from '../collection'

type User = { id: number; name: string }
const ann: User = { id: 1, name: 'Ann' }
const bob: User = { id: 2, name: 'Bob' }
const cid: User = { id: 3, name: 'Cid' }
const annAgain: User = { id: 1, name: 'Ann (copy)' }

describe('getDifference', () => {
  it('compares primitives by identity', () => {
    expect(getDifference([1, 2, 3, 4], [2, 4])).toEqual([1, 3])
    expect(getDifference(['a', 'b'], [])).toEqual(['a', 'b'])
    expect(getDifference([], [1])).toEqual([])
    expect(getDifference([null, undefined, 0, ''], [undefined, ''])).toEqual([null, 0])
    expect(getDifference([1, 1, 2], [2])).toEqual([1, 1])
  })

  it('compares objects by key or by an equality function', () => {
    expect(getDifference([ann, bob, cid], [annAgain], (u) => u.id)).toEqual([bob, cid])
    expect(getDifference([ann, bob], [{ id: 9, name: 'Bob' }], (a, b) => a.name === b.name)).toEqual([ann])
  })
})

describe('getUnion', () => {
  it('merges primitives without duplicates, keeping first-seen order', () => {
    expect(getUnion([1, 2, 2], [2, 3, 1])).toEqual([1, 2, 3])
    expect(getUnion([], ['x'])).toEqual(['x'])
  })

  it('dedupes by key across both arrays, first item per key winning', () => {
    expect(getUnion([ann, bob, { ...bob }], [annAgain, cid], (u) => u.id)).toEqual([ann, bob, cid])
  })

  it('keeps the first array whole and adds unmatched items with an equality function', () => {
    const left = [ann, { ...ann }]
    expect(getUnion(left, [annAgain, bob], (a, b) => a.id === b.id)).toEqual([ann, { ...ann }, bob])
    const products1 = [
      { id: 1, category: 'electronics' },
      { id: 2, category: 'books' }
    ]
    const products2 = [
      { id: 3, category: 'electronics' },
      { id: 4, category: 'clothing' }
    ]
    expect(getUnion(products1, products2, (a, b) => a.category === b.category).map((p) => p.id)).toEqual([1, 2, 4])
  })
})
