import { EASYIDEA_ENTERPRISE_PROVIDER, EASYIDEA_PROVIDER } from '@renderer/config/providers'
import store from '@renderer/store'
import type { Provider } from '@renderer/types'

/**
 * The stored providers for code outside React (services, AI clients): damaged entries are
 * skipped and the EasyIdea providers are added when they are not stored yet.
 */
export function getStoreProviders(): Provider[] {
  const stored: unknown = store.getState().llm?.providers
  const providers = (Array.isArray(stored) ? stored : []).filter(
    (entry): entry is Provider => !!entry && typeof entry === 'object' && typeof entry.id === 'string'
  )
  for (const builtin of [EASYIDEA_PROVIDER, EASYIDEA_ENTERPRISE_PROVIDER]) {
    if (providers.some((provider) => provider.id === builtin.id)) continue
    providers.push({
      ...builtin,
      models: Array.isArray(builtin.models) ? builtin.models.map((model) => ({ ...model })) : []
    })
  }
  return providers
}
