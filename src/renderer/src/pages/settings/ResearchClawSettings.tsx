import { ArrowSquareOut, ShieldWarning } from '@phosphor-icons/react'
import dingTalkLogo from '@renderer/assets/images/apps/dingding.png'
import ResearchClawLogo from '@renderer/components/ResearchClaw/ResearchClawLogo'
import { RESEARCH_CLAW_SHORTCUT_LABEL } from '@renderer/config/constant'
import { useTheme } from '@renderer/context/ThemeProvider'
import { useAppDispatch, useAppSelector } from '@renderer/store'
import {
  type ResearchClawChannelConfig,
  setChannelConfig,
  setFullAccessEnabled,
  setResearchClawFloatingBubbleEnabled
} from '@renderer/store/researchClaw'
import type {
  ResearchClawChannelConfigPayload,
  ResearchClawChannelKey,
  ResearchClawDingTalkIntegrationMode
} from '@shared/researchClaw'
import { DEFAULT_RESEARCH_CLAW_DINGTALK_INTEGRATION_MODE } from '@shared/researchClaw'
import { Alert, Button, Input, Select, Space, Switch, Tag } from 'antd'
import type { TFunction } from 'i18next'
import type { FC } from 'react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import {
  SettingContainer as Page,
  SettingGroup as Group,
  SettingHelpText,
  SettingHelpTextRow as HelpRow,
  SettingRow,
  SettingRowTitle,
  SettingSubtitle,
  SettingTitle
} from '.'

const CHANNEL_DOCS: Record<ResearchClawChannelKey, string> = {
  feishu: 'https://officialsite.honeymeta.com/docs/advanced-basic/research-claw/feishu-remote-control',
  dingtalk: 'https://officialsite.honeymeta.com/docs/advanced-basic/research-claw/dingtalk-remote-control'
}

const DINGTALK_QUICK_GUIDE_URL = 'https://ccnhyw5x84zf.feishu.cn/wiki/IFcCwXHUxi8eEake86vcngNtngc?from=from_copylink'

const getChannelFieldsConfig = (
  t: TFunction
): Record<
  ResearchClawChannelKey,
  Array<{ key: keyof ResearchClawChannelConfigPayload; label: string; secret?: boolean; placeholder: string }>
> => ({
  feishu: [
    { key: 'appId', label: 'App ID', placeholder: 'cli_xxx / app_xxx' },
    {
      key: 'appSecret',
      label: 'App Secret',
      secret: true,
      placeholder: t('settings.researchclaw.field.feishu_app_secret')
    },
    {
      key: 'verificationToken',
      label: 'Verification Token',
      secret: true,
      placeholder: t('settings.researchclaw.field.feishu_verification_token')
    },
    {
      key: 'encryptKey',
      label: 'Encrypt Key',
      secret: true,
      placeholder: t('settings.researchclaw.field.feishu_encrypt_key')
    }
  ],
  dingtalk: [
    { key: 'clientId', label: 'Client ID', placeholder: t('settings.researchclaw.field.dingtalk_client_id') },
    {
      key: 'clientSecret',
      label: 'Client Secret',
      secret: true,
      placeholder: t('settings.researchclaw.field.dingtalk_client_secret')
    },
    { key: 'robotCode', label: 'Robot Code', placeholder: t('settings.researchclaw.field.dingtalk_robot_code') }
  ]
})

const getChannelTitles = (t: TFunction): Record<ResearchClawChannelKey, string> => ({
  feishu: t('settings.researchclaw.channel.feishu_title'),
  dingtalk: t('settings.researchclaw.channel.dingtalk_title')
})

const VISIBLE_CHANNELS: ResearchClawChannelKey[] = ['dingtalk']

const getDingTalkIntegrationOptions = (
  t: TFunction
): Array<{
  value: ResearchClawDingTalkIntegrationMode
  label: string
  description: string
}> => [
  {
    value: 'stream',
    label: t('settings.researchclaw.dingtalk_mode.stream_label'),
    description: t('settings.researchclaw.dingtalk_mode.stream_description')
  },
  {
    value: 'openclaw_ai_employee',
    label: t('settings.researchclaw.dingtalk_mode.openclaw_label'),
    description: t('settings.researchclaw.dingtalk_mode.openclaw_description')
  }
]

const resolveDingTalkIntegrationMode = (
  draft: ResearchClawChannelConfigPayload,
  config: ResearchClawChannelConfig
): ResearchClawDingTalkIntegrationMode => {
  return (
    draft.dingtalkIntegrationMode || config.dingtalkIntegrationMode || DEFAULT_RESEARCH_CLAW_DINGTALK_INTEGRATION_MODE
  )
}

const getChannelFields = (
  channel: ResearchClawChannelKey,
  draft: ResearchClawChannelConfigPayload,
  config: ResearchClawChannelConfig,
  t: TFunction
) => {
  const channelFields = getChannelFieldsConfig(t)
  if (channel !== 'dingtalk') {
    return channelFields[channel]
  }

  return resolveDingTalkIntegrationMode(draft, config) === 'openclaw_ai_employee' ? [] : channelFields[channel]
}

const getChannelDescription = (
  channel: ResearchClawChannelKey,
  draft: ResearchClawChannelConfigPayload,
  config: ResearchClawChannelConfig,
  t: TFunction
) => {
  if (channel === 'feishu') {
    return t('settings.researchclaw.channel.feishu_description')
  }

  return resolveDingTalkIntegrationMode(draft, config) === 'openclaw_ai_employee'
    ? t('settings.researchclaw.channel.dingtalk_description_openclaw')
    : t('settings.researchclaw.channel.dingtalk_description_stream')
}

const STATUS_COLORS: Record<ResearchClawChannelConfig['connectionStatus'], string> = {
  unknown: 'default',
  connecting: 'processing',
  connected: 'success',
  disconnected: 'default',
  error: 'error'
}

const ResearchClawSettings: FC = () => {
  const { t } = useTranslation()
  const dispatch = useAppDispatch()
  const { theme } = useTheme()
  const researchClaw = useAppSelector((state) => state.researchClaw)
  const [drafts, setDrafts] = useState<Record<ResearchClawChannelKey, ResearchClawChannelConfigPayload>>({
    feishu: { enabled: false },
    dingtalk: { enabled: false }
  })
  const [busyKey, setBusyKey] = useState<string | null>(null)

  const channelConfigs = useMemo(
    () => ({
      feishu: researchClaw.feishuConfig,
      dingtalk: researchClaw.dingtalkConfig
    }),
    [researchClaw.dingtalkConfig, researchClaw.feishuConfig]
  )

  const refreshChannelConfig = useCallback(
    async (channel: ResearchClawChannelKey) => {
      const config = await window.api.researchClaw.getChannelConfig(channel)
      dispatch(setChannelConfig({ channel, config }))
      setDrafts((current) => ({
        ...current,
        [channel]: {
          ...current[channel],
          enabled: config.enabled
        }
      }))
      return config
    },
    [dispatch]
  )

  useEffect(() => {
    void Promise.all(VISIBLE_CHANNELS.map((channel) => refreshChannelConfig(channel)))
  }, [refreshChannelConfig])

  const handleToggleFloatingBubble = useCallback(
    (checked: boolean) => {
      dispatch(setResearchClawFloatingBubbleEnabled(checked))
      void window.api.researchClaw.setFloatingBubbleEnabled(checked)

      if (checked) {
        void window.api.researchClaw.showFloatingBubble()
        window.toast.success(t('settings.researchclaw.bubble_enabled'))
        return
      }

      void window.api.researchClaw.hideFloatingBubble()
      window.toast.info(t('settings.researchclaw.bubble_disabled', { shortcut: RESEARCH_CLAW_SHORTCUT_LABEL }))
    },
    [dispatch, t]
  )

  const handleToggleFullAccess = useCallback(
    (checked: boolean) => {
      if (!checked) {
        dispatch(setFullAccessEnabled(false))
        return
      }

      window.modal.confirm({
        title: t('settings.researchclaw.full_access_confirm_title'),
        content: t('settings.researchclaw.full_access_confirm_content'),
        okText: t('settings.researchclaw.full_access_confirm_ok'),
        cancelText: t('common.cancel'),
        onOk: () => {
          dispatch(setFullAccessEnabled(true))
        }
      })
    },
    [dispatch, t]
  )

  const updateDraft = useCallback(
    (channel: ResearchClawChannelKey, key: keyof ResearchClawChannelConfigPayload, value: string | boolean) => {
      setDrafts((current) => ({
        ...current,
        [channel]: {
          ...current[channel],
          [key]: value
        }
      }))
    },
    []
  )

  const runChannelAction = useCallback(
    async (
      channel: ResearchClawChannelKey,
      action: 'save' | 'validate' | 'test',
      executor: () => Promise<{ valid: boolean; errors: string[]; warnings: string[] }>
    ) => {
      const key = `${channel}:${action}`
      setBusyKey(key)
      try {
        const result = await executor()
        if (!result.valid) {
          window.modal.error({
            title: t('settings.researchclaw.validate_failed_title', { channel: getChannelTitles(t)[channel] }),
            content: result.errors.join('\n') || t('settings.researchclaw.check_config_items'),
            centered: true
          })
          return
        }

        if (result.warnings.length > 0) {
          window.toast.success(result.warnings[0])
        } else {
          window.toast.success(
            action === 'save'
              ? t('settings.researchclaw.config_saved')
              : t('settings.researchclaw.connection_validated')
          )
        }

        await refreshChannelConfig(channel)
      } catch (error: any) {
        window.toast.error(error?.message || t('settings.researchclaw.action_failed'))
      } finally {
        setBusyKey(null)
      }
    },
    [refreshChannelConfig, t]
  )

  const handleChannelEnabledChange = useCallback(
    (channel: ResearchClawChannelKey, checked: boolean) => {
      updateDraft(channel, 'enabled', checked)
      const payload = checked ? { ...drafts[channel], enabled: true } : { enabled: false }
      void runChannelAction(channel, 'save', () => window.api.researchClaw.saveChannelConfig(channel, payload))
    },
    [drafts, runChannelAction, updateDraft]
  )

  const openChannelDocs = useCallback((channel: ResearchClawChannelKey) => {
    window.open(CHANNEL_DOCS[channel], '_blank', 'noopener,noreferrer')
  }, [])

  return (
    <Page theme={theme}>
      <SettingTitle>{t('settings.researchclaw.title')}</SettingTitle>

      <HeroCard>
        <HeroLeft>
          <ResearchClawLogo size={62} />
          <HeroText>
            <HeroTitle>{t('settings.researchclaw.hero_title')}</HeroTitle>
            <HeroDescription>{t('settings.researchclaw.hero_description')}</HeroDescription>
          </HeroText>
        </HeroLeft>
        <Space wrap>
          <Button
            type="primary"
            icon={<ArrowSquareOut size={14} />}
            onClick={() => void window.api.researchClaw.showDialogWindow()}>
            {t('settings.researchclaw.open_dialog', { shortcut: RESEARCH_CLAW_SHORTCUT_LABEL })}
          </Button>
          <Button
            disabled={!researchClaw.floatingBubbleEnabled}
            onClick={() => void window.api.researchClaw.showFloatingBubble()}>
            {t('settings.researchclaw.show_bubble')}
          </Button>
        </Space>
      </HeroCard>

      <Group theme={theme}>
        <SettingRow>
          <SettingRowTitle>{t('settings.researchclaw.show_bubble_row')}</SettingRowTitle>
          <Switch checked={researchClaw.floatingBubbleEnabled} onChange={handleToggleFloatingBubble} />
        </SettingRow>
        <HelpRow>
          <SettingHelpText>
            {t('settings.researchclaw.bubble_help', { shortcut: RESEARCH_CLAW_SHORTCUT_LABEL })}
          </SettingHelpText>
        </HelpRow>
        <HelpRow>
          <SettingHelpText>{t('settings.researchclaw.dingtalk_help')}</SettingHelpText>
        </HelpRow>
      </Group>

      <SettingSubtitle>{t('settings.researchclaw.remote_channel')}</SettingSubtitle>
      <ChannelsGrid>
        {VISIBLE_CHANNELS.map((channel) => {
          const config = channelConfigs[channel]
          const draft = drafts[channel]
          const channelFields = getChannelFields(channel, draft, config, t)
          const dingtalkIntegrationMode =
            channel === 'dingtalk'
              ? resolveDingTalkIntegrationMode(draft, config)
              : DEFAULT_RESEARCH_CLAW_DINGTALK_INTEGRATION_MODE

          return (
            <ChannelCard key={channel}>
              <ChannelHeader>
                <div>
                  <ChannelTitleRow>
                    {channel === 'dingtalk' && (
                      <ChannelLogo src={dingTalkLogo} alt={t('settings.researchclaw.dingtalk_logo_alt')} />
                    )}
                    <ChannelTitle>{getChannelTitles(t)[channel]}</ChannelTitle>
                    {channel === 'dingtalk' && (
                      <ChannelGuideButton
                        type="link"
                        icon={<ArrowSquareOut size={13} />}
                        onClick={() => window.open(DINGTALK_QUICK_GUIDE_URL, '_blank', 'noopener,noreferrer')}>
                        {t('settings.researchclaw.dingtalk_quick_guide')}
                      </ChannelGuideButton>
                    )}
                  </ChannelTitleRow>
                  <ChannelDescription>{getChannelDescription(channel, draft, config, t)}</ChannelDescription>
                </div>
                <Switch
                  checked={Boolean(draft.enabled ?? config.enabled)}
                  onChange={(checked) => handleChannelEnabledChange(channel, checked)}
                />
              </ChannelHeader>

              <StatusRow>
                <Tag color={STATUS_COLORS[config.connectionStatus]}>{config.connectionStatus}</Tag>
                <Tag color={config.bound ? 'success' : 'default'}>
                  {config.bound ? t('settings.researchclaw.bound') : t('settings.researchclaw.unbound')}
                </Tag>
                {config.lastSyncTime && (
                  <Tag color="blue">
                    {t('settings.researchclaw.last_sync', { time: new Date(config.lastSyncTime).toLocaleString() })}
                  </Tag>
                )}
              </StatusRow>

              {config.lastError && (
                <Alert type="error" showIcon message={config.lastError} style={{ marginBottom: 12 }} />
              )}

              {channel === 'dingtalk' && (
                <FieldItem style={{ marginBottom: 12 }}>
                  <FieldLabel>{t('settings.researchclaw.integration_mode')}</FieldLabel>
                  <Select
                    value={dingtalkIntegrationMode}
                    options={getDingTalkIntegrationOptions(t).map((option) => ({
                      value: option.value,
                      label: option.label
                    }))}
                    onChange={(value) => updateDraft(channel, 'dingtalkIntegrationMode', value)}
                  />
                </FieldItem>
              )}

              {channel === 'dingtalk' && dingtalkIntegrationMode === 'openclaw_ai_employee' && (
                <Alert
                  type="info"
                  showIcon
                  style={{ marginBottom: 12 }}
                  message={t('settings.researchclaw.openclaw_alert_message')}
                  description={t('settings.researchclaw.openclaw_alert_description')}
                />
              )}

              <FieldsGrid>
                {channelFields.map((field) => {
                  const value = draft[field.key]
                  const maskedKey = `${String(field.key)}Masked` as keyof ResearchClawChannelConfig
                  const maskedValue = config[maskedKey] as string | undefined

                  return (
                    <FieldItem key={String(field.key)}>
                      <FieldLabel>{field.label}</FieldLabel>
                      {field.secret ? (
                        <Input.Password
                          value={typeof value === 'string' ? value : ''}
                          placeholder={
                            maskedValue
                              ? t('settings.researchclaw.currently_saved', { value: maskedValue })
                              : field.placeholder
                          }
                          onChange={(event) => updateDraft(channel, field.key, event.target.value)}
                        />
                      ) : (
                        <Input
                          value={typeof value === 'string' ? value : ''}
                          placeholder={
                            maskedValue
                              ? t('settings.researchclaw.currently_saved', { value: maskedValue })
                              : field.placeholder
                          }
                          onChange={(event) => updateDraft(channel, field.key, event.target.value)}
                        />
                      )}
                    </FieldItem>
                  )
                })}
              </FieldsGrid>

              <ActionRow>
                <Space wrap>
                  <Button
                    type="primary"
                    loading={busyKey === `${channel}:save`}
                    onClick={() =>
                      void runChannelAction(channel, 'save', () =>
                        window.api.researchClaw.saveChannelConfig(channel, { ...drafts[channel], enabled: true })
                      )
                    }>
                    {t('settings.researchclaw.save_apply')}
                  </Button>
                  <Button
                    loading={busyKey === `${channel}:validate`}
                    onClick={() =>
                      void runChannelAction(channel, 'validate', () =>
                        window.api.researchClaw.validateChannelConfig(channel, drafts[channel])
                      )
                    }>
                    {t('settings.researchclaw.validate_config')}
                  </Button>
                  <Button
                    loading={busyKey === `${channel}:test`}
                    onClick={() =>
                      void runChannelAction(channel, 'test', () =>
                        window.api.researchClaw.testChannelConfig(channel, drafts[channel])
                      )
                    }>
                    {t('settings.researchclaw.test_connection')}
                  </Button>
                  <Button onClick={() => openChannelDocs(channel)}>{t('settings.researchclaw.open_docs')}</Button>
                </Space>
              </ActionRow>
            </ChannelCard>
          )
        })}
      </ChannelsGrid>

      <SettingSubtitle>{t('settings.researchclaw.advanced_settings')}</SettingSubtitle>
      <Group theme={theme}>
        <SettingRow>
          <SettingRowTitle>
            {t('settings.researchclaw.full_access')}
            <ShieldWarning size={16} style={{ marginLeft: 6, color: 'var(--color-warning)' }} />
          </SettingRowTitle>
          <Switch checked={researchClaw.fullAccessEnabled} onChange={handleToggleFullAccess} />
        </SettingRow>
        <HelpRow>
          <SettingHelpText>{t('settings.researchclaw.full_access_help')}</SettingHelpText>
        </HelpRow>
      </Group>
    </Page>
  )
}

const HeroCard = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 20px; padding: 18px 20px;
  margin-bottom: 18px; border-radius: 18px; border: 1px solid rgba(52, 201, 123, 0.18);
  background: linear-gradient(135deg, rgba(111, 231, 168, 0.12) 0%, rgba(255, 255, 255, 0.96) 100%);
  body[theme-mode='dark'] & {
    border-color: rgba(52, 201, 123, 0.24);
    background: linear-gradient(135deg, rgba(19, 47, 39, 0.96) 0%, rgba(28, 39, 38, 0.98) 52%, rgba(25, 30, 33, 0.98) 100%);
    box-shadow: 0 18px 36px rgba(0, 0, 0, 0.2);
  }
  @media (max-width: 960px) {
    flex-direction: column; align-items: flex-start;
  }
`

const HeroLeft = styled.div`
  display: flex; align-items: center; gap: 16px;
`

const HeroText = styled.div`
  display: flex; flex-direction: column; gap: 8px;
`

const HeroTitle = styled.div`
  color: var(--color-text-1); font-size: 22px; font-weight: 700; line-height: 1.2;
`

const HeroDescription = styled.div`
  max-width: 760px; color: var(--color-text-2); font-size: 14px; line-height: 1.75;
`

const ChannelsGrid = styled.div`
  display: grid; grid-template-columns: repeat(auto-fit, minmax(420px, 1fr)); gap: 16px; margin-bottom: 18px;
`

const ChannelCard = styled.div`
  border: 1px solid var(--color-border); border-radius: var(--list-item-border-radius);
  background: var(--color-background); padding: 16px;
`

const ChannelHeader = styled.div`
  display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 12px;
`

const ChannelTitleRow = styled.div`
  display: flex; align-items: center; gap: 10px;
`

const ChannelLogo = styled.img`
  width: 20px; height: 20px; border-radius: 4px; object-fit: contain; flex-shrink: 0;
`

const ChannelGuideButton = styled(Button)`
  padding: 0 !important; height: auto !important; font-size: 13px; font-weight: 500;
  &.ant-btn-link {
    color: #1677ff;
  }
`

const ChannelTitle = styled.div`
  font-size: 16px; font-weight: 600; color: var(--color-text-1);
`

const ChannelDescription = styled.div`
  margin-top: 6px; font-size: 13px; line-height: 1.6; color: var(--color-text-2);
`

const StatusRow = styled.div`
  display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px;
`

const FieldsGrid = styled.div`
  display: grid; grid-template-columns: 1fr; gap: 12px;
`

const FieldItem = styled.div`
  display: flex; flex-direction: column; gap: 6px;
`

const FieldLabel = styled.div`
  font-size: 13px; font-weight: 500; color: var(--color-text-1);
`

const ActionRow = styled.div`
  margin-top: 16px;
`

export default ResearchClawSettings
