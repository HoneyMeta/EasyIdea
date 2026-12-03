/**
 * Provider capability checks. Built-in ("system") providers are known by
 * id; custom providers can override most checks through `apiOptions`.
 */
import type { AzureOpenAIProvider, ProviderType, VertexProvider } from '@renderer/types'
import { isSystemProvider, type Provider, type SystemProviderId, SystemProviderIds } from '@renderer/types'

const idIn = (ids: readonly string[], provider: Provider) => ids.includes(provider.id)
const typeIn = (types: readonly string[], provider: Provider) => types.includes(provider.type)

/** Azure deployments on the `preview`/`v1` API versions use the Responses API. */
export const isAzureResponsesEndpoint = ({ apiVersion }: AzureOpenAIProvider) =>
  apiVersion === 'preview' || apiVersion === 'v1'

const NO_DEVELOPER_ROLE: readonly SystemProviderId[] = ['poe', 'qiniu']

/** OpenAI-style `developer` role: on by option, or for built-in providers not known to reject it. */
export const isSupportDeveloperRoleProvider = (provider: Provider) =>
  provider.apiOptions?.isSupportDeveloperRole === true ||
  (isSystemProvider(provider) && !idIn(NO_DEVELOPER_ROLE, provider))

const NO_STREAM_OPTIONS: readonly SystemProviderId[] = ['mistral']

export const isSupportStreamOptionsProvider = (provider: Provider) =>
  provider.apiOptions?.isNotSupportStreamOptions !== true && !idIn(NO_STREAM_OPTIONS, provider)

/** Local/OSS servers that ignore Qwen3's `enable_thinking` switch. */
const NO_ENABLE_THINKING: readonly SystemProviderId[] = ['ollama', 'lmstudio', 'nvidia', 'gpustack']

export const isSupportEnableThinkingProvider = (provider: Provider) =>
  provider.apiOptions?.isNotSupportEnableThinking !== true && !idIn(NO_ENABLE_THINKING, provider)

/** Built-in providers accepting `service_tier` (AWS Bedrock not yet supported upstream). */
const SERVICE_TIER_PROVIDERS: readonly SystemProviderId[] = ['openai', 'azure-openai', 'groq']

export const isSupportServiceTierProvider = (provider: Provider) => {
  if (provider.apiOptions?.isSupportServiceTier === true || isAzureOpenAIProvider(provider)) return true
  return isSystemProvider(provider) && idIn(SERVICE_TIER_PROVIDERS, provider)
}

const NO_VERBOSITY: readonly SystemProviderId[] = ['groq']

export const isSupportVerbosityProvider = (provider: Provider) =>
  provider.apiOptions?.isNotSupportVerbosity !== true && !idIn(NO_VERBOSITY, provider)

/** Provider types with a native URL-context tool. */
const URL_CONTEXT_TYPES: readonly ProviderType[] = ['gemini', 'vertexai', 'anthropic', 'azure-openai', 'new-api']

export const isSupportUrlContextProvider = (provider: Provider) => typeIn(URL_CONTEXT_TYPES, provider)

export const isNewApiProvider = (provider: Provider) => provider.id === 'new-api' || provider.type === 'new-api'

/** EasyIdea's own providers: the built-in ids or any provider running in an EasyIdea mode. */
export const isEasyIdeaProvider = (provider: Provider): boolean =>
  provider.id === 'easyidea' || provider.id === 'easyidea-enterprise' || !!provider.easyideaMode

export const isPerplexityProvider = (provider: Provider): boolean => provider.id === 'perplexity'

/** Types spoken through the OpenAI Chat Completions client. */
export const isOpenAICompatibleProvider = (provider: Provider): boolean =>
  typeIn(['openai', 'new-api', 'mistral'], provider)

export const isAzureOpenAIProvider = (provider: Provider): provider is AzureOpenAIProvider =>
  provider.type === 'azure-openai'

/** OpenAI proper, i.e. the Responses API type. */
export const isOpenAIProvider = (provider: Provider): boolean => provider.type === 'openai-response'

export const isVertexProvider = (provider: Provider): provider is VertexProvider => provider.type === 'vertexai'

export const isAwsBedrockProvider = (provider: Provider): boolean => provider.type === 'aws-bedrock'

export const isAnthropicProvider = (provider: Provider): boolean => provider.type === 'anthropic'

export const isGeminiProvider = (provider: Provider): boolean => provider.type === 'gemini'

export const isAIGatewayProvider = (provider: Provider): boolean => provider.type === 'gateway'

export const isOllamaProvider = (provider: Provider): boolean => provider.type === 'ollama'

/** Built-in providers that authenticate without an API key. */
export const NOT_SUPPORT_API_KEY_PROVIDERS: readonly SystemProviderId[] = [
  'ollama',
  'lmstudio',
  'vertexai',
  'aws-bedrock',
  'copilot'
]

/** Provider types that authenticate without an API key. */
export const NOT_SUPPORT_API_KEY_PROVIDER_TYPES: readonly ProviderType[] = ['vertexai', 'aws-bedrock']

/**
 * Can this provider serve as the default model's provider right now?
 * Copilot needs a completed login; EasyIdea modes and key-less providers are
 * always ready; everything else needs a non-blank API key.
 */
export function isProviderConfiguredForDefaultModel(provider: Provider): boolean {
  if (provider.id === SystemProviderIds.copilot) return provider.isAuthed === true
  if (provider.easyideaMode === 'personal' || provider.easyideaMode === 'enterprise') return true
  if (typeIn(NOT_SUPPORT_API_KEY_PROVIDER_TYPES, provider)) return true
  if (isSystemProvider(provider) && idIn(NOT_SUPPORT_API_KEY_PROVIDERS, provider)) return true
  return typeof provider.apiKey === 'string' && provider.apiKey.trim() !== ''
}

/** Anthropic prompt caching (incl. the 1-hour TTL) is available through these providers. */
export const isSupportAnthropicPromptCacheProvider = (provider: Provider) =>
  [isAnthropicProvider, isNewApiProvider, isAzureOpenAIProvider].some((check) => check(provider)) ||
  provider.id === SystemProviderIds.aihubmix
