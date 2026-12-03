import type { GatewayLanguageModelEntry } from '@ai-sdk/gateway'
import type { Provider } from '@renderer/types'
import type { SdkModel } from '@renderer/types/sdk'
import { describe, expect, it } from 'vitest'

import { normalizeGatewayModels, normalizeSdkModels } from '../models/ModelAdapter'

const provider = (id: string) => ({ id, type: 'openai', name: id, apiKey: '', apiHost: '', models: [] }) as Provider
const sdk = (...entries: unknown[]) => entries as SdkModel[]
const gateway = (...entries: unknown[]) => entries as GatewayLanguageModelEntry[]

describe('normalizeSdkModels', () => {
  it('takes id, display name, group, description and owner from the usual fields', () => {
    const [model] = normalizeSdkModels(
      provider('openai'),
      sdk({ id: ' gpt-4.1-mini ', display_name: 'GPT-4.1 mini', summary: 'small', publisher: 'openai', extra: 1 })
    )
    expect(model).toEqual({
      id: 'gpt-4.1-mini',
      name: 'GPT-4.1 mini',
      provider: 'openai',
      group: 'gpt-4.1',
      description: 'small',
      owned_by: 'openai'
    })
  })

  it.each([
    [{ modelId: 'm1' }, 'm1', 'm1'],
    [{ name: 'only-name' }, 'only-name', 'only-name'],
    [{ id: 'x', displayName: 'Shown' }, 'x', 'Shown'],
    [{ id: 'x', display_name: '  ', name: 'Fallback' }, 'x', 'Fallback']
  ])('falls back between id and name fields: %j', (entry, id, name) => {
    expect(normalizeSdkModels(provider('p'), sdk(entry))[0]).toMatchObject({ id, name })
  })

  it.each([
    'maxContextTokens',
    'contextWindow',
    'context_window',
    'contextLength',
    'context_length',
    'max_context_tokens'
  ])('reads the context size from %s', (field) => {
    const [model] = normalizeSdkModels(provider('p'), sdk({ id: 'm', [field]: 384_000 }))
    expect(model.maxContextTokens).toBe(384_000)
  })

  it('prefers the first context field and ignores sizes that are not positive', () => {
    const [model] = normalizeSdkModels(
      provider('p'),
      sdk({ id: 'm', maxContextTokens: 0, context_window: 1000, contextLength: 5 })
    )
    expect(model.maxContextTokens).toBe(1000)
  })

  it('keeps the known endpoint types and drops the rest', () => {
    const [both, none] = normalizeSdkModels(
      provider('new-api'),
      sdk(
        { id: 'a', supported_endpoint_types: ['openai', 'unknown-endpoint', 'gemini'] },
        { id: 'b', supported_endpoint_types: ['nope'] }
      )
    )
    expect(both.supported_endpoint_types).toEqual(['openai', 'gemini'])
    expect(none.supported_endpoint_types).toBeUndefined()
  })

  it('drops entries without an id or name and keeps the first of each id', () => {
    const models = normalizeSdkModels(
      provider('p'),
      sdk({ id: '', name: '' }, { id: 'm', name: 'First' }, { id: 'm', name: 'Second' }, 'not an object')
    )
    expect(models.map((model) => model.name)).toEqual(['First'])
  })
})

describe('normalizeGatewayModels', () => {
  it('converts gateway entries with their context window', () => {
    const [model] = normalizeGatewayModels(
      provider('ai-gateway'),
      gateway({
        id: 'openai/gpt-5',
        name: 'GPT-5 via gateway',
        description: 'from the gateway list',
        contextWindow: 200_000
      })
    )
    expect(model).toEqual({
      id: 'openai/gpt-5',
      name: 'GPT-5 via gateway',
      provider: 'ai-gateway',
      group: 'openai',
      description: 'from the gateway list',
      maxContextTokens: 200_000
    })
  })

  it('names an entry after its id when it has no name, and drops entries without an id', () => {
    const models = normalizeGatewayModels(provider('ai-gateway'), gateway({ id: 'a/b' }, { name: 'nameless' }))
    expect(models).toHaveLength(1)
    expect(models[0]).toMatchObject({ id: 'a/b', name: 'a/b' })
  })

  it('drops entries that fail validation', () => {
    expect(normalizeGatewayModels(provider('ai-gateway'), gateway({ id: 'a/b', description: 42 }))).toEqual([])
  })
})
