import { CaretDown } from '@phosphor-icons/react'
import type { MCPServer } from '@renderer/types'
import type { FormInstance, FormItemProps } from 'antd'
import { Form, Input, Radio, Select, Switch } from 'antd'
import type { FC, ReactNode } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { Mirror, ServerFormValues } from './serverValues'

const MONO = { fontFamily: 'monospace' } as const
const CUSTOM_GAP = { marginTop: 8 }
const FULL = { width: '100%' }
const TIMEOUT_HELP = 'Timeout in seconds for requests to this server, default is 60 seconds'
const COMMA = [',']
const NOT_EMPTY = [{ required: true, message: '' }]

export interface RegistryState {
  /** The user picked "custom" (or the stored address is not one of the mirrors). */
  custom: boolean
  customUrl: string
}

interface RegistryPickerProps extends RegistryState {
  value?: string
  onChange?: (url: string) => void
  mirrors: Mirror[]
  onPick: (url: string) => void
  onCustomUrl: (url: string) => void
}

/** Default registry, the mirrors and "custom" with its address field; the form keeps the chosen URL. */
const RegistryPicker: FC<RegistryPickerProps> = ({
  value,
  onChange,
  mirrors,
  custom,
  customUrl,
  onPick,
  onCustomUrl
}) => {
  const { t } = useTranslation()
  const choices: Mirror[] = [{ name: t('settings.mcp.registryDefault'), url: '' }, ...mirrors]
  return (
    <>
      <Radio.Group value={custom ? 'custom' : value || ''} onChange={(event) => onChange?.(event.target.value)}>
        {choices.map(({ name, url }) => (
          <Radio key={url || 'no-proxy'} value={url} onChange={() => onPick(url)}>
            {name}
          </Radio>
        ))}
      </Radio.Group>
      {custom && (
        <Input
          style={CUSTOM_GAP}
          value={customUrl}
          onChange={(event) => onCustomUrl(event.target.value)}
          placeholder={t('settings.mcp.customRegistryPlaceholder', '请输入私有仓库地址，如: https://npm.company.com')}
        />
      )}
    </>
  )
}

interface ServerFormProps {
  form: FormInstance<ServerFormValues>
  server: MCPServer
  transport: MCPServer['type']
  mirrors?: Mirror[]
  registry: RegistryState
  readOnly: boolean
  onTransport: (transport: MCPServer['type']) => void
  onEdited: () => void
  onPickRegistry: (url: string) => void
  onCustomRegistry: (url: string) => void
}

/** The "general" tab of a server: identity, how to reach or launch it, and the optional details. */
const ServerForm: FC<ServerFormProps> = (props) => {
  const { form, server, transport, mirrors, registry, readOnly } = props
  const { t } = useTranslation()
  const [showMore, setShowMore] = useState(false)

  const field = (name: keyof ServerFormValues, label: string, control: ReactNode, extra?: FormItemProps) => (
    <Form.Item name={name} label={label} {...extra}>
      {control}
    </Form.Item>
  )
  const listField = (name: 'args' | 'env' | 'headers', label: string, tip: string, sample: string) =>
    field(name, label, <Input.TextArea rows={3} placeholder={sample} style={MONO} />, { tooltip: tip })

  const textField = (name: keyof ServerFormValues, label: string, hint: string) =>
    field(name, label, <Input placeholder={hint} />)
  const tagsHint = t('settings.mcp.tagsPlaceholder', 'Enter tags')
  const moreLabel = t('common.advanced_settings')

  const reachedByUrl = transport === 'sse' || transport === 'streamableHttp'
  const launched = transport === 'stdio' || transport === 'inMemory'

  return (
    <Form
      form={form}
      layout="vertical"
      disabled={readOnly}
      onValuesChange={props.onEdited}
      style={{ overflowY: 'auto', width: 'calc(100% + 10px)', paddingRight: 10 }}>
      {field(
        'name',
        t('settings.mcp.name'),
        <Input placeholder={t('common.name')} disabled={readOnly || server.type === 'inMemory'} />,
        { rules: NOT_EMPTY }
      )}
      {field(
        'description',
        t('settings.mcp.description'),
        <Input.TextArea rows={2} placeholder={t('common.description')} />
      )}

      {server.type !== 'inMemory' &&
        field(
          'transport',
          t('settings.mcp.type'),
          <Select
            onChange={props.onTransport}
            options={[
              { value: 'stdio', label: t('settings.mcp.stdio') },
              { value: 'sse', label: t('settings.mcp.sse') },
              { value: 'streamableHttp', label: t('settings.mcp.streamableHttp') }
            ]}
          />,
          { rules: [{ required: true }], initialValue: 'stdio' }
        )}

      {reachedByUrl && (
        <>
          {field(
            'baseUrl',
            t('settings.mcp.url'),
            <Input placeholder={`http://localhost:3000/${transport === 'sse' ? 'sse' : 'mcp'}`} />,
            { rules: NOT_EMPTY, tooltip: t('settings.mcp.baseUrlTooltip') }
          )}
          {listField(
            'headers',
            t('settings.mcp.headers'),
            t('settings.mcp.headersTooltip'),
            'Content-Type=application/json\nAuthorization=Bearer token'
          )}
        </>
      )}

      {transport === 'stdio' &&
        field('command', t('settings.mcp.command'), <Input placeholder="uvx or npx" />, { rules: NOT_EMPTY })}
      {transport === 'stdio' && mirrors && (
        <Form.Item label={t('settings.mcp.registry')} tooltip={t('settings.mcp.registryTooltip')}>
          <Form.Item name="registryUrl" noStyle>
            <RegistryPicker
              mirrors={mirrors}
              custom={registry.custom}
              customUrl={registry.customUrl}
              onPick={props.onPickRegistry}
              onCustomUrl={props.onCustomRegistry}
            />
          </Form.Item>
        </Form.Item>
      )}

      {launched && (
        <>
          {listField('args', t('settings.mcp.args'), t('settings.mcp.argsTooltip'), 'arg1\narg2')}
          {listField('env', t('settings.mcp.env'), t('settings.mcp.envTooltip'), 'KEY1=value1\nKEY2=value2')}
        </>
      )}

      {field(
        'longRunning',
        t('settings.mcp.longRunning', 'Long Running'),
        <Switch size="small" style={{ marginLeft: 10 }} />,
        {
          tooltip: t('settings.mcp.longRunningTooltip'),
          layout: 'horizontal',
          valuePropName: 'checked'
        }
      )}
      {field(
        'timeout',
        t('settings.mcp.timeout', 'Timeout'),
        <Input type="number" min={1} placeholder="60" addonAfter="s" />,
        {
          tooltip: t('settings.mcp.timeoutTooltip', TIMEOUT_HELP)
        }
      )}

      <div
        className="-mt-2.5 mb-4 flex cursor-pointer items-center text-[var(--color-primary)]"
        onClick={() => setShowMore((open) => !open)}>
        <CaretDown
          size={18}
          style={{
            marginRight: 8,
            stroke: 'var(--color-primary)',
            transform: `rotate(${showMore ? 180 : 0}deg)`,
            transition: 'transform 0.3s'
          }}
        />
        {moreLabel}
      </div>

      {showMore && (
        <>
          {textField(
            'provider',
            t('settings.mcp.provider', 'Provider'),
            t('settings.mcp.providerPlaceholder', 'Provider name')
          )}
          {textField('providerUrl', t('settings.mcp.providerUrl', 'Provider URL'), 'https://provider-website.com')}
          {textField('logoUrl', t('settings.mcp.logoUrl', 'Logo URL'), 'https://example.com/logo.png')}
          {field(
            'tags',
            t('settings.mcp.tags', 'Tags'),
            <Select mode="tags" style={FULL} tokenSeparators={COMMA} placeholder={tagsHint} />
          )}
        </>
      )}
    </Form>
  )
}

export default ServerForm
