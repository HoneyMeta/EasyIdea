import type OpenAI from '@easyidea/openai'
import type { Model } from '@types'
import * as z from 'zod'

import type { OpenAIVerbosity } from './aiCoreTypes'
import type { EasyIdeaMode } from './enterprise'

/** Turns a list of string literals into a frozen `{ value: value }` lookup table. */
const lookupOf = <const T extends string>(values: readonly T[]): { readonly [K in T]: K } =>
  Object.freeze(Object.fromEntries(values.map((value) => [value, value]))) as { readonly [K in T]: K }

// ---------------------------------------------------------------------------------------------
// Wire protocol
// ---------------------------------------------------------------------------------------------

/** The protocol a provider speaks; stored as `provider.type`, also accepted by the API server. */
const PROVIDER_TYPES = [
  'openai',
  'openai-response',
  'anthropic',
  'gemini',
  'azure-openai',
  'vertexai',
  'mistral',
  'aws-bedrock',
  'vertex-anthropic',
  'new-api',
  'gateway',
  'ollama'
] as const

export const ProviderTypeSchema = z.enum(PROVIDER_TYPES)

export type ProviderType = (typeof PROVIDER_TYPES)[number]

// ---------------------------------------------------------------------------------------------
// Request tuning
// ---------------------------------------------------------------------------------------------

/**
 * Request features an OpenAI-compatible backend may reject. A flag left unset counts as
 * "supported". `isSupportDeveloperRole` and `isSupportServiceTier` replace the older negative
 * `isNotSupportDeveloperRole` / `isNotSupportServiceTier`, which are still read from old data.
 * The others cover array-shaped message content, `stream_options`, `enable_thinking`, the
 * `api-version` query parameter and `verbosity`.
 */
type ApiFeatureFlag =
  | 'isNotSupportArrayContent'
  | 'isNotSupportStreamOptions'
  | 'isNotSupportDeveloperRole'
  | 'isSupportDeveloperRole'
  | 'isNotSupportServiceTier'
  | 'isSupportServiceTier'
  | 'isNotSupportEnableThinking'
  | 'isNotSupportAPIVersion'
  | 'isNotSupportVerbosity'

export type ProviderApiOptions = { [Flag in ApiFeatureFlag]?: boolean }

/** Flags that versions before `apiOptions` existed kept on the provider itself. */
type LegacyProviderFlags = Pick<
  ProviderApiOptions,
  'isNotSupportArrayContent' | 'isNotSupportStreamOptions' | 'isNotSupportDeveloperRole' | 'isNotSupportServiceTier'
>

/**
 * OpenAI `service_tier` choices EasyIdea offers ('scale' is left out). `undefined` means the
 * provider default and `null` means "send nothing"; the two are kept apart on purpose.
 */
type OpenAITierParam = OpenAI.Responses.ResponseCreateParams['service_tier']

export type OpenAIServiceTier = Exclude<OpenAITierParam, 'scale'>

export const OpenAIServiceTiers: { readonly [K in NonNullable<OpenAIServiceTier>]: K } = lookupOf([
  'auto',
  'default',
  'flex',
  'priority'
])

/** Groq's own tiers (https://console.groq.com/docs/api-reference#responses); null is never sent. */
export const GroqServiceTiers = lookupOf(['auto', 'on_demand', 'flex'])

export type GroqServiceTier = keyof typeof GroqServiceTiers | undefined | null

export type ServiceTier = OpenAIServiceTier | GroqServiceTier

/** When Anthropic prompt caching marks the system prompt and the most recent messages. */
export type AnthropicCacheControlSettings = Record<'tokenThreshold' | 'cacheLastNMessages', number> & {
  cacheSystemMessage: boolean
}

export type AwsBedrockAuthType = 'iam' | 'apiKey'

// ---------------------------------------------------------------------------------------------
// Provider record (persisted in `llm.providers` and passed to the main process)
// ---------------------------------------------------------------------------------------------

export type Provider = LegacyProviderFlags & {
  id: string
  type: ProviderType
  name: string
  easyideaMode?: EasyIdeaMode
  notes?: string

  // where and how to call it
  apiKey: string
  apiHost: string
  /** Separate Claude-compatible endpoint for providers that have one. */
  anthropicApiHost?: string
  apiVersion?: string
  rateLimit?: number

  // state
  models: Model[]
} & Partial<{
    /** Lets a provider decide per model whether to go through `anthropicApiHost`. */
    isAnthropicModel: (model: Model) => boolean
    /** Stored by older versions; the API key is the only sign-in left (migration 217 retired 'oauth'). */
    authType: 'apiKey'
    extra_headers: Record<string, string>
    // request tuning
    apiOptions: ProviderApiOptions
    serviceTier: ServiceTier
    verbosity: OpenAIVerbosity
    anthropicCacheControl: AnthropicCacheControlSettings
  }> &
  Partial<Record<'isVertex' | 'enabled' | 'isSystem' | 'isAuthed', boolean>>

export type VertexProvider = Provider & {
  googleCredentials: { privateKey: string; clientEmail: string }
  project: string
  location: string
}

export type AzureOpenAIProvider = Provider & { type: 'azure-openai'; apiVersion: string }

// ---------------------------------------------------------------------------------------------
// Built-in providers
// ---------------------------------------------------------------------------------------------

/** Ids of the providers that ship with the app. */
export const SystemProviderIds = lookupOf([
  // EasyIdea's own and aggregators
  'easyidea',
  'easyidea-enterprise',
  'silicon',
  'aihubmix',
  'ocoolai',
  'deepseek',
  'ppio',
  'alayanew',
  'qiniu',
  'dmxapi',
  'burncloud',
  'tokenflux',
  '302ai',
  'cephalon',
  'lanyun',
  'ph8',
  'sophnet',
  'openrouter',
  // local runtimes and self-hosted gateways
  'ollama',
  'ovms',
  'new-api',
  'lmstudio',
  'gpustack',
  'gateway',
  // vendors
  'anthropic',
  'openai',
  'azure-openai',
  'gemini',
  'vertexai',
  'github',
  'copilot',
  'zhipu',
  'yi',
  'moonshot',
  'baichuan',
  'dashscope',
  'stepfun',
  'doubao',
  'infini',
  'minimax',
  'groq',
  'together',
  'fireworks',
  'nvidia',
  'grok',
  'hyperbolic',
  'mistral',
  'jina',
  'perplexity',
  'modelscope',
  'xirang',
  'hunyuan',
  'tencent-cloud-ti',
  'baidu-cloud',
  'voyageai',
  'aws-bedrock',
  'poe',
  'aionly',
  'longcat',
  'huggingface',
  'cerebras',
  'mimo'
])

export type SystemProviderId = keyof typeof SystemProviderIds

export const isSystemProviderId = (id: string): id is SystemProviderId => Object.hasOwn(SystemProviderIds, id)

export type SystemProvider = Provider & { id: SystemProviderId; isSystem: true; apiOptions?: never }

/**
 * Whether `provider` is one of the built-in providers. Checks the id against the current list
 * as well as the stored `isSystem` flag, which older data may carry for providers that are gone.
 */
export const isSystemProvider = (provider: Provider): provider is SystemProvider =>
  !!provider.isSystem && isSystemProviderId(provider.id)
