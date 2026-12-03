import { ArrowSquareUpRight, Check, Gear, Lightning, Warning } from '@phosphor-icons/react'
import OpenAIAlert from '@renderer/components/Alert/OpenAIAlert'
import { ErrorDetailModal } from '@renderer/components/ErrorDetailModal'
import { LoadingIcon } from '@renderer/components/Icons'
import { ApiKeyListPopup } from '@renderer/components/Popups/ApiKeyListPopup'
import { HelpTooltip } from '@renderer/components/TooltipIcons'
import { isRerankModel, isTextToImageModel } from '@renderer/config/models'
import { PROVIDER_URLS } from '@renderer/config/providers'
import { useTheme } from '@renderer/context/ThemeProvider'
import { useAllProviders, useProvider, useProviders } from '@renderer/hooks/useProvider'
import { useTimer } from '@renderer/hooks/useTimer'
import { checkApi } from '@renderer/services/ApiService'
import { useAppDispatch } from '@renderer/store'
import { setDefaultModel, setImageModel, setQuickModel, setTranslateModel } from '@renderer/store/llm'
import { isSystemProvider } from '@renderer/types'
import type { ApiKeyConnectivity } from '@renderer/types/healthCheck'
import { HealthStatus } from '@renderer/types/healthCheck'
import { formatApiKeys, getFancyProviderName, validateApiHost } from '@renderer/utils'
import { serializeHealthCheckError } from '@renderer/utils/error'
import * as kind from '@renderer/utils/provider'
import { Button, Divider, Input, Select, Space, Switch, Tooltip } from 'antd'
import Link from 'antd/es/typography/Link'
import { debounce } from 'lodash'
import type { FC, ReactNode } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  SettingContainer as Page,
  SettingHelpLink as HelpLink,
  SettingHelpText as Help,
  SettingHelpTextRow as HelpRow,
  SettingSubtitle as Subtitle,
  SettingTitle as Title
} from '..'
import { notice } from '../notify'
import ApiOptionsSettingsPopup from './ApiOptionsSettings/ApiOptionsSettingsPopup'
import AwsBedrockSettings from './AwsBedrockSettings'
import CustomHeaderPopup from './CustomHeaderPopup'
import DMXAPISettings from './DMXAPISettings'
import EasyIdeaProviderSetting from './EasyIdeaProviderSetting'
import EnterpriseProviderSetting from './EnterpriseProviderSetting'
import GithubCopilotSettings from './GithubCopilotSettings'
import { anthropicEndpoint, chatEndpoint, takesAnthropicHost } from './hosts'
import { GPUStackSettings, LMStudioSettings } from './KeepAliveSettings'
import { ModelList } from './ModelList'
import OVMSSettings from './OVMSSettings'
import SelectProviderModelPopup from './SelectProviderModelPopup'
import VertexAISettings from './VertexAISettings'

type Field = 'apiHost' | 'anthropicApiHost'

/** Providers that are configured by panels of their own: no host field, or no API key field. */
const WITHOUT_HOST = ['aws-bedrock']
const WITHOUT_KEY = ['copilot', 'vertexai']
/** The key is typed in bursts; it is saved once typing pauses. */
const KEY_SAVE_DELAY = 150
const AZURE_SAMPLE = '2024-xx-xx-preview'

const WRAP = { whiteSpace: 'break-spaces', wordBreak: 'break-all' } as const
const ROW_BETWEEN = { justifyContent: 'space-between' }
const COMPACT = { width: '100%', marginTop: 5 }
const STACKED = { flexDirection: 'column', alignItems: 'flex-start', gap: '4px' } as const
const WARNING_ICON = { color: 'var(--color-status-warning)', cursor: 'pointer' }
const PAGE = { background: 'var(--color-background)', padding: '20px 24px' }
const HOST_PICKER = { variant: 'borderless', size: 'small', style: { minWidth: 120, borderRadius: '2px' } } as const
const GEAR = <Gear size={16} />

/** The panels some providers add below the host fields. */
const EXTRA_PANELS: Record<string, FC> = {
  lmstudio: LMStudioSettings,
  gpustack: GPUStackSettings,
  'aws-bedrock': AwsBedrockSettings,
  vertexai: VertexAISettings
}

const nextTick = () => new Promise<void>((go) => setTimeout(go, 0))

/** The settings of one provider: API key and its check, hosts, provider panels and the models. */
const ProviderPage: FC<{ providerId: string }> = ({ providerId }) => {
  const { t } = useTranslation()
  const theme = useTheme().theme
  const timers = useTimer()
  const send = useAppDispatch()
  const { provider, models, updateProvider: save } = useProvider(providerId)
  const everyProvider = useAllProviders()
  const reorder = useProviders().updateProviders
  const { id, apiKey: storedKey, apiHost: storedHost, anthropicApiHost: storedAnthropic, enabled } = provider

  const [host, setHost] = useState(storedHost)
  const [anthropicHost, setAnthropicHost] = useState<string | undefined>(storedAnthropic)
  const [version, setVersion] = useState(provider.apiVersion)
  const [field, setField] = useState<Field>('apiHost')
  const [key, setKey] = useState(storedKey)
  const [check, setCheck] = useState<ApiKeyConnectivity>({ status: HealthStatus.NOT_CHECKED, checking: false })
  const [errorOpen, setErrorOpen] = useState(false)

  const sites = PROVIDER_URLS[id]
  const defaultHost = sites?.api?.url
  const name = getFancyProviderName(provider)
  const isDmx = id === 'dmxapi'
  const isCopilot = id === 'copilot'
  const anthropicCapable = useMemo(() => takesAnthropicHost(provider), [provider])
  const words = {
    key: t('settings.provider.api_key.label'),
    host: t('settings.provider.api_host'),
    anthropicHost: t('settings.provider.anthropic_api_host'),
    options: t('settings.provider.api.options.label'),
    getKey: t('settings.provider.get_api_key'),
    reset: t('settings.provider.api.url.reset')
  }

  const saveKey = useMemo(
    () => debounce((typed: string) => save({ apiKey: formatApiKeys(typed) }), KEY_SAVE_DELAY),
    [save]
  )

  /** Turning a provider on lists it first. */
  const moveToTop = (moving: string) => {
    const at = everyProvider.findIndex((candidate) => candidate.id === moving)
    if (at === -1) return
    const reordered = [...everyProvider]
    const [moved] = reordered.splice(at, 1)
    reorder([{ ...moved, enabled: true }, ...reordered])
  }

  // the first key of a provider turns it on and fills the default models that are still empty
  const keyBefore = useRef(storedKey)
  useEffect(() => {
    const hadKey = Boolean(keyBefore.current)
    keyBefore.current = storedKey
    if (hadKey || !storedKey) return
    if (!enabled) {
      save({ enabled: true })
      moveToTop(id)
    }
    const [first] = provider.models
    if (!first) return
    const chosen = window.store.getState().llm
    const imageModel = provider.models.find((model) => isTextToImageModel(model))
    if (!chosen.defaultModel?.id) send(setDefaultModel({ model: first }))
    if (!chosen.quickModel?.id) send(setQuickModel({ model: first }))
    if (!chosen.translateModel?.id) send(setTranslateModel({ model: first }))
    if (!chosen.imageModel?.id && imageModel) send(setImageModel({ model: imageModel }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storedKey])

  useEffect(() => {
    setKey(storedKey)
    setCheck({ status: HealthStatus.NOT_CHECKED })
  }, [storedKey])

  useEffect(() => {
    if (key !== storedKey) saveKey(key)
    return () => saveKey.cancel()
  }, [key, storedKey, saveKey])

  useEffect(() => {
    if (!isCopilot) setHost(storedHost)
  }, [storedHost, isCopilot])

  useEffect(() => setAnthropicHost(storedAnthropic), [storedAnthropic])

  useEffect(() => {
    if (!anthropicCapable && field === 'anthropicApiHost') setField('apiHost')
  }, [anthropicCapable, field])

  const commitHost = () => {
    if (!validateApiHost(host)) {
      setHost(storedHost)
      notice.failed('settings.provider.api_host_no_valid')
      return
    }
    if (kind.isVertexProvider(provider) || host.trim()) save({ apiHost: host })
    else setHost(storedHost)
  }

  const commitAnthropicHost = () => {
    const trimmed = anthropicHost?.trim() || undefined
    save({ anthropicApiHost: trimmed })
    setAnthropicHost(trimmed)
  }

  const resetHost = () => {
    setHost(defaultHost)
    save({ apiHost: defaultHost })
  }

  const openKeyList = async () => {
    if (key !== storedKey) {
      save({ apiKey: formatApiKeys(key) })
      await nextTick()
    }
    const title = `${name} ${t('settings.provider.api.key.list.title')}`
    await ApiKeyListPopup.show({ providerId: id, title, providerType: 'llm' })
  }

  const toast = (kindOf: 'success' | 'error', timeout: number, title: string) =>
    window.toast[kindOf]({ timeout, title })
  const settleCheck = () => setCheck((now) => ({ ...now, status: HealthStatus.NOT_CHECKED }))

  const checkKey = async () => {
    const formatted = formatApiKeys(key)
    if (formatted.includes(',')) {
      await openKeyList()
      return
    }
    if (!models.some((model) => !isRerankModel(model))) {
      toast('error', 5000, t('settings.provider.no_models_for_check'))
      return
    }
    const picked = await SelectProviderModelPopup.show({ provider })
    if (!picked) {
      notice.failed('message.error.enter.model')
      return
    }
    try {
      setCheck((now) => ({ ...now, checking: true, status: HealthStatus.NOT_CHECKED }))
      await checkApi({ ...provider, apiHost: host, apiKey: formatted }, picked)
      toast('success', 2000, t('message.api.connection.success'))
      setCheck((now) => ({ ...now, status: HealthStatus.SUCCESS }))
      timers.setTimeoutTimer('onCheckApi', settleCheck, 3000)
    } catch (failure) {
      toast('error', 8000, t('message.api.connection.failed'))
      setCheck((now) => ({ ...now, status: HealthStatus.FAILED, error: serializeHealthCheckError(failure) }))
    } finally {
      setCheck((now) => ({ ...now, checking: false }))
    }
  }

  if (provider.easyideaMode === 'enterprise') return <EnterpriseProviderSetting providerId={providerId} />
  if (provider.easyideaMode === 'personal') return <EasyIdeaProviderSetting providerId={providerId} />

  const passed = check.status === HealthStatus.SUCCESS
  const failedBadge =
    check.checking || check.status !== HealthStatus.FAILED ? null : (
      <>
        <Tooltip title={check.error?.message || t('settings.models.check.failed')}>
          <Warning size={16} style={WARNING_ICON} onClick={() => setErrorOpen(true)} />
        </Tooltip>
        <ErrorDetailModal open={errorOpen} onClose={() => setErrorOpen(false)} error={check.error} />
      </>
    )

  let checkLabel: ReactNode = t('settings.provider.check')
  if (check.checking) checkLabel = <LoadingIcon />
  else if (passed) checkLabel = <Check size={16} className="lucide-custom" />
  const keySite = isDmx ? undefined : sites?.websites?.apiKey

  const keySection = (
    <>
      <Subtitle className="flex items-center justify-between" style={{ marginTop: 5 }}>
        {words.key}
        {isCopilot ? null : (
          <Tooltip mouseEnterDelay={0.5} title={t('settings.provider.api.key.list.open')}>
            <Button type="text" icon={GEAR} onClick={openKeyList} />
          </Tooltip>
        )}
      </Subtitle>
      <Space.Compact data-tour="api-key-input" style={COMPACT}>
        <Input.Password
          spellCheck={false}
          value={key}
          suffix={failedBadge}
          disabled={isCopilot}
          autoFocus={enabled && storedKey === ''}
          placeholder={words.key}
          onChange={({ target }) => setKey(target.value)}
        />
        <Button
          data-tour="check-api-key-btn"
          ghost={passed}
          type={passed ? 'primary' : 'default'}
          disabled={!host || check.checking}
          onClick={checkKey}>
          {checkLabel}
        </Button>
      </Space.Compact>
      <HelpRow style={ROW_BETWEEN}>
        <div className="flex flex-row items-center">
          {keySite ? (
            <HelpLink data-tour="get-api-key-link" target="_blank" href={keySite}>
              {words.getKey}
            </HelpLink>
          ) : null}
          {id === 'nvidia' ? <Help style={{ marginLeft: 8 }}>{t('settings.provider.nvidia.api_key_tip')}</Help> : null}
        </div>
        <Help>{t('settings.provider.api_key.tip')}</Help>
      </HelpRow>
    </>
  )

  const fieldChoices: { value: Field; label: string }[] = [{ value: 'apiHost', label: words.host }]
  if (anthropicCapable) fieldChoices.push({ value: 'anthropicApiHost', label: words.anthropicHost })
  const anthropicPreview = anthropicEndpoint(anthropicHost ?? storedAnthropic) || '—'

  const hostSection = (
    <>
      <Subtitle className="flex items-center justify-between">
        <div className="flex flex-row items-center gap-1">
          <Select {...HOST_PICKER} value={field} options={fieldChoices} onChange={setField} />
          <HelpTooltip title={t('settings.provider.api.url.tip')} />
        </div>
        <Button type="text" icon={GEAR} onClick={() => CustomHeaderPopup.show({ provider })} />
      </Subtitle>
      {field === 'apiHost' ? (
        <>
          <Space.Compact style={COMPACT}>
            <Input
              value={host}
              placeholder={words.host}
              onChange={({ target }) => setHost(target.value)}
              onBlur={commitHost}
            />
            {defaultHost && host !== defaultHost ? (
              <Button danger onClick={resetHost}>
                {words.reset}
              </Button>
            ) : null}
          </Space.Compact>
          {kind.isVertexProvider(provider) ? (
            <HelpRow>
              <Help>{t('settings.provider.vertex_ai.api_host_help')}</Help>
            </HelpRow>
          ) : null}
          <HelpRow style={ROW_BETWEEN}>
            <Help style={{ ...WRAP, marginLeft: 6, marginRight: '1em' }}>
              {t('settings.provider.api_host_preview', { url: chatEndpoint(provider, host) })}
            </Help>
          </HelpRow>
        </>
      ) : null}
      {field === 'anthropicApiHost' && anthropicCapable ? (
        <>
          <Space.Compact style={COMPACT}>
            <Input
              value={anthropicHost ?? ''}
              placeholder={words.anthropicHost}
              onChange={({ target }) => setAnthropicHost(target.value)}
              onBlur={commitAnthropicHost}
            />
          </Space.Compact>
          <HelpRow style={STACKED}>
            <Help style={{ ...WRAP, marginLeft: 6 }}>
              {t('settings.provider.anthropic_api_host_preview', { url: anthropicPreview })}
            </Help>
          </HelpRow>
        </>
      ) : null}
    </>
  )

  const azureSection = (
    <>
      <Subtitle>{t('settings.provider.api_version')}</Subtitle>
      <Space.Compact style={COMPACT}>
        <Input
          value={version}
          placeholder={AZURE_SAMPLE}
          onChange={({ target }) => setVersion(target.value)}
          onBlur={() => save({ apiVersion: version })}
        />
      </Space.Compact>
      <HelpRow style={ROW_BETWEEN}>
        <Help style={{ minWidth: 'fit-content' }}>{t('settings.provider.azure.apiversion.tip')}</Help>
      </HelpRow>
    </>
  )

  const Panel = EXTRA_PANELS[id]
  const hasOptions = !isSystemProvider(provider) || kind.isSupportAnthropicPromptCacheProvider(provider)
  const switchOn = (on: boolean) => {
    save({ apiHost: host, enabled: on })
    if (on) moveToTop(id)
  }

  return (
    <Page theme={theme} style={PAGE}>
      <Title style={{ marginBottom: 4 }}>
        <div className="flex items-center gap-1.5">
          <span className="font-semibold text-[16px] tracking-[-0.01em]">{name}</span>
          {sites?.websites?.official ? (
            <Link target="_blank" href={sites.websites.official} style={{ display: 'flex' }}>
              <Button size="small" type="text" icon={<ArrowSquareUpRight size={14} />} />
            </Link>
          ) : null}
          {hasOptions ? (
            <Tooltip title={words.options}>
              <Button
                size="small"
                type="text"
                icon={<Lightning size={14} />}
                onClick={() => ApiOptionsSettingsPopup.show({ providerId: id })}
              />
            </Tooltip>
          ) : null}
        </div>
        <Switch key={id} value={enabled} onChange={switchOn} />
      </Title>
      <Divider style={{ width: '100%', margin: '12px 0' }} />
      <HelpRow style={{ marginBottom: 8 }}>
        <Help>{t('settings.provider.free_api_key_tip')}</Help>
      </HelpRow>
      {id === 'openai' ? <OpenAIAlert /> : null}
      {id === 'ovms' ? <OVMSSettings /> : null}
      {isDmx ? <DMXAPISettings providerId={id} /> : null}
      {WITHOUT_HOST.includes(id) ? null : (
        <>
          {WITHOUT_KEY.includes(id) ? null : keySection}
          {isDmx ? null : hostSection}
        </>
      )}
      {kind.isAzureOpenAIProvider(provider) ? azureSection : null}
      {isCopilot ? <GithubCopilotSettings providerId={id} /> : null}
      {Panel ? <Panel /> : null}
      <ModelList providerId={id} />
    </Page>
  )
}

export default ProviderPage
