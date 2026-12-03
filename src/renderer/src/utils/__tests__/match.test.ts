import type { Model, Provider, SystemProvider } from '@renderer/types'
import { describe, expect, it } from 'vitest'

import * as match from '../match'

const custom = {
  id: '12345',
  type: 'openai',
  name: 'OpenAI',
  apiKey: '',
  apiHost: '',
  models: [],
  isSystem: false
} as const satisfies Provider
const dashscope: SystemProvider = { ...custom, id: 'dashscope', name: 'doesnt matter', isSystem: true }
const gpt: Model = { id: 'gpt-4.1', provider: 'openai', name: 'GPT-4.1', group: 'gpt' }

describe('keyword matching', () => {
  it.each([
    ['hello world', '', true],
    ['hello world', '   ', true],
    ['', 'hello', false],
    ['Hello World', 'hello', true],
    ['Hello World', 'world hello', true],
    ['Hello World', 'HELLO', true],
    ['Hello World', 'hello   world', true],
    ['Hello\nWorld', 'hello world', true],
    ['Hello World', 'hello foo', false],
    ['Hello World', 'foo', false],
    ['Hello World', '   hello   ', true]
  ])('%j contains %j: %s', (target, keywords, expected) => {
    expect(match.includeKeywords(target, keywords)).toBe(expected)
  })

  it('accepts keyword arrays and rejects a missing target', () => {
    expect(match.includeKeywords('Hello World', ['Hello', 'World'])).toBe(true)
    expect(match.includeKeywords('Hello World', ['hello', 'foo'])).toBe(false)
    expect(match.includeKeywords('Hello World', ['hello', ''])).toBe(true)
    expect(match.includeKeywords(undefined as unknown as string, 'hello')).toBe(false)
  })

  it('has a string variant with swapped arguments', () => {
    expect(match.matchKeywordsInString('foo', 'foo bar')).toBe(true)
    expect(match.matchKeywordsInString('baz', 'foo bar')).toBe(false)
  })
})

describe('provider and model search', () => {
  it('finds custom providers by name and built-in ones by label and id', () => {
    expect(match.matchKeywordsInProvider('OpenAI', custom)).toBe(true)
    expect(match.matchKeywordsInProvider('12345', custom)).toBe(false)
    expect(match.matchKeywordsInProvider('dashscope', dashscope)).toBe(true)
    expect(match.matchKeywordsInProvider('Alibaba', dashscope)).toBe(true)
    expect(match.matchKeywordsInProvider('doesnt matter', dashscope)).toBe(false)
  })

  it('finds models by name and id, plus provider text when given', () => {
    expect(match.matchKeywordsInModel('gpt-4.1', gpt)).toBe(true)
    expect(match.matchKeywordsInModel('openai', gpt)).toBe(false)
    expect(match.matchKeywordsInModel('gpt-4.1 openai', gpt, custom)).toBe(true)
    expect(match.matchKeywordsInModel('foo', gpt, custom)).toBe(false)
    expect(match.matchKeywordsInModel('gpt-4.1 dashscope', gpt, dashscope)).toBe(true)
    expect(match.matchKeywordsInModel('Alibaba', gpt, dashscope)).toBe(true)
    expect(match.matchKeywordsInModel('doesnt matter', gpt, dashscope)).toBe(false)
  })

  it('still finds a renamed model by its id', () => {
    const opus: Model = {
      id: 'claude-3-opus-20240229',
      provider: 'anthropic',
      name: 'Opus (Custom Name)',
      group: 'claude'
    }
    for (const query of ['claude', 'opus', '20240229', 'Custom', 'Opus Name', 'claude custom']) {
      expect(match.matchKeywordsInModel(query, opus)).toBe(true)
    }
    expect(match.matchKeywordsInModel('sonnet', opus)).toBe(false)
  })

  it('filters a model list', () => {
    const models = [gpt, { ...gpt, id: 'o3', name: 'o3' }]
    expect(match.filterModelsByKeywords('GPT', models).map((m) => m.id)).toEqual(['gpt-4.1'])
    expect(match.filterModelsByKeywords('', models)).toHaveLength(2)
  })
})
