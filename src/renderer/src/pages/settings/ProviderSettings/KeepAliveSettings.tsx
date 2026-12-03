import { useGPUStackSettings } from '@renderer/hooks/useGPUStack'
import { useLMStudioSettings } from '@renderer/hooks/useLMStudio'
import { InputNumber } from 'antd'
import type { FC } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SettingSubtitle as Subtitle } from '..'
import { hintRow } from './panelParts'

const FULL = { width: '100%' }
const HEADING = { marginBottom: 5 }

interface Props {
  /** The keep-alive minutes of the server and how to store them. */
  settings: { keepAliveTime: number; setKeepAliveTime: (minutes: number) => void }
  /** Title, unit placeholder and description, as i18n keys. */
  keys: [title: string, placeholder: string, description: string]
  /** LM Studio takes whole, non-negative minutes; GPUStack any number. */
  whole?: boolean
}

/** How long a local server keeps a model loaded, saved when the field loses focus. */
const KeepAlive: FC<Props> = ({ settings, keys, whole = false }) => {
  const { t } = useTranslation()
  const [title, unit, description] = keys.map((key) => t(key))
  const [typed, setTyped] = useState(settings.keepAliveTime)
  return (
    <div>
      <Subtitle style={HEADING}>{title}</Subtitle>
      <InputNumber
        step={5}
        min={whole ? 0 : undefined}
        value={typed}
        suffix={unit}
        style={FULL}
        onChange={(value) => setTyped(whole ? Math.floor(Number(value)) : Number(value))}
        onBlur={() => settings.setKeepAliveTime(typed)}
      />
      {hintRow(description)}
    </div>
  )
}

export const LMStudioSettings: FC = () => (
  <KeepAlive
    whole
    settings={useLMStudioSettings()}
    keys={[
      'lmstudio.keep_alive_time.title',
      'lmstudio.keep_alive_time.placeholder',
      'lmstudio.keep_alive_time.description'
    ]}
  />
)

export const GPUStackSettings: FC = () => (
  <KeepAlive
    settings={useGPUStackSettings()}
    keys={[
      'gpustack.keep_alive_time.title',
      'gpustack.keep_alive_time.placeholder',
      'gpustack.keep_alive_time.description'
    ]}
  />
)
