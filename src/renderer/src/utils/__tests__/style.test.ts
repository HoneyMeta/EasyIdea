import { describe, expect, it } from 'vitest'

import { classNames, cn, generateColorFromChar, getForegroundColor } from '../style'

describe('class name joining', () => {
  it.each([
    [['foo', 'bar'], 'foo bar'],
    [['foo bar', 'baz'], 'foo bar baz'],
    [[1, 2], '1 2'],
    [['foo', 123], 'foo 123'],
    [['foo', '', null, undefined, false, true, 0, 'bar'], 'foo bar'],
    [[{ foo: true, bar: false }], 'foo'],
    [[{ 'foo-bar': true, x: 1, y: 0 }], 'foo-bar x'],
    [[{ foo: {}, bar: [] }], 'foo bar'],
    [[{ foo: '', bar: null }], ''],
    [[['foo', null], ['bar']], 'foo bar'],
    [[['foo', ['bar', ['baz', 'qux']]]], 'foo bar baz qux'],
    [['a', ['b', { c: true, d: false }], 'e'], 'a b c e'],
    [[], ''],
    [[{}, [], { '': true }, ['']], '']
  ] as const)('%j -> %j', (args, expected) => {
    expect(classNames(...(args as unknown as Parameters<typeof classNames>))).toBe(expected)
  })

  it('lets later Tailwind utilities win in cn', () => {
    expect(cn('p-2', 'p-4', { hidden: false })).toBe('p-4')
  })
})

describe('colours', () => {
  it('derives a stable hex colour per character', () => {
    const a = generateColorFromChar('A')
    expect(a).toMatch(/^#[0-9a-f]{6}$/)
    expect(generateColorFromChar('A')).toBe(a)
    expect(generateColorFromChar('B')).not.toBe(a)
  })

  it('picks black or white text by luminance and rejects invalid colours', () => {
    expect(getForegroundColor('#FFFFFF')).toBe('#000000')
    expect(getForegroundColor('#ffeb3b')).toBe('#000000')
    expect(getForegroundColor('#000000')).toBe('#FFFFFF')
    expect(getForegroundColor('#1a237e')).toBe('#FFFFFF')
    expect(() => getForegroundColor('red' as `#${string}`)).toThrow('Invalid hex color string: red')
  })
})
