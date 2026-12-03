import type { Model, Provider } from '@renderer/types'
import { getDefaultGroupName } from '@renderer/utils'
import { resolveModelLimits } from '@shared/config/modelLimits'
import { Form } from 'antd'
import type { FC } from 'react'

import { popupOf } from '../../popup'
import type { ModelFields } from './modelDialogs'
import {
  ContextField,
  contextWindow,
  EndpointField,
  IdentityFields,
  ModelDialog,
  modelsFrom,
  useModelAdder
} from './modelDialogs'

type Params = { title: string; provider: Provider }

/**
 * Adds models to a provider by id. OpenAI-type providers also choose between the chat and the
 * image endpoint; several ids separated by commas are added at once.
 */
const AddModelDialog: FC<Params & { onDone: () => void }> = ({ title, provider, onDone }) => {
  const [form] = Form.useForm<ModelFields>()
  const { add, labelWidth } = useModelAdder(provider)
  const choosesEndpoint = provider.type === 'openai'
  const context = resolveModelLimits(undefined, provider).context
  const owner = provider.id

  const toModel = (values: ModelFields, id: string): Model => ({
    id,
    provider: owner,
    name: values.name || id.toUpperCase(),
    group: values.group ?? getDefaultGroupName(id),
    endpoint_type: choosesEndpoint ? values.endpointType : undefined,
    maxContextTokens: contextWindow(values.maxContextTokens, undefined, provider)
  })

  const submit = (values: ModelFields) => {
    const models = modelsFrom(values, toModel)
    // a single model that is there already keeps the dialog open
    if (models.length === 1) return add(models[0])
    models.forEach(add)
    return true
  }

  return (
    <ModelDialog
      title={title}
      form={form}
      labelWidth={choosesEndpoint ? labelWidth : undefined}
      initialValues={
        choosesEndpoint ? { endpointType: 'openai', maxContextTokens: context } : { maxContextTokens: context }
      }
      onClosed={onDone}
      onSubmit={submit}>
      <IdentityFields form={form} providerId={provider.id} />
      {choosesEndpoint && <EndpointField choices={['openai', 'image-generation']} />}
      <ContextField />
    </ModelDialog>
  )
}

export default popupOf<Params>('AddModelPopup', (params, { finish }) => (
  <AddModelDialog {...params} onDone={() => finish({})} />
))
