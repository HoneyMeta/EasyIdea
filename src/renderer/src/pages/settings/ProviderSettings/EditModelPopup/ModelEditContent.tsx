import { ArrowCounterClockwise, CaretDown, CaretUp, FloppyDisk } from '@phosphor-icons/react'
import CopyIcon from '@renderer/components/Icons/CopyIcon'
import * as Tags from '@renderer/components/Tags/Model'
import { WarnTooltip } from '@renderer/components/TooltipIcons'
import * as Guess from '@renderer/config/models'
import type { Model, ModelCapability, ModelType, Provider } from '@renderer/types'
import { getDifference, getUnion, uniqueObjectArray } from '@renderer/utils'
import { isNewApiProvider } from '@renderer/utils/provider'
import { readPositiveInt, resolveModelLimits } from '@shared/config/modelLimits'
import type { FormInstance, ModalProps } from 'antd'
import { Button, Divider, Form, Input, InputNumber, message, Modal, Select, Switch, Tooltip } from 'antd'
import { cloneDeep } from 'lodash'
import type { FC } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  ContextField,
  EndpointField,
  ModelField,
  NameFields,
  SUBMIT_ROW,
  useEndpointLabelWidth,
  useFieldText
} from '../ModelList/modelDialogs'

type EditorProps = ModalProps & { provider: Provider; model: Model; onUpdateModel: (model: Model) => void }

/** The currencies offered by name; anything else is typed in as "custom". */
const CURRENCIES = ['$', '¥', '€', '£']
const CUSTOM = 'custom'
const FIELD_GAP = { marginBottom: 10 }
const PRICE_INPUT = { width: '240px' }
const SMALL_INPUT = { width: '100px' }
const FORM_TOP = { marginTop: 15 }
const POINTER = { cursor: 'pointer' }
const MUTED = { color: 'var(--color-text-3)' }
const PUSHED_RIGHT = { marginLeft: 'auto' }
const ONLY_REQUIRED = [{ required: true }]
const LINE = { first: { margin: '16px 0' }, second: { margin: '16px 0 12px' }, third: { margin: '12px 0 16px' } }

/** Capabilities that make a model special-purpose; the general ones are off while either is chosen. */
const CHECKS: [ModelType, (model: Model) => boolean][] = [
  ['vision', Guess.isVisionModel],
  ['reasoning', Guess.isReasoningModel],
  ['function_calling', Guess.isFunctionCallingModel],
  ['web_search', Guess.isWebSearchModel],
  ['embedding', Guess.isEmbeddingModel],
  ['rerank', Guess.isRerankModel]
]

/** What the model can do: the user's own choices, otherwise what its id suggests. */
function chosenTypes(model: Model, capabilities: ModelCapability[]): ModelType[] {
  const guessed = CHECKS.filter(([, check]) => check(model)).map(([type]) => type)
  const added = capabilities.filter((item) => item.isUserSelected).map((item) => item.type)
  const removed = capabilities.filter((item) => item.isUserSelected === false).map((item) => item.type)
  return getUnion(added, getDifference(guessed, removed))
}

type PriceKey = 'input_per_million_tokens' | 'output_per_million_tokens'
const PRICE_KEYS: PriceKey[] = ['input_per_million_tokens', 'output_per_million_tokens']
const priced = (read: (key: PriceKey) => number) =>
  Object.fromEntries(PRICE_KEYS.map((key) => [key, read(key)])) as Record<PriceKey, number>

type CurrencyKey = 'currencySymbol' | 'customCurrencySymbol'

interface EditorValues extends Partial<Record<PriceKey, number>>, Partial<Record<CurrencyKey, string>> {
  id?: string
  name?: string
  group?: string
  endpointType?: Model['endpoint_type']
  maxContextTokens?: number
}

const knownCurrency = (symbol?: string) => CURRENCIES.includes(symbol || '$')

/** The model from the form's values; what the form leaves blank keeps the stored value. */
function edited(
  model: Model,
  provider: Provider,
  values: EditorValues,
  extra: Pick<Model, 'capabilities' | 'supported_text_delta'> & { currency: string },
  endpointEditable: boolean
): Model {
  const kept = (key: 'id' | 'name' | 'group') => values[key] || model[key]
  return {
    ...model,
    id: kept('id'),
    name: kept('name'),
    group: kept('group'),
    endpoint_type: endpointEditable ? values.endpointType : model.endpoint_type,
    maxContextTokens: readPositiveInt(values.maxContextTokens) ?? resolveModelLimits(model, provider).context,
    capabilities: extra.capabilities,
    supported_text_delta: extra.supported_text_delta,
    pricing: { ...priced((key) => Number(values[key]) || 0), currencySymbol: extra.currency }
  }
}

interface CapabilitiesProps {
  types: ModelType[]
  changed: boolean
  onToggle: (type: ModelType) => void
  onReset: () => void
}

/** The capability tags of the extra settings; rerank and embedding exclude each other and the rest. */
const CapabilityPicker: FC<CapabilitiesProps> = ({ types, changed, onToggle, onReset }) => {
  const { t } = useTranslation()
  const words = {
    heading: t('models.type.select'),
    warn: t('settings.moresetting.check.warn'),
    reset: t('common.reset')
  }
  const has = (type: ModelType) => types.includes(type)
  const special = has('rerank') || has('embedding')
  const general = (type: ModelType) => ({
    showLabel: true,
    disabled: special,
    inactive: special || !has(type),
    onClick: () => onToggle(type)
  })
  /** Rerank and embedding only exclude each other. */
  const exclusive = (type: 'rerank' | 'embedding', other: 'rerank' | 'embedding') => ({
    disabled: has(other),
    inactive: has(other) || !has(type),
    onClick: () => onToggle(type)
  })
  return (
    <>
      <div className="mx-0 my-3 flex items-center justify-between font-semibold text-[14px]">
        <div className="flex h-6 items-center gap-1">
          {words.heading}
          <WarnTooltip title={words.warn} />
        </div>
        {changed ? (
          <Tooltip title={words.reset}>
            <Button size="small" type="text" icon={<ArrowCounterClockwise size={14} />} onClick={onReset} />
          </Tooltip>
        ) : null}
      </div>
      <div className="mb-2 flex flex-wrap items-center justify-start gap-1">
        <Tags.VisionTag {...general('vision')} />
        <Tags.WebSearchTag {...general('web_search')} />
        <Tags.ReasoningTag {...general('reasoning')} />
        <Tags.ToolsCallingTag {...general('function_calling')} />
        <Tags.RerankerTag {...exclusive('rerank', 'embedding')} />
        <Tags.EmbeddingTag {...exclusive('embedding', 'rerank')} />
      </div>
    </>
  )
}

/** Copies the model id (shown read-only) to the clipboard. */
function copyId(form: FormInstance, model: Model, copied: string) {
  const typed = form.getFieldValue('name')
  void navigator.clipboard.writeText((typed?.id || model.id) as string)
  message.success(copied)
}

/**
 * The model editor: name, group, endpoint and context window, plus (behind "more settings") the
 * capabilities, streaming and prices, which are saved as soon as they change.
 */
const ModelEditor: FC<EditorProps> = ({ provider, model, onUpdateModel, ...modal }) => {
  const { t } = useTranslation()
  const text = useFieldText()
  const [form] = Form.useForm<EditorValues>()
  const { pricing } = model
  const storedSymbol = pricing?.currencySymbol || '$'
  const [more, setMore] = useState(false)
  const [symbol, setSymbol] = useState(storedSymbol)
  const [customSymbol, setCustomSymbol] = useState(!knownCurrency(storedSymbol))
  const [capabilities, setCapabilities] = useState<ModelCapability[]>(model.capabilities || [])
  const [streams, setStreams] = useState(model.supported_text_delta)
  const [touched, setTouched] = useState(false)
  const original = useMemo(() => cloneDeep(model.capabilities || []), [model.capabilities])
  const newApi = isNewApiProvider(provider)
  const endpointEditable = newApi || provider.type === 'openai'
  const labelWidth = useEndpointLabelWidth()
  const types = useMemo(() => chosenTypes(model, capabilities), [model, capabilities])
  const price = {
    more: t('settings.moresetting.label'),
    currency: t('models.price.currency'),
    custom: t('models.price.custom'),
    customCurrency: t('models.price.custom_currency'),
    customHint: t('models.price.custom_currency_placeholder'),
    perMillion: `${symbol} / ${t('models.price.million_tokens')}`
  }

  /** Saves at once (the extra settings have no save button); `changes` are what the state has not caught up with. */
  const saveNow = (
    changes: { capabilities?: ModelCapability[]; streams?: boolean; symbol?: string; custom?: boolean } = {}
  ) => {
    const typed = form.getFieldsValue()
    const custom = changes.custom ?? customSymbol
    const current = changes.symbol ?? symbol
    const currency = custom ? typed.customCurrencySymbol || current : typed.currencySymbol || current || '$'
    const extra = {
      capabilities: changes.capabilities ?? capabilities,
      supported_text_delta: changes.streams ?? streams
    }
    onUpdateModel(edited(model, provider, typed, { ...extra, currency }, endpointEditable))
  }

  const submit = (mounted: EditorValues) => {
    // the price fields exist only while the extra settings are open; otherwise their stored values count
    const typed = { ...form.getFieldsValue(true), ...mounted }
    const currency = (customSymbol ? typed.customCurrencySymbol : typed.currencySymbol) || '$'
    onUpdateModel(
      edited(model, provider, typed, { capabilities, supported_text_delta: streams, currency }, endpointEditable)
    )
    setMore(false)
    modal.onOk?.(undefined as never)
  }

  // opening the extra settings writes the guessed capabilities out, keeping explicit removals
  useEffect(() => {
    if (!more) return
    const listed = types.map((type) => ({
      type,
      isUserSelected: capabilities.find((item) => item.type === type)?.isUserSelected ?? undefined
    }))
    const removed = capabilities.filter((item) => item.isUserSelected === false)
    setCapabilities(getUnion(listed, removed, (item) => item.type))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [more])

  useEffect(() => {
    if (touched && more) saveNow()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capabilities])

  const toggle = (type: ModelType) => {
    setTouched(true)
    setCapabilities((now) =>
      uniqueObjectArray([...now.filter((item) => item.type !== type), { type, isUserSelected: !types.includes(type) }])
    )
  }

  const pickCurrency = (value: string) => {
    const custom = value === CUSTOM
    const next = custom ? form.getFieldValue('customCurrencySymbol') || '' : value
    setCustomSymbol(custom)
    setSymbol(next)
    saveNow({ custom, symbol: next })
  }

  const priceField = (name: PriceKey, label: string) => (
    <Form.Item name={name} label={label} style={FIELD_GAP}>
      <InputNumber
        min={0}
        step={0.01}
        precision={2}
        placeholder="0.00"
        style={PRICE_INPUT}
        defaultValue={pricing?.[name]}
        addonAfter={price.perMillion}
        onChange={() => saveNow()}
      />
    </Form.Item>
  )

  const known = knownCurrency(pricing?.currencySymbol)
  const customItem = {
    name: 'customCurrencySymbol',
    label: price.customCurrency,
    style: FIELD_GAP,
    rules: ONLY_REQUIRED
  }
  const start: EditorValues = {
    id: model.id,
    name: model.name,
    group: model.group,
    endpointType: model.endpoint_type ?? 'openai',
    maxContextTokens: resolveModelLimits(model, provider).context,
    ...priced((key) => pricing?.[key] ?? 0),
    currencySymbol: known ? storedSymbol : CUSTOM,
    customCurrencySymbol: known ? '' : pricing?.currencySymbol || ''
  }

  return (
    <Modal centered footer={null} transitionName="animation-move-down" title={t('models.edit')} {...modal}>
      <Form
        form={form}
        colon={false}
        labelAlign="left"
        style={FORM_TOP}
        labelCol={{ flex: endpointEditable ? labelWidth : '110px' }}
        initialValues={start}
        onFinish={submit}>
        <ModelField field="id" required="plain">
          <div className="flex justify-between gap-[5px]">
            <Input
              disabled
              maxLength={200}
              spellCheck={false}
              value={model.id}
              placeholder={text('id', 'placeholder')}
              suffix={<CopyIcon size={14} style={POINTER} onClick={() => copyId(form, model, t('message.copied'))} />}
            />
          </div>
        </ModelField>
        <NameFields />
        {endpointEditable ? <EndpointField choices={newApi ? undefined : ['openai', 'image-generation']} /> : null}
        <ContextField />
        <Form.Item style={SUBMIT_ROW}>
          <div className="relative flex items-center justify-between">
            <Button
              color="default"
              variant="filled"
              iconPosition="end"
              icon={more ? <CaretUp size={16} /> : <CaretDown size={16} />}
              style={MUTED}
              onClick={() => setMore((open) => !open)}>
              {price.more}
            </Button>
            <Button type="primary" htmlType="submit" icon={<FloppyDisk size={16} />}>
              {t('common.save')}
            </Button>
          </div>
        </Form.Item>
        {more ? (
          <div className="mb-2">
            <Divider style={LINE.first} />
            <CapabilityPicker
              types={types}
              changed={touched}
              onToggle={toggle}
              onReset={() => {
                setCapabilities(original)
                setTouched(false)
              }}
            />
            <Divider style={LINE.second} />
            <ModelField field="supported_text_delta" labelCol={{ flex: 1 }} style={FIELD_GAP}>
              <Switch
                size="small"
                checked={streams}
                style={PUSHED_RIGHT}
                onChange={(on) => {
                  setStreams(on)
                  saveNow({ streams: on })
                }}
              />
            </ModelField>
            <Divider style={LINE.third} />
            <Form.Item name="currencySymbol" label={price.currency} style={FIELD_GAP}>
              <Select
                style={SMALL_INPUT}
                popupMatchSelectWidth={false}
                onChange={pickCurrency}
                options={[
                  ...CURRENCIES.map((sign) => ({ label: sign, value: sign })),
                  { label: price.custom, value: CUSTOM }
                ]}
              />
            </Form.Item>
            {customSymbol ? (
              <Form.Item {...customItem}>
                <Input
                  maxLength={5}
                  style={SMALL_INPUT}
                  defaultValue={pricing?.currencySymbol}
                  placeholder={price.customHint}
                  onChange={(event) => {
                    setSymbol(event.target.value)
                    saveNow({ symbol: event.target.value, custom: true })
                  }}
                />
              </Form.Item>
            ) : null}
            {priceField('input_per_million_tokens', t('models.price.input'))}
            {priceField('output_per_million_tokens', t('models.price.output'))}
          </div>
        ) : null}
      </Form>
    </Modal>
  )
}

export default ModelEditor
