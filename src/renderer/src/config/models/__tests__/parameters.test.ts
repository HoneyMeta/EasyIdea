/** Request parameters per model, model families and small helpers of config/models. */
import type { Model } from '@renderer/types'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@renderer/hooks/useStore', () => ({ getStoreProviders: () => [] }))
vi.mock('@renderer/store', () => ({ default: { getState: () => ({ llm: {} }) } }))

import * as models from '..'

const model = (id: string, extra: Partial<Model> = {}): Model => ({
  id,
  name: id,
  provider: 'openai',
  group: '',
  ...extra
})
const settings = (reasoning_effort: string) => ({ settings: { reasoning_effort } }) as any

describe('sampling parameters', () => {
  it.each([
    ['gpt-4o', true],
    ['claude-sonnet-4', true],
    ['gpt-oss-120b', true],
    ['o3', false],
    ['gpt-5', false],
    ['gpt-4o-search-preview', false],
    ['qwen-mt-plus', false],
    ['kimi-k2.5', false]
  ])('%s takes temperature and top_p: %s', (id, takes) => {
    expect(models.isSupportTemperatureModel(model(id))).toBe(takes)
    expect(models.isSupportTopPModel(model(id))).toBe(takes)
  })

  it('lets GPT-5.2 sample when its reasoning is off', () => {
    expect(models.isSupportTemperatureModel(model('gpt-5.2'), settings('none'))).toBe(true)
    expect(models.isSupportTopPModel(model('gpt-5.2'), settings('none'))).toBe(true)
    expect(models.isSupportTemperatureModel(model('gpt-5.2'), settings('high'))).toBe(false)
    expect(models.isSupportTemperatureModel(model('gpt-5.1'), settings('none'))).toBe(false)
    expect(models.isSupportTemperatureModel(undefined)).toBe(false)
  })

  it('knows the models with special sampling rules', () => {
    expect(models.isTemperatureTopPMutuallyExclusiveModel(model('claude-sonnet-4-5-20250929'))).toBe(true)
    expect(models.isTemperatureTopPMutuallyExclusiveModel(model('claude-sonnet-4'))).toBe(false)
    expect(models.isMaxTemperatureOneModel(model('glm-4.6'))).toBe(true)
    expect(models.isMaxTemperatureOneModel(model('kimi-k2'))).toBe(true)
    expect(models.isMaxTemperatureOneModel(model('claude-3-5-haiku'))).toBe(true)
    expect(models.isMaxTemperatureOneModel(model('x', { provider: 'zhipu' }))).toBe(true)
    expect(models.isMaxTemperatureOneModel(model('gpt-4o'))).toBe(false)
  })
})

describe('OpenAI options', () => {
  it.each([
    ['gpt-5', [undefined, null, 'low', 'medium', 'high']],
    ['gpt-5-pro', [undefined, null, 'high']],
    ['gpt-5.1', [undefined, null, 'low', 'medium', 'high']],
    ['gpt-5.2', [undefined]],
    ['gpt-5-chat', [undefined]],
    ['gpt-4o', [undefined]]
  ])('%s verbosity: %j', (id, levels) => {
    expect(models.getModelSupportedVerbosity(model(id))).toEqual(levels)
  })

  it('knows the GPT-5 generations and their reasoning switches', () => {
    expect(models.isGPT5SeriesModel(model('gpt-5-mini'))).toBe(true)
    expect(models.isGPT5SeriesModel(model('gpt-5.1'))).toBe(false)
    expect(models.isGPT51SeriesModel(model('openai/gpt-5.1-codex'))).toBe(true)
    expect(models.isSupportNoneReasoningEffortModel(model('gpt-5.2-mini'))).toBe(true)
    expect(models.isSupportNoneReasoningEffortModel(model('gpt-5.1-chat'))).toBe(false)
    expect(models.isSupportNoneReasoningEffortModel(model('gpt-5.2-pro'))).toBe(false)
  })

  it('knows flex service tier and chat-completions-only models', () => {
    expect(models.isSupportFlexServiceTierModel(model('o3'))).toBe(true)
    expect(models.isSupportFlexServiceTierModel(model('o3-mini'))).toBe(false)
    expect(models.isSupportFlexServiceTierModel(model('gpt-5-nano'))).toBe(true)
    expect(models.isOpenAIChatCompletionOnlyModel(model('o1-preview'))).toBe(true)
    expect(models.isOpenAIModel(model('o4-mini'))).toBe(true)
    expect(models.isOpenAIModel(model('claude-sonnet-4'))).toBe(false)
  })
})

describe('helpers', () => {
  it('streams increments unless a model says otherwise', () => {
    expect(models.supportsIncrementalTextDelta(undefined)).toBe(true)
    expect(models.supportsIncrementalTextDelta(model('qwen-mt-turbo'))).toBe(false)
    expect(models.supportsIncrementalTextDelta(model('qwen-mt-turbo', { supported_text_delta: true }))).toBe(true)
    expect(models.supportsIncrementalTextDelta(model('gpt-4o', { supported_text_delta: false }))).toBe(false)
    expect(models.supportsIncrementalTextDelta(model('easyidea-expert-agent', { supported_text_delta: false }))).toBe(
      true
    )
  })

  it('leaves out the system message for Qwen-MT and Gemma', () => {
    expect(models.isNotSupportSystemMessageModel(model('qwen-mt-plus'))).toBe(true)
    expect(models.isNotSupportSystemMessageModel(model('gemma-3-27b-it'))).toBe(true)
    expect(models.isNotSupportSystemMessageModel(model('llama', { group: 'Gemma' }))).toBe(true)
    expect(models.isNotSupportSystemMessageModel(model('gpt-4o'))).toBe(false)
  })

  it('filters speech models out of fetched lists and treats an empty id as no model', () => {
    expect(models.isSupportedModel({ id: 'whisper-1' } as any)).toBe(false)
    expect(models.isSupportedModel({ id: 'tts-1' } as any)).toBe(false)
    expect(models.isSupportedModel({ id: 'gpt-4o' } as any)).toBe(true)
    expect(models.isValidModel(model(''))).toBe(false)
    expect(models.isValidModel(null)).toBe(false)
    expect(models.isValidModel(model('gpt-4o'))).toBe(true)
  })

  it('checks a model by id and by name', () => {
    expect(models.withModelIdAndNameAsId(model('a', { name: 'b' }), (m) => m.id)).toEqual({
      idResult: 'a',
      nameResult: 'b'
    })
  })

  it('groups Qwen models by family, others by their group', () => {
    const groups = models.groupQwenModels([
      model('qwen2.5-72b'),
      model('qwen-max-latest'),
      model('Qwen/qwen2.5-7b'),
      model('deepseek-v3', { group: 'DeepSeek' }),
      model('other')
    ])
    expect(Object.keys(groups)).toEqual(['qwen2.5', 'qwen-max', 'DeepSeek', '其他'])
    expect(groups['qwen2.5'].map((m) => m.id)).toEqual(['qwen2.5-72b', 'Qwen/qwen2.5-7b'])
  })
})
