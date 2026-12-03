import type { Provider, SystemProvider } from '@renderer/types'
import { describe, expect, it } from 'vitest'

import * as naming from '../naming'

const pairs = <O>(fn: (input: string) => O, rows: [string, O][]) =>
  rows.forEach(([input, out]) => expect(fn(input)).toBe(out))

describe('avatars and emoji', () => {
  it('takes the first character', () => {
    pairs(naming.getFirstCharacter, [
      ['Hello', 'H'],
      ['😊Hello', '😊'],
      ['', '']
    ])
  })

  it('recognises emoji-only strings', () => {
    pairs(naming.isEmoji, [
      ['😊', true],
      ['😊Hello', false],
      ['Hello', false],
      ['data:image/png;base64,...', false],
      ['https://example.com', false]
    ])
  })
})

describe('topic names and previews', () => {
  it('keeps topic names on one line', () => {
    pairs(naming.removeSpecialCharactersForTopicName, [
      ['Hello\nWorld', 'Hello World'],
      ['"Quoted" title', 'Quoted  title'],
      ['Hello World', 'Hello World'],
      ['', '']
    ])
  })

  it('shortens text at a word boundary', () => {
    expect(naming.getBriefInfo('Short text', 20)).toBe('Short text')
    expect(naming.getBriefInfo('This is a very long text that needs to be truncated', 10)).toBe('This is a...')
    expect(naming.getBriefInfo('Line1\n\n\nLine2', 20)).toBe('Line1\nLine2')
    expect(naming.getBriefInfo('This is a long text', 5)).toBe('This...')
    expect(naming.getBriefInfo('abcdefghij', 4)).toBe('abcd...')
  })
})

describe('model groups', () => {
  it('cuts at /, space or : and otherwise keeps two dash parts', () => {
    pairs(
      (id) => naming.getDefaultGroupName(id),
      [
        ['group/model', 'group'],
        ['group:model', 'group'],
        ['foo bar', 'foo'],
        ['group-subgroup-model', 'group-subgroup'],
        ['a_b_c', 'a-b'],
        ['o3', 'o3']
      ]
    )
  })

  it.each(['aihubmix', 'silicon', 'ocoolai', 'o3', 'dmxapi'])('cuts at the first separator for %s', (provider) => {
    pairs(
      (id) => naming.getDefaultGroupName(id, provider),
      [
        ['Qwen/Qwen3-32B', 'qwen'],
        ['gpt-4.1-mini', 'gpt'],
        ['gpt-4.1', 'gpt'],
        ['gpt_4.1', 'gpt'],
        ['DeepSeek Chat', 'deepseek'],
        ['foo:bar', 'foo'],
        ['o3', 'o3']
      ]
    )
  })

  it('uses the normal rules for other providers', () => {
    pairs(
      (id) => naming.getDefaultGroupName(id, 'foobar'),
      [
        ['Qwen/Qwen3-32B', 'qwen'],
        ['gpt-4.1-mini', 'gpt-4.1'],
        ['gpt-4.1', 'gpt-4.1'],
        ['DeepSeek Chat', 'deepseek'],
        ['foo:bar', 'foo']
      ]
    )
    expect(naming.getDefaultGroupName('o3', 'openai')).toBe('o3')
  })
})

describe('base model names', () => {
  it('takes the part after the last delimiter', () => {
    pairs(
      (id) => naming.getBaseModelName(id),
      [
        ['DeepSeek/DeepSeek-R1', 'DeepSeek-R1'],
        ['anthropic/claude-3.5-sonnet', 'claude-3.5-sonnet'],
        ['Pro/deepseek-ai/DeepSeek-R1', 'DeepSeek-R1'],
        ['deepseek-r1', 'deepseek-r1'],
        ['', ''],
        ['model/', ''],
        ['/path/to/model', 'model'],
        ['model///name', 'name']
      ]
    )
    expect(naming.getBaseModelName('a:b:c', ':')).toBe('c')
  })

  it('lower-cases and drops free/cloud variant suffixes', () => {
    pairs(
      (id) => naming.getLowerBaseModelName(id),
      [
        ['DeepSeek/DeepSeek-R1', 'deepseek-r1'],
        ['Org/Team/Group/Model', 'model'],
        ['GPT-4', 'gpt-4'],
        ['', ''],
        ['Model/', ''],
        ['Model//Name', 'name'],
        ['gpt-4:free', 'gpt-4'],
        ['agent/gpt-4(free)', 'gpt-4'],
        ['local/kimi-k2.5:cloud', 'kimi-k2.5']
      ]
    )
  })
})

describe('provider display names', () => {
  const provider = { id: 'whatever', type: 'openai', name: '好名字', apiHost: 'h', apiKey: 'k', models: [] } as Provider

  it('translates built-in providers and keeps custom names', () => {
    // the test i18n environment is en-US
    const builtIn: SystemProvider = {
      id: 'dashscope',
      type: 'openai',
      name: 'whatever',
      apiHost: 'h',
      apiKey: 'k',
      models: [],
      isSystem: true
    }
    expect(naming.getFancyProviderName(builtIn)).toBe('Alibaba Cloud')
    expect(naming.getFancyProviderName(provider)).toBe('好名字')
  })
})
