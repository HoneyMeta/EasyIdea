import { getStoreProviders } from '@renderer/hooks/useStore'
import type { Model, Provider } from '@renderer/types'
import { getFancyProviderName } from '@renderer/utils'

export function getProviderById(id: string): Provider | undefined {
  return getStoreProviders().find((provider) => provider.id === id)
}

/** Display name of the provider a model belongs to; '' when the provider is gone. */
export function getProviderName(model?: Model): string {
  const provider = model?.provider ? getProviderById(model.provider) : undefined
  return provider ? getFancyProviderName(provider) : ''
}
