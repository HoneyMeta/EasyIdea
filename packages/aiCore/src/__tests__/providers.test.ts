/**
 * The provider side used by the renderer: the base provider ids, registering extra provider configs
 * (with aliases and lazy imports), creating providers, the settings factory and the private key helper.
 */
import { describe, expect, expectTypeOf, it, vi } from 'vitest'

import * as providers from '../core/providers'

const BASE_IDS = [
  'openai',
  'openai-chat',
  'openai-compatible',
  'anthropic',
  'google',
  'xai',
  'azure',
  'azure-responses',
  'deepseek',
  'openrouter',
  'easyidea',
  'easyidea-chat'
] as const

let unique = 0
const uid = (prefix: string) => `${prefix}-${++unique}-${Date.now()}`

describe('provider ids', () => {
  it('can create every base provider without registering it', () => {
    for (const id of BASE_IDS) expect(providers.hasProviderConfig(id)).toBe(true)
    expect(providers.hasProviderConfig('gemini')).toBe(false)
    expectTypeOf<providers.BaseProviderId>().toEqualTypeOf<(typeof BASE_IDS)[number]>()
  })
})

describe('provider configs', () => {
  it('registers configs with aliases and resolves them', async () => {
    const id = uid('custom')
    const alias = `${id}-alias`
    const creator = vi.fn((options: any) => ({ made: options }))
    expect(
      providers.registerMultipleProviderConfigs([
        { id, name: 'Custom', creator, aliases: [alias], supportsImageGeneration: false }
      ])
    ).toBe(1)

    expect(providers.hasProviderConfig(id)).toBe(true)
    expect(providers.hasProviderConfig(alias)).toBe(false)
    expect(providers.hasProviderConfigByAlias(alias)).toBe(true)
    expect(providers.hasProviderConfigByAlias(id)).toBe(true)
    expect(providers.hasProviderConfigByAlias(uid('missing'))).toBe(false)
    expect(providers.resolveProviderConfigId(alias)).toBe(id)
    expect(providers.resolveProviderConfigId('nobody')).toBe('nobody')

    await expect(providers.createProvider(alias, { apiKey: 'k' })).resolves.toEqual({ made: { apiKey: 'k' } })
    expect(creator).toHaveBeenCalledWith({ apiKey: 'k' })
  })

  it('counts only configs that have an id and a name', () => {
    const creator = () => ({})
    const configs: any[] = [
      { id: '', name: 'no id', creator },
      { id: uid('no-name'), name: '', creator },
      null,
      { id: uid('fine'), name: 'Fine', creator }
    ]
    expect(providers.registerMultipleProviderConfigs(configs)).toBe(1)
    expect(providers.registerMultipleProviderConfigs([])).toBe(0)
  })

  it('lets a later config replace an earlier one with the same id', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const id = uid('twice')
    providers.registerMultipleProviderConfigs([
      { id, name: 'One', creator: () => 'one', supportsImageGeneration: false }
    ])
    providers.registerMultipleProviderConfigs([
      { id, name: 'Two', creator: () => 'two', supportsImageGeneration: false }
    ])
    await expect(providers.createProvider(id, {})).resolves.toBe('two')
  })

  it('imports the creator lazily', async () => {
    const id = uid('lazy')
    const makeIt = vi.fn((options: any) => ({ lazy: options.apiKey }))
    const load = vi.fn(async () => ({ makeIt }))
    providers.registerMultipleProviderConfigs([
      { id, name: 'Lazy', import: load, creatorFunctionName: 'makeIt', supportsImageGeneration: false }
    ])
    expect(load).not.toHaveBeenCalled()
    await expect(providers.createProvider(id, { apiKey: 'z' })).resolves.toEqual({ lazy: 'z' })
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('fails clearly when a provider cannot be created', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(providers.createProvider(uid('unknown'), {})).rejects.toThrow(
      /^ProviderConfig not found for id: unknown-/
    )

    const wrongName = uid('wrong-name')
    providers.registerMultipleProviderConfigs([
      {
        id: wrongName,
        name: 'X',
        import: async () => ({ other: () => ({}) }),
        creatorFunctionName: 'makeIt',
        supportsImageGeneration: false
      }
    ])
    await expect(providers.createProvider(wrongName, {})).rejects.toThrow(
      'Creator function "makeIt" not found in imported module'
    )

    const nothing = uid('nothing')
    providers.registerMultipleProviderConfigs([{ id: nothing, name: 'X' } as any])
    await expect(providers.createProvider(nothing, {})).rejects.toThrow(
      'No valid creator method provided in ProviderConfig'
    )

    const throwing = uid('throwing')
    const failure = new Error('creator failed')
    providers.registerMultipleProviderConfigs([
      {
        id: throwing,
        name: 'X',
        creator: () => {
          throw failure
        },
        supportsImageGeneration: false
      }
    ])
    await expect(providers.createProvider(throwing, {})).rejects.toBe(failure)
  })
})

describe('base providers', () => {
  const settings: Record<string, any> = {
    'openai-compatible': { name: 'compat', baseURL: 'http://localhost:1/v1', apiKey: 'k' },
    azure: { apiKey: 'k', resourceName: 'res' },
    'azure-responses': { apiKey: 'k', resourceName: 'res' }
  }

  it.each(BASE_IDS)('creates %s with the expected language model', async (id) => {
    const provider: any = await providers.createProvider(id, settings[id] ?? { apiKey: 'k' })
    const model = provider.languageModel('some-model')
    expect({ provider: model.provider, modelId: model.modelId }).toMatchSnapshot()
  })

  it('routes the chat variants to the chat API', async () => {
    const chat: any = await providers.createProvider('openai-chat', { apiKey: 'k' })
    expect(chat.languageModel('m').provider).toBe('openai.chat')
    const responses: any = await providers.createProvider('azure-responses', settings.azure)
    expect(responses.languageModel('m').provider).toBe('azure.responses')
    const easyChat: any = await providers.createProvider('easyidea-chat', { apiKey: 'k' })
    expect(easyChat.languageModel('m').provider).toBe('easyidea.openai-chat')
  })

  it('keeps the other model kinds of the chat variants', async () => {
    const chat: any = await providers.createProvider('openai-chat', { apiKey: 'k' })
    expect(chat.imageModel('dall-e-3').provider).toBe('openai.image')
    expect(chat.textEmbeddingModel('e').provider).toBe('openai.embedding')
    const easyChat: any = await providers.createProvider('easyidea-chat', { apiKey: 'k' })
    expect(easyChat.imageModel('img').provider).toBe('easyidea.image')
  })
})

describe('providers.ProviderConfigFactory', () => {
  it('copies key and base URL only when they are set', () => {
    expect(providers.ProviderConfigFactory.fromProvider('openai', { apiKey: 'k', baseURL: 'https://x/v1' })).toEqual({
      apiKey: 'k',
      baseURL: 'https://x/v1'
    })
    expect(providers.ProviderConfigFactory.fromProvider('openai', { apiKey: '', baseURL: '' })).toEqual({})
  })

  it('merges option headers and copies every other option', () => {
    const options = { headers: { 'X-A': '1' }, name: 'copilot', includeUsage: true }
    const result: any = providers.ProviderConfigFactory.fromProvider(
      'github-copilot-openai-compatible',
      { apiKey: 'k' },
      options
    )
    expect(result).toEqual({ apiKey: 'k', headers: { 'X-A': '1' }, name: 'copilot', includeUsage: true })
    expect(result.headers).not.toBe(options.headers)
    expect(options).toEqual({ headers: { 'X-A': '1' }, name: 'copilot', includeUsage: true })
  })

  it('lets options override the key and leaves out headers that are not set', () => {
    expect(
      providers.ProviderConfigFactory.fromProvider('x', { apiKey: 'a' }, { apiKey: 'b', headers: undefined })
    ).toEqual({
      apiKey: 'b'
    })
    expect(providers.ProviderConfigFactory.fromProvider('x', { apiKey: 'a' }, {})).toEqual({ apiKey: 'a' })
  })

  it('takes apiVersion and resourceName from the provider for azure only', () => {
    expect(
      providers.ProviderConfigFactory.fromProvider('azure', { apiKey: 'k', apiVersion: 'v1', resourceName: 'r' } as any)
    ).toEqual({ apiKey: 'k', apiVersion: 'v1', resourceName: 'r' })
    expect(providers.ProviderConfigFactory.fromProvider('azure', { apiKey: 'k', apiVersion: '' } as any)).toEqual({
      apiKey: 'k'
    })
    expect(providers.ProviderConfigFactory.fromProvider('openai', { apiKey: 'k', apiVersion: 'v1' } as any)).toEqual({
      apiKey: 'k'
    })
    expect(
      providers.ProviderConfigFactory.fromProvider('azure', { apiKey: 'k', apiVersion: 'v1' } as any, {
        apiVersion: 'v2'
      })
    ).toEqual({ apiKey: 'k', apiVersion: 'v2' })
  })

  it('builds OpenAI-compatible settings from a base URL and key', () => {
    expect(providers.ProviderConfigFactory.createOpenAICompatible('https://h/v1', 'k')).toEqual({
      baseURL: 'https://h/v1',
      apiKey: 'k'
    })
    expect(providers.ProviderConfigFactory.createOpenAICompatible('https://h/v1', '')).toEqual({
      baseURL: 'https://h/v1',
      apiKey: ''
    })
  })
})

describe('providers.formatPrivateKey', () => {
  const body = 'A'.repeat(70) + 'B'.repeat(10)
  const wrapped = `-----BEGIN PRIVATE KEY-----\n${'A'.repeat(64)}\n${'A'.repeat(6)}${'B'.repeat(10)}\n-----END PRIVATE KEY-----`

  it('rewraps a PEM key at 64 characters', () => {
    const messy = `  -----BEGIN PRIVATE KEY-----\n${body.slice(0, 30)}\n\n  ${body.slice(30)}  \n-----END PRIVATE KEY-----\n`
    expect(providers.formatPrivateKey(messy)).toBe(wrapped)
  })

  it('turns escaped newlines from JSON into real ones', () => {
    expect(providers.formatPrivateKey(`-----BEGIN PRIVATE KEY-----\\n${body}\\n-----END PRIVATE KEY-----`)).toBe(
      wrapped
    )
  })

  it('adds the PEM markers to a bare key', () => {
    expect(providers.formatPrivateKey(` ${body.slice(0, 40)}\n${body.slice(40)} `)).toBe(wrapped)
    expect(providers.formatPrivateKey(`-----BEGIN RSA PRIVATE KEY-----${body}`)).toBe(wrapped)
  })

  it('rejects keys it cannot use', () => {
    expect(() => providers.formatPrivateKey('')).toThrow('Private key must be a non-empty string')
    expect(() => providers.formatPrivateKey(undefined as any)).toThrow('Private key must be a non-empty string')
    expect(() => providers.formatPrivateKey('   ')).toThrow('Private key content is empty after cleaning')
    expect(() => providers.formatPrivateKey('not*base64')).toThrow(
      'Private key contains invalid characters (not valid Base64)'
    )
    expect(() => providers.formatPrivateKey('-----BEGIN PRIVATE KEY-----\n-----END PRIVATE KEY-----')).toThrow(
      'Invalid PEM format: missing BEGIN/END markers or key content'
    )
    expect(() => providers.formatPrivateKey(`-----BEGIN PRIVATE KEY-----${body}-----END PRIVATE KEY-----`)).toThrow(
      'Invalid PEM format: missing BEGIN/END markers or key content'
    )
  })
})
