import { beforeEach, describe, expect, it, vi } from 'vitest'

const store = vi.hoisted(() => ({ select: vi.fn() }))
vi.mock('@main/services/ReduxService', () => ({ reduxService: store }))

import { CacheService } from '@main/services/CacheService'

import { getAvailableProviders, validateModelId } from '../utils'

const provider = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  type: 'openai',
  apiKey: 'k',
  apiHost: 'https://example.com',
  enabled: true,
  models: [{ id: 'gpt-x', name: 'gpt-x', provider: id, group: 'g' }],
  ...extra
})

describe('getAvailableProviders', () => {
  beforeEach(() => {
    CacheService.clear()
    store.select.mockReset()
  })

  it('keeps enabled providers only and caches them briefly', async () => {
    store.select.mockResolvedValue([provider('a'), provider('b', { enabled: false })])
    expect((await getAvailableProviders()).map((p) => p.id)).toEqual(['a'])
    await getAvailableProviders()
    expect(store.select).toHaveBeenCalledTimes(1)
    expect(store.select).toHaveBeenCalledWith('state.llm.providers')
  })

  it('yields an empty list when the store has none or cannot be read', async () => {
    store.select.mockResolvedValueOnce(undefined)
    expect(await getAvailableProviders()).toEqual([])
    store.select.mockRejectedValueOnce(new Error('renderer gone'))
    expect(await getAvailableProviders()).toEqual([])
  })
})

describe('validateModelId', () => {
  beforeEach(() => {
    CacheService.clear()
    store.select.mockReset()
    store.select.mockResolvedValue([provider('my-openai', { models: [{ id: 'gpt-x' }, { id: 'qwen3:8b' }] })])
  })

  it('resolves provider and provider-side model id, colons in the model included', async () => {
    const plain = await validateModelId('my-openai:gpt-x')
    expect(plain).toMatchObject({ valid: true, modelId: 'gpt-x', provider: { id: 'my-openai' } })
    expect((await validateModelId('my-openai:qwen3:8b')).modelId).toBe('qwen3:8b')
  })

  it.each([
    ['', 'invalid_format', 'invalid_model_parameter'],
    ['gpt-x', 'invalid_format', 'invalid_model_format'],
    [':gpt-x', 'invalid_format', 'invalid_model_format'],
    ['my-openai:', 'invalid_format', 'invalid_model_format'],
    ['my-openai::x', 'invalid_format', 'invalid_model_format'],
    ['other:gpt-x', 'provider_not_found', 'provider_not_found'],
    ['my-openai:gpt-y', 'model_not_available', 'model_not_available']
  ])('refuses %j as %s/%s', async (reference, type, code) => {
    const result = await validateModelId(reference)
    expect(result.valid).toBe(false)
    expect(result.error).toMatchObject({ type, code })
  })

  it('lists what the provider does offer when the model is missing', async () => {
    expect((await validateModelId('my-openai:nope')).error?.message).toBe(
      "Model 'nope' not available in provider 'my-openai'. Available models: gpt-x, qwen3:8b"
    )
  })
})
