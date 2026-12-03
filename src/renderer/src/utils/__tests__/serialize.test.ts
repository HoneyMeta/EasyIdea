import { isSerializable } from '@renderer/types/serialize'
import { describe, expect, it } from 'vitest'

import { safeSerialize } from '../serialize'

describe('isSerializable', () => {
  it('accepts JSON data', () => {
    for (const value of [null, 'a', 1, false, [], {}, { a: [1, { b: null }] }, Object.create(null)]) {
      expect(isSerializable(value)).toBe(true)
    }
  })

  it('rejects undefined, functions, symbols, bigints and class instances, also when nested', () => {
    class Point {}
    for (const value of [
      undefined,
      () => 1,
      Symbol('s'),
      1n,
      new Date(),
      new Map(),
      new Set(),
      /x/,
      new Error('e'),
      new Point()
    ]) {
      expect(isSerializable(value)).toBe(false)
    }
    expect(isSerializable({ a: { b: undefined } })).toBe(false)
    expect(isSerializable([1, new Date()])).toBe(false)
  })

  it('does not loop on cycles', () => {
    const loop: Record<string, unknown> = {}
    loop.self = loop
    expect(isSerializable(loop)).toBe(true)
  })
})

describe('safeSerialize', () => {
  it('pretty-prints JSON data by default and compacts on request', () => {
    expect(safeSerialize({ a: 1 })).toBe('{\n  "a": 1\n}')
    expect(safeSerialize({ a: 1 }, { pretty: false })).toBe('{"a":1}')
  })

  it('throws or omits non-JSON values when asked to', () => {
    expect(() => safeSerialize(new Map(), { onError: 'error' })).toThrow(TypeError)
    expect(safeSerialize(new Map(), { onError: 'omit' })).toBeNull()
  })

  it('makes a best-effort copy of anything else', () => {
    const loop: Record<string, unknown> = { name: 'x' }
    loop.self = loop
    const value = {
      when: new Date('2024-01-02T03:04:05.000Z'),
      re: /a+/g,
      fn: function named() {},
      anon: () => {},
      sym: Symbol('tag'),
      map: new Map([['k', 1]]),
      set: new Set([1, 2]),
      missing: undefined,
      loop
    }
    expect(JSON.parse(safeSerialize(value, { pretty: false })!)).toEqual({
      when: '2024-01-02T03:04:05.000Z',
      re: '{RegExp: "/a+/g"}',
      fn: '[Function: named]',
      anon: '[Function: anon]',
      sym: 'Symbol(tag)',
      map: { k: 1 },
      set: [1, 2],
      missing: '[undefined]',
      loop: { name: 'x', self: '[Circular]' }
    })
    expect(safeSerialize(undefined)).toBe('"[undefined]"')
  })
})
