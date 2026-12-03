import {
  ArrowLeft,
  ArrowSquareUpRight,
  CheckCircle,
  Gear as SettingsIcon,
  Lightning,
  Plus,
  WarningCircle
} from '@phosphor-icons/react'
import EasyIdeaLogo from '@renderer/assets/images/logo.png'
import LoginModal from '@renderer/components/Auth/LoginModal'
import { LoadingIcon } from '@renderer/components/Icons'
import { HStack } from '@renderer/components/Layout'
import ModelSelector from '@renderer/components/ModelSelector'
import { ApiKeyListPopup } from '@renderer/components/Popups/ApiKeyListPopup'
import { ProviderAvatar } from '@renderer/components/ProviderAvatar'
import WindowControls from '@renderer/components/WindowControls'
import { easyideaExpertAgentModel, isEmbeddingModel, isRerankModel, isTextToImageModel } from '@renderer/config/models'
import { PROVIDER_URLS } from '@renderer/config/providers'
import { useDefaultModel } from '@renderer/hooks/useAssistant'
import { useAllProviders, useProviders } from '@renderer/hooks/useProvider'
import AddProviderPopup from '@renderer/pages/settings/ProviderSettings/AddProviderPopup'
import { chatEndpoint } from '@renderer/pages/settings/ProviderSettings/hosts'
import SelectProviderModelPopup from '@renderer/pages/settings/ProviderSettings/SelectProviderModelPopup'
import { checkApi } from '@renderer/services/ApiService'
import { ImagePreviewService } from '@renderer/services/ImagePreviewService'
import { getModelUniqId } from '@renderer/services/ModelService'
import { useAppSelector } from '@renderer/store'
import type { Provider } from '@renderer/types'
import { isSystemProvider } from '@renderer/types'
import { formatApiKeys, getFancyProviderName, validateApiHost } from '@renderer/utils'
import { serializeHealthCheckError } from '@renderer/utils/error'
import { buildEasyIdeaOpenBillingPlanState } from '@renderer/utils/navigationState'
import { uuid } from '@renderer/utils/uuid'
import { Alert, Button, Input, Popover, Select, Space, Tag, Typography } from 'antd'
import Link from 'antd/es/typography/Link'
import type { FC } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import styled from 'styled-components'

import CommunityQrCode from '../../../../../QQ群二维码.jpg'
import { needsApiKey } from './providerAccess'
import {
  getInitializationWizardDefaultProviderId,
  getInitializationWizardInitialStep,
  getInitializationWizardStepAfterLogin,
  setInitializationWizardSkippedForSession
} from './utils'
import WizardModelManagerModal from './WizardModelManagerModal'

type CheckState = {
  checking: boolean
  status: 'idle' | 'success' | 'error'
  message?: string
}

const THIRD_PARTY_MODEL_LINK = 'https://ccnhyw5x84zf.feishu.cn/wiki/WA1Nw43gkiFakckL12bcuaq3nNg'
const API_KEY_GUIDE_LINK = 'https://ccnhyw5x84zf.feishu.cn/wiki/FLvlw8y4GieyEukpIfCcbdLfnad'
const FREE_API_KEY_GROUP = '1074069203'
const NO_API_INPUT_PROVIDERS = ['aws-bedrock']
const HOME_ROUTE = '/projects'

const InitializationWizardPage: FC = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { setDefaultModel, setQuickModel, defaultModel } = useDefaultModel()
  const allProviders = useAllProviders()
  const { addProvider, updateProvider } = useProviders()
  const auth = useAppSelector((state) => state.auth)

  const [step, setStep] = useState(() =>
    auth.isLoggedIn ? getInitializationWizardInitialStep({ defaultModel, providers: allProviders }) + 1 : 0
  )
  const [selectedProviderId, setSelectedProviderId] = useState<string>()
  const [selectedModelValue, setSelectedModelValue] = useState<string>()
  const [localApiKey, setLocalApiKey] = useState('')
  const [localApiHost, setLocalApiHost] = useState('')
  const [checkState, setCheckState] = useState<CheckState>({ checking: false, status: 'idle' })
  const [modelManagerOpen, setModelManagerOpen] = useState(false)
  const [isAdvancingConnectionStep, setIsAdvancingConnectionStep] = useState(false)
  const [isPreparingModelStep, setIsPreparingModelStep] = useState(false)
  const [modelStepProviders, setModelStepProviders] = useState<Provider[]>([])
  const [isPurchasePromptLoading, setIsPurchasePromptLoading] = useState(false)
  const purchasePromptFlowRef = useRef(false)
  const isMountedRef = useRef(true)
  const currentStepIndex = step

  useEffect(() => {
    return () => {
      isMountedRef.current = false
    }
  }, [])

  const wizardProviders = useMemo(
    () => allProviders.filter((provider) => provider.easyideaMode === undefined),
    [allProviders]
  )

  useEffect(() => {
    if (!wizardProviders.length) {
      return
    }

    if (!selectedProviderId || !wizardProviders.some((provider) => provider.id === selectedProviderId)) {
      setSelectedProviderId(getInitializationWizardDefaultProviderId(wizardProviders))
    }
  }, [selectedProviderId, wizardProviders])

  const selectedProvider = useMemo(
    () => wizardProviders.find((provider) => provider.id === selectedProviderId) ?? wizardProviders[0],
    [selectedProviderId, wizardProviders]
  )

  useEffect(() => {
    if (!selectedProvider) {
      return
    }

    setLocalApiKey(selectedProvider.apiKey)
    setLocalApiHost(selectedProvider.apiHost)
    setCheckState({ checking: false, status: 'idle' })
  }, [selectedProvider])

  const requiresApiKey = !selectedProvider || needsApiKey(selectedProvider)

  const hideApiInput = useMemo(() => {
    if (!selectedProvider) {
      return true
    }

    return NO_API_INPUT_PROVIDERS.includes(selectedProvider.id)
  }, [selectedProvider])

  const showApiHostInput = useMemo(() => !!selectedProvider && !hideApiInput, [hideApiInput, selectedProvider])

  const providerOptions = useMemo(
    () =>
      wizardProviders.map((provider) => ({
        label: (
          <ProviderOptionLabel>
            <ProviderAvatar provider={provider} size={24} />
            <span>{getFancyProviderName(provider)}</span>
          </ProviderOptionLabel>
        ),
        value: provider.id
      })),
    [wizardProviders]
  )

  const selectableModels = useMemo(
    () =>
      modelStepProviders
        .flatMap((provider) => provider.models)
        .filter((model) => !isEmbeddingModel(model) && !isRerankModel(model) && !isTextToImageModel(model)),
    [modelStepProviders]
  )

  useEffect(() => {
    if (currentStepIndex !== 2) {
      return
    }

    setIsPreparingModelStep(true)

    const timer = window.setTimeout(() => {
      setModelStepProviders(selectedProvider ? [selectedProvider] : [])
      setIsPreparingModelStep(false)
    }, 0)

    return () => {
      window.clearTimeout(timer)
    }
  }, [currentStepIndex, selectedProvider])

  useEffect(() => {
    if (currentStepIndex !== 2 || isPreparingModelStep) {
      return
    }

    if (!selectableModels.length) {
      setSelectedModelValue(undefined)
      return
    }

    const hasCurrentSelection = selectableModels.some((model) => getModelUniqId(model) === selectedModelValue)
    if (hasCurrentSelection) {
      return
    }

    const defaultSelectedModel = selectableModels.find(
      (model) => model.id === defaultModel?.id && model.provider === defaultModel?.provider
    )
    const selectedProviderModel = selectedProvider?.models.find(
      (model) => !isEmbeddingModel(model) && !isRerankModel(model) && !isTextToImageModel(model)
    )
    const fallbackModel = defaultSelectedModel ?? selectedProviderModel ?? selectableModels[0]

    setSelectedModelValue(getModelUniqId(fallbackModel))
  }, [currentStepIndex, defaultModel, isPreparingModelStep, selectableModels, selectedModelValue, selectedProvider])

  const selectedModel = useMemo(
    () => selectableModels.find((model) => getModelUniqId(model) === selectedModelValue),
    [selectableModels, selectedModelValue]
  )

  const selectedModelProvider = useMemo(
    () => modelStepProviders.find((provider) => provider.id === selectedModel?.provider) ?? selectedProvider,
    [modelStepProviders, selectedModel?.provider, selectedProvider]
  )

  const selectedProviderName = selectedProvider ? getFancyProviderName(selectedProvider) : ''

  const providerConfig = useMemo(() => {
    if (!selectedProvider || !isSystemProvider(selectedProvider)) {
      return undefined
    }

    return PROVIDER_URLS[selectedProvider.id]
  }, [selectedProvider])

  const providerLinks = providerConfig?.websites
  const configuredApiHost = providerConfig?.api?.url ?? ''

  const visibleProviderModels = useMemo(
    () =>
      (selectedProvider?.models ?? []).filter(
        (model) => !isEmbeddingModel(model) && !isRerankModel(model) && !isTextToImageModel(model)
      ),
    [selectedProvider?.models]
  )

  const isLoggedIn = auth.isLoggedIn
  const loginStepLabel = t('wizard.entry.loginStep')
  const wizardHeadline = t('wizard.entry.headline')
  const wizardSubline = t('wizard.entry.subline')
  const skipLabel =
    currentStepIndex === 0
      ? isLoggedIn
        ? t('wizard.entry.skipEnter')
        : t('wizard.entry.skipExplore')
      : t('wizard.entry.skipLater')

  const stepAfterLogin = useMemo(
    () => getInitializationWizardStepAfterLogin({ defaultModel, providers: allProviders }),
    [allProviders, defaultModel]
  )

  useEffect(() => {
    if (!auth.isLoggedIn || step !== 0 || purchasePromptFlowRef.current) {
      return
    }

    if (stepAfterLogin === null) {
      setInitializationWizardSkippedForSession(true)
      navigate(HOME_ROUTE, { replace: true })
      return
    }

    setStep(stepAfterLogin)
  }, [auth.isLoggedIn, navigate, step, stepAfterLogin])

  useEffect(() => {
    if (!auth.isLoggedIn || stepAfterLogin !== null || purchasePromptFlowRef.current) {
      return
    }

    setInitializationWizardSkippedForSession(true)
    navigate(HOME_ROUTE, { replace: true })
  }, [auth.isLoggedIn, navigate, stepAfterLogin])

  const persistedProviderDraft = useCallback(
    ({ requireApiKey: requireKey = false, requireApiHost: requireHost = false } = {}) => {
      if (!selectedProvider) {
        return false
      }

      const formattedApiKey = formatApiKeys(localApiKey)
      const trimmedApiHost = localApiHost.trim()

      if (requireKey && requiresApiKey && !formattedApiKey) {
        window.toast.error({ title: t('wizard.api_key_required') })
        return false
      }

      if (showApiHostInput && requireHost && !trimmedApiHost) {
        window.toast.error({ title: t('wizard.api_host_required') })
        return false
      }

      if (showApiHostInput && trimmedApiHost && !validateApiHost(trimmedApiHost)) {
        window.toast.error({ title: t('settings.provider.api_host_no_valid', 'API 地址格式不正确') })
        return false
      }

      const nextProviderDraft: Partial<Provider> & { id: string } = {
        id: selectedProvider.id
      }

      if (!selectedProvider.enabled) {
        nextProviderDraft.enabled = true
      }

      if (selectedProvider.apiKey !== formattedApiKey) {
        nextProviderDraft.apiKey = formattedApiKey
      }

      if (showApiHostInput && (requireHost || trimmedApiHost) && selectedProvider.apiHost !== trimmedApiHost) {
        nextProviderDraft.apiHost = trimmedApiHost
      }

      if (Object.keys(nextProviderDraft).length > 1) {
        updateProvider(nextProviderDraft)
      }

      return true
    },
    [localApiHost, localApiKey, requiresApiKey, selectedProvider, showApiHostInput, t, updateProvider]
  )

  const currentApiHost = useMemo(() => {
    const trimmedApiHost = localApiHost.trim()
    if (trimmedApiHost) {
      return trimmedApiHost
    }

    return selectedProvider?.apiHost || configuredApiHost
  }, [configuredApiHost, localApiHost, selectedProvider?.apiHost])

  // the first endpoint a chat request would reach with the host as typed (or the stored one)
  const apiHostPreview = selectedProvider && currentApiHost ? chatEndpoint(selectedProvider, currentApiHost) : ''
  const hostDiffersFromDefault = Boolean(configuredApiHost) && localApiHost.trim() !== configuredApiHost

  const handleSkip = useCallback(() => {
    setInitializationWizardSkippedForSession(true)
    navigate(HOME_ROUTE, { replace: true })
  }, [navigate])

  const handleGoHomeAndOpenBilling = useCallback(() => {
    setInitializationWizardSkippedForSession(true)
    navigate(HOME_ROUTE, {
      replace: true,
      state: buildEasyIdeaOpenBillingPlanState()
    })
  }, [navigate])

  const handleOpenPurchasePrompt = useCallback(async () => {
    setIsPurchasePromptLoading(true)
    purchasePromptFlowRef.current = true

    try {
      if (!isLoggedIn) {
        const result = await LoginModal.show({ initialTab: 'login' })
        if (!result?.action) {
          return
        }
      }

      handleGoHomeAndOpenBilling()
    } finally {
      purchasePromptFlowRef.current = false
      if (isMountedRef.current) {
        setIsPurchasePromptLoading(false)
      }
    }
  }, [handleGoHomeAndOpenBilling, isLoggedIn])

  const handleOpenLogin = useCallback(
    async (initialTab: 'login' | 'register') => {
      const result = await LoginModal.show({ initialTab })
      if (result?.action === 'login' || result?.action === 'register') {
        updateProvider({ id: 'easyidea', enabled: true, models: [easyideaExpertAgentModel] })
        setDefaultModel(easyideaExpertAgentModel)
        setQuickModel(easyideaExpertAgentModel)
        setInitializationWizardSkippedForSession(true)
        navigate(HOME_ROUTE, { replace: true })
      }
    },
    [navigate, setDefaultModel, setQuickModel, updateProvider]
  )

  const handleCopyCommunityGroup = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(FREE_API_KEY_GROUP)
      window.toast.success({ title: t('wizard.community.groupCopied') })
    } catch {
      window.toast.error({ title: t('wizard.community.copyFailed') })
    }
  }, [t])

  const handleOpenCommunityQr = useCallback(() => {
    void ImagePreviewService.show(CommunityQrCode).catch(() => {
      window.toast.error({ title: t('wizard.community.previewFailed') })
    })
  }, [t])

  const handleDownloadCommunityQr = useCallback(() => {
    try {
      const link = document.createElement('a')
      link.href = CommunityQrCode
      link.download = t('wizard.community.qrFilename', { group: FREE_API_KEY_GROUP })
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      window.toast.success({ title: t('wizard.community.saveStarted') })
    } catch {
      window.toast.error({
        title: t('wizard.community.saveFailed')
      })
    }
  }, [t])

  const handleNextFromAccount = useCallback(() => {
    setStep(1)
  }, [])

  const handleAddProvider = useCallback(async () => {
    const result = await AddProviderPopup.show()

    if (!result.name.trim()) {
      return
    }

    const provider = {
      id: uuid(),
      name: result.name.trim(),
      type: result.type,
      apiKey: '',
      apiHost: '',
      models: [],
      enabled: true,
      isSystem: false
    } as Provider

    addProvider(provider)
    setSelectedProviderId(provider.id)
    setTimeout(() => setModelManagerOpen(true), 0)
  }, [addProvider])

  /** The provider's key list (several keys rotate), once the fields are saved. */
  const handleOpenApiKeyManager = useCallback(async () => {
    if (!selectedProvider || !persistedProviderDraft()) return
    const title = `${getFancyProviderName(selectedProvider)} ${t('settings.provider.api.key.list.title')}`
    await ApiKeyListPopup.show({ providerId: selectedProvider.id, title, providerType: 'llm' })
  }, [persistedProviderDraft, selectedProvider, t])

  const handleOpenModelManager = useCallback(() => {
    if (!selectedProvider) {
      return
    }

    if (!persistedProviderDraft()) {
      return
    }

    setModelManagerOpen(true)
  }, [persistedProviderDraft, selectedProvider])

  /**
   * Saves the fields, then tries the key on a model the user picks. Several keys open the key list
   * instead, where each is checked on its own.
   */
  const handleCheckApi = useCallback(async () => {
    if (!selectedProvider) return
    if (!persistedProviderDraft({ requireApiKey: true, requireApiHost: showApiHostInput })) return

    const apiKey = formatApiKeys(localApiKey)
    if (apiKey.includes(',')) {
      await handleOpenApiKeyManager()
      return
    }
    if (!selectedProvider.models.some((candidate) => !isRerankModel(candidate))) {
      window.toast.error({ title: t('settings.provider.no_models_for_check') })
      return
    }

    const apiHost = currentApiHost || selectedProvider.apiHost
    const target = await SelectProviderModelPopup.show({ provider: { ...selectedProvider, apiKey, apiHost } }).catch(
      () => undefined
    )
    if (!target) return

    setCheckState({ checking: true, status: 'idle' })
    try {
      await checkApi({ ...selectedProvider, enabled: true, apiKey, apiHost }, target)
      const passed = t('message.api.connection.success')
      setCheckState({ checking: false, status: 'success', message: passed })
      window.toast.success({ title: passed })
    } catch (failure) {
      const reason = serializeHealthCheckError(failure).message
      setCheckState({ checking: false, status: 'error', message: reason || t('message.api.connection.failed') })
      window.toast.error({ title: t('message.api.connection.failed') })
    }
  }, [
    currentApiHost,
    handleOpenApiKeyManager,
    localApiKey,
    persistedProviderDraft,
    selectedProvider,
    showApiHostInput,
    t
  ])

  const canContinueConnectionStep = useMemo(() => {
    if (!selectedProvider) {
      return false
    }

    const formattedApiKey = formatApiKeys(localApiKey)
    const hasApiKey = !requiresApiKey || formattedApiKey.length > 0
    const hasValidApiHost =
      !showApiHostInput || (localApiHost.trim().length > 0 && validateApiHost(localApiHost.trim()))

    return hasApiKey && hasValidApiHost
  }, [localApiKey, localApiHost, requiresApiKey, selectedProvider, showApiHostInput])

  const handleNextStep = useCallback(() => {
    setIsAdvancingConnectionStep(true)

    window.requestAnimationFrame(() => {
      if (!persistedProviderDraft({ requireApiKey: true, requireApiHost: showApiHostInput })) {
        setIsAdvancingConnectionStep(false)
        return
      }

      setStep(2)
      setIsAdvancingConnectionStep(false)
    })
  }, [persistedProviderDraft, showApiHostInput])

  const handleBackStep = useCallback(() => {
    setStep(1)
  }, [])

  const handleFinish = useCallback(() => {
    if (!selectedModel) {
      return
    }

    setDefaultModel(selectedModel)
    setQuickModel(selectedModel)
    setInitializationWizardSkippedForSession(false)
    navigate(HOME_ROUTE, { replace: true })
  }, [navigate, selectedModel, setDefaultModel, setQuickModel])

  const modelPreviewItems = visibleProviderModels.slice(0, 6)
  const remainingModelCount = Math.max(visibleProviderModels.length - modelPreviewItems.length, 0)
  const isAccountStep = currentStepIndex === 0
  const entrySubline = isLoggedIn ? t('wizard.entry.loggedInSubline') : t('wizard.entry.guestSubline')
  return (
    <Page>
      <TopBar>
        <TopBarSpacer />
        <TopBarActions>
          <WindowControls />
        </TopBarActions>
      </TopBar>

      <ContentShell $centered={isAccountStep}>
        <WizardCard $compact={isAccountStep}>
          <CardCornerActions>
            <ProminentSkipButton onClick={handleSkip}>{skipLabel}</ProminentSkipButton>
          </CardCornerActions>

          <CardHeader>
            {isAccountStep && (
              <HeroBrand>
                <HeroBrandLogo src={EasyIdeaLogo} alt="EasyIdea" />
                <HeroBrandName>EasyIdea</HeroBrandName>
              </HeroBrand>
            )}
            {!isAccountStep && <CardTitle>{wizardHeadline}</CardTitle>}
            <CardDescription>{isAccountStep ? entrySubline : wizardSubline}</CardDescription>
            {!isAccountStep && (
              <ProgressRow>
                <ProgressPill $active={currentStepIndex === 0}>
                  <ProgressIndex>01</ProgressIndex>
                  <span>{loginStepLabel}</span>
                </ProgressPill>
                <ProgressDivider />
                <ProgressPill $active={currentStepIndex === 1}>
                  <ProgressIndex>02</ProgressIndex>
                  <span>{t('wizard.step.api')}</span>
                </ProgressPill>
                <ProgressDivider />
                <ProgressPill $active={currentStepIndex === 2}>
                  <ProgressIndex>03</ProgressIndex>
                  <span>{t('wizard.step.model')}</span>
                </ProgressPill>
              </ProgressRow>
            )}
          </CardHeader>

          {!isAccountStep && (
            <PurchasePromptButton
              type="button"
              disabled={isPurchasePromptLoading}
              onClick={() => void handleOpenPurchasePrompt()}
              aria-label={t('wizard.purchase.promptAria')}>
              <PurchasePromptText>{t('wizard.purchase.prompt')}</PurchasePromptText>
              <PurchasePromptAction>
                <span>{t('wizard.purchase.viewPlans')}</span>
                <ArrowSquareUpRight size={14} />
              </PurchasePromptAction>
            </PurchasePromptButton>
          )}

          {!isAccountStep && (
            <ResourceGrid>
              <ResourceCard>
                <Lightning size={16} />
                <Link href={THIRD_PARTY_MODEL_LINK} target="_blank">
                  {t('wizard.links.third_party')}
                </Link>
              </ResourceCard>
              <ResourceCard>
                <Lightning size={16} />
                <Link href={API_KEY_GUIDE_LINK} target="_blank">
                  {t('wizard.links.api_key')}
                </Link>
              </ResourceCard>
              <ResourceCard>
                <Lightning size={16} />
                <Typography.Text copyable={{ text: FREE_API_KEY_GROUP }}>
                  {t('wizard.links.free_group')}
                </Typography.Text>
              </ResourceCard>
            </ResourceGrid>
          )}

          {currentStepIndex === 0 ? (
            <CardBody>
              <SectionCard>
                {isLoggedIn ? (
                  <LoggedInCard>
                    <LoggedInTitle>
                      {t('wizard.loggedIn.title', {
                        name: auth.user?.username || auth.user?.email || t('wizard.loggedIn.defaultUser')
                      })}
                    </LoggedInTitle>
                    <LoggedInDescription>{t('wizard.loggedIn.description')}</LoggedInDescription>
                  </LoggedInCard>
                ) : (
                  <>
                    <DecisionGrid>
                      <DecisionCard $featured>
                        <DecisionCardHeader>
                          <Space align="center" size={8}>
                            <DecisionCardTitle>{t('wizard.decision.registerTitle')}</DecisionCardTitle>
                            <Tag color="gold">{t('wizard.decision.registerTag')}</Tag>
                          </Space>
                        </DecisionCardHeader>
                        <DecisionCardDescription>{t('wizard.decision.registerDesc')}</DecisionCardDescription>
                        <DecisionFeatureList>
                          <DecisionFeature>{t('wizard.decision.registerFeature1')}</DecisionFeature>
                          <DecisionFeature>{t('wizard.decision.registerFeature2')}</DecisionFeature>
                          <DecisionFeature>{t('wizard.decision.registerFeature3')}</DecisionFeature>
                        </DecisionFeatureList>
                        <Button type="primary" size="large" onClick={() => void handleOpenLogin('register')}>
                          {t('wizard.decision.registerButton')}
                        </Button>
                      </DecisionCard>
                      <DecisionCard>
                        <DecisionCardHeader>
                          <DecisionCardTitle>{t('wizard.decision.connectTitle')}</DecisionCardTitle>
                        </DecisionCardHeader>
                        <DecisionCardDescription>{t('wizard.decision.connectDesc')}</DecisionCardDescription>
                        <DecisionFeatureList>
                          <DecisionFeature>{t('wizard.decision.connectFeature1')}</DecisionFeature>
                          <DecisionFeature>{t('wizard.decision.connectFeature2')}</DecisionFeature>
                          <DecisionFeature>{t('wizard.decision.connectFeature3')}</DecisionFeature>
                        </DecisionFeatureList>
                        <Button size="large" onClick={handleNextFromAccount}>
                          {t('wizard.decision.connectButton')}
                        </Button>
                      </DecisionCard>
                    </DecisionGrid>
                    <EntrySupportStack>
                      <InlineHint>
                        {t('wizard.entry.haveAccount')}
                        <InlineLinkButton type="link" onClick={() => void handleOpenLogin('login')}>
                          {t('wizard.entry.signIn')}
                        </InlineLinkButton>
                      </InlineHint>
                      <EntryCommunityBlock>
                        <Popover
                          trigger="click"
                          placement="topLeft"
                          arrow={false}
                          styles={{ body: { padding: 0 } }}
                          content={
                            <CommunityPopoverCard>
                              <CommunityPopoverSurface>
                                <CommunityPopoverHeader>
                                  <CommunityPopoverEyebrow>{t('wizard.community.title')}</CommunityPopoverEyebrow>
                                  <CommunityPopoverLead>{t('wizard.community.lead')}</CommunityPopoverLead>
                                </CommunityPopoverHeader>
                                <CommunityPopoverLayout>
                                  <CommunityPopoverMain>
                                    <CommunityPopoverTitle>
                                      {t('wizard.community.qqGroup', { group: FREE_API_KEY_GROUP })}
                                    </CommunityPopoverTitle>
                                    <CommunityBenefitGrid>
                                      <CommunityBenefitChip>{t('wizard.community.chipNewbie')}</CommunityBenefitChip>
                                      <CommunityBenefitChip>{t('wizard.community.chipSetup')}</CommunityBenefitChip>
                                      <CommunityBenefitChip>{t('wizard.community.chipFreeQuota')}</CommunityBenefitChip>
                                      <CommunityBenefitChip>{t('wizard.community.chipUpdates')}</CommunityBenefitChip>
                                    </CommunityBenefitGrid>
                                    <CommunityValuePanel>
                                      <CommunityValueHeading>
                                        {t('wizard.community.valueHeading')}
                                      </CommunityValueHeading>
                                      <CommunityValueList>
                                        <CommunityValueItem>
                                          <CommunityValueItemTitle>
                                            {t('wizard.community.valueIdeasTitle')}
                                          </CommunityValueItemTitle>
                                          <CommunityValueItemText>
                                            {t('wizard.community.valueIdeasText')}
                                          </CommunityValueItemText>
                                        </CommunityValueItem>
                                        <CommunityValueItem>
                                          <CommunityValueItemTitle>
                                            {t('wizard.community.valueQuotaTitle')}
                                          </CommunityValueItemTitle>
                                          <CommunityValueItemText>
                                            {t('wizard.community.valueQuotaText')}
                                          </CommunityValueItemText>
                                        </CommunityValueItem>
                                        <CommunityValueItem>
                                          <CommunityValueItemTitle>
                                            {t('wizard.community.valueHelpTitle')}
                                          </CommunityValueItemTitle>
                                          <CommunityValueItemText>
                                            {t('wizard.community.valueHelpText')}
                                          </CommunityValueItemText>
                                        </CommunityValueItem>
                                      </CommunityValueList>
                                    </CommunityValuePanel>
                                    <CommunityPopoverActions>
                                      <Button
                                        type="primary"
                                        size="middle"
                                        onClick={() => void handleCopyCommunityGroup()}>
                                        {t('wizard.community.copyGroup')}
                                      </Button>
                                      <CommunityPopoverActionHint>
                                        {t('wizard.community.copyHint')}
                                      </CommunityPopoverActionHint>
                                    </CommunityPopoverActions>
                                  </CommunityPopoverMain>
                                  <CommunityQrCard>
                                    <CommunityQrLabel>{t('wizard.community.scanToJoin')}</CommunityQrLabel>
                                    <CommunityQrFrame type="button" onClick={handleOpenCommunityQr}>
                                      <CommunityQrImage src={CommunityQrCode} alt={t('wizard.community.qrAlt')} />
                                    </CommunityQrFrame>
                                    <CommunityQrHint>{t('wizard.community.qrHint')}</CommunityQrHint>
                                    <CommunityQrActions>
                                      <Button size="small" onClick={handleOpenCommunityQr}>
                                        {t('wizard.community.previewImage')}
                                      </Button>
                                      <Button size="small" onClick={handleDownloadCommunityQr}>
                                        {t('wizard.community.saveQr')}
                                      </Button>
                                    </CommunityQrActions>
                                  </CommunityQrCard>
                                </CommunityPopoverLayout>
                              </CommunityPopoverSurface>
                            </CommunityPopoverCard>
                          }>
                          <CommunityEntryButton type="default">{t('wizard.community.joinButton')}</CommunityEntryButton>
                        </Popover>
                        <CommunityHint>{t('wizard.community.hint')}</CommunityHint>
                      </EntryCommunityBlock>
                    </EntrySupportStack>
                  </>
                )}
              </SectionCard>

              <Footer>
                {isLoggedIn ? (
                  <HStack gap="10px">
                    <Button type="default" onClick={handleNextFromAccount}>
                      {t('wizard.entry.continueConnect')}
                    </Button>
                  </HStack>
                ) : (
                  <span />
                )}
              </Footer>
            </CardBody>
          ) : currentStepIndex === 1 ? (
            <CardBody>
              <SectionCard>
                <SectionHeader>
                  <div>
                    <SectionTitle>{t('wizard.provider.title')}</SectionTitle>
                    <SectionDescription>{t('wizard.provider.description')}</SectionDescription>
                  </div>
                  <ActionButtons>
                    <Button icon={<Plus size={16} />} onClick={handleAddProvider}>
                      {t('wizard.provider.add')}
                    </Button>
                    <Button type="primary" onClick={handleOpenModelManager}>
                      {t('settings.models.add.add_model')}
                    </Button>
                  </ActionButtons>
                </SectionHeader>

                <Select
                  value={selectedProvider?.id}
                  options={providerOptions}
                  size="large"
                  style={{ width: '100%' }}
                  onChange={(value) => setSelectedProviderId(value)}
                />

                {selectedProvider && (
                  <ProviderCard>
                    <ProviderCardHeader>
                      <ProviderIdentity>
                        <ProviderAvatar provider={selectedProvider} size={44} />
                        <div>
                          <ProviderName>{selectedProviderName}</ProviderName>
                          <ProviderMeta>
                            {visibleProviderModels.length} {t('common.models', 'Models')}
                          </ProviderMeta>
                        </div>
                      </ProviderIdentity>
                      <ProviderLinks>
                        {providerLinks?.official && (
                          <ProviderLink href={providerLinks.official} target="_blank" rel="noreferrer">
                            <Button icon={<ArrowSquareUpRight size={14} />}>
                              {t('settings.provider.oauth.official_website')}
                            </Button>
                          </ProviderLink>
                        )}
                        {providerLinks?.docs && (
                          <ProviderLink href={providerLinks.docs} target="_blank" rel="noreferrer">
                            <Button>{t('docs.title', 'Docs')}</Button>
                          </ProviderLink>
                        )}
                        {providerLinks?.models && (
                          <ProviderLink href={providerLinks.models} target="_blank" rel="noreferrer">
                            <Button>{t('common.models', 'Models')}</Button>
                          </ProviderLink>
                        )}
                        {providerLinks?.apiKey && requiresApiKey && (
                          <ProviderLink href={providerLinks.apiKey} target="_blank" rel="noreferrer">
                            <Button type="primary" ghost icon={<Lightning size={14} />}>
                              {t('settings.provider.get_api_key')}
                            </Button>
                          </ProviderLink>
                        )}
                      </ProviderLinks>
                    </ProviderCardHeader>

                    {visibleProviderModels.length > 0 ? (
                      <ModelChipGrid>
                        {modelPreviewItems.map((model) => (
                          <Tag key={getModelUniqId(model)}>{model.name}</Tag>
                        ))}
                        {remainingModelCount > 0 && <Tag>+{remainingModelCount}</Tag>}
                      </ModelChipGrid>
                    ) : (
                      <InlineHint>
                        {t('wizard.model.empty_description')}
                        <InlineLinkButton type="link" onClick={handleOpenModelManager}>
                          {t('settings.models.add.add_model')}
                        </InlineLinkButton>
                      </InlineHint>
                    )}
                  </ProviderCard>
                )}
              </SectionCard>

              <SectionCard>
                <SectionHeader>
                  <div>
                    <SectionTitle>{t('wizard.api.key.title')}</SectionTitle>
                    <SectionDescription>
                      {requiresApiKey ? t('wizard.api.key.description') : t('wizard.api.key.optional')}
                    </SectionDescription>
                  </div>
                </SectionHeader>

                {requiresApiKey ? (
                  <>
                    <Space.Compact style={{ width: '100%' }}>
                      <Input.Password
                        size="large"
                        value={localApiKey}
                        placeholder={t('wizard.api.key.placeholder')}
                        onChange={(event) => setLocalApiKey(event.target.value)}
                        autoFocus
                      />
                      <Button size="large" icon={<SettingsIcon size={16} />} onClick={handleOpenApiKeyManager} />
                      <Button
                        size="large"
                        type={checkState.status === 'success' ? 'primary' : 'default'}
                        onClick={handleCheckApi}>
                        {checkState.checking ? (
                          <LoadingIcon />
                        ) : checkState.status === 'success' ? (
                          <CheckCircle size={16} />
                        ) : (
                          t('settings.provider.check')
                        )}
                      </Button>
                    </Space.Compact>

                    <SupportRow>
                      {providerLinks?.apiKey && (
                        <Link href={providerLinks.apiKey} target="_blank">
                          {t('settings.provider.get_api_key')}
                        </Link>
                      )}
                      {selectedProvider?.id === 'nvidia' && (
                        <InlineHint>{t('settings.provider.nvidia.api_key_tip')}</InlineHint>
                      )}
                    </SupportRow>
                  </>
                ) : (
                  <Alert type="info" showIcon message={t('wizard.api.key.not_required')} />
                )}

                {checkState.status === 'success' && checkState.message && (
                  <StatusRow>
                    <Tag color="success" icon={<CheckCircle size={12} />}>
                      {checkState.message}
                    </Tag>
                  </StatusRow>
                )}

                {checkState.status === 'error' && checkState.message && (
                  <StatusRow>
                    <Tag color="error" icon={<WarningCircle size={12} />}>
                      {checkState.message}
                    </Tag>
                  </StatusRow>
                )}
              </SectionCard>

              {showApiHostInput && (
                <SectionCard>
                  <SectionHeader>
                    <div>
                      <SectionTitle>{t('wizard.api.host.label')}</SectionTitle>
                      <SectionDescription>{t('wizard.api.host.descriptionAlt')}</SectionDescription>
                    </div>
                  </SectionHeader>

                  <Space.Compact style={{ width: '100%' }}>
                    <Input
                      size="large"
                      value={localApiHost}
                      placeholder={t('wizard.api.host.placeholder')}
                      onChange={(event) => setLocalApiHost(event.target.value)}
                    />
                    {hostDiffersFromDefault && (
                      <Button danger onClick={() => setLocalApiHost(configuredApiHost)}>
                        {t('settings.provider.api.url.reset', 'Reset')}
                      </Button>
                    )}
                  </Space.Compact>

                  {apiHostPreview && (
                    <PreviewText>{t('settings.provider.api_host_preview', { url: apiHostPreview })}</PreviewText>
                  )}
                </SectionCard>
              )}

              <Footer $justify="flex-end">
                <Button
                  size="large"
                  type="primary"
                  loading={isAdvancingConnectionStep}
                  disabled={!canContinueConnectionStep}
                  onClick={handleNextStep}>
                  {t('wizard.next')}
                </Button>
              </Footer>
            </CardBody>
          ) : (
            <CardBody>
              <SectionCard>
                <SectionHeader>
                  <div>
                    <SectionTitle>{t('wizard.model.title')}</SectionTitle>
                    <SectionDescription>{t('wizard.model.description')}</SectionDescription>
                  </div>
                  <Button onClick={handleOpenModelManager}>{t('settings.models.add.add_model')}</Button>
                </SectionHeader>

                {isPreparingModelStep ? (
                  <ModelSelector
                    providers={modelStepProviders}
                    size="large"
                    style={{ width: '100%' }}
                    placeholder={t('common.loading')}
                    loading
                    disabled
                  />
                ) : selectableModels.length > 0 ? (
                  <ModelSelector
                    providers={modelStepProviders}
                    value={selectedModelValue}
                    defaultValue={selectedModelValue}
                    onChange={(value) => setSelectedModelValue(value)}
                    size="large"
                    style={{ width: '100%' }}
                    placeholder={t('settings.models.empty')}
                  />
                ) : (
                  <Alert
                    type="warning"
                    showIcon
                    message={t('wizard.model.empty_title')}
                    description={t('wizard.model.empty_description')}
                    action={
                      <Button size="small" onClick={handleOpenModelManager}>
                        {t('settings.models.add.add_model')}
                      </Button>
                    }
                  />
                )}

                {selectedModel && (
                  <SelectedModelCard>
                    <SelectedModelLabel>{t('wizard.model.selected')}</SelectedModelLabel>
                    <SelectedModelValue>
                      {selectedModel.name} · {selectedModelProvider ? getFancyProviderName(selectedModelProvider) : ''}
                    </SelectedModelValue>
                  </SelectedModelCard>
                )}
              </SectionCard>

              <Footer>
                <HStack gap="10px">
                  <Button size="large" icon={<ArrowLeft size={16} />} onClick={handleBackStep}>
                    {t('common.back', 'Back')}
                  </Button>
                </HStack>
                <Button size="large" type="primary" disabled={!selectedModel} onClick={handleFinish}>
                  {t('wizard.finish')}
                </Button>
              </Footer>
            </CardBody>
          )}
        </WizardCard>
      </ContentShell>

      {selectedProvider && (
        <WizardModelManagerModal
          open={modelManagerOpen}
          providerId={selectedProvider.id}
          onClose={() => setModelManagerOpen(false)}
        />
      )}
    </Page>
  )
}
const Page = styled.div`
  position: fixed; inset: 0; width: 100vw; height: 100vh; display: flex; flex-direction: column;
  overflow: hidden; box-sizing: border-box;
  background:
    radial-gradient(circle at top, rgba(59, 130, 246, 0.12), transparent 24%),
    radial-gradient(circle at left top, rgba(34, 197, 94, 0.1), transparent 22%),
    linear-gradient(180deg, #f7f8fb 0%, #f3f4f6 100%);

  body[theme-mode='dark'] & {
    background:
      radial-gradient(circle at top, rgba(59, 130, 246, 0.12), transparent 26%),
      radial-gradient(circle at left top, rgba(34, 197, 94, 0.1), transparent 24%),
      linear-gradient(180deg, #14181d 0%, #0f1318 100%);
  }
`

const TopBar = styled.div`
  width: 100vw; min-height: var(--navbar-height); flex: 0 0 var(--navbar-height); display: flex;
  align-items: center; justify-content: space-between; box-sizing: border-box; padding-left: 16px;
  border-bottom: 1px solid rgba(15, 23, 42, 0.06); background: rgba(255, 255, 255, 0.72);
  backdrop-filter: blur(16px); -webkit-app-region: drag;

  body[theme-mode='dark'] & { border-bottom-color: rgba(148, 163, 184, 0.12); background: rgba(19, 24, 30, 0.78); }
`

const TopBarSpacer = styled.div`
  flex: 0 0 auto;
`

const TopBarActions = styled.div`
  display: flex; align-items: center; gap: 8px; -webkit-app-region: no-drag;
`

const ContentShell = styled.div<{ $centered?: boolean }>`
  flex: 1; min-height: 0; width: 100%; display: flex; justify-content: center;
  align-items: ${(props) => (props.$centered ? 'center' : 'flex-start')};
  padding: ${(props) => (props.$centered ? '24px' : '24px 24px 40px')};
  box-sizing: border-box; overflow-y: auto; overflow-x: hidden;
`

const WizardCard = styled.div<{ $compact?: boolean }>`
  position: relative;
  width: ${(props) => (props.$compact ? 'min(calc(100vw - 48px), 1080px)' : 'min(calc(100vw - 48px), 1480px)')};
  min-width: 0; flex: 0 0 auto; display: flex; flex-direction: column; gap: 14px; padding: 20px;
  margin: 0 auto; border-radius: 26px; box-sizing: border-box; background: rgba(255, 255, 255, 0.9);
  border: 1px solid rgba(255, 255, 255, 0.75);
  box-shadow: 0 20px 70px rgba(15, 23, 42, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.85);
  backdrop-filter: blur(22px);

  body[theme-mode='dark'] & {
    background: rgba(28, 34, 41, 0.92); border-color: rgba(148, 163, 184, 0.14);
    box-shadow: 0 24px 80px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.04);

    .ant-input,
    .ant-input-affix-wrapper,
    .ant-select-selector,
    .ant-input-outlined {
      color: rgba(241, 245, 249, 0.94) !important; border-color: rgba(148, 163, 184, 0.18) !important;
      background: rgba(255, 255, 255, 0.05) !important;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.03) !important;
    }

    .ant-input::placeholder,
    .ant-input-affix-wrapper input::placeholder,
    .ant-select-selection-placeholder {
      color: rgba(203, 213, 225, 0.42) !important; -webkit-text-fill-color: rgba(203, 213, 225, 0.42);
    }

    .ant-input:hover,
    .ant-input-affix-wrapper:hover,
    .ant-select:hover .ant-select-selector {
      border-color: rgba(74, 222, 128, 0.26) !important; background: rgba(255, 255, 255, 0.07) !important;
    }

    .ant-input:focus,
    .ant-input-focused,
    .ant-input-affix-wrapper-focused,
    .ant-select-focused .ant-select-selector,
    .ant-select-open .ant-select-selector {
      border-color: rgba(74, 222, 128, 0.36) !important; background: rgba(255, 255, 255, 0.08) !important;
      box-shadow: 0 0 0 3px rgba(34, 197, 94, 0.12) !important;
    }

    .ant-input-affix-wrapper input { color: rgba(241, 245, 249, 0.94) !important; background: transparent !important; }

    .ant-select-arrow,
    .ant-input-password-icon { color: rgba(203, 213, 225, 0.56) !important; }

    .ant-btn-default,
    .ant-btn-color-default.ant-btn-variant-outlined {
      color: rgba(241, 245, 249, 0.92); border-color: rgba(148, 163, 184, 0.18);
      background: rgba(255, 255, 255, 0.05); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.03);
    }

    .ant-btn-default:hover,
    .ant-btn-color-default.ant-btn-variant-outlined:hover {
      color: #fff; border-color: rgba(74, 222, 128, 0.24); background: rgba(255, 255, 255, 0.08);
    }

    .ant-space-compact .ant-btn {
      border-color: rgba(148, 163, 184, 0.18); background: rgba(255, 255, 255, 0.05);
      color: rgba(241, 245, 249, 0.92);
    }

    .ant-space-compact .ant-btn:hover {
      border-color: rgba(74, 222, 128, 0.24); background: rgba(255, 255, 255, 0.08); color: #fff;
    }

    .ant-tag:not(.ant-tag-has-color) {
      color: rgba(226, 232, 240, 0.82); border-color: rgba(148, 163, 184, 0.14);
      background: rgba(255, 255, 255, 0.045);
    }

    .ant-alert {
      color: rgba(226, 232, 240, 0.84); border-color: rgba(148, 163, 184, 0.16);
      background: rgba(255, 255, 255, 0.04);
    }

    .ant-alert .ant-alert-message,
    .ant-alert .ant-alert-description { color: rgba(226, 232, 240, 0.84); }
  }

  @media (max-width: 760px) { width: min(calc(100vw - 24px), 1480px); padding: 16px; border-radius: 22px; }
`

const CardCornerActions = styled.div`
  position: absolute; top: 18px; left: 18px; z-index: 1; display: flex; align-items: center;
  -webkit-app-region: no-drag;

  @media (max-width: 900px) { position: static; align-self: flex-start; margin-bottom: 4px; }
`

const CardHeader = styled.div`
  display: flex; flex-direction: column; align-items: center; text-align: center; gap: 10px;
`

const HeroBrand = styled.div`
  display: inline-flex; align-items: center; gap: 12px; padding: 12px 22px; border-radius: 999px;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.96) 0%, rgba(248, 250, 252, 0.92) 100%);
  border: 1px solid rgba(15, 23, 42, 0.08);
  box-shadow: 0 10px 24px rgba(15, 23, 42, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.88);

  body[theme-mode='dark'] & {
    background: rgba(255, 255, 255, 0.06); border-color: rgba(148, 163, 184, 0.16);
    box-shadow: 0 14px 30px rgba(0, 0, 0, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }

  @media (max-width: 760px) { gap: 10px; padding: 10px 18px; }
`

const HeroBrandLogo = styled.img`
  width: 32px; height: 32px; border-radius: 9px; object-fit: cover;

  @media (max-width: 760px) { width: 28px; height: 28px; }
`

const HeroBrandName = styled.span`
  font-size: 18px; line-height: 1; font-weight: 800; color: var(--color-text); letter-spacing: 0.01em;

  @media (max-width: 760px) { font-size: 16px; }
`

const CardTitle = styled.h1`
  margin: 0;
  font-size: 28px;
  line-height: 1.2;
  color: var(--color-text);
`

const CardDescription = styled.p`
  margin: 0; max-width: 820px; font-size: 13px; line-height: 1.7; color: var(--color-text-2);
`

const ProgressRow = styled.div`
  display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 10px; width: 100%;
  margin-top: 6px;

  @media (max-width: 640px) { flex-direction: column; }
`

const ProgressPill = styled.div<{ $active: boolean }>`
  display: inline-flex; align-items: center; gap: 10px; padding: 12px 16px; border-radius: 999px;
  font-size: 14px; font-weight: 600;
  color: ${(props) => (props.$active ? '#0f172a' : 'var(--color-text-2)')};
  background: ${(props) => (props.$active ? 'rgba(15, 23, 42, 0.06)' : 'rgba(15, 23, 42, 0.03)')};
  border: 1px solid ${(props) => (props.$active ? 'rgba(15, 23, 42, 0.1)' : 'rgba(15, 23, 42, 0.05)')};

  body[theme-mode='dark'] & {
    color: ${(props) => (props.$active ? 'rgba(241, 245, 249, 0.96)' : 'rgba(203, 213, 225, 0.72)')};
    background: ${(props) => (props.$active ? 'rgba(255, 255, 255, 0.08)' : 'rgba(255, 255, 255, 0.03)')};
    border-color: ${(props) => (props.$active ? 'rgba(148, 163, 184, 0.24)' : 'rgba(148, 163, 184, 0.12)')};
  }
`

const ProgressIndex = styled.span`
  display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px;
  border-radius: 999px; font-size: 12px; font-weight: 700; background: rgba(255, 255, 255, 0.78);

  body[theme-mode='dark'] & { color: rgba(241, 245, 249, 0.94); background: rgba(255, 255, 255, 0.12); }
`

const ProgressDivider = styled.div`
  width: 32px; height: 1px; background: rgba(15, 23, 42, 0.08);

  body[theme-mode='dark'] & { background: rgba(148, 163, 184, 0.16); }

  @media (max-width: 640px) { width: 1px; height: 18px; }
`

const ResourceGrid = styled.div`
  display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px;
`

const ResourceCard = styled.div`
  display: flex; align-items: center; gap: 10px; min-height: 48px; padding: 12px 14px; border-radius: 16px;
  background: rgba(15, 23, 42, 0.03); border: 1px solid rgba(15, 23, 42, 0.05);

  body[theme-mode='dark'] & {
    background: rgba(255, 255, 255, 0.03); border-color: rgba(148, 163, 184, 0.12);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.03);
  }

  a {
    color: #1677ff; font-weight: 500; text-decoration: underline; text-decoration-thickness: 1px;
    text-underline-offset: 3px; transition: color 0.2s ease;
  }

  a:hover { color: #0958d9; }

  .ant-typography { color: var(--color-text); margin: 0; }
`

const CardBody = styled.div`
  display: flex; flex-direction: column; gap: 10px;
`

const SectionCard = styled.div`
  display: flex; flex-direction: column; gap: 10px; padding: 16px; border-radius: 18px;
  background: rgba(255, 255, 255, 0.8); border: 1px solid rgba(15, 23, 42, 0.06);

  body[theme-mode='dark'] & {
    background: linear-gradient(180deg, rgba(35, 41, 48, 0.82) 0%, rgba(29, 35, 42, 0.9) 100%);
    border-color: rgba(148, 163, 184, 0.12);
    box-shadow: 0 14px 28px rgba(0, 0, 0, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.03);
  }
`

const SectionHeader = styled.div<{ $centered?: boolean }>`
  display: flex;
  align-items: ${(props) => (props.$centered ? 'center' : 'flex-start')};
  justify-content: ${(props) => (props.$centered ? 'center' : 'space-between')};
  gap: 16px;
  text-align: ${(props) => (props.$centered ? 'center' : 'left')};

  @media (max-width: 760px) {
    flex-direction: column;
    align-items: ${(props) => (props.$centered ? 'center' : 'flex-start')};
  }
`

const SectionTitle = styled.h2`
  margin: 0;
  font-size: 18px;
  line-height: 1.3;
  color: var(--color-text);
`

const SectionDescription = styled.p`
  margin: 4px 0 0; font-size: 13px; line-height: 1.65; color: var(--color-text-2);
`

const ActionButtons = styled.div`
  display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 10px;
`

const ProminentSkipButton = styled(Button)`
  height: 38px; padding: 0 16px; border-radius: 999px; border: 1px solid rgba(15, 23, 42, 0.08);
  background: rgba(255, 255, 255, 0.74); color: var(--color-text-2); font-weight: 600;

  &:hover {
    color: var(--color-text); border-color: rgba(59, 130, 246, 0.2) !important;
    background: rgba(255, 255, 255, 0.9) !important;
  }

  body[theme-mode='dark'] & {
    border-color: rgba(148, 163, 184, 0.18); background: rgba(255, 255, 255, 0.05);
    color: rgba(226, 232, 240, 0.8);
  }

  body[theme-mode='dark'] &:hover {
    color: rgba(241, 245, 249, 0.96); border-color: rgba(74, 222, 128, 0.24) !important;
    background: rgba(255, 255, 255, 0.08) !important;
  }
`

const PurchasePromptButton = styled.button`
  display: flex; align-items: center; justify-content: space-between; gap: 16px; width: 100%; margin: 2px 0 0;
  padding: 14px 16px; border-radius: 16px; border: 1px solid rgba(59, 130, 246, 0.14);
  background: linear-gradient(135deg, rgba(59, 130, 246, 0.08) 0%, rgba(16, 185, 129, 0.06) 100%);
  color: inherit; text-align: left; cursor: pointer;
  transition: transform 0.18s ease, border-color 0.18s ease, background 0.18s ease, box-shadow 0.18s ease;

  &:hover {
    transform: translateY(-1px); border-color: rgba(59, 130, 246, 0.22);
    background: linear-gradient(135deg, rgba(59, 130, 246, 0.12) 0%, rgba(16, 185, 129, 0.09) 100%);
    box-shadow: 0 12px 24px rgba(37, 99, 235, 0.08);
  }

  &:disabled { cursor: not-allowed; transform: none; box-shadow: none; opacity: 0.72; }

  &:focus-visible { outline: 2px solid rgba(59, 130, 246, 0.34); outline-offset: 2px; }

  body[theme-mode='dark'] & {
    border-color: rgba(96, 165, 250, 0.18);
    background: linear-gradient(135deg, rgba(30, 64, 175, 0.22) 0%, rgba(21, 128, 61, 0.18) 100%);
  }

  body[theme-mode='dark'] &:hover {
    border-color: rgba(96, 165, 250, 0.28);
    background: linear-gradient(135deg, rgba(30, 64, 175, 0.3) 0%, rgba(21, 128, 61, 0.24) 100%);
    box-shadow: 0 12px 24px rgba(15, 23, 42, 0.18);
  }
`

const PurchasePromptText = styled.div`
  min-width: 0; font-size: 14px; line-height: 1.5; font-weight: 700; color: var(--color-text);
`

const PurchasePromptAction = styled.div`
  display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; font-size: 12px; font-weight: 700;
  color: #2563eb;

  body[theme-mode='dark'] & { color: #7dd3fc; }
`

const DecisionGrid = styled.div`
  display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 360px)); justify-content: center;
  gap: 16px; width: 100%;

  @media (max-width: 760px) { grid-template-columns: 1fr; }
`

const DecisionCard = styled.div<{ $featured?: boolean }>`
  display: flex; flex-direction: column; gap: 12px; padding: 18px; min-height: 290px; border-radius: 18px;
  border: 1px solid
    ${(props) => (props.$featured ? 'rgba(37, 99, 235, 0.14)' : 'rgba(15, 23, 42, 0.06)')};
  background: ${(props) =>
    props.$featured
      ? 'linear-gradient(135deg, rgba(37, 99, 235, 0.08) 0%, rgba(16, 185, 129, 0.06) 100%)'
      : 'rgba(15, 23, 42, 0.02)'};
  box-shadow: ${(props) =>
    props.$featured ? '0 18px 34px rgba(37, 99, 235, 0.08)' : '0 10px 24px rgba(15, 23, 42, 0.04)'};

  body[theme-mode='dark'] & {
    border-color: ${(props) => (props.$featured ? 'rgba(74, 222, 128, 0.18)' : 'rgba(148, 163, 184, 0.12)')};
    background: ${(props) =>
      props.$featured
        ? 'linear-gradient(135deg, rgba(19, 62, 53, 0.76) 0%, rgba(23, 40, 59, 0.82) 100%)'
        : 'rgba(255, 255, 255, 0.03)'};
    box-shadow: ${(props) => (props.$featured ? '0 20px 36px rgba(0, 0, 0, 0.2)' : '0 12px 26px rgba(0, 0, 0, 0.14)')};
  }
`

const DecisionCardHeader = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
`

const DecisionCardTitle = styled.div`
  font-size: 18px; font-weight: 700; color: var(--color-text);
`

const DecisionCardDescription = styled.div`
  font-size: 13px; line-height: 1.7; color: var(--color-text-2);
`

const DecisionFeatureList = styled.div`
  display: flex; flex-direction: column; gap: 8px; margin-top: 2px; flex: 1;
`

const DecisionFeature = styled.div`
  position: relative; padding-left: 16px; font-size: 13px; line-height: 1.6; color: var(--color-text-2);

  &::before {
    content: ''; position: absolute; left: 0; top: 8px; width: 6px; height: 6px; border-radius: 999px;
    background: var(--color-primary);
  }

  body[theme-mode='dark'] &::before { background: #4ade80; }
`

const LoggedInCard = styled.div`
  padding: 16px; border-radius: 18px;
  background: linear-gradient(135deg, rgba(52, 199, 89, 0.08), rgba(0, 122, 255, 0.06));
  border: 1px solid rgba(52, 199, 89, 0.14);

  body[theme-mode='dark'] & {
    background: linear-gradient(135deg, rgba(21, 65, 47, 0.42), rgba(30, 58, 138, 0.28));
    border-color: rgba(74, 222, 128, 0.2);
  }
`

const LoggedInTitle = styled.div`
  font-size: 16px; font-weight: 700; color: var(--color-text);
`

const LoggedInDescription = styled.div`
  margin-top: 6px; font-size: 13px; line-height: 1.7; color: var(--color-text-2);
`

const ProviderOptionLabel = styled.div`
  display: flex; align-items: center; gap: 10px;

  span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`

const ProviderCard = styled.div`
  display: flex; flex-direction: column; gap: 12px; padding: 16px; border-radius: 18px;
  background: linear-gradient(180deg, rgba(15, 23, 42, 0.02) 0%, rgba(15, 23, 42, 0.04) 100%);
  border: 1px solid rgba(15, 23, 42, 0.06);

  body[theme-mode='dark'] & {
    background: linear-gradient(180deg, rgba(255, 255, 255, 0.035) 0%, rgba(255, 255, 255, 0.02) 100%);
    border-color: rgba(148, 163, 184, 0.12);
  }
`

const ProviderCardHeader = styled.div`
  display: flex; align-items: flex-start; justify-content: space-between; gap: 14px;

  @media (max-width: 760px) { flex-direction: column; }
`

const ProviderIdentity = styled.div`
  display: flex; align-items: center; gap: 12px;
`

const ProviderName = styled.div`
  font-size: 18px; font-weight: 700; color: var(--color-text);
`

const ProviderMeta = styled.div`
  margin-top: 4px; font-size: 13px; color: var(--color-text-2);
`

const ProviderLinks = styled.div`
  display: flex; flex-wrap: wrap; gap: 10px;
`

const ProviderLink = styled.a`
  display: inline-flex; text-decoration: none;
`

const ModelChipGrid = styled.div`
  display: flex; flex-wrap: wrap; gap: 8px;
`

const InlineHint = styled.div`
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 13px; line-height: 1.7;
  color: var(--color-text-2);
`

const EntrySupportStack = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 18px; width: min(100%, 736px);
  margin: 2px auto 0; padding: 14px 16px; border-radius: 18px;
  background: linear-gradient(180deg, rgba(15, 23, 42, 0.018) 0%, rgba(15, 23, 42, 0.03) 100%);
  border: 1px solid rgba(15, 23, 42, 0.05);

  @media (max-width: 760px) { flex-direction: column; align-items: flex-start; }

  body[theme-mode='dark'] & { background: rgba(255, 255, 255, 0.03); border-color: rgba(148, 163, 184, 0.12); }
`

const InlineLinkButton = styled(Button)`
  padding-inline: 0;
`

const EntryCommunityBlock = styled.div`
  display: flex; flex-direction: column; gap: 6px; align-items: flex-end; text-align: right;

  @media (max-width: 760px) { align-items: flex-start; text-align: left; }
`

const CommunityEntryButton = styled(Button)`
  height: 34px; padding-inline: 14px; font-weight: 600; border-radius: 999px;
  border-color: rgba(34, 197, 94, 0.18); color: #166534;
  background: linear-gradient(180deg, rgba(240, 253, 244, 0.98) 0%, rgba(220, 252, 231, 0.96) 100%);
  box-shadow: 0 6px 16px rgba(34, 197, 94, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.84);

  &:hover,
  &:focus {
    color: #166534 !important; border-color: rgba(34, 197, 94, 0.28) !important;
    background: linear-gradient(180deg, rgba(236, 253, 245, 1) 0%, rgba(187, 247, 208, 0.96) 100%) !important;
  }
`

const CommunityHint = styled.div`
  font-size: 12px; line-height: 1.7; color: rgba(100, 116, 139, 0.92); white-space: nowrap;

  @media (max-width: 760px) { white-space: normal; }
`

const CommunityPopoverCard = styled.div`
  width: min(560px, calc(100vw - 24px));
`

const CommunityPopoverSurface = styled.div`
  display: flex; flex-direction: column; gap: 18px; padding: 20px; border-radius: 26px;
  background:
    radial-gradient(circle at top right, rgba(110, 231, 183, 0.2), transparent 34%),
    linear-gradient(135deg, rgba(249, 250, 251, 0.98) 0%, rgba(255, 255, 255, 0.98) 52%, rgba(240, 253, 244, 0.98) 100%);
  border: 1px solid rgba(15, 23, 42, 0.06);
  box-shadow: 0 20px 48px rgba(15, 23, 42, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.72);

  body[theme-mode='dark'] & {
    background:
      radial-gradient(circle at top right, rgba(74, 222, 128, 0.14), transparent 36%),
      linear-gradient(135deg, rgba(24, 24, 27, 0.98) 0%, rgba(30, 41, 59, 0.98) 100%);
    border-color: rgba(148, 163, 184, 0.16);
    box-shadow: 0 20px 48px rgba(2, 6, 23, 0.4), inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }
`

const CommunityPopoverHeader = styled.div`
  display: flex; flex-direction: column; gap: 10px;
`

const CommunityPopoverEyebrow = styled.div`
  align-self: flex-start; padding: 6px 10px; border-radius: 999px; font-size: 11px; line-height: 1;
  font-weight: 700; letter-spacing: 0.02em; color: #2f7d32; background: rgba(47, 125, 50, 0.1);
`

const CommunityPopoverLead = styled.div`
  font-size: 14px; line-height: 1.75; color: var(--color-text-2);
`

const CommunityPopoverLayout = styled.div`
  display: grid; grid-template-columns: minmax(0, 1fr) 224px; gap: 20px; align-items: start;

  @media (max-width: 620px) { grid-template-columns: 1fr; }
`

const CommunityPopoverMain = styled.div`
  display: flex; flex-direction: column; gap: 14px;
`

const CommunityPopoverTitle = styled.div`
  font-size: 24px; line-height: 1.1; font-weight: 700; color: var(--color-text);
`

const CommunityBenefitGrid = styled.div`
  display: flex; flex-wrap: wrap; gap: 8px;
`

const CommunityBenefitChip = styled.div`
  display: flex; align-items: center; padding: 7px 11px; border-radius: 999px; font-size: 12px;
  line-height: 1; font-weight: 600; color: #166534; background: rgba(187, 247, 208, 0.5);
  border: 1px solid rgba(34, 197, 94, 0.18);

  body[theme-mode='dark'] & {
    color: #bbf7d0; background: rgba(34, 197, 94, 0.14); border-color: rgba(74, 222, 128, 0.18);
  }
`

const CommunityValuePanel = styled.div`
  display: flex; flex-direction: column; gap: 12px; padding: 14px; border-radius: 18px;
  background: rgba(255, 255, 255, 0.64); border: 1px solid rgba(15, 23, 42, 0.06);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.86);

  body[theme-mode='dark'] & {
    background: rgba(255, 255, 255, 0.03); border-color: rgba(148, 163, 184, 0.12);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.03);
  }
`

const CommunityValueHeading = styled.div`
  font-size: 13px; line-height: 1.4; font-weight: 700; color: var(--color-text);
`

const CommunityValueList = styled.div`
  display: flex; flex-direction: column; gap: 10px;
`

const CommunityValueItem = styled.div`
  display: flex; flex-direction: column; gap: 4px; padding-left: 12px; position: relative;

  &::before {
    content: ''; position: absolute; left: 0; top: 7px; width: 5px; height: 5px; border-radius: 999px;
    background: #22c55e; box-shadow: 0 0 0 5px rgba(34, 197, 94, 0.12);
  }
`

const CommunityValueItemTitle = styled.div`
  font-size: 13px; line-height: 1.45; font-weight: 600; color: var(--color-text);
`

const CommunityValueItemText = styled.div`
  font-size: 12px; line-height: 1.65; color: var(--color-text-2);
`

const CommunityPopoverActions = styled.div`
  display: flex; flex-direction: column; gap: 8px; align-items: flex-start;
`

const CommunityPopoverActionHint = styled.div`
  font-size: 12px; line-height: 1.6; color: var(--color-text-3);
`

const CommunityQrCard = styled.div`
  display: flex; flex-direction: column; gap: 12px; padding: 14px; border-radius: 24px;
  background: rgba(255, 255, 255, 0.72); border: 1px solid rgba(15, 23, 42, 0.06);
  box-shadow: 0 12px 28px rgba(15, 23, 42, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.9);

  @media (max-width: 620px) { align-items: center; }

  body[theme-mode='dark'] & {
    background: rgba(255, 255, 255, 0.04); border-color: rgba(148, 163, 184, 0.14);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }
`

const CommunityQrLabel = styled.div`
  font-size: 12px; line-height: 1.6; font-weight: 600; color: var(--color-text-2);
`

const CommunityQrFrame = styled.button`
  width: 100%; padding: 14px; border-radius: 20px; background: rgba(255, 255, 255, 0.94);
  border: 1px solid rgba(15, 23, 42, 0.05); text-align: left; cursor: zoom-in;
  transition: transform 0.18s ease, box-shadow 0.18s ease;

  &:hover { transform: translateY(-1px); box-shadow: 0 10px 24px rgba(15, 23, 42, 0.08); }
`

const CommunityQrImage = styled.img`
  display: block; width: 100%; height: auto; border-radius: 12px;
`

const CommunityQrHint = styled.div`
  font-size: 12px; line-height: 1.6; color: var(--color-text-3);

  @media (max-width: 620px) { text-align: center; }
`

const CommunityQrActions = styled.div`
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; width: 100%;
`

const SupportRow = styled.div`
  display: flex; flex-wrap: wrap; align-items: center; gap: 12px;
`

const StatusRow = styled.div`
  display: flex; align-items: center; gap: 8px;
`

const PreviewText = styled.div`
  font-size: 12px; line-height: 1.7; color: var(--color-text-2); word-break: break-all;
`

const Footer = styled.div<{ $justify?: 'space-between' | 'flex-end' }>`
  display: flex; align-items: center;
  justify-content: ${(props) => props.$justify ?? 'space-between'};
  gap: 12px; margin-top: 8px;

  @media (max-width: 760px) { flex-direction: column; align-items: stretch; }
`

const SelectedModelCard = styled.div`
  padding: 18px; border-radius: 20px;
  background: linear-gradient(135deg, rgba(52, 199, 89, 0.1), rgba(0, 122, 255, 0.08));
  border: 1px solid rgba(52, 199, 89, 0.16);

  body[theme-mode='dark'] & {
    background: linear-gradient(135deg, rgba(21, 65, 47, 0.42), rgba(30, 58, 138, 0.28));
    border-color: rgba(74, 222, 128, 0.2);
  }
`

const SelectedModelLabel = styled.div`
  font-size: 12px; color: var(--color-text-2); margin-bottom: 6px;
`

const SelectedModelValue = styled.div`
  font-size: 16px; font-weight: 700; color: var(--color-text);
`

export default InitializationWizardPage
