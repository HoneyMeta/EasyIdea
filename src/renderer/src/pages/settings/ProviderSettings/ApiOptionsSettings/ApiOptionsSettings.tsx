import { InfoTooltip } from '@renderer/components/TooltipIcons'
import { useProvider } from '@renderer/hooks/useProvider'
import type { AnthropicCacheControlSettings, Provider, ProviderApiOptions } from '@renderer/types'
import { isSupportAnthropicPromptCacheProvider } from '@renderer/utils/provider'
import { Divider, InputNumber, Switch } from 'antd'
import type { ReactNode } from 'react'
import { startTransition } from 'react'
import { useTranslation } from 'react-i18next'

type Flag = keyof ProviderApiOptions

/**
 * One switch per API option. `inverted` options are stored as "not supported" flags, so the
 * switch is on while the flag is off.
 */
interface Toggle {
  key: string
  flag: Flag
  inverted: boolean
  label: string
  help: string
}

/** Options that only make sense for OpenAI-style APIs. */
const OPENAI_TYPES = ['openai', 'openai-response', 'azure-openai']

const SEPARATOR = { margin: '8px 0' }
const NARROW = { width: 100 }
const NO_CACHE: AnthropicCacheControlSettings = { tokenThreshold: 0, cacheSystemMessage: true, cacheLastNMessages: 0 }

const Line = ({ label, hint, children }: { label: ReactNode; hint: string; children: ReactNode }) => (
  <div className="flex w-full items-center justify-between">
    <div className="flex items-center gap-1.5">
      {label}
      <InfoTooltip title={hint} />
    </div>
    {children}
  </div>
)

/** The request options of a provider (developer role, stream options, ...) and its Anthropic prompt cache. */
const RequestOptions = ({ providerId }: { providerId: string }) => {
  const { t } = useTranslation()
  const { provider, updateProvider: store } = useProvider(providerId)
  const update = (changes: Partial<Provider>) =>
    startTransition(() => {
      store(changes)
    })
  const option = (key: string, flag: Flag, inverted: boolean, name: string): Toggle => ({
    key,
    flag,
    inverted,
    label: t(`settings.provider.api.options.${name}.label`),
    help: t(`settings.provider.api.options.${name}.help`)
  })

  const toggles: Toggle[] = [option('openai_array_content', 'isNotSupportArrayContent', true, 'array_content')]
  if (OPENAI_TYPES.includes(provider.type)) {
    toggles.push(
      option('openai_developer_role', 'isSupportDeveloperRole', false, 'developer_role'),
      option('openai_stream_options', 'isNotSupportStreamOptions', true, 'stream_options'),
      option('openai_service_tier', 'isSupportServiceTier', false, 'service_tier'),
      option('openai_enable_thinking', 'isNotSupportEnableThinking', true, 'enable_thinking'),
      option('openai_verbosity', 'isNotSupportVerbosity', true, 'verbosity')
    )
  }

  const flip = ({ flag, inverted }: Toggle, on: boolean) =>
    update({ apiOptions: { ...provider.apiOptions, [flag]: inverted ? !on : on } })
  const isOn = ({ flag, inverted }: Toggle) =>
    inverted ? !provider.apiOptions?.[flag] : Boolean(provider.apiOptions?.[flag])

  const cache = provider.anthropicCacheControl ?? NO_CACHE
  const setCache = (changes: Partial<AnthropicCacheControlSettings>) =>
    update({ anthropicCacheControl: { ...cache, ...changes } })
  const cacheText = (name: string) => t(`settings.provider.api.options.anthropic_cache.${name}`)

  return (
    <div className="flex w-full flex-col gap-4">
      {toggles.map((toggle) => (
        <Line
          key={toggle.key}
          hint={toggle.help}
          label={
            <label htmlFor={toggle.key} style={{ cursor: 'pointer' }}>
              {toggle.label}
            </label>
          }>
          <Switch id={toggle.key} checked={isOn(toggle)} onChange={(on) => flip(toggle, on)} />
        </Line>
      ))}
      {isSupportAnthropicPromptCacheProvider(provider) ? (
        <>
          <Divider style={SEPARATOR} />
          <Line label={<span>{cacheText('token_threshold')}</span>} hint={cacheText('token_threshold_help')}>
            <InputNumber
              min={0}
              max={100000}
              value={cache.tokenThreshold}
              style={NARROW}
              onChange={(value) => setCache({ tokenThreshold: value ?? 0 })}
            />
          </Line>
          {cache.tokenThreshold > 0 ? (
            <>
              <Line label={<span>{cacheText('cache_system')}</span>} hint={cacheText('cache_system_help')}>
                <Switch checked={cache.cacheSystemMessage} onChange={(on) => setCache({ cacheSystemMessage: on })} />
              </Line>
              <Line label={<span>{cacheText('cache_last_n')}</span>} hint={cacheText('cache_last_n_help')}>
                <InputNumber
                  min={0}
                  max={10}
                  value={cache.cacheLastNMessages}
                  style={NARROW}
                  onChange={(value) => setCache({ cacheLastNMessages: value ?? 0 })}
                />
              </Line>
            </>
          ) : null}
        </>
      ) : null}
    </div>
  )
}

export default RequestOptions
