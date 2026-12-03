import { describe, expect, it } from 'vitest'

import {
  compareShape,
  findDuplicateKeys,
  isSortedDeep,
  type LocaleTree,
  sortKeysDeep,
  syncShape,
  UNTRANSLATED_MARK
} from '../localeTree'

describe('sortKeysDeep', () => {
  it('orders keys at every level by code unit and leaves the input alone', () => {
    const input = { zeta: { b: '2', a: '1' }, Alpha: 'x', alpha: { y: '', x: '' } }
    const sorted = sortKeysDeep(input)
    expect(JSON.stringify(sorted)).toBe('{"Alpha":"x","alpha":{"x":"","y":""},"zeta":{"a":"1","b":"2"}}')
    expect(Object.keys(input)).toEqual(['zeta', 'Alpha', 'alpha'])
  })

  it('keeps arrays, null and undefined values as they are', () => {
    const sorted = sortKeysDeep({ b: [{ d: 1, c: 2 }], a: null, c: undefined })
    expect(sorted).toEqual({ a: null, b: [{ d: 1, c: 2 }], c: undefined })
    expect(Object.keys((sorted.b as Array<Record<string, number>>)[0])).toEqual(['d', 'c'])
  })

  it('keeps dotted keys whole and sorts them like any other key', () => {
    const sorted = sortKeysDeep({ agents: { 'edit.model': 'b', 'delete.popup': 'a' } })
    expect(Object.keys(sorted.agents)).toEqual(['delete.popup', 'edit.model'])
  })

  it('isSortedDeep tells sorted trees from unsorted ones', () => {
    expect(isSortedDeep({ a: { b: '', c: '' }, d: '' })).toBe(true)
    expect(isSortedDeep({ a: { c: '', b: '' } })).toBe(false)
  })
})

describe('findDuplicateKeys', () => {
  it('reports keys repeated inside one object, with their path', () => {
    const text = '{ "a": { "x": "1", "y": "2", "x": "3" }, "b": "", "b": "" }'
    expect(findDuplicateKeys(text)).toEqual(['a.x', 'b'])
  })

  it('does not confuse equal keys in different objects', () => {
    expect(findDuplicateKeys('{ "a": { "title": "" }, "b": { "title": "" }, "title": "" }')).toEqual([])
  })
})

describe('compareShape', () => {
  const template: LocaleTree = { common: { ok: 'OK', cancel: 'Cancel' }, title: 'EasyIdea' }

  it('accepts a target with the same keys and nesting', () => {
    expect(compareShape({ common: { cancel: '取消', ok: '确定' }, title: '易研' }, template)).toEqual([])
  })

  it('lists missing, extra and mismatched keys', () => {
    const target: LocaleTree = { common: 'flat', title: { nested: '' }, extra: '' }
    expect(compareShape(target, template)).toEqual([
      'common: should be an object',
      'title: should be a string',
      'extra: not in the base locale'
    ])
    expect(compareShape({ common: { ok: '' }, title: '' }, template)).toEqual(['common.cancel: missing'])
  })

  it('rejects dotted keys in the template', () => {
    expect(compareShape({ 'a.b': '' }, { 'a.b': '' })).toEqual(['a.b: key contains a dot; nest it instead'])
  })
})

describe('syncShape', () => {
  it('adds, replaces and removes keys until the target matches the template', () => {
    const template: LocaleTree = { menu: { open: 'Open', close: 'Close' }, title: 'EasyIdea', help: { about: 'About' } }
    const target: LocaleTree = { menu: { open: '打开', stale: '旧' }, title: { wrong: '' }, unused: 'x' }

    const changes = syncShape(target, template)

    expect(target).toEqual({
      menu: { open: '打开', close: `${UNTRANSLATED_MARK}Close` },
      title: `${UNTRANSLATED_MARK}EasyIdea`,
      help: { about: `${UNTRANSLATED_MARK}About` }
    })
    expect(changes).toEqual([
      'added menu.close',
      'removed menu.stale',
      'replaced title',
      'added help',
      'added help.about',
      'removed unused'
    ])
    expect(compareShape(target, template)).toEqual([])
  })

  it('changes nothing when the shapes already match', () => {
    const target: LocaleTree = { a: { b: 'x' } }
    expect(syncShape(target, { a: { b: 'y' } })).toEqual([])
    expect(target).toEqual({ a: { b: 'x' } })
  })
})
