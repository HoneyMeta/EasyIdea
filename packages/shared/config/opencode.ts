export const OPENCODE_SUPPORTED_PROVIDER_TYPES = [
  'anthropic',
  'openai',
  'openai-response',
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

export const OPENCODE_ANTHROPIC_PROVIDER_TYPES = ['anthropic', 'vertex-anthropic'] as const

export type OpenCodeProviderLike = {
  anthropicApiHost?: string | null
  easyideaMode?: string | null
  enabled?: boolean
  type?: string | null
}

export function hasAnthropicCompatibleHost(provider: Pick<OpenCodeProviderLike, 'anthropicApiHost'>): boolean {
  return typeof provider.anthropicApiHost === 'string' && provider.anthropicApiHost.trim().length > 0
}

export function isOpenCodeSupportedProviderType(type?: string | null): boolean {
  return (
    !!type && OPENCODE_SUPPORTED_PROVIDER_TYPES.includes(type as (typeof OPENCODE_SUPPORTED_PROVIDER_TYPES)[number])
  )
}

export function isOpenCodeCapableProvider(provider: OpenCodeProviderLike): boolean {
  return (
    isOpenCodeSupportedProviderType(provider.type) ||
    hasAnthropicCompatibleHost(provider) ||
    provider.easyideaMode === 'personal' ||
    provider.easyideaMode === 'enterprise'
  )
}

export function isOpenCodeAnthropicProviderType(type?: string | null): boolean {
  return (
    !!type && OPENCODE_ANTHROPIC_PROVIDER_TYPES.includes(type as (typeof OPENCODE_ANTHROPIC_PROVIDER_TYPES)[number])
  )
}

export function isAnthropicStyleModelEndpoint(endpointType?: string | null): boolean {
  return endpointType === 'anthropic'
}

export function isOpenAIResponseStyleModelEndpoint(endpointType?: string | null): boolean {
  return endpointType === 'openai-response'
}
