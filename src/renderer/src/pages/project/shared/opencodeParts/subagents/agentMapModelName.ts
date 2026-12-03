import store from '@renderer/store'

type ProviderLike = { id: string; models?: ReadonlyArray<{ id: string; name?: string }> }

// Read the store directly: entering the store graph through hooks/useStore loads config/providers
// first and leaves the llm slice's defaults half-initialised in tests.
function getProviders(): readonly ProviderLike[] {
  const providers = store.getState().llm?.providers
  return Array.isArray(providers) ? providers.filter((provider) => provider && typeof provider.id === 'string') : []
}

/** Model id → the app's display name when the model is in the provider list; otherwise the id. */
export function resolveAgentMapModelName(
  providerId: string | undefined,
  modelId: string | undefined,
  providers?: readonly ProviderLike[]
): string {
  if (!modelId) return ''
  try {
    const list: readonly ProviderLike[] = providers ?? getProviders()
    const preferred = list.find((provider) => provider.id === providerId)
    const model =
      preferred?.models?.find((item) => item.id === modelId) ??
      list.flatMap((provider) => provider.models ?? []).find((item) => item.id === modelId)
    return model?.name || modelId
  } catch {
    return modelId
  }
}
