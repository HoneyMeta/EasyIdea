/**
 * Which configured providers and models the main process may use.
 *
 * OpenCode turns a `provider:model` reference from the renderer into a concrete provider through
 * {@link validateModelId}; {@link getAvailableProviders} is the provider list behind it. Both read the
 * renderer's Redux store, so the answer follows whatever the user configured in Settings.
 */
import { CacheService } from '@main/services/CacheService'
import { loggerService } from '@main/services/LoggerService'
import { reduxService } from '@main/services/ReduxService'
import { isOpenCodeCapableProvider } from '@shared/config/opencode'
import type { Provider } from '@types'

const log = loggerService.withContext('ApiServerProviders')

/** In-memory cache entry for the provider list; it is short-lived so Settings changes show up quickly. */
const PROVIDER_LIST_CACHE = { key: 'api-server:providers', ttlMs: 10_000 }

/** Enabled providers the OpenCode runtime can drive, served from a ten-second cache when possible. */
export const getAvailableProviders = async (): Promise<Provider[]> => {
  const remembered = CacheService.get<Provider[]>(PROVIDER_LIST_CACHE.key)
  if (remembered && remembered.length > 0) return remembered

  try {
    const configured = await reduxService.select<Provider[]>('state.llm.providers')
    if (!Array.isArray(configured)) {
      log.warn('The renderer store has no provider list')
      return []
    }
    const usable = configured.filter((provider) => provider.enabled && isOpenCodeCapableProvider(provider))
    CacheService.set(PROVIDER_LIST_CACHE.key, usable, PROVIDER_LIST_CACHE.ttlMs)
    log.info('Provider list refreshed', { usable: usable.length, configured: configured.length })
    return usable
  } catch (error) {
    log.error('Could not read providers from the renderer store', { error })
    return []
  }
}

/** Why a model reference was refused; `type` and `code` are stable, `message` is for people. */
export type ModelRejection = {
  type: 'invalid_format' | 'provider_not_found' | 'model_not_available'
  code: string
  message: string
}

export interface ModelValidation {
  valid: boolean
  error?: ModelRejection
  provider?: Provider
  modelId?: string
}

const rejected = (type: ModelRejection['type'], code: string, message: string): ModelValidation => ({
  valid: false,
  error: { type, code, message }
})

/**
 * Splits `provider:model` at the first colon. The model part may itself contain colons
 * (`ollama:qwen3:8b`), but the text right after the first colon must not be empty.
 */
function splitModelReference(reference: string): { providerId: string; modelId: string } | ModelValidation {
  if (!reference.includes(':')) {
    return rejected(
      'invalid_format',
      'invalid_model_format',
      "Invalid model format. Expected format: 'provider:model_id' (e.g., 'my-openai:gpt-4')"
    )
  }
  const [providerId, firstModelSegment, ...rest] = reference.split(':')
  if (!providerId || !firstModelSegment) {
    return rejected(
      'invalid_format',
      'invalid_model_format',
      "Invalid model format. Both provider and model_id must be non-empty. Expected: 'provider:model_id'"
    )
  }
  return { providerId, modelId: [firstModelSegment, ...rest].join(':') }
}

/**
 * Resolves a `provider:model` reference against the available providers. On success the result carries
 * the provider and the provider-side model id; otherwise `error` says what was wrong.
 */
export async function validateModelId(reference: string): Promise<ModelValidation> {
  try {
    if (typeof reference !== 'string' || !reference) {
      return rejected('invalid_format', 'invalid_model_parameter', 'Model must be a non-empty string')
    }
    const parts = splitModelReference(reference)
    if ('valid' in parts) return parts

    const { providerId, modelId } = parts
    const provider = (await getAvailableProviders()).find((candidate) => candidate.id === providerId)
    if (!provider) {
      log.warn('No available provider for model reference', { providerId })
      return rejected(
        'provider_not_found',
        'provider_not_found',
        `Provider '${providerId}' not found, not enabled, or not supported by the current runtime.`
      )
    }

    const knownModels = provider.models ?? []
    if (!knownModels.some((model) => model.id === modelId)) {
      const listed = knownModels.map((model) => model.id).join(', ') || 'none'
      return rejected(
        'model_not_available',
        'model_not_available',
        `Model '${modelId}' not available in provider '${providerId}'. Available models: ${listed}`
      )
    }

    return { valid: true, provider, modelId }
  } catch (error) {
    log.error('Model reference check failed', { error, reference })
    return rejected('invalid_format', 'validation_error', 'Failed to validate model ID')
  }
}
