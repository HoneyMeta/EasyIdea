/**
 * Characterisation of how a provider becomes an AI SDK provider: the adapted provider, the config built
 * from it, the asynchronous preparation (the Copilot token) and the id and settings the
 * provider factory is finally called with. Recorded on the code inherited from the fork, for every
 * system provider and the custom provider kinds; the rewrite must give deep-equal results.
 */
import type * as ProviderModule from '@easyidea/ai-core/provider'
import { SYSTEM_PROVIDERS } from '@renderer/config/providers'
import type { Model, Provider } from '@renderer/types'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  created: [] as Array<{ id: string; settings: unknown }>,
  state: {
    settings: { openAI: { streamOptions: { includeUsage: undefined as boolean | undefined } } },
    copilot: { defaultHeaders: { 'X-Stored-Copilot': 'kept' } as Record<string, string> },
    llm: {
      settings: {
        vertexai: {
          projectId: 'vx-project',
          location: 'us-east5',
          serviceAccount: { clientEmail: 'robot@vx-project.iam.test', privateKey: 'QUJD\\nREVG\\nR0hJ' }
        },
        awsBedrock: {
          authType: 'iam' as 'iam' | 'apiKey',
          accessKeyId: 'AKIDTEST',
          secretAccessKey: 'secret-test',
          apiKey: 'bedrock-api-key',
          region: 'us-west-2'
        }
      }
    }
  },
  providers: [] as Provider[]
}))

vi.mock('@renderer/store', () => ({
  default: { getState: () => h.state, dispatch: vi.fn(), subscribe: vi.fn() },
  useAppDispatch: vi.fn(),
  useAppSelector: vi.fn()
}))
vi.mock('@renderer/services/ProviderService', () => ({
  getProviderById: (id: string) => h.providers.find((provider) => provider.id === id)
}))
vi.mock('@renderer/services/AssistantService', () => ({
  getProviderByModel: (model: Model) => h.providers.find((provider) => provider.id === model.provider)
}))
vi.mock('@easyidea/ai-core/provider', async (importOriginal) => {
  const actual = await importOriginal<typeof ProviderModule>()
  return {
    ...actual,
    createProvider: vi.fn(async (id: string, settings: unknown) => {
      h.created.push({ id, settings })
      return { id }
    })
  }
})

import { createAiSdkProvider, getAiSdkProviderId } from '../provider/factory'
import {
  adaptProvider,
  isModernSdkSupported,
  prepareSpecialProviderConfig,
  providerToAiSdkConfig
} from '../provider/providerConfig'

/** Deep-equality view: functions become a marker, undefined members disappear. */
function normalize(value: unknown): unknown {
  if (typeof value === 'function') return '[function]'
  if (Array.isArray(value)) return value.map(normalize)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, inner]) => inner !== undefined)
        .map(([key, inner]) => [key, normalize(inner)])
    )
  }
  return value
}

/** JSON with sorted keys, to compare normalized values. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([key, inner]) => `${JSON.stringify(key)}:${stable(inner)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

const same = (a: unknown, b: unknown) => stable(a) === stable(b)

const model = (id: string, provider: string, extra: Partial<Model> = {}): Model => ({
  id,
  name: id,
  provider,
  group: 'test',
  ...extra
})

const withKey = (provider: Provider): Provider => ({ ...provider, apiKey: 'sk-test', models: [] })

const custom = (extra: Partial<Provider>): Provider =>
  ({
    id: 'custom',
    name: 'Custom',
    type: 'openai',
    apiKey: 'sk-custom',
    apiHost: 'https://custom.test',
    models: [],
    isSystem: false,
    ...extra
  }) as Provider

async function describeSetup(provider: Provider, target: Model) {
  h.created = []
  const adapted = adaptProvider({ provider, model: target })
  const record: Record<string, unknown> = {
    sdkId: getAiSdkProviderId(adapted),
    modernSdk: isModernSdkSupported(adapted),
    adapted: { ...adapted, models: undefined }
  }
  try {
    const config = normalize(providerToAiSdkConfig(adapted, target)) as { options: unknown }
    record.config = config
    const live = providerToAiSdkConfig(adapted, target)
    const prepared = normalize(await prepareSpecialProviderConfig(adapted, live)) as { options: unknown }
    record.prepared = same(prepared, config) ? '= config' : prepared
    await createAiSdkProvider(live)
    record.created = (normalize(h.created) as Array<{ id: string; settings: unknown }>).map((call) => ({
      id: call.id,
      settings: same(call.settings, prepared.options) ? '= prepared options' : call.settings
    }))
  } catch (error) {
    record.error = (error as Error).message
  }
  return normalize(record)
}

/** Joins the labels whose results are equal, so a provider that ignores the model appears once. */
function grouped(results: Record<string, unknown>) {
  const groups: Array<{ labels: string[]; result: unknown }> = []
  for (const [label, result] of Object.entries(results)) {
    const group = groups.find((candidate) => same(candidate.result, result))
    if (group) group.labels.push(label)
    else groups.push({ labels: [label], result })
  }
  return Object.fromEntries(groups.map((group) => [group.labels.join(' | '), group.result]))
}

const COMMON_MODELS = ['gpt-4o', 'claude-sonnet-4-5', 'gemini-2.5-pro', 'o3']

beforeAll(async () => {
  // the factory registers the extra provider configs when it is first loaded
  await new Promise((resolve) => setTimeout(resolve, 0))
})

beforeEach(() => {
  h.state.settings.openAI.streamOptions.includeUsage = undefined
  h.state.llm.settings.awsBedrock.authType = 'iam'
  h.providers = SYSTEM_PROVIDERS.map(withKey)
  localStorage.setItem('auth_access_token', 'login-access-token')
  Object.assign(window, {
    api: {
      ...(window as any).api,
      copilot: { getToken: vi.fn(async () => ({ token: 'copilot-session-token' })) }
    }
  })
})

describe('provider setup (recorded)', () => {
  it('covers every system provider', () => {
    expect(SYSTEM_PROVIDERS.length).toBeGreaterThan(50)
  })

  for (const system of SYSTEM_PROVIDERS) {
    it(`system provider ${system.id}`, async () => {
      const provider = withKey(system)
      const results: Record<string, unknown> = {}
      for (const id of COMMON_MODELS) results[id] = await describeSetup(provider, model(id, provider.id))
      expect(grouped(results)).toMatchSnapshot()
    })
  }

  it('aihubmix routes by model family', async () => {
    const provider = withKey(SYSTEM_PROVIDERS.find((p) => p.id === 'aihubmix')!)
    const ids = ['imagen-4', 'gemini-2.5-flash-nothink', 'gemini-2.5-pro-search', 'gemini-embedding-001', 'gpt-4.1']
    const results: Record<string, unknown> = {}
    for (const id of [...ids, 'deepseek-chat']) results[id] = await describeSetup(provider, model(id, 'aihubmix'))
    expect(grouped(results)).toMatchSnapshot()
  })

  it('EasyIdea personal and enterprise providers, by endpoint type', async () => {
    const personal = withKey(SYSTEM_PROVIDERS.find((p) => p.id === 'easyidea')!)
    const enterprise = withKey(SYSTEM_PROVIDERS.find((p) => p.id === 'easyidea-enterprise')!)
    const nonManaged = custom({ id: 'easyidea', name: 'EasyIdea', apiHost: 'https://self.test/api/easyidea' })
    const results: Record<string, unknown> = {}
    for (const [label, provider] of [
      ['personal', personal],
      ['enterprise', enterprise],
      ['unmanaged', nonManaged]
    ] as const) {
      for (const endpoint of [undefined, 'openai', 'anthropic', 'gemini', 'openai-response', 'image-generation']) {
        results[`${label}/${endpoint ?? 'none'}`] = await describeSetup(
          provider,
          model('easy-model', provider.id, endpoint ? { endpoint_type: endpoint as Model['endpoint_type'] } : {})
        )
      }
    }
    localStorage.removeItem('auth_access_token')
    results['personal/logged-out'] = await describeSetup(personal, model('easy-model', 'easyidea'))
    expect(grouped(results)).toMatchSnapshot()
  })

  it('custom OpenAI-compatible providers', async () => {
    const cases: Record<string, Provider> = {
      plain: custom({}),
      versioned: custom({ apiHost: 'https://custom.test/v2' }),
      sharp: custom({ apiHost: 'https://custom.test/api/chat/completions#' }),
      imageEndpoint: custom({ apiHost: 'https://custom.test/v1/images/generations#' }),
      trailingSlash: custom({ apiHost: 'https://custom.test/' }),
      headers: custom({ extra_headers: { 'X-Team': 'blue', 'X-Api-Key': 'own' } }),
      noStreamOptions: custom({ apiOptions: { isNotSupportStreamOptions: true } }),
      noDeveloperRole: custom({ apiOptions: { isNotSupportDeveloperRole: true } }),
      responses: custom({ id: 'custom-resp', type: 'openai-response' }),
      officialHost: custom({ id: 'my-openai', apiHost: 'https://api.openai.com' })
    }
    const results: Record<string, unknown> = {}
    for (const [label, provider] of Object.entries(cases)) {
      for (const id of ['gpt-4o', 'o3', 'gpt-4o-search-preview']) {
        results[`${label}/${id}`] = await describeSetup(provider, model(id, provider.id))
      }
    }
    h.state.settings.openAI.streamOptions.includeUsage = true
    results['includeUsage/on'] = await describeSetup(custom({}), model('gpt-4o', 'custom'))
    h.state.settings.openAI.streamOptions.includeUsage = false
    results['includeUsage/off'] = await describeSetup(custom({}), model('gpt-4o', 'custom'))
    expect(grouped(results)).toMatchSnapshot()
  })

  it('custom Anthropic, Gemini, Ollama, New API and gateway providers', async () => {
    const cases: Record<string, Provider> = {
      anthropic: custom({ id: 'my-claude', type: 'anthropic', apiHost: 'https://claude.test' }),
      anthropicHost: custom({
        id: 'my-claude2',
        type: 'anthropic',
        apiHost: 'https://claude.test',
        anthropicApiHost: 'https://claude-alt.test'
      }),
      gemini: custom({ id: 'my-gemini', type: 'gemini', apiHost: 'https://gem.test' }),
      geminiSharp: custom({ id: 'my-gemini2', type: 'gemini', apiHost: 'https://gem.test/v1beta#' }),
      ollama: custom({ id: 'my-ollama', type: 'ollama', apiHost: 'http://localhost:11434', apiKey: '' }),
      ollamaKey: custom({ id: 'my-ollama2', type: 'ollama', apiHost: 'http://localhost:11434/v1', apiKey: 'ok' }),
      newApi: custom({ id: 'my-newapi', type: 'new-api', apiHost: 'https://newapi.test' }),
      gateway: custom({ id: 'my-gateway', type: 'gateway', apiHost: 'https://ai-gateway.test/v1/ai' })
    }
    const results: Record<string, unknown> = {}
    for (const [label, provider] of Object.entries(cases)) {
      for (const endpoint of [undefined, 'anthropic', 'gemini', 'openai-response', 'openai', 'image-generation']) {
        if (label !== 'newApi' && endpoint) continue
        const target = model(
          label.startsWith('gemini') ? 'gemini-2.5-pro' : 'claude-sonnet-4-5',
          provider.id,
          endpoint ? { endpoint_type: endpoint as Model['endpoint_type'] } : {}
        )
        results[`${label}/${endpoint ?? 'none'}`] = await describeSetup(provider, target)
      }
    }
    expect(grouped(results)).toMatchSnapshot()
  })

  it('Azure OpenAI by API version, with Claude deployments', async () => {
    const results: Record<string, unknown> = {}
    for (const apiVersion of ['2024-10-21', '2025-04-01-preview', 'v1', 'preview', '', '  v1  ']) {
      const provider = custom({
        id: 'azure-openai',
        type: 'azure-openai',
        apiHost: 'https://res.openai.azure.com/',
        apiVersion
      })
      for (const id of ['gpt-4o', 'claude-sonnet-4-5']) {
        results[`${apiVersion || 'none'}/${id}`] = await describeSetup(provider, model(id, 'azure-openai'))
      }
    }
    expect(grouped(results)).toMatchSnapshot()
  })

  it('Vertex AI, configured and not', async () => {
    const vertex = withKey(SYSTEM_PROVIDERS.find((p) => p.id === 'vertexai')!)
    const results: Record<string, unknown> = {}
    for (const id of ['gemini-2.5-pro', 'claude-sonnet-4-5@20250929', 'imagen-4.0-generate-001']) {
      results[`configured/${id}`] = await describeSetup(vertex, model(id, 'vertexai'))
    }
    const key = h.state.llm.settings.vertexai.serviceAccount.privateKey
    h.state.llm.settings.vertexai.serviceAccount.privateKey = ''
    results['unconfigured/gemini-2.5-pro'] = await describeSetup(vertex, model('gemini-2.5-pro', 'vertexai'))
    h.state.llm.settings.vertexai.serviceAccount.privateKey = key
    expect(grouped(results)).toMatchSnapshot()
  })

  it('AWS Bedrock with IAM keys and with an API key', async () => {
    const bedrock = withKey(SYSTEM_PROVIDERS.find((p) => p.id === 'aws-bedrock')!)
    const target = model('anthropic.claude-3-5-sonnet-20241022-v2:0', 'aws-bedrock')
    const iam = await describeSetup(bedrock, target)
    h.state.llm.settings.awsBedrock.authType = 'apiKey'
    const apiKey = await describeSetup(bedrock, target)
    expect({ iam, apiKey }).toMatchSnapshot()
  })

  it('Copilot and Anthropic with an API key', async () => {
    const copilot = withKey(SYSTEM_PROVIDERS.find((p) => p.id === 'copilot')!)
    const anthropic = withKey(SYSTEM_PROVIDERS.find((p) => p.id === 'anthropic')!)
    expect({
      copilot: await describeSetup({ ...copilot, extra_headers: { 'X-Own': 'mine' } }, model('gpt-4o', 'copilot')),
      claudeKey: await describeSetup(
        { ...anthropic, authType: 'apiKey' } as Provider,
        model('claude-opus-4-1', 'anthropic')
      )
    }).toMatchSnapshot()
  })

  it('sets up an Anthropic provider still marked with the removed Claude sign-in like one with an API key', async () => {
    const anthropic = withKey(SYSTEM_PROVIDERS.find((p) => p.id === 'anthropic')!)
    const target = model('claude-opus-4-1', 'anthropic')
    const keyed = (await describeSetup({ ...anthropic, authType: 'apiKey' } as Provider, target)) as any
    const stale = await describeSetup({ ...anthropic, authType: 'oauth' } as unknown as Provider, target)
    expect(stale).toEqual({ ...keyed, adapted: { ...keyed.adapted, authType: 'oauth' } })
    expect(keyed.prepared).toBe('= config')
  })

  it('adapting without a model only formats the host', () => {
    const hosts = SYSTEM_PROVIDERS.map((system) => {
      const adapted = adaptProvider({ provider: withKey(system) })
      return [system.id, adapted.apiHost, adapted.anthropicApiHost ?? null]
    })
    expect(hosts).toMatchSnapshot()
  })

  it('the developer-role fix rewrites developer messages to system ones', async () => {
    const seen: Array<string | undefined> = []
    const original = globalThis.fetch
    globalThis.fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      seen.push(typeof init?.body === 'string' ? init.body : undefined)
      return new Response('{}')
    }) as typeof fetch
    try {
      const config = providerToAiSdkConfig(custom({}), model('gpt-4o', 'custom'))
      const wrapped = (config.options as { fetch?: typeof fetch }).fetch!
      const body = (value: unknown) => ({ method: 'POST', body: JSON.stringify(value) })
      await wrapped('https://x.test', body({ messages: [{ role: 'developer', content: 'a' }, { role: 'user' }] }))
      await wrapped('https://x.test', body({ input: [{ role: 'developer', content: 'b' }], keep: true }))
      await wrapped('https://x.test', body({ messages: [{ role: 'system', content: 'c' }] }))
      await wrapped('https://x.test', { method: 'POST', body: 'not json' })
      await wrapped('https://x.test')
    } finally {
      globalThis.fetch = original
    }
    expect(seen).toMatchSnapshot()
  })
})
