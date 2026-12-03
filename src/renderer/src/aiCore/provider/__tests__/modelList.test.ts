import type { Provider } from '@renderer/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { listProviderModels } from '../modelList'

/** What each fake SDK saw, and what it answers. */
const h = vi.hoisted(() => ({
  openAi: [] as Array<{ kind: 'openai' | 'azure'; options: any }>,
  gets: [] as Array<{ baseURL: string; path: string }>,
  bodies: {} as Record<string, unknown>,
  gemini: [] as any[],
  anthropicArgs: [] as any[],
  bedrockSent: [] as string[],
  bedrockConfig: null as any,
  vertexConfigured: true,
  bedrockAuth: 'apiKey' as 'apiKey' | 'iam'
}))

vi.mock('@easyidea/openai', () => {
  class FakeOpenAI {
    constructor(
      public options: any,
      kind: 'openai' | 'azure' = 'openai'
    ) {
      h.openAi.push({ kind, options })
    }
    get baseURL() {
      return this.options.baseURL ?? this.options.endpoint
    }
    withOptions(extra: any) {
      const copy = Object.create(FakeOpenAI.prototype)
      copy.options = { ...this.options, ...extra }
      return copy
    }
    async get(path: string) {
      h.gets.push({ baseURL: this.baseURL, path })
      return h.bodies[`${this.baseURL}|${path}`] ?? h.bodies[path]
    }
  }
  class FakeAzure extends FakeOpenAI {
    constructor(options: any) {
      super(options, 'azure')
    }
  }
  return { default: FakeOpenAI, AzureOpenAI: FakeAzure }
})

vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    constructor(public config: any) {
      h.gemini.push(config)
    }
    models = {
      list: async () =>
        (async function* () {
          yield { name: 'models/gemini-a', displayName: 'A' }
          yield { name: 'models/gemini-b', displayName: 'B' }
        })()
    }
  }
}))

vi.mock('@shared/anthropic', () => ({
  getSdkClient: (provider: Provider, ...rest: unknown[]) => ({
    models: {
      list: async (params: unknown) => {
        h.anthropicArgs.push({ provider: provider.id, rest, params })
        return { data: [{ id: 'claude-x', display_name: 'Claude X' }] }
      }
    }
  })
}))

vi.mock('@aws-sdk/client-bedrock', () => ({
  BedrockClient: class {
    constructor(config: any) {
      h.bedrockConfig = config
    }
    async send(command: { name: string }) {
      h.bedrockSent.push(command.name)
      return command.name === 'foundation'
        ? {
            modelSummaries: [
              { modelId: 'amazon.nova', modelName: 'Nova', providerName: 'Amazon' },
              { modelId: 'no-name' }
            ]
          }
        : {
            inferenceProfileSummaries: [
              { inferenceProfileArn: 'arn:p', inferenceProfileName: 'Claude', inferenceProfileId: 'p1' }
            ]
          }
    }
  },
  ListFoundationModelsCommand: class {
    name = 'foundation'
    constructor(public input: unknown) {}
  },
  ListInferenceProfilesCommand: class {
    name = 'profiles'
  }
}))

vi.mock('@renderer/config/models', () => ({
  isSupportedModel: (model: { id: string }) => !model.id.includes('unsupported')
}))
vi.mock('@renderer/hooks/useAwsBedrock', () => ({
  getAwsBedrockRegion: () => 'us-east-1',
  getAwsBedrockAuthType: () => h.bedrockAuth,
  getAwsBedrockAccessKeyId: () => 'AK',
  getAwsBedrockSecretAccessKey: () => 'SK',
  getAwsBedrockApiKey: () => 'bedrock-key'
}))
vi.mock('@renderer/hooks/useVertexAI', () => ({
  isVertexAIConfigured: () => h.vertexConfigured,
  createVertexProvider: (base: Provider) => ({
    ...base,
    googleCredentials: { privateKey: 'pk', clientEmail: 'me@x' },
    project: 'proj',
    location: 'us-central1'
  })
}))
vi.mock('@renderer/services/AuthStorage', () => ({ getStoredAccessToken: () => 'login-token' }))
vi.mock('@renderer/store', () => ({ default: { getState: () => ({ copilot: { defaultHeaders: { a: 'b' } } }) } }))
vi.mock('@shared/utils', () => ({
  defaultAppHeaders: () => ({ 'X-Title': 'EasyIdea' }),
  getTrailingApiVersion: (url: string) => /\/(v\d+(?:beta)?)\/?$/.exec(url)?.[1],
  withoutTrailingApiVersion: (url: string) => url.replace(/\/v\d+(?:beta)?\/?$/, '')
}))

const provider = (extra: Partial<Provider> = {}): Provider =>
  ({
    id: 'custom',
    name: 'Custom',
    type: 'openai',
    apiKey: 'k1',
    apiHost: 'https://api.test/v1',
    models: [],
    ...extra
  }) as Provider

beforeEach(() => {
  h.openAi = []
  h.gets = []
  h.bodies = {}
  h.gemini = []
  h.anthropicArgs = []
  h.bedrockSent = []
  h.bedrockConfig = null
  h.vertexConfigured = true
  h.bedrockAuth = 'apiKey'
  Object.assign(window, {
    api: {
      copilot: { getToken: vi.fn(async () => ({ token: 'copilot-token' })) },
      vertexAI: { getAuthHeaders: vi.fn(async () => ({ Authorization: 'Bearer vertex' })) }
    }
  })
})

describe('fixed lists', () => {
  it('returns the curated ids for the EasyIdea and Zhipu providers without a request', async () => {
    const easy = await listProviderModels(provider({ id: 'easyidea' }))
    expect(easy.map((m: any) => m.id)).toEqual(['Qwen/Qwen3-8B', 'Qwen/Qwen3-Next-80B-A3B-Instruct'])
    expect(easy[0]).toMatchObject({ object: 'model', owned_by: 'easyidea' })

    const zhipu = await listProviderModels(provider({ id: 'zhipu' }))
    expect(zhipu).toHaveLength(26)
    expect(zhipu[0]).toMatchObject({ id: 'glm-4.7', owned_by: 'zhipu' })
    expect(zhipu.at(-1)).toMatchObject({ id: 'embedding-3' })
    expect(h.gets).toEqual([])
  })
})

describe('OpenAI-style providers', () => {
  it('lists /models with app headers, trims ids and drops unsupported entries', async () => {
    h.bodies['/models'] = { data: [{ id: ' gpt-x ' }, { id: 'unsupported-tts' }] }
    const models = await listProviderModels(provider({ extra_headers: { 'X-Extra': '1' } }))
    expect(models).toEqual([{ id: 'gpt-x' }])
    expect(h.openAi[0].options).toMatchObject({
      apiKey: 'k1',
      baseURL: 'https://api.test/v1',
      defaultHeaders: { 'X-Title': 'EasyIdea', 'X-Api-Key': 'k1', 'X-Extra': '1' }
    })
  })

  it('uses the login token for enterprise providers and the Copilot token for Copilot', async () => {
    h.bodies['/models'] = { data: [] }
    await listProviderModels(provider({ easyideaMode: 'enterprise' } as Partial<Provider>))
    expect(h.openAi[0].options.apiKey).toBe('login-token')
    expect(h.openAi[0].options.defaultHeaders.Authorization).toBe('Bearer login-token')

    await listProviderModels(provider({ id: 'copilot' }))
    expect(window.api.copilot.getToken).toHaveBeenCalledWith({ a: 'b' })
    expect(h.openAi[1].options.apiKey).toBe('copilot-token')
  })

  it('adds no app code of its own for aihubmix and keeps the user headers', async () => {
    h.bodies['/models'] = { data: [] }
    await listProviderModels(provider({ id: 'aihubmix', extra_headers: { 'APP-Code': 'mine' } }))
    expect(h.openAi[0].options.defaultHeaders['APP-Code']).toBe('mine')
    await listProviderModels(provider({ id: 'aihubmix' }))
    expect(h.openAi[1].options.defaultHeaders).not.toHaveProperty('APP-Code')
  })

  it('creates an Azure client on the endpoint without the /openai suffix', async () => {
    h.bodies['/models'] = { data: [{ id: 'gpt-4o' }] }
    await listProviderModels(
      provider({ type: 'azure-openai', apiHost: 'https://me.openai.azure.com/openai/v1/', apiVersion: 'preview' })
    )
    expect(h.openAi[0]).toMatchObject({
      kind: 'azure',
      options: { endpoint: 'https://me.openai.azure.com', apiVersion: 'preview' }
    })
  })

  it('merges OpenRouter chat and embedding lists, later duplicates winning', async () => {
    h.bodies['https://api.test/v1|/models'] = { data: [{ id: 'a', v: 1 }, { id: 'b' }] }
    h.bodies['https://openrouter.ai/api/v1/embeddings|/models'] = { data: [{ id: 'a', v: 2 }, { id: 'e' }] }
    const models = await listProviderModels(provider({ id: 'openrouter' }))
    expect(models).toEqual([{ id: 'a', v: 2 }, { id: 'b' }, { id: 'e' }])
  })

  it('maps the GitHub catalog and Together lists', async () => {
    h.bodies['https://models.github.ai/catalog/|/models'] = [{ id: 'gh/m', summary: 'S', publisher: 'P' }]
    expect(await listProviderModels(provider({ id: 'github' }))).toEqual([
      { id: 'gh/m', description: 'S', object: 'model', owned_by: 'P' }
    ])

    h.bodies['/models'] = [{ id: 't/m', display_name: 'T', organization: 'O' }]
    expect(await listProviderModels(provider({ id: 'together' }))).toEqual([
      { id: 't/m', description: 'T', object: 'model', owned_by: 'O' }
    ])
  })

  it('asks PPIO for chat, embedding and reranker models', async () => {
    h.bodies['/models'] = { data: [{ id: ' chat ', created: 5 }] }
    h.bodies['/models?model_type=embedding'] = { data: [{ name: 'emb', publisher: 'pub' }] }
    h.bodies['/models?model_type=reranker'] = { data: [] }
    const models = await listProviderModels(provider({ id: 'ppio' }))
    expect(h.gets.map((g) => g.path)).toEqual([
      '/models',
      '/models?model_type=embedding',
      '/models?model_type=reranker'
    ])
    expect(models).toMatchObject([
      { id: 'chat', owned_by: 'ppio', created: 5 },
      { id: 'emb', owned_by: 'pub' }
    ])
  })

  it('reads the available OVMS models from /v1/config', async () => {
    h.bodies['/config'] = {
      ready: { model_version_status: [{ state: 'AVAILABLE' }] },
      loading: { model_version_status: [{ state: 'LOADING' }] }
    }
    const models = await listProviderModels(provider({ id: 'ovms', apiHost: 'http://localhost:8000/v3' }))
    expect(models).toMatchObject([{ id: 'ready', owned_by: 'ovms' }])
    expect(h.gets[0].baseURL).toBe('http://localhost:8000/v1')
  })

  it('lists New API models with their endpoint types', async () => {
    h.bodies['/models'] = { data: [{ id: 'm ', supported_endpoint_types: ['openai'] }] }
    expect(await listProviderModels(provider({ type: 'new-api' }))).toEqual([
      { id: 'm', supported_endpoint_types: ['openai'] }
    ])
  })

  it('reads Ollama tags from the server root and fails on a bad answer', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ models: [{ name: 'llama3' }] }) }))
    vi.stubGlobal('fetch', fetchMock)
    const models = await listProviderModels(provider({ type: 'ollama', apiHost: 'http://localhost:11434/v1' }))
    expect(fetchMock).toHaveBeenCalledWith('http://localhost:11434/api/tags', expect.anything())
    expect(models).toEqual([{ id: 'llama3', object: 'model', owned_by: 'ollama' }])

    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, statusText: 'boom' } as any)
    await expect(listProviderModels(provider({ type: 'ollama' }))).rejects.toThrow('500')
    vi.unstubAllGlobals()
  })
})

describe('other provider families', () => {
  it('lists Anthropic models with the API-key client, also for a provider marked with the removed Claude sign-in', async () => {
    expect(await listProviderModels(provider({ type: 'anthropic' }))).toEqual([
      { id: 'claude-x', display_name: 'Claude X' }
    ])
    await listProviderModels(provider({ type: 'anthropic', authType: 'oauth' } as unknown as Partial<Provider>))
    expect(h.anthropicArgs.map((a) => a.rest)).toEqual([[], []])
    expect(h.anthropicArgs.map((a) => a.params)).toEqual([{ path: '/models' }, { path: '/models' }])
  })

  it('pages through Gemini models with the API version taken from the host', async () => {
    const models = await listProviderModels(
      provider({ type: 'gemini', apiHost: 'https://gl.test/v1beta', extra_headers: { h: '1' } })
    )
    expect(models.map((m: any) => m.name)).toEqual(['models/gemini-a', 'models/gemini-b'])
    expect(h.gemini[0]).toMatchObject({
      vertexai: false,
      apiKey: 'k1',
      apiVersion: 'v1beta',
      httpOptions: { baseUrl: 'https://gl.test', apiVersion: 'v1beta', headers: { h: '1' } }
    })
  })

  it('lists Vertex models with service-account headers, and refuses when Vertex is not set up', async () => {
    await listProviderModels(provider({ type: 'vertexai', apiHost: 'https://vx.test/v1', isVertex: true }))
    expect(h.gemini[0]).toMatchObject({
      vertexai: true,
      project: 'proj',
      location: 'us-central1',
      httpOptions: { apiVersion: 'v1', headers: { Authorization: 'Bearer vertex' }, baseUrl: 'https://vx.test' }
    })
    h.vertexConfigured = false
    await expect(listProviderModels(provider({ type: 'vertexai' }))).rejects.toThrow('VertexAI is not configured')
  })

  it('lists Bedrock on-demand models and inference profiles', async () => {
    const models = await listProviderModels(provider({ id: 'aws-bedrock', type: 'aws-bedrock' }))
    expect(h.bedrockConfig).toEqual({
      region: 'us-east-1',
      token: { token: 'bedrock-key' },
      authSchemePreference: ['httpBearerAuth']
    })
    expect(models).toEqual([
      expect.objectContaining({
        id: 'amazon.nova',
        owned_by: 'Amazon',
        group: 'AWS Bedrock',
        isInferenceProfile: false
      }),
      expect.objectContaining({
        id: 'arn:p',
        name: 'Claude (Profile)',
        group: 'AWS Bedrock Profiles',
        isInferenceProfile: true
      })
    ])

    h.bedrockAuth = 'iam'
    await listProviderModels(provider({ type: 'aws-bedrock' }))
    expect(h.bedrockConfig).toEqual({ region: 'us-east-1', credentials: { accessKeyId: 'AK', secretAccessKey: 'SK' } })
  })
})
