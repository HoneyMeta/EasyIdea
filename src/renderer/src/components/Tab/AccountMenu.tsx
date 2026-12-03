/**
 * The account part of the tab bar: the enterprise button, the avatar with its menu (who is signed
 * in, the plan and today's usage, upgrade, invite code, sign out) and the plan dialog. Signed out,
 * the avatar opens the sign-in dialog.
 */
import { PencilSimpleLine, Trophy } from '@phosphor-icons/react'
import BillingPlanModal from '@renderer/components/Billing/BillingPlanModal'
import BillingUsageCard from '@renderer/components/Billing/BillingUsageCard'
import EasyIdeaTrialActivationModal from '@renderer/components/Billing/EasyIdeaTrialActivationModal'
import EnterpriseUsageCard from '@renderer/components/Billing/EnterpriseUsageCard'
import { UserAvatar } from '@renderer/config/env'
import useAvatar from '@renderer/hooks/useAvatar'
import AuthService from '@renderer/services/AuthService'
import BillingService from '@renderer/services/BillingService'
import { useAppSelector } from '@renderer/store'
import { isEmoji } from '@renderer/utils'
import { navigateWithNavigationGuard } from '@renderer/utils/navigationGuard'
import { hasEasyIdeaOpenBillingPlanState, withoutEasyIdeaOpenBillingPlanState } from '@renderer/utils/navigationState'
import type { MenuProps } from 'antd'
import { Avatar, Dropdown } from 'antd'
import type { TFunction } from 'i18next'
import type { MouseEvent } from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router-dom'

import EnterpriseActivationModal from '../Auth/EnterpriseActivationModal'
import LoginModal from '../Auth/LoginModal'
import UserPopup from '../Popups/UserPopup'
import * as S from './styles'

type PlanMode = 'plans' | 'day-card'

/** The account menu opens on click under the avatar, above the tab bar, without animation. */
const MENU_POPUP = {
  trigger: ['click' as const],
  placement: 'bottomRight' as const,
  destroyOnHidden: true,
  transitionName: '',
  overlayStyle: { zIndex: 1200 },
  getPopupContainer: () => document.body
}

const yuan = (value: number) => `￥${Number.isInteger(value) ? value : value.toFixed(2)}`

/** What the account state means for the menu: which plan is active, what to offer. */
function useAccount() {
  const { isLoggedIn, user } = useAppSelector((state) => state.auth)
  const enterprise = useAppSelector((state) => state.enterprise)
  const billing = useAppSelector((state) => state.billing)
  const summary = billing.summary
  const access = summary?.accessStatus
  const enterpriseActive = enterprise.activationStatus === 'active' && enterprise.licenseStatus === 'active'
  const managed = access === 'trial' || access === 'subscription' || access === 'day_card'
  return {
    isLoggedIn,
    user,
    enterprise,
    billing,
    summary,
    access,
    enterpriseActive,
    managed,
    /** The organisation's usage is shown instead of a personal plan. */
    showsEnterprise: !managed && enterpriseActive,
    canStartTrial: isLoggedIn && access === 'inactive' && summary?.trial == null,
    purchaseEnabled: billing.plans?.purchaseEnabled ?? false
  }
}

type Account = ReturnType<typeof useAccount>

/** The coloured status line under the user name. */
function statusOf(account: Account, t: TFunction): { tone: S.StatusTone; text: string } {
  const { summary, access } = account
  if (account.showsEnterprise) {
    const plan = account.enterprise.organizationSummary?.planName || t('tabContainer.enterpriseEdition')
    return { tone: 'enterprise', text: t('tabContainer.status.enabled', { plan }) }
  }
  switch (access) {
    case 'subscription':
      return {
        tone: 'subscription',
        text: t('tabContainer.status.enabled', { plan: summary?.plan?.name || t('tabContainer.personalEditionShort') })
      }
    case 'trial':
      return { tone: 'trial', text: t('tabContainer.status.trialActive', { days: summary?.trialRemainingDays }) }
    case 'day_card':
      return {
        tone: 'day_card',
        text: t('tabContainer.status.dayCardActive', { amount: yuan(summary?.dayCardQuota?.remainingCny ?? 0) })
      }
    case 'risk_blocked':
      return { tone: 'blocked', text: t('tabContainer.status.riskBlocked') }
  }
  const expired = summary?.trial?.status === 'expired'
  return {
    tone: 'inactive',
    text: expired ? t('tabContainer.status.trialExpired') : t('tabContainer.status.trialAvailable')
  }
}

/** Title, figure and hint of the usage card in the menu. */
function usageOf(account: Account, t: TFunction) {
  const { summary, access, managed, showsEnterprise, canStartTrial } = account
  const expired = summary?.trial?.status === 'expired'
  const blocked = access === 'risk_blocked'
  const title = managed
    ? t('tabContainer.usage.todayTitle')
    : showsEnterprise
      ? t('tabContainer.usage.enterpriseTodayTitle')
      : canStartTrial
        ? t('tabContainer.usage.activateTrialTitle')
        : expired
          ? t('tabContainer.usage.trialStatusTitle')
          : t('tabContainer.usage.newBenefitsTitle')
  const detail = managed
    ? `${yuan(summary?.displayUsedCny ?? 0)} / ${yuan(summary?.displayLimitCny ?? 0)}`
    : showsEnterprise
      ? t('tabContainer.usage.perPersonLimit', {
          amount: yuan((account.enterprise.organizationSummary?.quotaFen ?? 0) / 100)
        })
      : blocked
        ? t('tabContainer.usage.riskBlockedDetail')
        : expired
          ? t('tabContainer.usage.trialExpiredDetail')
          : t('tabContainer.usage.managedDetail')
  const hint = managed
    ? t('tabContainer.usage.managedHint')
    : showsEnterprise
      ? t('tabContainer.usage.enterpriseHint')
      : canStartTrial
        ? t('tabContainer.usage.activateTrialHint')
        : blocked
          ? t('tabContainer.usage.riskBlockedHint')
          : account.purchaseEnabled
            ? t('tabContainer.usage.purchaseEnabledHint')
            : t('tabContainer.usage.purchaseDisabledHint')
  return { title, detail, hint }
}

/** The enterprise page when activated, the activation dialog otherwise; sign in first. */
export function useEnterpriseEntry() {
  const navigate = useNavigate()
  const { isLoggedIn } = useAppSelector((state) => state.auth)
  const enterprise = useAppSelector((state) => state.enterprise)
  const active = enterprise.activationStatus === 'active' && enterprise.licenseStatus === 'active'
  const open = () => {
    if (!isLoggedIn) LoginModal.show()
    else if (active) navigateWithNavigationGuard(navigate, '/enterprise')
    else EnterpriseActivationModal.show('activate')
  }
  const organisation = enterprise.organizationSummary?.name
  return { isLoggedIn, active, open, organisation }
}

export function EnterpriseButton() {
  const { t } = useTranslation()
  const entry = useEnterpriseEntry()
  if (!entry.isLoggedIn) return null
  return (
    <S.EnterpriseEntry $active={entry.active} onClick={entry.open}>
      {entry.active ? entry.organisation || t('enterprise.status_title') : t('enterprise.activate_short')}
    </S.EnterpriseEntry>
  )
}

interface AccountMenuProps {
  onOpenSettings: () => void
}

export default function AccountMenu({ onOpenSettings }: AccountMenuProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const location = useLocation()
  const account = useAccount()
  const enterpriseEntry = useEnterpriseEntry()
  const avatar = useAvatar()
  const [menuOpen, setMenuOpen] = useState(false)
  const [plans, setPlans] = useState<{ open: boolean; mode: PlanMode }>({ open: false, mode: 'plans' })
  const trialOffered = useRef(false)

  useEffect(() => {
    if (account.isLoggedIn) void BillingService.syncBillingState()
  }, [account.isLoggedIn])

  // another page asked for the plan dialog through the navigation state
  useEffect(() => {
    if (!hasEasyIdeaOpenBillingPlanState(location.state)) return
    setPlans({ open: true, mode: 'plans' })
    const { pathname, search, hash } = location
    navigate(
      { pathname, search, hash },
      { replace: true, state: withoutEasyIdeaOpenBillingPlanState(location.state) ?? undefined }
    )
  }, [location, navigate])

  // accounts from before the trial was automatic are offered it once
  useEffect(() => {
    if (!account.canStartTrial || account.showsEnterprise || trialOffered.current) return
    trialOffered.current = true
    void EasyIdeaTrialActivationModal.show()
  }, [account.canStartTrial, account.showsEnterprise])

  if (!account.isLoggedIn) {
    return (
      <S.UserEntry onClick={() => LoginModal.show()}>
        <Avatar src={UserAvatar} size={26} />
      </S.UserEntry>
    )
  }

  const closeThen = (action: () => void) => () => {
    setMenuOpen(false)
    action()
  }
  const openPlans = (mode: PlanMode = 'plans') => {
    setMenuOpen(false)
    setPlans({ open: true, mode })
  }
  const startTrial = closeThen(() => void EasyIdeaTrialActivationModal.show())
  const openSettings = closeThen(onOpenSettings)
  const refreshBilling = async () => {
    if (account.billing.loading) return
    try {
      await BillingService.syncBillingState()
    } catch (error) {
      window.toast?.error?.(error instanceof Error ? error.message : 'Failed to refresh billing state')
    }
  }
  const editProfile = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault()
    event.stopPropagation()
    setMenuOpen(false)
    void UserPopup.show()
  }
  const signOut = async () => {
    setMenuOpen(false)
    await AuthService.logout()
    window.toast?.success?.(t('auth.logout_success'))
  }

  const status = statusOf(account, t)
  const usage = usageOf(account, t)
  const { showsEnterprise, managed, canStartTrial } = account
  const primaryAction = showsEnterprise ? enterpriseEntry.open : canStartTrial ? startTrial : openSettings
  const primaryLabel = showsEnterprise
    ? t('tabContainer.enterpriseManagement')
    : canStartTrial
      ? t('tabContainer.activateTrial')
      : t('tabContainer.viewDetails')

  const menuItems: MenuProps['items'] = [
    {
      key: 'username',
      label: (
        <S.Identity>
          <S.IdentityHead>
            <S.UserName>{account.user?.username || t('tabContainer.defaultUserName')}</S.UserName>
            <S.EditName
              type="button"
              title={t('settings.general.user_name.label')}
              aria-label={t('settings.general.user_name.label')}
              onMouseDown={(event) => {
                event.preventDefault()
                event.stopPropagation()
              }}
              onClick={editProfile}>
              <PencilSimpleLine size={14} weight="bold" />
            </S.EditName>
          </S.IdentityHead>
          <S.UserContact>
            {account.user?.phone || account.user?.email || t('tabContainer.personalEdition')}
          </S.UserContact>
          <S.UserStatus $tone={status.tone}>{status.text}</S.UserStatus>
        </S.Identity>
      )
    },
    {
      key: 'billing-summary',
      label: showsEnterprise ? (
        <EnterpriseUsageCard compact onOpenEnterprise={enterpriseEntry.open} />
      ) : (
        <BillingUsageCard
          summary={account.summary}
          compact
          onSubscribe={openPlans}
          onRefresh={refreshBilling}
          refreshing={account.billing.loading}
        />
      ),
      onClick: ({ domEvent }) => {
        domEvent.preventDefault()
        domEvent.stopPropagation()
      }
    },
    {
      key: 'easyidea-detail',
      label: (
        <S.UsageCard $interactive={managed || showsEnterprise}>
          <S.UsageTitle>{usage.title}</S.UsageTitle>
          <S.UsageValue>{usage.detail}</S.UsageValue>
          <S.UsageHint>{usage.hint}</S.UsageHint>
        </S.UsageCard>
      ),
      onClick: showsEnterprise ? enterpriseEntry.open : managed ? openSettings : undefined
    },
    {
      key: 'easyidea-actions',
      label: (
        <S.MenuActions>
          <S.PrimaryMenuButton type="primary" htmlType="button" onClick={primaryAction}>
            {primaryLabel}
          </S.PrimaryMenuButton>
          <S.SecondaryMenuButton htmlType="button" onClick={() => openPlans('plans')}>
            {t('tabContainer.upgradeService')}
          </S.SecondaryMenuButton>
        </S.MenuActions>
      )
    },
    {
      key: 'growth-center',
      label: (
        <S.MenuLink>
          <Trophy size={16} weight="bold" />
          <span>{t('tabContainer.myInviteCode')}</span>
        </S.MenuLink>
      ),
      onClick: closeThen(() => navigateWithNavigationGuard(navigate, '/growth'))
    },
    { type: 'divider' },
    { key: 'logout', label: t('auth.logout'), onClick: () => void signOut() }
  ]

  // an emoji avatar is shown as text, a picture as an image
  const face = isEmoji(avatar) ? (
    <span style={{ fontSize: 20 }}>{avatar}</span>
  ) : (
    <Avatar src={avatar || UserAvatar} size={26} />
  )

  return (
    <>
      <Dropdown {...MENU_POPUP} menu={{ items: menuItems }} open={menuOpen} onOpenChange={setMenuOpen}>
        <S.UserEntry>{face}</S.UserEntry>
      </Dropdown>
      <BillingPlanModal
        open={plans.open}
        initialMode={plans.mode}
        onClose={() => setPlans((now) => ({ ...now, open: false }))}
      />
    </>
  )
}
