import { Question } from '@phosphor-icons/react'
import { ResetIcon } from '@renderer/components/Icons'
import { HStack } from '@renderer/components/Layout'
import { DEFAULT_CONTEXTCOUNT, DEFAULT_TEMPERATURE } from '@renderer/config/constant'
import { useTheme } from '@renderer/context/ThemeProvider'
import { useDefaultAssistant } from '@renderer/hooks/useAssistant'
import { DEFAULT_ASSISTANT_SETTINGS } from '@renderer/services/AssistantService'
import type { AssistantSettings } from '@renderer/types'
import { modalConfirm } from '@renderer/utils'
import { Button, Col, Divider, Flex, InputNumber, Modal, Row, Slider, Switch, Tooltip } from 'antd'
import TextArea from 'antd/es/input/TextArea'
import type { FC, ReactNode } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SettingContainer, SettingRow, SettingSubtitle } from '..'
import { MODAL, popupOf, useOpen } from '../popup'

/** The parameters the dialog shows; each is stored as soon as it changes. */
type Shown = Required<
  Pick<
    AssistantSettings,
    'temperature' | 'enableTemperature' | 'contextCount' | 'enableMaxTokens' | 'maxTokens' | 'topP' | 'enableTopP'
  >
>
type NumberKey = 'temperature' | 'contextCount' | 'maxTokens' | 'topP'

/** What "reset" shows (temperature stays switched on, although the stored defaults have it off). */
const AFTER_RESET: Shown = {
  temperature: DEFAULT_TEMPERATURE,
  enableTemperature: true,
  contextCount: DEFAULT_CONTEXTCOUNT,
  enableMaxTokens: false,
  maxTokens: 0,
  topP: 1,
  enableTopP: false
}

const FRAME = { height: 'auto', background: 'transparent', padding: '0 0 12px 0', gap: 10 }
const HEADING = { display: 'flex', flexDirection: 'row', justifyContent: 'space-between', marginTop: 0 } as const
const NO_TOP = { marginTop: 0 }
const LINE = { margin: '2px 0' }
const TIGHT = { marginTop: -5, marginBottom: -10 }
const AFTER_LABEL = { marginLeft: 10 }
const FULL = { width: '100%' }
const LABEL = { margin: 0, marginRight: 5, fontSize: 14 }
const HINT_ICON = { fontSize: 14, cursor: 'pointer', color: 'var(--color-text-3)' }
const SPREAD = { justify: 'space-between', align: 'center' } as const
const WIDE_ROW = { align: 'middle', gutter: 20 } as const
const TEMPERATURE_MARKS = { 0: '0', 0.7: '0.7', 2: '2' }
const TOP_P_MARKS = { 0: '0', 0.5: '0.5', 1: '1' }
const CONTEXT_MARKS = { 0: '0', 5: '5', 10: '10', 15: '15' }

/** A parameter name with its explanation on hover. */
const Named = ({ label, tip }: { label: string; tip: string }) => (
  <HStack alignItems="center">
    <p style={LABEL}>{label}</p>
    <Tooltip title={tip}>
      <Question style={HINT_ICON} />
    </Tooltip>
  </HStack>
)

interface RangeProps {
  value: unknown
  /** What the slider shows while `value` is not a number. */
  fallback: number
  range: [number, number]
  step: number
  marks: Record<number, ReactNode>
  /** Columns of the slider and of the number field (24 in all). */
  split: [number, number]
  gutter: number
  /** The slider moves freely; only where it stops is stored. */
  onSlide: (value: number) => void
  onSet: (value: number | null) => void
}

/** A slider with a number field beside it. */
const Range = ({ value, fallback, range: [min, max], step, marks, split, gutter, onSlide, onSet }: RangeProps) => (
  <Row align="middle" gutter={gutter} style={TIGHT}>
    <Col span={split[0]}>
      <Slider
        min={min}
        max={max}
        step={step}
        marks={marks}
        value={typeof value === 'number' ? value : fallback}
        onChange={onSlide}
        onChangeComplete={onSet}
      />
    </Col>
    <Col span={split[1]}>
      <InputNumber min={min} max={max} step={step} value={value as number} style={FULL} onChange={onSet} />
    </Col>
  </Row>
)

/** The prompt and model parameters every new assistant starts with. */
const AssistantDefaults: FC = () => {
  const { t } = useTranslation()
  const theme = useTheme().theme
  const { defaultAssistant: assistant, updateDefaultAssistant: store } = useDefaultAssistant()
  const saved = assistant.settings
  const [shown, setShown] = useState<Shown>(() => ({
    temperature: saved?.temperature ?? DEFAULT_TEMPERATURE,
    enableTemperature: saved?.enableTemperature ?? false,
    contextCount: saved?.contextCount ?? DEFAULT_CONTEXTCOUNT,
    enableMaxTokens: saved?.enableMaxTokens ?? false,
    maxTokens: saved?.maxTokens ?? 0,
    topP: saved?.topP ?? 1,
    enableTopP: saved?.enableTopP ?? false
  }))

  const show = (changes: Partial<Shown>) => setShown((now) => ({ ...now, ...changes }))
  /** Stores what is shown, with `changes` in place of what the state has not caught up with yet. */
  const keep = (changes: Partial<Shown>) =>
    store({ ...assistant, settings: { ...saved, ...shown, ...changes, streamOutput: true } as AssistantSettings })
  const apply = (changes: Partial<Shown>) => {
    show(changes)
    keep(changes)
  }

  /** A number field or a slider that stopped; a cleared field changes nothing. */
  const numberFor = (key: NumberKey) => (value: number | null) => {
    if (value !== null) apply({ [key]: value })
  }
  const slideFor = (key: NumberKey) => (value: number) => show({ [key]: value })

  const limitOutput = async (on: boolean) => {
    const [title, content] = ['chat.settings.max_tokens.confirm', 'chat.settings.max_tokens.confirm_content'].map(
      (key) => t(key)
    )
    if (on && !(await modalConfirm({ title, content, okButtonProps: { danger: true } }))) return
    apply({ enableMaxTokens: on })
  }

  const reset = () => {
    setShown({ ...AFTER_RESET })
    store({ ...assistant, settings: { ...DEFAULT_ASSISTANT_SETTINGS } })
  }

  const switchRow = (name: 'temperature' | 'top_p', key: 'enableTemperature' | 'enableTopP') => (
    <SettingRow>
      <Named label={t(`chat.settings.${name}.label`)} tip={t(`chat.settings.${name}.tip`)} />
      <Switch style={AFTER_LABEL} checked={shown[key]} onChange={(on) => apply({ [key]: on })} />
    </SettingRow>
  )
  const promptWord = t('common.prompt')
  const words = { params: t('settings.assistant.model_params'), reset: t('common.reset') }

  return (
    <SettingContainer style={FRAME} theme={theme}>
      <SettingSubtitle style={NO_TOP}>{promptWord}</SettingSubtitle>
      <TextArea
        rows={4}
        spellCheck={false}
        value={assistant.prompt}
        placeholder={t('common.assistant') + promptWord}
        onChange={({ target }) => store({ ...assistant, prompt: target.value })}
      />
      <SettingSubtitle style={HEADING}>
        {words.params}
        <Tooltip mouseLeaveDelay={0} title={words.reset}>
          <Button type="text" icon={<ResetIcon size={16} />} onClick={reset} />
        </Tooltip>
      </SettingSubtitle>
      <Divider style={LINE} />
      {switchRow('temperature', 'enableTemperature')}
      {shown.enableTemperature ? (
        <Range
          value={shown.temperature}
          fallback={0}
          range={[0, 2]}
          step={0.01}
          marks={TEMPERATURE_MARKS}
          split={[20, 4]}
          gutter={12}
          onSlide={slideFor('temperature')}
          onSet={numberFor('temperature')}
        />
      ) : null}
      <Divider style={LINE} />
      {switchRow('top_p', 'enableTopP')}
      {shown.enableTopP ? (
        <Range
          value={shown.topP}
          fallback={1}
          range={[0, 1]}
          step={0.01}
          marks={TOP_P_MARKS}
          split={[20, 4]}
          gutter={12}
          onSlide={slideFor('topP')}
          onSet={numberFor('topP')}
        />
      ) : null}
      <Divider style={LINE} />
      <Row align="middle">
        <Named label={t('chat.settings.context_count.label')} tip={t('chat.settings.context_count.tip')} />
      </Row>
      <Range
        value={shown.contextCount}
        fallback={0}
        range={[0, 20]}
        step={1}
        marks={{ ...CONTEXT_MARKS, 20: t('chat.settings.max') }}
        split={[19, 5]}
        gutter={20}
        onSlide={slideFor('contextCount')}
        onSet={numberFor('contextCount')}
      />
      <Divider style={LINE} />
      <Flex {...SPREAD}>
        <Named label={t('chat.settings.max_tokens.label')} tip={t('chat.settings.max_tokens.tip')} />
        <Switch style={AFTER_LABEL} checked={shown.enableMaxTokens} onChange={limitOutput} />
      </Flex>
      {shown.enableMaxTokens ? (
        <Row {...WIDE_ROW}>
          <Col span={24}>
            <InputNumber
              changeOnBlur
              min={0}
              max={10000000}
              step={100}
              value={shown.maxTokens}
              style={FULL}
              disabled={!shown.enableMaxTokens}
              onChange={numberFor('maxTokens')}
            />
          </Col>
        </Row>
      ) : null}
    </SettingContainer>
  )
}

/** The default assistant settings in a dialog without buttons. */
const DefaultsDialog: FC<{ onDone: () => void }> = ({ onDone }) => {
  const { t } = useTranslation()
  const [open, close] = useOpen()
  const heading = t('settings.assistant.title')
  DefaultAssistantSettingsPopup.hide = close
  return (
    <Modal
      {...MODAL}
      width={500}
      footer={null}
      title={heading}
      open={open}
      onOk={close}
      onCancel={close}
      afterClose={onDone}>
      <AssistantDefaults />
    </Modal>
  )
}

const DefaultAssistantSettingsPopup = popupOf<void>('DefaultAssistantSettingsPopup', (_props, { finish }) => (
  <DefaultsDialog onDone={() => finish({})} />
))

export default DefaultAssistantSettingsPopup
