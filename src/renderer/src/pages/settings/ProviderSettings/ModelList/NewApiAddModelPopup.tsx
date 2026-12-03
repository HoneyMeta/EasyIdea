import type { EndpointType, Model, Provider } from '@renderer/types'
import { getDefaultGroupName } from '@renderer/utils'
import { isNewApiProvider } from '@renderer/utils/provider'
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
import { inferNewApiModelEndpointType } from './utils'

/** `model` is a fetched model to complete (usually its endpoint type is what is missing). */
type Params = { title: string; provider: Provider; model?: Model; endpointType?: EndpointType }

/** Adds a model to a New API provider, which has to know the endpoint type of each model. */
const NewApiModelDialog: FC<Params & { onDone: () => void }> = ({ title, provider, model, endpointType, onDone }) => {
  const [form] = Form.useForm<ModelFields>()
  const { add, labelWidth } = useModelAdder(provider)
  const owner = provider.id

  const toModel = (values: ModelFields, id: string): Model => ({
    ...model,
    id,
    provider: owner,
    name: values.name || id.toUpperCase(),
    group: values.group ?? model?.group ?? getDefaultGroupName(id),
    endpoint_type: isNewApiProvider(provider) ? values.endpointType : undefined,
    maxContextTokens: contextWindow(values.maxContextTokens, model, provider)
  })

  const submit = (values: ModelFields) => {
    const models = modelsFrom(values, toModel)
    // a single model that is there already keeps the dialog open
    if (models.length === 1) return add(models[0])
    models.forEach(add)
    return true
  }

  const context = resolveModelLimits(model, provider).context
  const start: Partial<ModelFields> = model
    ? {
        id: model.id,
        name: model.name,
        group: model.group,
        endpointType: endpointType ?? inferNewApiModelEndpointType(model) ?? 'openai',
        maxContextTokens: context
      }
    : { endpointType: endpointType ?? 'openai', maxContextTokens: context }

  return (
    <ModelDialog
      title={title}
      form={form}
      labelWidth={labelWidth}
      initialValues={start}
      onClosed={onDone}
      onSubmit={submit}>
      <IdentityFields form={form} providerId={provider.id} />
      <ContextField />
      <EndpointField />
    </ModelDialog>
  )
}

export default popupOf<Params>('NewApiAddModelPopup', (params, { finish }) => (
  <NewApiModelDialog {...params} onDone={() => finish({})} />
))
