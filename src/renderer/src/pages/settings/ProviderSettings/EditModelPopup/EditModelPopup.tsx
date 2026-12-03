import { useAssistants, useDefaultModel } from '@renderer/hooks/useAssistant'
import { useProvider } from '@renderer/hooks/useProvider'
import type { Model, Provider } from '@renderer/types'
import type { FC } from 'react'

import { popupOf, useOpen } from '../../popup'
import ModelEditContent from './ModelEditContent'

type Params = { provider: Provider; model: Model }

const sameModel = (a: Model | undefined, b: Model) => a?.id === b.id && a?.provider === b.provider

/**
 * Edits a model of a provider. A saved model replaces the old one everywhere it is in use: in the
 * provider's list, in assistants and as a default model.
 */
const EditModelDialog: FC<Params & { onDone: () => void }> = ({ provider: given, model, onDone }) => {
  const [open, close] = useOpen()
  const { provider, models, updateProvider } = useProvider(given.id)
  const everyAssistant = useAssistants()
  const defaults = useDefaultModel()

  const save = (edited: Model) => {
    const ours = (candidate: Model | undefined) => sameModel(candidate, { ...edited, provider: provider.id })
    const swap = <T extends Model | undefined>(candidate: T) => (ours(candidate) ? edited : candidate)
    updateProvider({ models: models.map((existing) => (existing.id === edited.id ? edited : existing)) })
    everyAssistant.updateAssistants(
      everyAssistant.assistants.map((assistant) => ({
        ...assistant,
        model: swap(assistant.model),
        defaultModel: swap(assistant.defaultModel)
      }))
    )
    if (ours(defaults.defaultModel)) defaults.setDefaultModel(edited)
    if (ours(defaults.translateModel)) defaults.setTranslateModel(edited)
    if (ours(defaults.quickModel)) defaults.setQuickModel(edited)
    if (ours(defaults.imageModel)) defaults.setImageModel(edited)
  }

  return (
    <ModelEditContent
      provider={provider}
      model={model}
      open={open}
      onOk={close}
      onCancel={close}
      afterClose={onDone}
      onUpdateModel={save}
    />
  )
}

export default popupOf<Params, Model | undefined>('EditModelPopup', (params, { finish }) => (
  <EditModelDialog {...params} onDone={() => finish(undefined)} />
))
