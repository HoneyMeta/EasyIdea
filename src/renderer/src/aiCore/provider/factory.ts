/**
 * Which AI SDK provider serves an EasyIdea provider, and creating it through ai-core. The extra
 * provider configs (providerInitialization) are registered when this module loads.
 */
import * as registry from '@easyidea/ai-core/provider'
import { loggerService } from '@logger'
import type { Provider } from '@renderer/types'
import { isAzureOpenAIProvider, isAzureResponsesEndpoint } from '@renderer/utils/provider'
import type { Provider as AiSdkProvider } from 'ai'

import type { AiSdkConfig } from '../types'
import { initializeNewProviders } from './providerInitialization'

const log = loggerService.withContext('ProviderFactory')

initializeNewProviders()

const COPILOT_SDK_ID = 'github-copilot-openai-compatible'

/** EasyIdea ids and types whose AI SDK provider has another name. */
const RENAMED = new Map<string, registry.ProviderId>([
  ['gemini', 'google'],
  ['azure-openai', 'azure'],
  ['openai-response', 'openai'],
  ['grok', 'xai'],
  ['copilot', COPILOT_SDK_ID],
  // TokenFlux speaks the OpenRouter API
  ['tokenflux', 'openrouter']
])

/** The AI SDK provider id for an id or type, through the renames and the registered aliases. */
function sdkIdOf(name: string): string | undefined {
  const renamed = RENAMED.get(name)
  if (renamed) return renamed
  return registry.hasProviderConfigByAlias(name) ? registry.resolveProviderConfigId(name) : undefined
}

/**
 * The AI SDK provider id for a provider: Azure OpenAI by its API version; otherwise by the
 * provider's id, then its type (except the generic 'openai' type); an unknown provider on
 * api.openai.com uses OpenAI's Chat Completions provider; anything else keeps its own id.
 */
export const getAiSdkProviderId = (provider: Provider): string => {
  if (isAzureOpenAIProvider(provider)) return isAzureResponsesEndpoint(provider) ? 'azure-responses' : 'azure'
  const byId = sdkIdOf(provider.id)
  if (byId) return byId
  const byType = provider.type === 'openai' ? undefined : sdkIdOf(provider.type)
  if (byType) return byType
  return provider.apiHost.includes('api.openai.com') ? 'openai-chat' : provider.id
}

/** The id ai-core creates: OpenAI-style providers whose API mode differs from their default get a variant. */
function variantFor({ providerId, options }: AiSdkConfig): string {
  const mode = (options as { mode?: string } | undefined)?.mode
  if (mode === 'chat' && (providerId === 'openai' || providerId === 'easyidea')) return `${providerId}-chat`
  if (mode === 'responses' && providerId === 'azure') return 'azure-responses'
  return providerId
}

/**
 * Creates the AI SDK provider for a config. The config's providerId is switched to the variant that
 * was created (for example 'openai' in chat mode becomes 'openai-chat'). Throws when ai-core cannot
 * create it.
 */
export const createAiSdkProvider = async (config: AiSdkConfig): Promise<AiSdkProvider | null> => {
  config.providerId = variantFor(config)
  try {
    const created = await registry.createProvider(config.providerId, config.options)
    log.debug('Created the AI SDK provider', { providerId: config.providerId })
    return created
  } catch (error) {
    log.error('Could not create the AI SDK provider', error as Error, { providerId: config.providerId })
    throw error
  }
}
