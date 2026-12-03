/**
 * The Anthropic SDK client that the renderer uses for its Anthropic-protocol providers (to list their
 * models). It signs in with the provider's API key.
 */
import Anthropic, { type ClientOptions } from '@anthropic-ai/sdk'
import { loggerService } from '@logger'
import type { Provider } from '@types'

const log = loggerService.withContext('anthropic-sdk')

type ExtraHeaders = Record<string, string | string[]>

/** Allows answers of up to 128k output tokens on the models that offer it. */
const BETA_FEATURES = 'output-128k-2025-02-19'

/** Local gateways take any key, but the SDK will not start without one. */
const ANY_KEY = 'easyidea-local-auth'

/** Native Anthropic providers use their API host; the others their separate Anthropic host, if they have one. */
const endpointOf = (provider: Provider): string =>
  provider.type === 'anthropic' ? provider.apiHost : provider.anthropicApiHost?.trim() || provider.apiHost

/**
 * An Anthropic SDK client for `provider`. The key goes out as `x-api-key` and, because gateways differ in
 * which one they read, also as a bearer token; AiHubMix gets `x-api-key` only and no placeholder key.
 */
export function getSdkClient(provider: Provider, extraHeaders?: ExtraHeaders, customFetch?: typeof fetch): Anthropic {
  const baseURL = endpointOf(provider)
  log.debug('Anthropic client endpoint', { baseURL, providerId: provider.id })
  const keyHeaderOnly = provider.id === 'aihubmix'
  const key = keyHeaderOnly ? provider.apiKey : provider.apiKey || ANY_KEY
  const options: ClientOptions = {
    baseURL,
    apiKey: key,
    defaultHeaders: { 'anthropic-beta': BETA_FEATURES, ...provider.extra_headers, ...extraHeaders },
    fetch: customFetch,
    // the renderer counts as a browser to the SDK
    dangerouslyAllowBrowser: true
  }
  if (!keyHeaderOnly) options.authToken = key
  return new Anthropic(options)
}
