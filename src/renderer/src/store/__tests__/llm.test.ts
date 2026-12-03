import { describe, expect, it, vi } from 'vitest'

// The providers list reaches config/models, whose helpers import the app store, and the store imports this
// slice again. Left real, the store would load half-way through this file and its restore step would throw
// after the tests. The slice is tested on its own, so the store is a stub.
vi.mock('@renderer/store', () => ({
  default: { getState: () => ({}), dispatch: vi.fn(), subscribe: vi.fn() },
  useAppDispatch: vi.fn(),
  useAppSelector: vi.fn()
}))

vi.mock('@renderer/config/providers', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  SYSTEM_PROVIDERS: [
    { id: 'p1', name: 'One', models: [{ id: 'a', provider: 'p1' }], enabled: false },
    { id: 'p2', name: 'Two', models: [], enabled: false }
  ]
}))

import reducer, * as llm from '../llm'

const run = (...actions: any[]) =>
  actions.reduce((state, action) => reducer(state, action), reducer(undefined, { type: '@init' }))

describe('llm slice', () => {
  it('starts with the built-in providers and empty vendor options', () => {
    const state = run()
    expect(state.providers.map((p) => p.id)).toEqual(['p1', 'p2'])
    expect(state.quickAssistantId).toBe('')
    expect(state.settings).toEqual({
      ollama: { keepAliveTime: 0 },
      lmstudio: { keepAliveTime: 0 },
      gpustack: { keepAliveTime: 0 },
      vertexai: { serviceAccount: { privateKey: '', clientEmail: '' }, projectId: '', location: '' },
      awsBedrock: { authType: 'iam', accessKeyId: '', secretAccessKey: '', apiKey: '', region: '' },
      openCodeReasoningEffort: 'default'
    })
  })

  it('edits providers', () => {
    const state = run(
      llm.updateProvider({ id: 'p1', name: 'Uno' }),
      llm.updateProvider({ id: 'none', name: 'x' }),
      llm.addProvider({ id: 'p0', name: 'Zero', models: [] } as any),
      llm.removeProvider({ id: 'p2' } as any)
    )
    expect(state.providers.map((p) => [p.id, p.name])).toEqual([
      ['p0', 'Zero'],
      ['p1', 'Uno']
    ])
    expect(run(llm.updateProviders([])).providers).toEqual([])
  })

  it('adds models once, enabling the provider, and updates or removes them', () => {
    let state = run(
      llm.addModel({ providerId: 'p2', model: { id: 'b' } as any }),
      llm.addModel({ providerId: 'p2', model: { id: 'b', name: 'dup' } as any })
    )
    expect(state.providers[1]).toMatchObject({ enabled: true, models: [{ id: 'b' }] })
    state = reducer(state, llm.updateModel({ providerId: 'p2', model: { id: 'b', name: 'B' } as any }))
    state = reducer(state, llm.updateModel({ providerId: 'p2', model: { id: 'zz' } as any }))
    expect(state.providers[1].models).toEqual([{ id: 'b', name: 'B' }])
    state = reducer(state, llm.removeModel({ providerId: 'p1', model: { id: 'a' } as any }))
    expect(state.providers[0].models).toEqual([])
  })

  it('stores the chosen models and vendor options', () => {
    const m = { id: 'm' } as any
    const state = run(
      llm.setDefaultModel({ model: m }),
      llm.setQuickModel({ model: m }),
      llm.setTranslateModel({ model: m }),
      llm.setImageModel({ model: m }),
      llm.setOllamaKeepAliveTime(1),
      llm.setLMStudioKeepAliveTime(2),
      llm.setGPUStackKeepAliveTime(3),
      llm.setVertexAIProjectId('proj'),
      llm.setVertexAILocation('eu'),
      llm.setVertexAIServiceAccountPrivateKey('pk'),
      llm.setVertexAIServiceAccountClientEmail('ce'),
      llm.setAwsBedrockAuthType('apiKey'),
      llm.setAwsBedrockAccessKeyId('ak'),
      llm.setAwsBedrockSecretAccessKey('sk'),
      llm.setAwsBedrockApiKey('k'),
      llm.setAwsBedrockRegion('r'),
      llm.setOpenCodeReasoningEffort('high')
    )
    expect([state.defaultModel, state.quickModel, state.translateModel, state.imageModel]).toEqual([m, m, m, m])
    expect(state.topicNamingModel).not.toBe(m)
    expect(state.settings).toEqual({
      ollama: { keepAliveTime: 1 },
      lmstudio: { keepAliveTime: 2 },
      gpustack: { keepAliveTime: 3 },
      vertexai: { serviceAccount: { privateKey: 'pk', clientEmail: 'ce' }, projectId: 'proj', location: 'eu' },
      awsBedrock: { authType: 'apiKey', accessKeyId: 'ak', secretAccessKey: 'sk', apiKey: 'k', region: 'r' },
      openCodeReasoningEffort: 'high'
    })
  })
})
