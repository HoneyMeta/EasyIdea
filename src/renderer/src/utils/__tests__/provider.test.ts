import { type AzureOpenAIProvider, type Provider, SystemProviderIds } from '@renderer/types'
import { describe, expect, it, vi } from 'vitest'

import * as caps from '../provider'

vi.mock('@renderer/store/settings', () => ({ default: (state = { settings: {} }) => state }))
vi.mock('@renderer/services/AssistantService', () => ({
  getProviderByModel: vi.fn(),
  getAssistantSettings: vi.fn(),
  getDefaultAssistant: vi.fn().mockReturnValue({ id: 'default', name: 'Default', prompt: '', settings: {} })
}))

const custom = (extra: Partial<Provider> = {}): Provider => ({
  id: 'custom',
  type: 'openai',
  name: 'Custom Provider',
  apiKey: 'key',
  apiHost: 'https://api.example.com',
  models: [],
  ...extra
})
const builtIn = (extra: Partial<Provider> = {}): Provider =>
  custom({ id: SystemProviderIds.openai, isSystem: true, ...extra })

describe('request feature support', () => {
  it('developer role: by option, or built-in providers except poe/qiniu', () => {
    expect(caps.isSupportDeveloperRoleProvider(custom({ apiOptions: { isSupportDeveloperRole: true } }))).toBe(true)
    expect(caps.isSupportDeveloperRoleProvider(custom())).toBe(false)
    expect(caps.isSupportDeveloperRoleProvider(builtIn())).toBe(true)
    expect(caps.isSupportDeveloperRoleProvider(builtIn({ id: SystemProviderIds.poe }))).toBe(false)
  })

  it('stream options and enable_thinking: on unless disabled or excluded', () => {
    expect(caps.isSupportStreamOptionsProvider(custom())).toBe(true)
    expect(caps.isSupportStreamOptionsProvider(custom({ apiOptions: { isNotSupportStreamOptions: true } }))).toBe(false)
    expect(caps.isSupportStreamOptionsProvider(builtIn({ id: SystemProviderIds.mistral }))).toBe(false)
    expect(caps.isSupportEnableThinkingProvider(custom())).toBe(true)
    expect(caps.isSupportEnableThinkingProvider(custom({ apiOptions: { isNotSupportEnableThinking: true } }))).toBe(
      false
    )
    expect(caps.isSupportEnableThinkingProvider(builtIn({ id: SystemProviderIds.nvidia }))).toBe(false)
  })

  it('service tier: by option, Azure type, or openai/azure/groq built-ins', () => {
    expect(caps.isSupportServiceTierProvider(custom({ apiOptions: { isSupportServiceTier: true } }))).toBe(true)
    expect(caps.isSupportServiceTierProvider(custom({ type: 'azure-openai' }))).toBe(true)
    expect(caps.isSupportServiceTierProvider(builtIn())).toBe(true)
    expect(caps.isSupportServiceTierProvider(builtIn({ id: SystemProviderIds.github }))).toBe(false)
    expect(caps.isSupportServiceTierProvider(custom())).toBe(false)
  })

  it('verbosity: off by option, and always off for groq', () => {
    expect(caps.isSupportVerbosityProvider(custom())).toBe(true)
    expect(caps.isSupportVerbosityProvider(custom({ apiOptions: {} }))).toBe(true)
    expect(caps.isSupportVerbosityProvider(custom({ apiOptions: { isNotSupportVerbosity: false } }))).toBe(true)
    expect(caps.isSupportVerbosityProvider(custom({ apiOptions: { isNotSupportVerbosity: true } }))).toBe(false)
    expect(caps.isSupportVerbosityProvider(builtIn())).toBe(true)
    expect(caps.isSupportVerbosityProvider(builtIn({ id: SystemProviderIds.groq }))).toBe(false)
    expect(
      caps.isSupportVerbosityProvider(
        builtIn({ id: SystemProviderIds.groq, apiOptions: { isNotSupportVerbosity: false } })
      )
    ).toBe(false)
    expect(caps.isSupportVerbosityProvider(builtIn({ apiOptions: { isNotSupportVerbosity: true } }))).toBe(false)
  })

  it('URL context: by provider type only', () => {
    expect(caps.isSupportUrlContextProvider(custom({ type: 'gemini' }))).toBe(true)
    expect(caps.isSupportUrlContextProvider(custom({ type: 'anthropic' }))).toBe(true)
    // EasyIdea speaks the OpenAI-compatible protocol and has no native URL context.
    expect(caps.isSupportUrlContextProvider(builtIn({ id: 'easyidea' as any }))).toBe(false)
    expect(caps.isSupportUrlContextProvider(custom())).toBe(false)
  })

  it('Anthropic prompt cache: anthropic, new-api, aihubmix and Azure', () => {
    expect(caps.isSupportAnthropicPromptCacheProvider(custom({ type: 'anthropic' }))).toBe(true)
    expect(caps.isSupportAnthropicPromptCacheProvider(custom({ type: 'new-api' }))).toBe(true)
    expect(caps.isSupportAnthropicPromptCacheProvider(custom({ id: SystemProviderIds.aihubmix }))).toBe(true)
    expect(caps.isSupportAnthropicPromptCacheProvider(custom({ type: 'azure-openai' }))).toBe(true)
    expect(caps.isSupportAnthropicPromptCacheProvider(custom())).toBe(false)
  })

  it('Azure Responses endpoint for the preview and v1 API versions', () => {
    const azure = (apiVersion: string) => ({ ...custom({ type: 'azure-openai' }), apiVersion }) as AzureOpenAIProvider
    expect(caps.isAzureResponsesEndpoint(azure('preview'))).toBe(true)
    expect(caps.isAzureResponsesEndpoint(azure('v1'))).toBe(true)
    expect(caps.isAzureResponsesEndpoint(azure('2024-06-01'))).toBe(false)
  })
})

describe('provider identity', () => {
  it('recognises providers by id or type', () => {
    expect(caps.isNewApiProvider(custom({ id: SystemProviderIds['new-api'] }))).toBe(true)
    expect(caps.isNewApiProvider(custom({ type: 'new-api' }))).toBe(true)
    expect(caps.isNewApiProvider(custom({ id: 'easyidea' as any }))).toBe(false)
    expect(caps.isEasyIdeaProvider(custom({ id: 'easyidea' }))).toBe(true)
    expect(caps.isEasyIdeaProvider(custom({ easyideaMode: 'personal' }))).toBe(true)
    expect(caps.isEasyIdeaProvider(custom())).toBe(false)
    expect(caps.isPerplexityProvider(custom({ id: SystemProviderIds.perplexity }))).toBe(true)
    expect(caps.isPerplexityProvider(custom())).toBe(false)
  })

  it.each([
    ['isOpenAICompatibleProvider', ['openai', 'new-api', 'mistral'], 'anthropic'],
    ['isOpenAIProvider', ['openai-response'], 'openai'],
    ['isAzureOpenAIProvider', ['azure-openai'], 'openai'],
    ['isVertexProvider', ['vertexai'], 'openai'],
    ['isAwsBedrockProvider', ['aws-bedrock'], 'openai'],
    ['isAnthropicProvider', ['anthropic'], 'openai'],
    ['isGeminiProvider', ['gemini'], 'openai'],
    ['isAIGatewayProvider', ['gateway'], 'openai'],
    ['isOllamaProvider', ['ollama'], 'openai']
  ] as const)('%s', (check, matching, other) => {
    const test = caps[check] as (provider: Provider) => boolean
    for (const type of matching) expect(test(custom({ type: type as Provider['type'] }))).toBe(true)
    expect(test(custom({ type: other as Provider['type'] }))).toBe(false)
  })
})

describe('default model readiness', () => {
  it('needs a non-blank key, except for EasyIdea modes and key-less providers', () => {
    expect(caps.isProviderConfiguredForDefaultModel(custom({ apiKey: '' }))).toBe(false)
    expect(caps.isProviderConfiguredForDefaultModel(custom({ apiKey: '   ' }))).toBe(false)
    expect(caps.isProviderConfiguredForDefaultModel(custom({ apiKey: 'test-key' }))).toBe(true)
    expect(
      caps.isProviderConfiguredForDefaultModel(
        builtIn({ id: SystemProviderIds.easyidea, easyideaMode: 'personal', apiKey: '' })
      )
    ).toBe(true)
    expect(
      caps.isProviderConfiguredForDefaultModel(
        builtIn({ id: SystemProviderIds['easyidea-enterprise'], easyideaMode: 'enterprise', apiKey: '' })
      )
    ).toBe(true)
    expect(caps.isProviderConfiguredForDefaultModel(builtIn({ id: SystemProviderIds.ollama, apiKey: '' }))).toBe(true)
    expect(caps.isProviderConfiguredForDefaultModel(custom({ type: 'vertexai', apiKey: '' }))).toBe(true)
  })

  it('needs a completed login for Copilot', () => {
    expect(
      caps.isProviderConfiguredForDefaultModel(builtIn({ id: SystemProviderIds.copilot, apiKey: 'k', isAuthed: false }))
    ).toBe(false)
    expect(
      caps.isProviderConfiguredForDefaultModel(builtIn({ id: SystemProviderIds.copilot, apiKey: '', isAuthed: true }))
    ).toBe(true)
  })
})
