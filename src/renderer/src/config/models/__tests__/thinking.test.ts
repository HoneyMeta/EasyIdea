/** Thinking families, the options the thinking control offers, and thinking budgets. */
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

describe('thinking families', () => {
  it.each([
    ['o3-mini', 'o'],
    ['gpt-5', 'gpt5'],
    ['gpt-5-pro', 'gpt5pro'],
    ['gpt-5-codex', 'gpt5_codex'],
    ['gpt-5.1', 'gpt5_1'],
    ['gpt-5.1-codex', 'gpt5_1_codex'],
    ['gpt-5.1-codex-max', 'gpt5_1_codex_max'],
    ['gpt-5.2', 'gpt5_2'],
    ['gpt-5.2-pro', 'gpt52pro'],
    ['gpt-oss-120b', 'gpt_oss'],
    ['grok-3-mini', 'grok'],
    ['grok-4-fast', 'grok4_fast'],
    ['gemini-2.5-flash', 'gemini2_flash'],
    ['gemini-2.5-pro', 'gemini2_pro'],
    ['gemini-3-flash-preview', 'gemini3_flash'],
    ['gemini-3-pro-preview', 'gemini3_pro'],
    ['qwen3-8b', 'qwen'],
    ['doubao-seed-1-6-250615', 'doubao'],
    ['doubao-seed-1-6-251015', 'doubao_after_251015'],
    ['doubao-1.5-thinking-vision-pro', 'doubao_no_auto'],
    ['hunyuan-a13b-instruct', 'hunyuan'],
    ['sonar-deep-research', 'perplexity', 'perplexity'],
    ['glm-4.6', 'zhipu'],
    ['deepseek-v3.1', 'deepseek_hybrid'],
    ['mimo-v2-flash', 'mimo'],
    ['kimi-k2.5', 'kimi_k2_5'],
    ['claude-opus-4-6', 'opus46'],
    ['claude-sonnet-4', 'default'],
    ['gpt-4o', 'default']
  ])('%s → %s', (id, family, provider = 'openai') => {
    expect(models.getThinkModelType(model(id, { provider }))).toBe(family)
  })

  it('uses the name when the id says nothing', () => {
    expect(models.getThinkModelType(model('my-deployment', { name: 'gpt-5.1' }))).toBe('gpt5_1')
  })

  it('only gives OpenAI deep research its family at OpenAI', () => {
    expect(models.getThinkModelType(model('o3-deep-research', { provider: 'openai' }))).toBe('openai_deep_research')
    expect(models.getThinkModelType(model('o3-deep-research', { provider: 'openrouter' }))).toBe('o')
  })
})

describe('thinking options', () => {
  it.each([
    ['o3-mini', ['default', 'low', 'medium', 'high']],
    ['gpt-5.1', ['default', 'none', 'low', 'medium', 'high']],
    ['gemini-2.5-flash-latest', ['default', 'none', 'low', 'medium', 'high', 'auto']],
    ['claude-sonnet-4', ['default', 'none', 'low', 'medium', 'high']],
    ['claude-opus-4-6', ['default', 'none', 'low', 'medium', 'high', 'xhigh']],
    ['deepseek-chat', ['default', 'none', 'auto']],
    ['gpt-4o', undefined],
    ['deepseek-reasoner', undefined]
  ])('%s → %j', (id, options) => {
    expect(models.getModelSupportedReasoningEffortOptions(model(id))).toEqual(options)
  })

  it('falls back to the name and accepts a missing model', () => {
    expect(models.getModelSupportedReasoningEffortOptions(model('custom', { name: 'gpt-5.1' }))).toEqual(
      models.MODEL_SUPPORTED_OPTIONS.gpt5_1
    )
    expect(models.getModelSupportedReasoningEffortOptions(undefined)).toBeUndefined()
  })

  it('offers "default" first in every family, then "none" where thinking can be switched off', () => {
    for (const [family, options] of Object.entries(models.MODEL_SUPPORTED_OPTIONS)) {
      const efforts =
        models.MODEL_SUPPORTED_REASONING_EFFORT[family as keyof typeof models.MODEL_SUPPORTED_REASONING_EFFORT]
      expect(options[0]).toBe('default')
      expect(options.slice(-efforts.length)).toEqual(efforts)
      expect(options.length - efforts.length).toBeLessThanOrEqual(2)
    }
    expect(models.MODEL_SUPPORTED_OPTIONS.qwen).toEqual(['default', 'none', 'low', 'medium', 'high'])
    expect(models.MODEL_SUPPORTED_REASONING_EFFORT.gpt5_2).toEqual(['none', 'low', 'medium', 'high', 'xhigh'])
  })

  it('tells effort models, thinking-switch models and fixed reasoners apart', () => {
    expect(models.isSupportedReasoningEffortModel(model('o4-mini'))).toBe(true)
    expect(models.isSupportedThinkingTokenModel(model('o4-mini'))).toBe(false)
    expect(models.isSupportedThinkingTokenModel(model('qwen3-32b'))).toBe(true)
    expect(models.isSupportedThinkingTokenModel(model('qwen3-235b-a22b-thinking-2507'))).toBe(false)
    expect(models.isFixedReasoningModel(model('deepseek-reasoner'))).toBe(true)
    expect(models.isFixedReasoningModel(model('qwen3-235b-a22b-thinking-2507'))).toBe(true)
    expect(models.isFixedReasoningModel(model('o3'))).toBe(false)
  })

  it('knows the models that think between tool calls', () => {
    expect(models.isInterleavedThinkingModel(model('MiniMax-M2'))).toBe(true)
    expect(models.isInterleavedThinkingModel(model('glm-4.6'))).toBe(true)
    expect(models.isInterleavedThinkingModel(model('kimi-k2-thinking'))).toBe(true)
    expect(models.isInterleavedThinkingModel(model('deepseek-chat'))).toBe(false)
  })
})

describe('thinking budgets', () => {
  it.each([
    ['gemini-2.5-flash-lite', { min: 512, max: 24_576 }],
    ['gemini-2.5-flash', { min: 0, max: 24_576 }],
    ['gemini-2.5-pro', { min: 128, max: 32_768 }],
    ['qwen-plus-2025-07-14', { min: 0, max: 38_912 }],
    ['qwen-plus-latest', { min: 0, max: 81_920 }],
    ['qwen3-max-preview', { min: 0, max: 81_920 }],
    ['qwen3-32b', { min: 1024, max: 38_912 }],
    ['claude-opus-4-6', { min: 1024, max: 128_000 }],
    ['anthropic.claude-3-7-sonnet-20250219-v1:0', { min: 1024, max: 64_000 }],
    ['claude-opus-4-1-20250805', { min: 1024, max: 32_000 }],
    ['claude-sonnet-4@20250514', { min: 1024, max: 64_000 }],
    ['baichuan-m2', { min: 0, max: 30_000 }],
    ['gpt-4o', undefined]
  ])('%s → %j', (id, budget) => {
    expect(models.findTokenLimit(id)).toEqual(budget)
  })
})
