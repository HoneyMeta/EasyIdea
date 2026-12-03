import { endpointTypeOptions } from '@renderer/config/endpointTypes'
import { useDynamicLabelWidth } from '@renderer/hooks/useDynamicLabelWidth'
import { useProvider } from '@renderer/hooks/useProvider'
import type { EndpointType, Model, Provider } from '@renderer/types'
import { getDefaultGroupName } from '@renderer/utils'
import { readPositiveInt, resolveModelLimits } from '@shared/config/modelLimits'
import type { FormInstance, FormItemProps } from 'antd'
import { Button, Form, Input, InputNumber, Modal, Select } from 'antd'
import type { FC, ReactNode } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { notice } from '../../notify'
import { prepareModelForProviderAdd } from './utils'

type Typed = Partial<Pick<Model, 'name' | 'group' | 'maxContextTokens'>>
/** What the model forms collect. */
export type ModelFields = Typed & { id: string; endpointType?: EndpointType }

const MOVE_DOWN = 'animation-move-down'
export const DIALOG = { centered: true, footer: null, maskClosable: false, transitionName: MOVE_DOWN } as const
export const SUBMIT_ROW = { marginBottom: 8, textAlign: 'center' as const }
const LEFT_LABELS = { colon: false, labelAlign: 'left' } as const
const FORM_TOP = { marginTop: 25 }
const WIDE = { width: '100%' }

/** The model as it is stored: the streaming flag follows from its id. */
export const withStreamingFlag = prepareModelForProviderAdd

/**
 * The models of a submitted form: one per id typed ("a，b, c"), named after it and grouped by default
 * when there are several; a single id keeps the typed name and group.
 */
export function modelsFrom(values: ModelFields, build: (values: ModelFields, id: string) => Model) {
  const ids = values.id.trim().replaceAll('，', ',').split(',')
  if (ids.length === 1) return [build(values, values.id.trim())]
  return ids.map((id) => build({ ...values, name: id, group: undefined }, id.trim()))
}

/** The context window typed in the form, or the provider's default for the model. */
export const contextWindow = (typed: unknown, model: Model | undefined, provider: Provider) =>
  readPositiveInt(typed) ?? resolveModelLimits(model, provider).context

/** The texts of each field live under settings.models.add.<stem>: label, tooltip, placeholder, required. */
const STEMS = {
  id: 'model_id',
  name: 'model_name',
  group: 'group_name',
  endpointType: 'endpoint_type',
  maxContextTokens: 'context_window',
  supported_text_delta: 'supported_text_delta'
} as const
export type FieldName = keyof typeof STEMS
type Part = 'label' | 'tooltip' | 'placeholder' | 'required'

/** `text(field, part)` is one of the texts of a model form field. */
export function useFieldText() {
  const { t } = useTranslation()
  return (field: FieldName, part: Part) => t(`settings.models.add.${STEMS[field]}.${part}`)
}

/** How wide the label column must be for the longest label, the endpoint type's. */
export function useEndpointLabelWidth() {
  const text = useFieldText()
  return useDynamicLabelWidth([text('endpointType', 'label')])
}

interface FieldProps extends Omit<FormItemProps, 'name' | 'label' | 'tooltip' | 'rules' | 'required'> {
  field: FieldName
  /** The text shown when hovering the label; the add dialogs show the name's placeholder there. */
  hint?: Part
  /** 'plain' only needs a value, 'worded' also says so with the field's own text. */
  required?: 'plain' | 'worded'
}

/** A form item named after a model field and labelled with its texts. */
export function ModelField({ field, hint = 'tooltip', required, children, ...item }: FieldProps) {
  const text = useFieldText()
  const rule = required === 'worded' ? { required: true, message: text(field, 'required') } : { required: true }
  return (
    <Form.Item
      {...item}
      name={field}
      label={text(field, 'label')}
      tooltip={text(field, hint)}
      rules={required ? [rule] : undefined}>
      {children}
    </Form.Item>
  )
}

/** The endpoint-type select; `choices` limits it to some types. */
export function EndpointField({ choices }: { choices?: EndpointType[] }) {
  const { t } = useTranslation()
  const text = useFieldText()
  const listed = choices ? endpointTypeOptions.filter(({ value }) => choices.includes(value)) : endpointTypeOptions
  return (
    <ModelField field="endpointType" required="worded">
      <Select
        placeholder={text('endpointType', 'placeholder')}
        options={listed.map(({ value, label }) => ({ value, label: t(label) }))}
      />
    </ModelField>
  )
}

/** The context-window field, in tokens. */
export function ContextField() {
  const text = useFieldText()
  return (
    <ModelField field="maxContextTokens" required="worded">
      <InputNumber
        min={1}
        step={1024}
        precision={0}
        addonAfter="tokens"
        style={WIDE}
        placeholder={text('maxContextTokens', 'placeholder')}
      />
    </ModelField>
  )
}

/** Name and group of the model. */
export function NameFields({ hint }: { hint?: Part }) {
  const text = useFieldText()
  const input = (field: 'name' | 'group') => <Input spellCheck={false} placeholder={text(field, 'placeholder')} />
  return (
    <>
      <ModelField field="name" hint={hint}>
        {input('name')}
      </ModelField>
      <ModelField field="group">{input('group')}</ModelField>
    </>
  )
}

/** Id, name and group; typing an id fills in the other two. */
export function IdentityFields({ form, providerId }: { form: FormInstance<ModelFields>; providerId: string }) {
  const text = useFieldText()
  const fillFromId = (id: string) => form.setFieldsValue({ name: id, group: getDefaultGroupName(id, providerId) })
  return (
    <>
      <ModelField field="id" required="plain">
        <Input
          maxLength={200}
          spellCheck={false}
          placeholder={text('id', 'placeholder')}
          onChange={(event) => fillFromId(event.target.value)}
        />
      </ModelField>
      <NameFields hint="placeholder" />
    </>
  )
}

interface DialogProps {
  title: string
  form: FormInstance<ModelFields>
  /** Width of the label column, or undefined for the 110px column. */
  labelWidth?: string
  initialValues: Partial<ModelFields>
  /** Resolves once the dialog is gone. */
  onClosed: () => void
  /** Returns true when the dialog may close. */
  onSubmit: (values: ModelFields) => boolean
  children: ReactNode
}

/** The frame of the add-model dialogs: a modal with a left-aligned form and one "add" button. */
export const ModelDialog: FC<DialogProps> = ({
  title,
  form,
  labelWidth,
  initialValues,
  onClosed,
  onSubmit,
  children
}) => {
  const { t } = useTranslation()
  const [visible, setVisible] = useState(true)
  const addText = t('settings.models.add.add_model')
  const close = () => setVisible(false)
  return (
    <Modal {...DIALOG} title={title} open={visible} onOk={close} onCancel={close} afterClose={onClosed}>
      <Form
        {...LEFT_LABELS}
        form={form}
        style={FORM_TOP}
        labelCol={labelWidth ? { style: { width: labelWidth } } : { flex: '110px' }}
        initialValues={initialValues}
        onFinish={(values) => onSubmit(values) && onClosed()}>
        {children}
        <Form.Item style={SUBMIT_ROW}>
          <div className="relative flex items-center justify-end">
            <Button type="primary" htmlType="submit">
              {addText}
            </Button>
          </div>
        </Form.Item>
      </Form>
    </Modal>
  )
}

/** Adds models to `provider` from the form, refusing ids it already has. */
export function useModelAdder(provider: Provider) {
  const { models: current, addModel } = useProvider(provider.id)
  const labelWidth = useEndpointLabelWidth()

  /** False when a model with this id is there already. */
  const add = (model: Model) => {
    if (current.some(({ id }) => id === model.id)) {
      notice.failed('error.model.exists')
      return false
    }
    addModel(withStreamingFlag(model))
    return true
  }
  return { add, labelWidth }
}
