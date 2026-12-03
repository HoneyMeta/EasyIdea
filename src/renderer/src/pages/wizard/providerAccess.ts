import type { Provider } from '@renderer/types'
import { isSystemProvider } from '@renderer/types'
import { NOT_SUPPORT_API_KEY_PROVIDER_TYPES, NOT_SUPPORT_API_KEY_PROVIDERS } from '@renderer/utils/provider'

/**
 * Whether the wizard asks for an API key: not for the system providers that run without one (local
 * servers and the like) and not for provider types that sign in another way.
 */
export function needsApiKey(provider: Provider): boolean {
  if (NOT_SUPPORT_API_KEY_PROVIDER_TYPES.includes(provider.type)) return false
  return !(isSystemProvider(provider) && NOT_SUPPORT_API_KEY_PROVIDERS.includes(provider.id))
}
