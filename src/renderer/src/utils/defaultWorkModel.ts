import type { Model, Provider } from '@renderer/types'
import type { BillingSummary } from '@renderer/types/billing'

import { isProviderConfiguredForDefaultModel } from './provider'

function getModelKey(model?: Pick<Model, 'id' | 'provider'> | null) {
  return typeof model?.id === 'string' && model.id.length > 0 ? `${model.provider || ''}::${model.id}` : ''
}

export function hasManagedEasyIdeaPersonalAccess(summary?: BillingSummary | null): boolean {
  return summary?.accessStatus === 'trial' || summary?.accessStatus === 'subscription'
}

export function getSelectableDefaultWorkModels(providers: Provider[]): Model[] {
  return providers
    .filter((provider) => isProviderConfiguredForDefaultModel(provider))
    .flatMap((provider) => provider.models || [])
}

export function isStoredDefaultWorkModelSelectable(
  defaultModel: Model | null | undefined,
  providers: Provider[]
): boolean {
  const defaultModelKey = getModelKey(defaultModel)
  if (!defaultModelKey) {
    return false
  }

  return getSelectableDefaultWorkModels(providers).some((model) => getModelKey(model) === defaultModelKey)
}

export function isDefaultWorkModelConfigured(options: {
  defaultModel: Model | null | undefined
  providers: Provider[]
  billingSummary?: BillingSummary | null
}): boolean {
  return (
    isStoredDefaultWorkModelSelectable(options.defaultModel, options.providers) ||
    hasManagedEasyIdeaPersonalAccess(options.billingSummary)
  )
}

export function isDefaultWorkModelStatusPending(options: {
  isLoggedIn: boolean
  billingSummary?: BillingSummary | null
}): boolean {
  return options.isLoggedIn && options.billingSummary == null
}
