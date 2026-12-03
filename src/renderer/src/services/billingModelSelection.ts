import type { Model } from '@renderer/types'

export type ManagedEasyIdeaOptions = {
  preserveUserSelection?: boolean
}

export function shouldApplyManagedEasyIdeaModel(
  currentModel: Pick<Model, 'id' | 'provider'> | null | undefined,
  options?: ManagedEasyIdeaOptions
) {
  if (!options?.preserveUserSelection) {
    return true
  }

  if (!currentModel?.id) {
    return true
  }

  if (currentModel.provider !== 'easyidea') {
    return false
  }

  return true
}
