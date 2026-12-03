/**
 * The provider rules in plain assertions: which AI SDK provider an EasyIdea provider maps to, how
 * hosts are normalised, and the settings that differ per family. The characterisation suites in
 * aiCore/__tests__ hold the complete recorded outputs.
 */
import type { Model, Provider } from '@renderer/types'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  state: {
    settings: { openAI: { streamOptions: { includeUsage: undefined as boolean | undefined } } },
    copilot: { defaultHeaders: {} as Record<string, string> },
    llm: {
      settings: { vertexai: { projectId: '', location: '', serviceAccount: { clientEmail: '', privateKey: '' } } }
    }
  }
}))

vi.mock('@renderer/store', () => ({ default: { getState: () => h.state } }))
vi.mock('@renderer/services/ProviderService', () => ({ getProviderById: () => undefined }))
vi.mock('@renderer/services/AssistantService', () => ({ getProviderByModel: vi.fn() }))

import { COPILOT_DEFAULT_HEADERS } from '../constants'
import { getAiSdkProviderId } from '../factory'
import { adaptProvider, providerToAiSdkConfig } from '../providerConfig'

const provider = (extra: Partial<Provider>): Provider =>
  ({
    id: 'mine',
    name: 'Mine',
    type: 'openai',
    apiKey: 'k',
    apiHost: 'https://mine.test',
    models: [],
    ...extra
  }) as Provider
const model = (id: string, extra: Partial<Model> = {}): Model => ({
  id,
  name: id,
  provider: 'mine',
  group: 'g',
  ...extra
})

beforeAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 0))
})

beforeEach(() => {
  h.state.settings.openAI.streamOptions.includeUsage = undefined
})

describe('getAiSdkProviderId', () => {
  it.each([
    [{ id: 'gemini', type: 'gemini' }, 'google'],
    [{ id: 'grok', type: 'openai' }, 'xai'],
    [{ id: 'tokenflux', type: 'openai' }, 'openrouter'],
    [{ id: 'vertex-x', type: 'vertexai' }, 'google-vertex'],
    [{ id: 'x', type: 'aws-bedrock' }, 'bedrock'],
    [{ id: 'azure-anthropic', type: 'anthropic' }, 'azure-anthropic'],
    [{ id: 'unknown-provider', type: 'unknown-type' }, 'unknown-provider'],
    [{ id: 'proxy', type: 'openai', apiHost: 'https://api.openai.com/v1' }, 'openai-chat']
  ])('%o maps to %s', (fields, expected) => {
    expect(getAiSdkProviderId(provider(fields as Partial<Provider>))).toBe(expected)
  })

  it('picks the Azure API by version', () => {
    const azure = (apiVersion: string) => provider({ type: 'azure-openai', apiVersion })
    expect(getAiSdkProviderId(azure('2024-02-15'))).toBe('azure')
    expect(getAiSdkProviderId(azure('v1'))).toBe('azure-responses')
    expect(getAiSdkProviderId(azure('preview'))).toBe('azure-responses')
  })
})

describe('adaptProvider', () => {
  it('keeps EasyIdea and Perplexity hosts without a version, adds /v1 elsewhere', () => {
    expect(adaptProvider({ provider: provider({ id: 'easyidea', apiHost: 'https://e.test' }) }).apiHost).toBe(
      'https://e.test'
    )
    expect(adaptProvider({ provider: provider({ id: 'perplexity', apiHost: 'https://p.test' }) }).apiHost).toBe(
      'https://p.test'
    )
    expect(adaptProvider({ provider: provider({}) }).apiHost).toBe('https://mine.test/v1')
    expect(adaptProvider({ provider: provider({ apiHost: 'https://mine.test/raw#' }) }).apiHost).toBe(
      'https://mine.test/raw'
    )
  })

  it('sends Claude models of Azure OpenAI to the Anthropic endpoint', () => {
    const azure = provider({ id: 'azure-openai', type: 'azure-openai', apiHost: 'https://r.services.ai.azure.com/' })
    const adapted = adaptProvider({ provider: azure, model: model('claude-sonnet-4-5') })
    expect(adapted).toMatchObject({ id: 'azure-anthropic', type: 'anthropic' })
    expect(adapted.apiHost).toContain('/anthropic/v1')
  })

  it('does not change the provider it was given', () => {
    const original = provider({ type: 'new-api' })
    adaptProvider({ provider: original, model: model('m', { endpoint_type: 'anthropic' }) })
    expect(original.type).toBe('new-api')
  })
})

describe('providerToAiSdkConfig', () => {
  it('Azure: dated versions address deployments, v1 and preview do not', () => {
    const azure = (apiVersion: string) =>
      provider({ id: 'azure-openai', type: 'azure-openai', apiHost: 'https://r.openai.azure.com/openai', apiVersion })
    const dated = providerToAiSdkConfig(azure('2024-02-15-preview'), model('gpt-4o'))
    expect(dated.providerId).toBe('azure')
    expect(dated.options).toMatchObject({ apiVersion: '2024-02-15-preview', useDeploymentBasedUrls: true })
    const v1 = providerToAiSdkConfig(azure('v1'), model('gpt-4o'))
    expect(v1.providerId).toBe('azure-responses')
    expect(v1.options.useDeploymentBasedUrls).toBeUndefined()
  })

  it('Copilot: the Copilot client headers, then the stored ones, then the provider own', () => {
    h.state.copilot.defaultHeaders = { 'Editor-Version': 'stored' }
    const copilot = provider({
      id: 'copilot',
      apiHost: 'https://api.githubcopilot.com',
      extra_headers: { 'X-Own': '1' }
    })
    const config = providerToAiSdkConfig(copilot, model('gpt-4o'))
    expect(config.providerId).toBe('github-copilot-openai-compatible')
    expect(config.options.headers).toEqual({ ...COPILOT_DEFAULT_HEADERS, 'Editor-Version': 'stored', 'X-Own': '1' })
  })

  it('passes the usage setting only to providers that accept stream options', () => {
    h.state.settings.openAI.streamOptions.includeUsage = true
    expect(providerToAiSdkConfig(provider({}), model('gpt-4o')).options.includeUsage).toBe(true)
    const refusing = provider({ apiOptions: { isNotSupportStreamOptions: true } })
    expect(providerToAiSdkConfig(refusing, model('gpt-4o')).options.includeUsage).toBeUndefined()
  })

  it('Vertex AI without its setup cannot be configured', () => {
    expect(() =>
      providerToAiSdkConfig(provider({ id: 'vertexai', type: 'vertexai' }), model('gemini-2.5-pro'))
    ).toThrow('VertexAI is not configured')
  })
})
