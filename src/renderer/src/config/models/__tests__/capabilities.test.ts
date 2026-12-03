/** The capability badges and toggles of common models: vision, reasoning, tools, web search, embedding, images. */
import type { Model } from '@renderer/types'
import { describe, expect, it, vi } from 'vitest'

const providers = vi.hoisted(() =>
  [
    ['openai', 'openai-response'],
    ['openai-compat', 'openai'],
    ['azure-openai', 'azure-openai'],
    ['anthropic', 'anthropic'],
    ['aws-bedrock', 'aws-bedrock'],
    ['vertexai', 'vertexai'],
    ['gemini', 'gemini'],
    ['perplexity', 'openai'],
    ['openrouter', 'openai'],
    ['dashscope', 'openai'],
    ['zhipu', 'openai'],
    ['hunyuan', 'openai'],
    ['ollama', 'ollama']
  ].map(([id, type]) => ({ id, type, name: id, apiKey: '', apiHost: '', models: [] }))
)

vi.mock('@renderer/hooks/useStore', () => ({ getStoreProviders: () => providers }))
vi.mock('@renderer/store', () => ({
  default: { getState: () => ({ llm: { defaultModel: { id: 'x', provider: 'openai' } } }) }
}))

import * as models from '..'

const model = (id: string, extra: Partial<Model> = {}): Model => ({
  id,
  name: id,
  provider: 'openai',
  group: '',
  ...extra
})

describe('badges of common models', () => {
  // [id, vision, reasoning, function calling]
  it.each([
    ['gpt-4o', true, false, true],
    ['gpt-4o-mini', true, false, true],
    ['gpt-4.1', true, false, true],
    ['gpt-5', true, true, true],
    ['gpt-5-chat', true, false, false],
    ['o3-mini', false, true, true],
    ['o1-mini', false, true, false],
    ['claude-sonnet-4-5', true, true, true],
    ['claude-3-5-haiku-20241022', true, false, true],
    ['gemini-2.5-pro', true, true, true],
    ['gemini-2.5-flash-image-preview', true, false, false],
    ['deepseek-chat', false, true, true],
    ['deepseek-reasoner', false, true, true],
    ['qwen3-235b-a22b', false, true, true],
    ['qwen-vl-max', true, false, true],
    ['qwq-32b', false, true, false],
    ['glm-4.5', false, true, true],
    ['glm-4.5v', true, true, false],
    ['kimi-k2.5', true, true, true],
    ['doubao-seed-1-6-250615', true, true, true],
    ['grok-4', true, true, false],
    ['llama-3.3-70b-versatile', false, false, false],
    ['mistral-large-latest', true, false, false]
  ])('%s: vision %s, reasoning %s, tools %s', (id, vision, reasoning, tools) => {
    const m = model(id, id.startsWith('doubao') ? { provider: 'doubao' } : {})
    expect(models.isVisionModel(m)).toBe(vision)
    expect(models.isReasoningModel(m)).toBe(reasoning)
    expect(models.isFunctionCallingModel(m)).toBe(tools)
  })

  it('lets the user override any badge', () => {
    const pinned = (type: string, isUserSelected: boolean) =>
      model('llama-3', { capabilities: [{ type, isUserSelected } as any] })
    expect(models.isVisionModel(pinned('vision', true))).toBe(true)
    expect(models.isReasoningModel(pinned('reasoning', true))).toBe(true)
    expect(models.isFunctionCallingModel(pinned('function_calling', true))).toBe(true)
    expect(
      models.isFunctionCallingModel(
        model('gpt-4o', { capabilities: [{ type: 'function_calling', isUserSelected: false }] })
      )
    ).toBe(false)
    expect(
      models.isEmbeddingModel(model('gpt-4o', { capabilities: [{ type: 'embedding', isUserSelected: true }] }))
    ).toBe(true)
  })

  it('reads Doubao endpoints by their display name', () => {
    const endpoint = model('ep-20250101-abc', { provider: 'doubao', name: 'doubao-seed-1.6-thinking' })
    expect(models.isReasoningModel(endpoint)).toBe(true)
    expect(models.isEmbeddingModel(model('ep-1', { provider: 'doubao', name: 'doubao-embedding-large' }))).toBe(true)
  })

  it('keeps DeepSeek V3.1 off tools where the provider does not support them', () => {
    expect(models.isFunctionCallingModel(model('deepseek-v3.1', { provider: 'dashscope' }))).toBe(false)
    expect(models.isFunctionCallingModel(model('deepseek-v3.1', { provider: 'silicon' }))).toBe(true)
  })
})

describe('embedding, rerank and image models', () => {
  it.each([
    ['text-embedding-3-small', true, false],
    ['bge-m3', true, false],
    ['jina-embeddings-v3', true, false],
    ['BAAI/bge-reranker-v2-m3', false, true],
    ['jina-reranker-m0', false, true],
    ['gpt-4o', false, false]
  ])('%s: embedding %s, rerank %s', (id, embedding, rerank) => {
    expect(models.isEmbeddingModel(model(id))).toBe(embedding)
    expect(models.isRerankModel(model(id))).toBe(rerank)
  })

  it('never treats Anthropic models as embedding models', () => {
    expect(models.isEmbeddingModel(model('claude-embed-test', { provider: 'anthropic' }))).toBe(false)
  })

  it('tells image-only models by endpoint type or name', () => {
    expect(models.isTextToImageModel(model('dall-e-3'))).toBe(true)
    expect(models.isTextToImageModel(model('flux.1-dev'))).toBe(true)
    expect(models.isTextToImageModel(model('black-forest-labs/flux-1-dev'))).toBe(true)
    expect(models.isTextToImageModel(model('custom', { endpoint_type: 'image-generation' }))).toBe(true)
    expect(models.isTextToImageModel(model('custom', { supported_endpoint_types: ['image-generation'] }))).toBe(true)
    expect(models.isTextToImageModel(model('dall-e-3', { endpoint_type: 'openai' }))).toBe(true)
    expect(models.isTextToImageModel(model('dall-e-3', { supported_endpoint_types: ['openai'] }))).toBe(false)
    expect(models.agentModelFilter(model('dall-e-3'))).toBe(false)
    expect(models.agentModelFilter(model('gpt-4o'))).toBe(true)
  })

  it('knows which chat models make images', () => {
    expect(models.isGenerateImageModel(model('gemini-2.5-flash-image'))).toBe(true)
    expect(models.isGenerateImageModel(model('gpt-4o', { provider: 'openai' }))).toBe(true)
    expect(models.isGenerateImageModel(model('gpt-4o', { provider: 'openai-compat' }))).toBe(false)
    expect(models.isPureGenerateImageModel(model('gemini-2.5-flash-image'))).toBe(true)
    expect(models.isPureGenerateImageModel(model('gemini-3-pro-image-preview'))).toBe(true)
    expect(models.isPureGenerateImageModel(model('gpt-4o', { provider: 'openai' }))).toBe(false)
    expect(models.isImageEnhancementModel(model('gpt-image-1'))).toBe(true)
    expect(models.isImageEnhancementModel(model('qwen-image'))).toBe(false)
  })
})

describe('web search', () => {
  it.each([
    ['gpt-4o', 'openai', true],
    ['gpt-4.1-nano', 'openai', false],
    ['gpt-5-chat', 'openai', false],
    ['gpt-4o', 'azure-openai', true],
    ['claude-sonnet-4-5', 'anthropic', true],
    ['claude-3-haiku-20240307', 'anthropic', false],
    ['claude-sonnet-4', 'aws-bedrock', false],
    ['claude-sonnet-4@20250514', 'vertexai', true],
    ['gemini-2.5-flash', 'gemini', true],
    ['gemini-2.5-flash-image-preview', 'gemini', false],
    ['gemini-2.5-pro', 'openai-compat', true],
    ['sonar-pro', 'perplexity', true],
    ['llama-3', 'openrouter', true],
    ['qwen-max-latest', 'dashscope', true],
    ['qwen3-8b', 'dashscope', false],
    ['glm-4-plus', 'zhipu', true],
    ['hunyuan-lite', 'hunyuan', false],
    ['llama-3', 'ollama', false]
  ])('%s at %s: %s', (id, provider, searches) => {
    expect(models.isWebSearchModel(model(id, { provider }))).toBe(searches)
  })

  it('treats Sonar models as always searching at Perplexity and OpenRouter', () => {
    expect(models.isMandatoryWebSearchModel(model('sonar', { provider: 'perplexity' }))).toBe(true)
    expect(models.isMandatoryWebSearchModel(model('sonar', { provider: 'openrouter' }))).toBe(true)
    expect(models.isMandatoryWebSearchModel(model('sonar', { provider: 'openai-compat' }))).toBe(false)
  })
})
