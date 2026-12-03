import { useProvider } from '@renderer/hooks/useProvider'
import i18n from '@renderer/i18n'
import type { Model, Provider } from '@renderer/types'
import { Form } from 'antd'
import type { FC } from 'react'

import { popupOf } from '../../popup'
import type { ModelFields } from './modelDialogs'
import { EndpointField, ModelDialog, useEndpointLabelWidth, withStreamingFlag } from './modelDialogs'

type Params = { title: string; provider: Provider; batchModels: Model[] }

/** Adds several New API models at once, all with the endpoint type chosen here. */
const BatchDialog: FC<Params & { onDone: () => void }> = ({ title, provider, batchModels, onDone }) => {
  const [form] = Form.useForm<ModelFields>()
  const labelWidth = useEndpointLabelWidth()
  const store = useProvider(provider.id).addModel

  const submit = ({ endpointType }: ModelFields) => {
    for (const model of batchModels) store({ ...withStreamingFlag(model), endpoint_type: endpointType })
    return true
  }

  return (
    <ModelDialog
      title={title}
      form={form}
      labelWidth={labelWidth}
      initialValues={{ endpointType: 'openai' }}
      onClosed={onDone}
      onSubmit={submit}>
      <EndpointField />
    </ModelDialog>
  )
}

const BatchPopup = popupOf<Params>('NewApiBatchAddModelPopup', (params, { finish }) => (
  <BatchDialog {...params} onDone={() => finish({})} />
))

/** Asks for one endpoint type for `models` and adds them all to `provider`. */
export const addInBatch = (provider: Provider, models: Model[]) =>
  BatchPopup.show({
    title: i18n.t('settings.models.add.batch_add_models'),
    batchModels: models,
    provider
  })

export default BatchPopup
