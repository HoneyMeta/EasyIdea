import LoginModal from '@renderer/components/Auth/LoginModal'
import BillingPlanModal from '@renderer/components/Billing/BillingPlanModal'
import BillingUsageCard from '@renderer/components/Billing/BillingUsageCard'
import EasyIdeaTrialActivationModal from '@renderer/components/Billing/EasyIdeaTrialActivationModal'
import { useProvider } from '@renderer/hooks/useProvider'
import BillingService from '@renderer/services/BillingService'
import { useAppSelector } from '@renderer/store'
import { Button, Divider, message, Modal, Switch, Typography } from 'antd'
import type { FC } from 'react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import styled from 'styled-components'

import { SettingContainer, SettingTitle } from '..'

interface Props {
  providerId: string
}

type BillingPlanModalMode = 'plans' | 'day-card'

function formatDateLabel(value: string | null | undefined): string | null {
  if (!value) {
    return null
  }

  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date(value))
}

const EasyIdeaProviderSetting: FC<Props> = ({ providerId }) => {
  const { t } = useTranslation()
  const { search } = useLocation()
  const { provider: stored, updateProvider: store } = useProvider(providerId)
  const asking = { cancelText: t('common.cancel'), centered: true }
  const auth = useAppSelector((state) => state.auth)
  const summary = useAppSelector((state) => state.billing.summary)
  const plans = useAppSelector((state) => state.billing.plans)
  const [modalOpen, setModalOpen] = useState(false)
  const [modalMode, setModalMode] = useState<BillingPlanModalMode>('plans')
  const [resettingDailyQuota, setResettingDailyQuota] = useState(false)

  useEffect(() => {
    if (auth.isLoggedIn) {
      void BillingService.syncBillingState()
    }
  }, [auth.isLoggedIn])

  // ?billing=day-card opens the plans straight at the day card
  useEffect(() => {
    if (new URLSearchParams(search).get('billing') !== 'day-card') return
    setModalMode('day-card')
    setModalOpen(true)
  }, [search])

  const trialEndsAtLabel = useMemo(() => formatDateLabel(summary?.trialEndsAt), [summary?.trialEndsAt])
  const planEndsAtLabel = useMemo(() => formatDateLabel(summary?.plan?.endsAt), [summary?.plan?.endsAt])
  const canActivateTrial = auth.isLoggedIn && summary?.accessStatus === 'inactive' && summary?.trial == null
  const isTrialExpired = summary?.trial?.status === 'expired'
  const purchaseEnabled = plans?.purchaseEnabled ?? false
  const purchaseStatusLoaded = plans != null
  const comingSoonMessage = plans?.purchaseMessage || t('settings.easyidea_provider.qq_group_message')

  const openPlanModal = useCallback((mode: BillingPlanModalMode = 'plans') => {
    setModalMode(mode)
    setModalOpen(true)
  }, [])

  const promptBuyDayCard = (content: string) =>
    Modal.confirm({
      ...asking,
      title: t('settings.easyidea_provider.buy_day_card_title'),
      content,
      okText: t('settings.easyidea_provider.buy_day_card_ok'),
      onOk: () => openPlanModal('day-card')
    })

  const handleResetDailyQuota = () => {
    if (resettingDailyQuota) return
    Modal.confirm({
      ...asking,
      title: t('settings.easyidea_provider.reset_quota_title'),
      content: t('settings.easyidea_provider.reset_quota_content'),
      okText: t('settings.easyidea_provider.reset_quota_ok'),
      onOk: async () => {
        try {
          setResettingDailyQuota(true)
          await BillingService.resetDailyQuota()
          message.success(t('settings.easyidea_provider.reset_quota_success'))
        } catch (error) {
          const errorMessage =
            error instanceof Error ? error.message : t('settings.easyidea_provider.reset_quota_failed')
          if (
            errorMessage.includes('日卡') ||
            errorMessage.includes('重置次数') ||
            errorMessage.includes('重置过一次')
          ) {
            promptBuyDayCard(errorMessage)
            return
          }

          message.error(errorMessage)
        } finally {
          setResettingDailyQuota(false)
        }
      }
    })
  }

  const heroBadge = !auth.isLoggedIn
    ? t('settings.easyidea_provider.hero_badge.not_logged_in')
    : summary?.accessStatus === 'trial'
      ? t('settings.easyidea_provider.hero_badge.trial', { days: summary.trialRemainingDays })
      : summary?.accessStatus === 'subscription'
        ? t('settings.easyidea_provider.hero_badge.subscription', {
            plan: summary.plan?.name || t('settings.easyidea_provider.personal_plan')
          })
        : summary?.accessStatus === 'risk_blocked'
          ? t('settings.easyidea_provider.hero_badge.risk_blocked')
          : isTrialExpired
            ? t('settings.easyidea_provider.hero_badge.trial_expired')
            : t('settings.easyidea_provider.hero_badge.available')

  const heroPills = !auth.isLoggedIn
    ? [
        t('settings.easyidea_provider.pill.free_trial'),
        t('settings.easyidea_provider.pill.ready_after_register'),
        t('settings.easyidea_provider.pill.no_api_key')
      ]
    : canActivateTrial
      ? [
          t('settings.easyidea_provider.pill.start_trial'),
          t('settings.easyidea_provider.pill.no_api_key'),
          t('settings.easyidea_provider.pill.default_agent_enabled')
        ]
      : [
          t('settings.easyidea_provider.pill.top_agent'),
          t('settings.easyidea_provider.pill.default_model_enabled'),
          t('settings.easyidea_provider.pill.daily_quota_refresh')
        ]

  return (
    <SettingContainer>
      <SettingTitle style={{ justifyContent: 'space-between' }}>
        <span>EasyIdea</span>
        <Switch checked={stored.enabled} disabled={!auth.isLoggedIn} onChange={(enabled) => store({ enabled })} />
      </SettingTitle>
      <Divider style={{ width: '100%', margin: '12px 0 18px' }} />

      <HeroCard>
        <HeroBadge>{heroBadge}</HeroBadge>
        <HeroTitle>{t('settings.easyidea_provider.hero_title')}</HeroTitle>
        <HeroDescription>{t('settings.easyidea_provider.hero_description')}</HeroDescription>
        <HeroPillRow>
          {heroPills.map((pill) => (
            <HeroPill key={pill}>{pill}</HeroPill>
          ))}
        </HeroPillRow>

        {!auth.isLoggedIn ? (
          <HeroFooter>
            <HeroFooterText>{t('settings.easyidea_provider.footer.not_logged_in')}</HeroFooterText>
            <HeroActionButton type="primary" onClick={() => void LoginModal.show({ initialTab: 'register' })}>
              {t('settings.easyidea_provider.footer.login_register')}
            </HeroActionButton>
          </HeroFooter>
        ) : canActivateTrial ? (
          <HeroFooter>
            <HeroFooterText>
              {t('settings.easyidea_provider.footer.can_activate_prefix')}{' '}
              <ModelBadge>easyidea-expert-agent</ModelBadge>
              {t('settings.easyidea_provider.footer.can_activate_suffix')}
            </HeroFooterText>
            <HeroActionRow>
              <HeroActionButton type="primary" onClick={() => void EasyIdeaTrialActivationModal.show()}>
                {t('settings.easyidea_provider.footer.start_trial')}
              </HeroActionButton>
              <HeroSecondaryButton onClick={() => openPlanModal('plans')}>
                {t('settings.easyidea_provider.upgrade_service')}
              </HeroSecondaryButton>
            </HeroActionRow>
          </HeroFooter>
        ) : (
          <HeroFooter>
            <HeroFooterText>
              {summary?.accessStatus === 'risk_blocked' ? (
                summary.riskMessage || t('settings.easyidea_provider.footer.risk_blocked')
              ) : isTrialExpired ? (
                t('settings.easyidea_provider.footer.trial_expired', {
                  qqGroup: t('settings.easyidea_provider.qq_group_message')
                })
              ) : (
                <>
                  {t('settings.easyidea_provider.footer.default_model_prefix')}{' '}
                  <ModelBadge>easyidea-expert-agent</ModelBadge>
                  {t('settings.easyidea_provider.footer.default_model_suffix')}
                </>
              )}
            </HeroFooterText>
            {(summary?.accessStatus === 'risk_blocked' || isTrialExpired) && (
              <HeroActionRow>
                <HeroSecondaryButton onClick={() => openPlanModal('plans')}>
                  {t('settings.easyidea_provider.upgrade_service')}
                </HeroSecondaryButton>
              </HeroActionRow>
            )}
          </HeroFooter>
        )}
      </HeroCard>

      {auth.isLoggedIn && (
        <SectionStack>
          <BillingUsageCard
            summary={summary}
            onSubscribe={openPlanModal}
            onResetDailyQuota={handleResetDailyQuota}
            resettingDailyQuota={resettingDailyQuota}
            actionLabel={
              purchaseEnabled || !purchaseStatusLoaded
                ? t('settings.easyidea_provider.subscribe_upgrade')
                : t('settings.easyidea_provider.payment_unavailable')
            }
          />

          <NoticeCard>
            <NoticeTitle>
              {!purchaseStatusLoaded
                ? t('settings.easyidea_provider.notice.syncing_title')
                : purchaseEnabled
                  ? t('settings.easyidea_provider.notice.purchase_open_title')
                  : t('settings.easyidea_provider.payment_unavailable')}
            </NoticeTitle>
            <NoticeText>
              {!purchaseStatusLoaded
                ? t('settings.easyidea_provider.notice.syncing_text')
                : purchaseEnabled
                  ? t('settings.easyidea_provider.notice.purchase_open_text')
                  : comingSoonMessage}
            </NoticeText>
          </NoticeCard>

          {summary?.accessStatus === 'trial' && trialEndsAtLabel && (
            <NoticeCard>
              <NoticeTitle>{t('settings.easyidea_provider.notice.trial_title')}</NoticeTitle>
              <NoticeText>{t('settings.easyidea_provider.notice.trial_text', { date: trialEndsAtLabel })}</NoticeText>
            </NoticeCard>
          )}

          {summary?.accessStatus === 'subscription' && summary.plan && (
            <NoticeCard>
              <NoticeTitle>{t('settings.easyidea_provider.notice.subscription_title')}</NoticeTitle>
              <NoticeText>
                {t('settings.easyidea_provider.notice.subscription_text', {
                  plan: summary.plan.name,
                  cycle:
                    summary.plan.cycle === 'MONTHLY'
                      ? t('settings.easyidea_provider.cycle_monthly')
                      : t('settings.easyidea_provider.cycle_yearly'),
                  validUntil: planEndsAtLabel
                    ? t('settings.easyidea_provider.notice.valid_until', { date: planEndsAtLabel })
                    : ''
                })}
              </NoticeText>
            </NoticeCard>
          )}

          {summary?.expiryWarning && summary.accessRemainingDays != null && summary.accessRemainingDays > 0 && (
            <NoticeCard>
              <NoticeTitle>{t('settings.easyidea_provider.notice.expiry_title')}</NoticeTitle>
              <NoticeText>
                {t('settings.easyidea_provider.notice.expiry_text', { days: summary.accessRemainingDays })}
              </NoticeText>
            </NoticeCard>
          )}
        </SectionStack>
      )}

      <BillingPlanModal open={modalOpen} initialMode={modalMode} onClose={() => setModalOpen(false)} />
    </SettingContainer>
  )
}

/** Rules nested under this apply in the dark theme. */
const DARK = "body[theme-mode='dark'] &"
const PILL = 'border-radius: 999px; font-weight: 700;'

const HeroCard = styled.div`
  width: 100%; padding: 22px 22px 20px; border-radius: 24px; border: 1px solid rgba(37, 99, 235, 0.14);
  background: radial-gradient(circle at top right, rgba(37, 99, 235, 0.16), transparent 34%),
    linear-gradient(135deg, rgba(16, 185, 129, 0.12) 0%, rgba(59, 130, 246, 0.08) 55%, rgba(255, 255, 255, 0.82) 100%);
  box-shadow: 0 24px 48px rgba(15, 23, 42, 0.08);
  ${DARK} {
    border-color: rgba(96, 165, 250, 0.16); box-shadow: 0 24px 48px rgba(0, 0, 0, 0.22);
    background: radial-gradient(circle at top right, rgba(96, 165, 250, 0.18), transparent 36%),
      linear-gradient(135deg, rgba(16, 32, 31, 0.96) 0%, rgba(21, 29, 41, 0.98) 54%, rgba(42, 50, 74, 0.92) 100%);
  }
`

const HeroBadge = styled.div`
  display: inline-flex; align-items: center; justify-content: center; margin-bottom: 14px; padding: 6px 12px;
  ${PILL} background: rgba(22, 163, 74, 0.12); color: #15803d; font-size: 12px;
  ${DARK} { background: rgba(22, 163, 74, 0.18); color: #4ade80; }
`

const HeroTitle = styled.div`
  margin-bottom: 10px; color: var(--color-text); font-size: 28px; font-weight: 700;
`

const HeroDescription = styled(Typography.Text)`
  display: block; color: var(--color-text-2); font-size: 14px; line-height: 1.8;
`

const HeroPillRow = styled.div`
  display: flex; flex-wrap: wrap; gap: 10px; margin-top: 18px;
`

const HeroPill = styled.div`
  padding: 8px 12px; border-radius: 999px; border: 1px solid rgba(255, 255, 255, 0.55);
  background: rgba(255, 255, 255, 0.72); color: var(--color-text); font-size: 13px; font-weight: 600;
  ${DARK} { background: rgba(15, 23, 42, 0.72); border-color: rgba(148, 163, 184, 0.2); color: rgba(235, 235, 245, 0.9); }
`

const HeroFooter = styled.div`
  display: flex; flex-direction: column; gap: 14px; margin-top: 18px; padding-top: 18px;
  border-top: 1px solid rgba(255, 255, 255, 0.55);
  ${DARK} { border-top-color: rgba(148, 163, 184, 0.18); }
`

const HeroFooterText = styled.div`
  color: var(--color-text-2); font-size: 14px; line-height: 1.8;
`

const HeroActionRow = styled.div`
  display: flex; flex-wrap: wrap; gap: 12px;
`

const HeroActionButton = styled(Button)`
  align-self: flex-start; height: 44px; padding: 0 20px; border: none; border-radius: 14px;
  background: linear-gradient(135deg, #16a34a 0%, #2563eb 100%) !important;
  box-shadow: 0 16px 30px rgba(37, 99, 235, 0.18);
`

const HeroSecondaryButton = styled(Button)`
  height: 44px; padding: 0 20px; border-radius: 14px;
  ${DARK} {
    border-color: rgba(148, 163, 184, 0.22); background: rgba(15, 23, 42, 0.72); color: rgba(235, 235, 245, 0.88);
    &:hover, &:focus { border-color: rgba(96, 165, 250, 0.28); background: rgba(30, 41, 59, 0.92); color: #ffffff; }
  }
`

const ModelBadge = styled.span`
  display: inline-flex; align-items: center; margin: 0 6px; padding: 4px 10px;
  ${PILL} background: rgba(37, 99, 235, 0.10); color: #2563eb; font-size: 12px;
  ${DARK} { background: rgba(37, 99, 235, 0.18); color: #93c5fd; }
`

const SectionStack = styled.div`
  display: flex; flex-direction: column; gap: 16px; width: 100%; margin-top: 18px;
`

const NoticeCard = styled.div`
  width: 100%; padding: 16px 18px; border-radius: 18px;
  background: rgba(148, 163, 184, 0.08); border: 1px solid rgba(148, 163, 184, 0.16);
  ${DARK} { background: rgba(148, 163, 184, 0.05); border-color: rgba(148, 163, 184, 0.14); }
`

const NoticeTitle = styled.div`
  margin-bottom: 6px; color: var(--color-text); font-size: 14px; font-weight: 700;
`

const NoticeText = styled.div`
  color: var(--color-text-2); font-size: 13px; line-height: 1.8;
`

export default EasyIdeaProviderSetting
