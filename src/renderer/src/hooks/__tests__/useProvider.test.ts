import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const env = vi.hoisted(() => ({ providers: [] as any, dispatch: vi.fn() }))

vi.mock('@renderer/config/providers', () => ({
  SYSTEM_PROVIDERS: [],
  EASYIDEA_PROVIDER: { id: 'easyidea', name: 'EasyIdea', enabled: true, apiHost: 'https://ei/', models: [{ id: 'm' }] },
  EASYIDEA_ENTERPRISE_PROVIDER: {
    id: 'easyidea-enterprise',
    name: 'Ent',
    enabled: false,
    apiHost: 'https://ent/',
    models: []
  }
}))
vi.mock('@renderer/services/AssistantService', () => ({ getDefaultProvider: () => ({ id: 'fallback', models: [] }) }))
vi.mock('@renderer/store', () => ({
  useAppSelector: (select: any) => select({ llm: { providers: env.providers } }),
  useAppDispatch: () => env.dispatch
}))
vi.mock('../useAssistant', () => ({ useDefaultModel: () => ({ defaultModel: { provider: 'openai' } }) }))

import { useAllProviders, useProvider, useProviders } from '../useProvider'

const p = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: id,
  apiHost: `https://${id}/v1/`,
  enabled: true,
  models: [],
  ...over
})

beforeEach(() => {
  env.dispatch.mockReset()
  env.providers = [
    p('custom-b'),
    p('zhipu'),
    p('openai'),
    p('groq'),
    p('custom-a', { enabled: false }),
    p('deepseek'),
    p('anthropic'),
    p('nvidia'),
    null,
    { name: 'no id' }
  ]
})

const ids = (list: Array<{ id: string }>) => list.map((provider) => provider.id)

describe('provider lists', () => {
  it('orders pinned providers, then free cloud, then Chinese, then the rest as stored', () => {
    const { result } = renderHook(() => useAllProviders())
    expect(ids(result.current)).toEqual([
      'easyidea',
      'anthropic',
      'openai',
      'nvidia',
      'groq',
      'deepseek',
      'zhipu',
      'custom-b',
      'custom-a',
      'easyidea-enterprise'
    ])
    expect(result.current.every((provider) => !provider.apiHost.endsWith('/'))).toBe(true)
  })

  it('lists enabled providers plus the enabled built-in ones', () => {
    const { result } = renderHook(() => useProviders())
    expect(ids(result.current.providers)).toEqual([
      'easyidea',
      'anthropic',
      'openai',
      'nvidia',
      'groq',
      'deepseek',
      'zhipu',
      'custom-b'
    ])
    expect(result.current.providers.find((provider) => provider.id === 'openai')?.apiHost).toBe('https://openai/v1')
    // the built-in provider is added as configured, with its own copy of the models
    const builtin = result.current.providers[0]
    expect(builtin.apiHost).toBe('https://ei/')
    expect(builtin.models).toEqual([{ id: 'm' }])
  })

  it('keeps a stored built-in provider instead of adding the default one', () => {
    env.providers = [p('easyidea', { name: 'Mine' })]
    const { result } = renderHook(() => useAllProviders())
    expect(result.current.filter((provider) => provider.id === 'easyidea')).toHaveLength(1)
    expect(result.current[0].name).toBe('Mine')
  })

  it('survives a damaged provider list', () => {
    env.providers = 'broken'
    const { result } = renderHook(() => useAllProviders())
    expect(ids(result.current)).toEqual(['easyidea', 'easyidea-enterprise'])
  })

  it('dispatches list changes', () => {
    const { result } = renderHook(() => useProviders())
    result.current.addProvider(p('x') as any)
    result.current.removeProvider(p('x') as any)
    result.current.updateProvider({ id: 'x', name: 'y' })
    result.current.updateProviders([p('x') as any])
    expect(env.dispatch.mock.calls.map((call) => call[0].type)).toEqual([
      'llm/addProvider',
      'llm/removeProvider',
      'llm/updateProvider',
      'llm/updateProviders'
    ])
  })
})

describe('useProvider', () => {
  it('finds a provider by id, falling back to the default provider', () => {
    const found = renderHook(() => useProvider('groq'))
    expect(found.result.current.provider.id).toBe('groq')
    expect(found.result.current.models).toEqual([])
    const missing = renderHook(() => useProvider('nope'))
    expect(missing.result.current.provider.id).toBe('fallback')
  })

  it('edits the provider and its models', () => {
    const { result } = renderHook(() => useProvider('groq'))
    const model = { id: 'llama', provider: 'groq' } as any
    result.current.updateProvider({ name: 'Groq!' })
    result.current.addModel(model)
    result.current.removeModel(model)
    result.current.updateModel(model)
    expect(env.dispatch.mock.calls.map((call) => call[0])).toEqual([
      { type: 'llm/updateProvider', payload: { id: 'groq', name: 'Groq!' } },
      { type: 'llm/addModel', payload: { providerId: 'groq', model } },
      { type: 'llm/removeModel', payload: { providerId: 'groq', model } },
      { type: 'llm/updateModel', payload: { providerId: 'groq', model } }
    ])
  })
})
