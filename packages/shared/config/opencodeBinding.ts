export type OpenCodeEndpointClass = 'anthropic' | 'openai-response' | 'openai-chat'

export type OpenCodeBindingLikeModel = {
  id?: string | null
  endpoint_type?: string | null
  supported_endpoint_types?: string[] | null
}

export type OpenCodeBindingLikeProvider = {
  anthropicApiHost?: string | null
  type?: string | null
}

export type OpenCodeBindingResolutionSource =
  | 'runtime-override'
  | 'model-endpoint-type'
  | 'model-supported-endpoint-types'
  | 'model-family'
  | 'provider-default'

export type ResolvedOpenCodeBinding = {
  endpointClass: OpenCodeEndpointClass
  preferredNpm: '@ai-sdk/anthropic' | '@ai-sdk/openai' | '@ai-sdk/openai-compatible'
  source: OpenCodeBindingResolutionSource
}

const ANTHROPIC_MODEL_TOKENS = ['claude', 'kimi-k2.5', 'glm-4.5', 'glm-4.6', 'minimax-m1'] as const

function resolveFromEndpointClass(
  endpointClass: OpenCodeEndpointClass,
  source: OpenCodeBindingResolutionSource
): ResolvedOpenCodeBinding {
  switch (endpointClass) {
    case 'anthropic':
      return {
        endpointClass,
        preferredNpm: '@ai-sdk/anthropic',
        source
      }
    case 'openai-response':
      return {
        endpointClass,
        preferredNpm: '@ai-sdk/openai',
        source
      }
    case 'openai-chat':
      return {
        endpointClass,
        preferredNpm: '@ai-sdk/openai-compatible',
        source
      }
  }
}

function normalizeModelId(modelId?: string | null): string {
  return String(modelId || '')
    .trim()
    .toLowerCase()
}

function hasAnthropicHost(provider: OpenCodeBindingLikeProvider): boolean {
  return typeof provider.anthropicApiHost === 'string' && provider.anthropicApiHost.trim().length > 0
}

function includesAnyToken(modelId: string, tokens: readonly string[]): boolean {
  return tokens.some((token) => modelId.includes(token))
}

function resolveFromEndpointType(endpointType?: string | null): ResolvedOpenCodeBinding | undefined {
  if (endpointType === 'anthropic') {
    return resolveFromEndpointClass('anthropic', 'model-endpoint-type')
  }

  if (endpointType === 'openai-response') {
    return resolveFromEndpointClass('openai-response', 'model-endpoint-type')
  }

  if (endpointType === 'openai') {
    return resolveFromEndpointClass('openai-chat', 'model-endpoint-type')
  }

  return undefined
}

function resolveFromSupportedEndpointTypes(
  supportedEndpointTypes?: string[] | null
): ResolvedOpenCodeBinding | undefined {
  const supported = Array.isArray(supportedEndpointTypes)
    ? supportedEndpointTypes.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : []

  if (supported.length === 1) {
    const [endpointType] = supported
    const explicit = resolveFromEndpointType(endpointType)
    if (explicit) {
      return {
        ...explicit,
        source: 'model-supported-endpoint-types'
      }
    }
  }

  if (supported.includes('anthropic') && !supported.includes('openai') && !supported.includes('openai-response')) {
    return resolveFromEndpointClass('anthropic', 'model-supported-endpoint-types')
  }

  if (supported.includes('openai-response') && !supported.includes('openai')) {
    return resolveFromEndpointClass('openai-response', 'model-supported-endpoint-types')
  }

  return undefined
}

function resolveFromModelFamily(
  model: OpenCodeBindingLikeModel,
  provider: OpenCodeBindingLikeProvider
): ResolvedOpenCodeBinding | undefined {
  const modelId = normalizeModelId(model.id)
  if (!modelId) {
    return undefined
  }

  if (hasAnthropicHost(provider) && includesAnyToken(modelId, ANTHROPIC_MODEL_TOKENS)) {
    return resolveFromEndpointClass('anthropic', 'model-family')
  }

  return undefined
}

function resolveFromProviderDefault(provider: OpenCodeBindingLikeProvider): ResolvedOpenCodeBinding {
  if (provider.type === 'anthropic' || provider.type === 'vertex-anthropic') {
    return resolveFromEndpointClass('anthropic', 'provider-default')
  }

  if (provider.type === 'openai-response') {
    return resolveFromEndpointClass('openai-response', 'provider-default')
  }

  return resolveFromEndpointClass('openai-chat', 'provider-default')
}

function supportsEndpointClass(input: {
  endpointClass: OpenCodeEndpointClass
  model?: OpenCodeBindingLikeModel | null
  provider: OpenCodeBindingLikeProvider
}): boolean {
  switch (input.endpointClass) {
    case 'anthropic':
      return (
        input.provider.type === 'anthropic' ||
        input.provider.type === 'vertex-anthropic' ||
        hasAnthropicHost(input.provider) ||
        input.model?.endpoint_type === 'anthropic' ||
        input.model?.supported_endpoint_types?.includes('anthropic') === true
      )
    case 'openai-response':
      return (
        input.provider.type === 'openai-response' ||
        input.model?.endpoint_type === 'openai-response' ||
        input.model?.supported_endpoint_types?.includes('openai-response') === true
      )
    case 'openai-chat':
      return input.provider.type !== 'anthropic' && input.provider.type !== 'vertex-anthropic'
  }
}

export function resolveOpenCodeBinding(input: {
  endpointClassOverride?: OpenCodeEndpointClass | null
  model?: OpenCodeBindingLikeModel | null
  provider: OpenCodeBindingLikeProvider
}): ResolvedOpenCodeBinding {
  if (input.endpointClassOverride) {
    return resolveFromEndpointClass(input.endpointClassOverride, 'runtime-override')
  }

  const model = input.model || undefined

  const explicit = resolveFromEndpointType(model?.endpoint_type)
  if (explicit) {
    return explicit
  }

  const supported = resolveFromSupportedEndpointTypes(model?.supported_endpoint_types)
  if (supported) {
    return supported
  }

  const family = model ? resolveFromModelFamily(model, input.provider) : undefined
  if (family) {
    return family
  }

  return resolveFromProviderDefault(input.provider)
}

export function resolveOpenCodeRetryEndpointClass(input: {
  binding: ResolvedOpenCodeBinding
  model?: OpenCodeBindingLikeModel | null
  provider: OpenCodeBindingLikeProvider
}): OpenCodeEndpointClass | undefined {
  if (
    input.binding.source === 'runtime-override' ||
    input.binding.source === 'model-endpoint-type' ||
    input.binding.source === 'model-supported-endpoint-types'
  ) {
    return undefined
  }

  if (input.binding.endpointClass === 'openai-chat') {
    return supportsEndpointClass({ endpointClass: 'anthropic', model: input.model, provider: input.provider })
      ? 'anthropic'
      : undefined
  }

  if (input.binding.endpointClass === 'anthropic') {
    return supportsEndpointClass({ endpointClass: 'openai-chat', model: input.model, provider: input.provider })
      ? 'openai-chat'
      : undefined
  }

  return undefined
}
