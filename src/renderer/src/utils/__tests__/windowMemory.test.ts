import { describe, expect, it } from 'vitest'

import { WindowMemory } from '../windowMemory'

describe('WindowMemory', () => {
  it('keeps values per key until they are removed', () => {
    const memory = new WindowMemory()
    expect(memory.get('scroll:a')).toBeUndefined()
    memory.set('scroll:a', 120)
    memory.set('provider:p:last_used_key', 'k2')
    expect(memory.get('scroll:a')).toBe(120)
    expect(memory.get('provider:p:last_used_key')).toBe('k2')
    memory.remove('scroll:a')
    expect(memory.get('scroll:a')).toBeUndefined()
    memory.remove('never-set')
  })

  it('ignores null and undefined, keeping the previous value', () => {
    const memory = new WindowMemory()
    memory.set('k', 0)
    memory.set('k', null)
    memory.set('k', undefined)
    expect(memory.get('k')).toBe(0)
  })

  it('keeps objects as they are (no serialisation)', () => {
    const memory = new WindowMemory()
    const value = { a: [1, 2] }
    memory.set('o', value)
    expect(memory.get('o')).toBe(value)
  })
})
