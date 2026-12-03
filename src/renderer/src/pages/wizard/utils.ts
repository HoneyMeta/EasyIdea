import type { Model, Provider } from '@renderer/types'

export const INITIALIZATION_WIZARD_SKIP_EVENT = 'easyidea:initialization-wizard-skip'

const INITIALIZATION_WIZARD_SKIP_SESSION_KEY = 'easyidea.initializationWizardSkippedForSession'

type WizardProvider = Pick<Provider, 'id' | 'apiKey' | 'enabled' | 'easyideaMode' | 'models'>

interface WizardVisibilityInput {
  initializationWizardDismissed: boolean
  defaultModel?: Pick<Model, 'id' | 'provider'>
  providers: WizardProvider[]
}

export function hasConfiguredApiKey(providers: WizardProvider[]): boolean {
  return providers.some((provider) => provider.apiKey.trim().length > 0)
}

export function hasValidDefaultModel(
  defaultModel: Pick<Model, 'id' | 'provider'> | undefined,
  providers: WizardProvider[]
): boolean {
  if (!defaultModel?.id || !defaultModel.provider) {
    return false
  }

  return providers.some(
    (provider) =>
      provider.enabled &&
      provider.models.some((model) => model.id === defaultModel.id && model.provider === defaultModel.provider)
  )
}

export function hasManagedEasyIdeaDefaultModel(
  defaultModel: Pick<Model, 'id' | 'provider'> | undefined,
  providers: WizardProvider[]
): boolean {
  if (!defaultModel?.id || !defaultModel.provider) {
    return false
  }

  return providers.some(
    (provider) =>
      provider.easyideaMode !== undefined &&
      provider.enabled &&
      provider.id === defaultModel.provider &&
      provider.models.some((model) => model.id === defaultModel.id && model.provider === defaultModel.provider)
  )
}

export function shouldShowInitializationWizard({
  initializationWizardDismissed,
  defaultModel,
  providers
}: WizardVisibilityInput): boolean {
  if (initializationWizardDismissed) {
    return false
  }

  if (hasManagedEasyIdeaDefaultModel(defaultModel, providers)) {
    return false
  }

  return !hasConfiguredApiKey(providers) || !hasValidDefaultModel(defaultModel, providers)
}

export function getInitializationWizardInitialStep({
  defaultModel,
  providers
}: Omit<WizardVisibilityInput, 'initializationWizardDismissed'>): number {
  if (hasManagedEasyIdeaDefaultModel(defaultModel, providers)) {
    return 0
  }

  const configuredApiKey = hasConfiguredApiKey(providers)
  const validDefaultModel = hasValidDefaultModel(defaultModel, providers)

  if (configuredApiKey && !validDefaultModel) {
    return 1
  }

  return 0
}

export function getInitializationWizardStepAfterLogin({
  defaultModel,
  providers
}: Omit<WizardVisibilityInput, 'initializationWizardDismissed'>): number | null {
  if (hasManagedEasyIdeaDefaultModel(defaultModel, providers)) {
    return null
  }

  return getInitializationWizardInitialStep({ defaultModel, providers }) + 1
}

export function getInitializationWizardDefaultProviderId(
  providers: Pick<Provider, 'id' | 'easyideaMode'>[]
): string | undefined {
  const nvidiaProvider = providers.find((provider) => provider.id === 'nvidia')

  if (nvidiaProvider) {
    return nvidiaProvider.id
  }

  const firstThirdPartyProvider = providers.find((provider) => provider.easyideaMode === undefined)

  return firstThirdPartyProvider?.id ?? providers[0]?.id
}

export function getInitializationWizardSkippedForSession(): boolean {
  if (typeof window === 'undefined') {
    return false
  }

  try {
    return window.sessionStorage.getItem(INITIALIZATION_WIZARD_SKIP_SESSION_KEY) === '1'
  } catch {
    return false
  }
}

export function setInitializationWizardSkippedForSession(skipped: boolean): void {
  if (typeof window === 'undefined') {
    return
  }

  try {
    if (skipped) {
      window.sessionStorage.setItem(INITIALIZATION_WIZARD_SKIP_SESSION_KEY, '1')
    } else {
      window.sessionStorage.removeItem(INITIALIZATION_WIZARD_SKIP_SESSION_KEY)
    }

    window.dispatchEvent(new CustomEvent(INITIALIZATION_WIZARD_SKIP_EVENT, { detail: skipped }))
  } catch {
    window.dispatchEvent(new CustomEvent(INITIALIZATION_WIZARD_SKIP_EVENT, { detail: skipped }))
  }
}
