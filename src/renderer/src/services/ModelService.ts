import { getStoreProviders } from '@renderer/hooks/useStore'
import type { Model } from '@renderer/types'

/**
 * A key for a model that tells the same id at different providers apart: `{"id":…,"provider":…}`
 * as JSON, '' without a model. Stored (pinned models), so the format must not change.
 */
export function getModelUniqId(model?: Model): string {
  return model?.id ? JSON.stringify({ id: model.id, provider: model.provider }) : ''
}

/** The model with this id at an enabled provider, if any. */
export function hasModel(model?: Model): Model | undefined {
  return getStoreProviders()
    .filter((provider) => provider.enabled)
    .flatMap((provider) => provider.models)
    .find((candidate) => candidate.id === model?.id)
}
