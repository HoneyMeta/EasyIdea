/**
 * Some providers serve several API styles behind one entry. Before a request is built, the provider is
 * re-dressed for the model it will run: another `type`, sometimes another host or id.
 *
 * - New API: the model's `endpoint_type` names the API style.
 * - AiHubMix: Claude models speak Anthropic, Gemini/Imagen models go to its Gemini host, OpenAI chat
 *   models use the Responses API; every request carries AiHubMix's app code.
 * - Vertex AI and Azure OpenAI: Claude models are served by their Anthropic endpoints.
 */
import { isOpenAILLMModel } from '@renderer/config/models'
import { isSystemProvider, type Model, type Provider, type ProviderType } from '@renderer/types'
import { isAzureOpenAIProvider, isNewApiProvider } from '@renderer/utils/provider'

const isClaude = (model: Model) => model.id.toLowerCase().startsWith('claude')

/** API style per New API endpoint type; endpoint types not listed leave the provider as it is. */
const NEW_API_TYPES: Record<string, ProviderType> = {
  anthropic: 'anthropic',
  gemini: 'gemini',
  'openai-response': 'openai-response',
  openai: 'openai',
  'image-generation': 'openai'
}

function forNewApi(provider: Provider, model: Model): Provider {
  const type = model.endpoint_type ? NEW_API_TYPES[model.endpoint_type] : undefined
  return type ? { ...provider, type } : provider
}

const AIHUBMIX_GEMINI_HOST = 'https://aihubmix.com/gemini'

/** Gemini and Imagen models, except the -nothink / -search variants and embeddings. */
function isAiHubMixGeminiModel(model: Model) {
  const id = model.id
  const lower = id.toLowerCase()
  const family = lower.startsWith('gemini') || lower.startsWith('imagen')
  return family && !id.endsWith('-nothink') && !id.endsWith('-search') && !id.includes('embedding')
}

function forAiHubMix(provider: Provider, model: Model): Provider {
  if (isClaude(model)) return { ...provider, type: 'anthropic' }
  if (isAiHubMixGeminiModel(model)) return { ...provider, type: 'gemini', apiHost: AIHUBMIX_GEMINI_HOST }
  if (isOpenAILLMModel(model)) return { ...provider, type: 'openai-response' }
  return { ...provider }
}

/** The provider as it should be used for `model`; a provider without special routing is returned as is. */
export function routeProviderForModel(provider: Provider, model: Model): Provider {
  if (isNewApiProvider(provider)) return forNewApi(provider, model)
  if (isSystemProvider(provider) && provider.id === 'aihubmix') return forAiHubMix(provider, model)
  if (isSystemProvider(provider) && provider.id === 'vertexai') {
    return isClaude(model) ? { ...provider, id: 'google-vertex-anthropic' } : provider
  }
  if (isAzureOpenAIProvider(provider) && isClaude(model)) {
    // Claude in Microsoft Foundry: the Anthropic API under the resource's host
    return { ...provider, type: 'anthropic', apiHost: `${provider.apiHost}anthropic/v1`, id: 'azure-anthropic' }
  }
  return provider
}
