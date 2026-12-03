import { ChatDots, Gear, ImageSquare, Translate } from '@phosphor-icons/react'
import { HStack } from '@renderer/components/Layout'
import ModelSelector from '@renderer/components/ModelSelector'
import * as kinds from '@renderer/config/models'
import { useTheme } from '@renderer/context/ThemeProvider'
import { useDefaultModel } from '@renderer/hooks/useAssistant'
import { useProviders } from '@renderer/hooks/useProvider'
import { EasyIdeaAiService } from '@renderer/services/EasyIdeaAiService'
import { getModelUniqId, hasModel } from '@renderer/services/ModelService'
import { useAppDispatch, useAppSelector } from '@renderer/store'
import { setImageModeEnabled } from '@renderer/store/datahubAi'
import type { Model } from '@renderer/types'
import { isDefaultWorkModelConfigured, isDefaultWorkModelStatusPending } from '@renderer/utils/defaultWorkModel'
import { isProviderConfiguredForDefaultModel } from '@renderer/utils/provider'
import { Alert, App, Button, Switch, Tooltip } from 'antd'
import { find } from 'lodash'
import type { FC, ReactNode } from 'react'
import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { SettingContainer } from '..'
import DefaultAssistantSettings from './DefaultAssistantSettings'

const GROW = { flex: 1 }
const ROW = { alignItems: 'center', gap: 8 } as const
const ALERT_GAP = { marginBottom: 14 }
const SYSTEM_SANS = "[font-family:-apple-system,BlinkMacSystemFont,'Segoe_UI',Roboto,sans-serif]"

/** Image models: text-to-image ones and the pure image generators. */
const drawsImages = (model: Model) => kinds.isTextToImageModel(model) || kinds.isPureGenerateImageModel(model)
/** Models that can do the work: no embedding, reranking or image models. */
const doesWork = (model: Model) => !kinds.isEmbeddingModel(model) && !kinds.isRerankModel(model) && !drawsImages(model)
/** Image models are called through the image endpoint. */
const asImageModel = (model: Model): Model =>
  drawsImages(model) && model.endpoint_type !== 'image-generation'
    ? { ...model, endpoint_type: 'image-generation' }
    : model

interface CardProps {
  icon: ReactNode
  /** Tint of the icon tile. */
  tint: string
  title: string
  description: string
  optional?: string
  dark: boolean
  children: ReactNode
}

/** One default model: a tinted icon, the title (maybe marked optional), what it is for, then the picker. */
const ModelCard: FC<CardProps> = ({ icon, tint, title, description, optional, dark, children }) => (
  <div
    className={`mb-[14px] rounded-[10px] border-[0.5px] border-[var(--color-border)] px-[20px] py-[18px] transition-[border-color] duration-200 ease-[ease] last:mb-0 hover:border-[var(--color-primary)] ${dark ? 'bg-[#00000010]' : 'bg-[var(--color-background)]'}`}>
    <div className="mb-[14px] flex items-center gap-[12px]">
      <div
        className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[8px]"
        style={{ background: tint }}>
        {icon}
      </div>
      <div className="flex flex-col gap-[4px]">
        <div className="flex flex-wrap items-center gap-[8px]">
          <div className={`select-none font-medium text-[14px] text-[var(--color-text)] ${SYSTEM_SANS}`}>{title}</div>
          {optional ? <Optional>{optional}</Optional> : null}
        </div>
        <div className="select-none text-[12px] text-[var(--color-text-3)]">{description}</div>
      </div>
    </div>
    {children}
  </div>
)

/** The default work, translation and image models, and whether DataHub may generate images. */
const DefaultModels: FC = () => {
  const { t } = useTranslation()
  const theme = useTheme().theme
  const { message } = App.useApp()
  const send = useAppDispatch()
  const chosen = useDefaultModel()
  const { defaultModel, translateModel, imageModel } = chosen
  const imageModeEnabled = useAppSelector((state) => state.datahubAi.imageModeEnabled)
  const isLoggedIn = useAppSelector((state) => state.auth.isLoggedIn)
  const billingSummary = useAppSelector((state) => state.billing.summary)
  const providers = useProviders().providers
  const usable = useMemo(() => providers.filter(isProviderConfiguredForDefaultModel), [providers])
  const offered = useMemo(() => usable.flatMap((provider) => provider.models), [usable])

  /** The picker's value for `model`, if it is still one of the models on offer. */
  const pickedValue = (model?: Model) => {
    if (!model || !hasModel(model)) return undefined
    const id = getModelUniqId(model)
    return offered.some((candidate) => getModelUniqId(candidate) === id) ? id : undefined
  }
  const fromValue = (value: string) => find(offered, JSON.parse(value)) as Model
  const workValue = pickedValue(defaultModel)
  const translateValue = pickedValue(translateModel)
  const imageValue = pickedValue(imageModel)

  const configured = isDefaultWorkModelConfigured({ defaultModel, providers, billingSummary })
  const pending = isDefaultWorkModelStatusPending({ isLoggedIn, billingSummary })
  const imageReady = EasyIdeaAiService.isImageGenerationReady(imageModel)
  const managedImage = EasyIdeaAiService.isManagedImageModel(imageModel)
  const imageModeAllowed = imageReady && (!managedImage || isLoggedIn)

  useEffect(() => {
    if (!imageModeAllowed && imageModeEnabled) send(setImageModeEnabled(false))
  }, [imageModeAllowed, send, imageModeEnabled])

  const sayQuota = () => message.warning({ content: t('settings.models.image_mode_quota_notice'), duration: 4 })

  const pickWork = (value: string) => {
    const model = fromValue(value)
    chosen.setDefaultModel(model)
    chosen.setQuickModel(model)
  }

  const pickImage = (value: string) => {
    chosen.setImageModel(asImageModel(fromValue(value)))
    if (imageModeEnabled) return
    send(setImageModeEnabled(true))
    sayQuota()
  }

  const toggleImageMode = (on: boolean) => {
    if (on && !imageModeAllowed) return
    send(setImageModeEnabled(on))
    if (on) sayQuota()
  }

  let switchHint = t('settings.models.image_mode_unavailable')
  if (imageReady) {
    switchHint =
      managedImage && !isLoggedIn
        ? t('datahub.imageMode.loginTooltip', '登录后可使用 AI 生图模式')
        : t('settings.models.image_mode_toggle_tooltip')
  }

  const dark = theme === 'dark'
  const optional = t('settings.models.optional', '可选')
  const empty = t('settings.models.empty')
  const picker = (predicate: (model: Model) => boolean, value: string | undefined, change: (value: string) => void) => (
    <ModelSelector
      providers={usable}
      predicate={predicate}
      value={value}
      defaultValue={value}
      style={GROW}
      placeholder={empty}
      onChange={change}
    />
  )

  return (
    <SettingContainer theme={theme}>
      {!pending && !configured ? (
        <Alert
          showIcon
          type="warning"
          style={ALERT_GAP}
          message={t(
            'settings.models.no_default_work_model_message',
            '尚未配置默认工作模型，如需配置自定义模型请在自定义模型中进行自行配置。'
          )}
        />
      ) : null}
      <ModelCard
        dark={dark}
        tint="rgba(59, 130, 246, 0.12)"
        icon={<ChatDots size={18} color="rgb(59, 130, 246)" weight="duotone" />}
        title={t('settings.models.default_work_model')}
        description={t('settings.models.default_work_model_description')}>
        <HStack {...ROW}>
          {picker(doesWork, workValue, pickWork)}
          <Tooltip title={t('common.settings')}>
            <Button icon={<Gear size={16} />} onClick={() => DefaultAssistantSettings.show()} />
          </Tooltip>
        </HStack>
      </ModelCard>
      <ModelCard
        dark={dark}
        optional={optional}
        tint="rgba(16, 185, 129, 0.12)"
        icon={<Translate size={18} color="rgb(16, 185, 129)" weight="duotone" />}
        title={t('settings.models.default_translate_model')}
        description={t('settings.models.default_translate_model_description')}>
        <HStack {...ROW}>
          {picker(doesWork, translateValue, (value) => chosen.setTranslateModel(fromValue(value)))}
        </HStack>
      </ModelCard>
      <ModelCard
        dark={dark}
        optional={optional}
        tint="rgba(168, 85, 247, 0.12)"
        icon={<ImageSquare size={18} color="rgb(168, 85, 247)" weight="duotone" />}
        title={t('settings.models.default_image_model')}
        description={t('settings.models.default_image_model_description')}>
        <HStack {...ROW}>
          {picker(drawsImages, imageValue, pickImage)}
          <Tooltip title={switchHint}>
            <span>
              <span className="inline-flex h-[36px] items-center gap-[8px] rounded-[10px] border border-[var(--color-border)] bg-[rgba(168,85,247,0.06)] px-[10px]">
                <Switch
                  checked={imageModeEnabled && imageModeAllowed}
                  disabled={!imageModeAllowed}
                  onChange={toggleImageMode}
                />
                <span className="whitespace-nowrap font-semibold text-[12px] text-[var(--color-text-2)]">
                  {t('settings.models.image_mode_toggle')}
                </span>
              </span>
            </span>
          </Tooltip>
        </HStack>
        <div className="mt-[10px] text-[12px] text-[var(--color-warning)] leading-[1.6]">
          {t('settings.models.image_mode_quota_notice')}
        </div>
      </ModelCard>
    </SettingContainer>
  )
}

/** The "optional" mark next to a model's title. */
const Optional = styled.span`
  display: inline-flex; align-items: center; justify-content: center; padding: 2px 8px; border-radius: 999px;
  background: rgba(16, 185, 129, 0.12); color: #059669; font-size: 11px; font-weight: 600; line-height: 1.4;
  user-select: none;
  body[theme-mode='dark'] & { background: rgba(52, 211, 153, 0.16); color: #6ee7b7; }
`

export default DefaultModels
