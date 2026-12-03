import { describe, expect, it, vi } from 'vitest'

import { AsyncInitializer } from '../asyncInitializer'
import { getExtensionByLanguage, getLanguageByFilePath } from '../code-language'
import { parseKeyValueString } from '../env'
import { parseJSON } from '../json'

describe('AsyncInitializer', () => {
  it('runs the factory once, lazily, and shares the result', async () => {
    const factory = vi.fn(async () => 'value')
    const once = new AsyncInitializer(factory)
    expect(factory).not.toHaveBeenCalled()
    expect(await Promise.all([once.get(), once.get(), once.get()])).toEqual(['value', 'value', 'value'])
    expect(await once.get()).toBe('value')
    expect(factory).toHaveBeenCalledTimes(1)
  })

  it('keeps a failure, whether the factory rejects or throws', async () => {
    const rejecting = vi.fn(() => Promise.reject(new Error('Factory error')))
    const failed = new AsyncInitializer(rejecting)
    await expect(failed.get()).rejects.toThrow('Factory error')
    await expect(failed.get()).rejects.toThrow('Factory error')
    expect(rejecting).toHaveBeenCalledTimes(1)

    const throwing = new AsyncInitializer(() => {
      throw new Error('Initialization failed')
    })
    await expect(throwing.get()).rejects.toThrow('Initialization failed')
  })

  it('passes the first call arguments to the factory', async () => {
    const factory = vi.fn(async (a: number, b: number) => a + b)
    const sum = new AsyncInitializer(factory)
    expect(await sum.get(1, 2)).toBe(3)
    expect(await sum.get(5, 5)).toBe(3)
  })
})

describe('code languages', () => {
  it.each([
    ['src/app.ts', 'TypeScript'],
    ['main.PY', 'Python'],
    ['notes.unknownext', 'unknownext'],
    ['', 'text']
  ])('%j -> %s', (path, language) => {
    expect(getLanguageByFilePath(path)).toBe(language)
  })

  it.each([
    ['javascript', '.js'],
    ['Python', '.py'],
    ['js', '.js'],
    ['no-such-language', '.no-such-language']
  ])('extension of %s is %s', (language, extension) => {
    expect(getExtensionByLanguage(language)).toBe(extension)
  })
})

describe('dotenv parsing', () => {
  it.each([
    ['', {}],
    ['KEY=value', { KEY: 'value' }],
    ['KEY="quoted value"', { KEY: 'quoted value' }],
    ["KEY='single quoted'", { KEY: 'single quoted' }],
    ['URL=https://example.com?param=value', { URL: 'https://example.com?param=value' }],
    ['KEY=', { KEY: '' }],
    ['  KEY=value  \n  ANOTHER=another  ', { KEY: 'value', ANOTHER: 'another' }],
    ['KEY=value with spaces & symbols!', { KEY: 'value with spaces & symbols!' }],
    ['# comment\nA=1\n\nB=2', { A: '1', B: '2' }],
    ['KEY=first\nKEY=second\nKEY=third', { KEY: 'third' }],
    ['API-URL_123=https://api.example.com/v1/users', { 'API-URL_123': 'https://api.example.com/v1/users' }]
  ])('%j', (text, parsed) => {
    expect(parseKeyValueString(text)).toEqual(parsed)
  })
})

describe('JSON helpers', () => {
  it('parses or returns null', () => {
    expect(parseJSON('{"key": "value"}')).toEqual({ key: 'value' })
    expect(parseJSON('{oops')).toBeNull()
  })
})
