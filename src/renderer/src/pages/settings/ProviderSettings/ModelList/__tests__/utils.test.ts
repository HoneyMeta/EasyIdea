import type { Model, Provider } from '@renderer/types'
import { describe, expect, it, vi } from 'vitest'

// the model config reads the store when it loads; an empty one is enough here
vi.mock('@renderer/store', () => {
  const empty = { llm: { providers: [] }, settings: {} }
  return { default: { getState: () => empty }, useAppDispatch: () => vi.fn(), useAppSelector: () => undefined }
})

import {
  inferNewApiModelEndpointType,
  isModelInProvider,
  isValidNewApiModel,
  prepareModelForProviderAdd,
  prepareNewApiModelForAdd
} from '../utils'

const modelWith = (id: string, extra: Partial<Model> = {}): Model =>
  ({ id, name: id, provider: 'hub', group: 'g', ...extra }) as Model

describe('New API endpoint of a model', () => {
  it('keeps the endpoint the model names', () => {
    expect(inferNewApiModelEndpointType(modelWith('anything', { endpoint_type: 'gemini' }))).toBe('gemini')
  })

  it('uses image generation for image models, named or listed', () => {
    const byName = modelWith('google/gemini-2.5-flash-image-preview')
    const byList = modelWith('gpt-image-1', { supported_endpoint_types: ['openai', 'image-generation'] })
    expect([inferNewApiModelEndpointType(byName), inferNewApiModelEndpointType(byList)]).toEqual([
      'image-generation',
      'image-generation'
    ])
    const ready = prepareNewApiModelForAdd(byName)
    expect([ready?.endpoint_type, ready?.supported_text_delta]).toEqual(['image-generation', true])
  })

  it('takes the first listed endpoint of other models', () => {
    const claude = modelWith('claude-sonnet-4-5', { supported_endpoint_types: ['anthropic', 'openai'] })
    expect(inferNewApiModelEndpointType(claude)).toBe('anthropic')
    expect(prepareNewApiModelForAdd(claude)?.endpoint_type).toBe('anthropic')
    expect(isValidNewApiModel(claude)).toBe(true)
  })

  it('leaves a text model without any hint to the user', () => {
    const plain = modelWith('gpt-4o')
    expect(inferNewApiModelEndpointType(plain)).toBeUndefined()
    expect(isValidNewApiModel(plain)).toBe(false)
    expect(prepareNewApiModelForAdd(plain)).toBeUndefined()
  })
})

describe('adding to a provider', () => {
  it('finds a model by id', () => {
    const provider = { models: [modelWith('a'), modelWith('b')] } as Provider
    expect([isModelInProvider(provider, 'b'), isModelInProvider(provider, 'c')]).toEqual([true, false])
  })

  it('marks whether the model streams text', () => {
    expect(prepareModelForProviderAdd(modelWith('gpt-4o')).supported_text_delta).toBe(true)
    expect(prepareModelForProviderAdd(modelWith('gpt-4o', { supported_text_delta: false })).supported_text_delta).toBe(
      true
    )
  })
})
