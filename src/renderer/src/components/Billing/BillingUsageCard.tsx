import { ArrowsClockwise, CreditCard } from '@phosphor-icons/react'
import type { BillingSummary } from '@renderer/types/billing'
import { Button, Progress, Tooltip, Typography } from 'antd'
import type { FC, MouseEvent as ReactMouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

type UsageTone = 'trial' | 'subscription' | 'day_card' | 'inactive' | 'blocked'

interface Props {
  summary: BillingSummary | null
  compact?: boolean
  onSubscribe?: (mode?: 'plans' | 'day-card') => void
  actionLabel?: string
  onRefresh?: () => Promise<void> | void
  refreshing?: boolean
  onResetDailyQuota?: () => Promise<void> | void
  resettingDailyQuota?: boolean
}

const TONE_MAP: Record<
  UsageTone,
  { background: string; border: string; badgeBg: string; badgeColor: string; progress: string; shadow: string }
> = {
  trial: {
    background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.18) 0%, rgba(59, 130, 246, 0.10) 100%)',
    border: 'rgba(16, 185, 129, 0.24)',
    badgeBg: 'rgba(16, 185, 129, 0.16)',
    badgeColor: '#047857',
    progress: '#22c55e',
    shadow: '0 18px 36px rgba(16, 185, 129, 0.12)'
  },
  subscription: {
    background: 'linear-gradient(135deg, rgba(59, 130, 246, 0.16) 0%, rgba(124, 58, 237, 0.12) 100%)',
    border: 'rgba(59, 130, 246, 0.22)',
    badgeBg: 'rgba(59, 130, 246, 0.14)',
    badgeColor: '#2563eb',
    progress: '#3b82f6',
    shadow: '0 18px 36px rgba(59, 130, 246, 0.12)'
  },
  day_card: {
    background: 'linear-gradient(135deg, rgba(20, 184, 166, 0.18) 0%, rgba(245, 158, 11, 0.12) 100%)',
    border: 'rgba(20, 184, 166, 0.24)',
    badgeBg: 'rgba(20, 184, 166, 0.16)',
    badgeColor: '#0f766e',
    progress: '#14b8a6',
    shadow: '0 18px 36px rgba(20, 184, 166, 0.12)'
  },
  inactive: {
    background: 'linear-gradient(135deg, rgba(148, 163, 184, 0.14) 0%, rgba(226, 232, 240, 0.18) 100%)',
    border: 'rgba(148, 163, 184, 0.18)',
    badgeBg: 'rgba(148, 163, 184, 0.16)',
    badgeColor: '#475569',
    progress: '#94a3b8',
    shadow: '0 16px 32px rgba(15, 23, 42, 0.06)'
  },
  blocked: {
    background: 'linear-gradient(135deg, rgba(245, 158, 11, 0.16) 0%, rgba(251, 191, 36, 0.10) 100%)',
    border: 'rgba(245, 158, 11, 0.22)',
    badgeBg: 'rgba(245, 158, 11, 0.16)',
    badgeColor: '#b45309',
    progress: '#f59e0b',
    shadow: '0 18px 36px rgba(245, 158, 11, 0.12)'
  }
}

function formatMoney(value: number): string {
  return `￥${Number.isInteger(value) ? value : value.toFixed(2)}`
}

function formatPercent(value: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    return '0%'
  }

  return `${Number.isInteger(value) ? value : value.toFixed(1)}%`
}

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

function formatDateTimeLabel(value: string | null | undefined): string | null {
  if (!value) {
    return null
  }

  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(new Date(value))
}

function resolveTone(summary: BillingSummary | null): UsageTone {
  if (summary?.accessStatus === 'subscription') {
    return 'subscription'
  }

  if (summary?.accessStatus === 'trial') {
    return 'trial'
  }

  if (summary?.accessStatus === 'day_card') {
    return 'day_card'
  }

  if (summary?.accessStatus === 'risk_blocked') {
    return 'blocked'
  }

  return 'inactive'
}

const BillingUsageCard: FC<Props> = ({
  summary,
  compact = false,
  onSubscribe,
  actionLabel,
  onRefresh,
  refreshing = false,
  onResetDailyQuota,
  resettingDailyQuota = false
}) => {
  const { t } = useTranslation()
  const used = summary?.displayUsedCny ?? 0
  const limit = summary?.displayLimitCny ?? 0
  const usagePercent = summary?.usagePercent ?? 0
  const tone = resolveTone(summary)
  const palette = TONE_MAP[tone]
  const showSubscribeButton = !!onSubscribe && !compact
  const showRefreshButton = compact && !!onRefresh
  const dailyQuotaReset = summary?.dailyQuotaReset
  const showDailyQuotaReset =
    !compact && !!onResetDailyQuota && (summary?.accessStatus === 'trial' || summary?.accessStatus === 'subscription')
  const canResetDailyQuota = !!dailyQuotaReset?.canResetToday && !resettingDailyQuota
  const resetUsedUp = !!dailyQuotaReset?.hasResetToday
  const canBuyDayCardFromReset = resetUsedUp && !!onSubscribe && !resettingDailyQuota
  const dayCardQuota = summary?.dayCardQuota
  const showDayCardQuota = !!dayCardQuota && dayCardQuota.totalQuotaCny > 0
  const accessEndsAtLabel = formatDateLabel(summary?.accessEndsAt || summary?.plan?.endsAt || summary?.trialEndsAt)
  const dayCardExpiresAtLabel = formatDateTimeLabel(dayCardQuota?.expiresAt)
  const eyebrowText = compact
    ? summary?.accessStatus === 'subscription'
      ? t('billing.usage.eyebrow_subscription')
      : summary?.accessStatus === 'trial'
        ? t('billing.usage.eyebrow_trial')
        : summary?.accessStatus === 'day_card'
          ? t('billing.usage.eyebrow_day_card')
          : t('billing.usage.eyebrow_default')
    : t('billing.usage.eyebrow_today')

  const handleRefreshClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.preventDefault()
    event.stopPropagation()
    void onRefresh?.()
  }

  const handleDailyQuotaResetClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.preventDefault()
    event.stopPropagation()
    if (resetUsedUp) {
      onSubscribe?.('day-card')
      return
    }

    if (!canResetDailyQuota) {
      return
    }

    void onResetDailyQuota?.()
  }

  const statusLabel =
    summary?.accessStatus === 'subscription'
      ? summary.plan?.name || t('billing.usage.status_subscribed')
      : summary?.accessStatus === 'trial'
        ? t('billing.usage.status_trial', { days: summary.trialRemainingDays })
        : summary?.accessStatus === 'day_card'
          ? t('billing.usage.status_day_card', { amount: formatMoney(dayCardQuota?.remainingCny ?? 0) })
          : summary?.accessStatus === 'risk_blocked'
            ? t('billing.usage.status_risk_blocked')
            : t('billing.usage.status_inactive')

  const description =
    summary?.accessStatus === 'subscription'
      ? t('billing.usage.desc_subscription', {
          cycle: summary.plan?.cycle === 'MONTHLY' ? t('billing.cycle_monthly') : t('billing.cycle_yearly'),
          endsAt: accessEndsAtLabel ? t('billing.usage.desc_subscription_ends', { date: accessEndsAtLabel }) : ''
        })
      : summary?.accessStatus === 'trial'
        ? t('billing.usage.desc_trial', {
            endsAt: accessEndsAtLabel ? t('billing.usage.desc_trial_ends', { date: accessEndsAtLabel }) : ''
          })
        : summary?.accessStatus === 'day_card'
          ? t('billing.usage.desc_day_card', {
              expiresAt: dayCardExpiresAtLabel
                ? t('billing.usage.desc_day_card_expires', { date: dayCardExpiresAtLabel })
                : ''
            })
          : summary?.accessStatus === 'risk_blocked'
            ? summary.riskMessage || t('billing.usage.desc_risk_blocked')
            : t('billing.usage.desc_inactive')

  const secondaryLabel =
    summary?.accessStatus === 'subscription'
      ? t('billing.usage.secondary_label_ends')
      : summary?.accessStatus === 'trial'
        ? t('billing.usage.secondary_label_ends')
        : summary?.accessStatus === 'day_card'
          ? t('billing.usage.secondary_label_day_card')
          : summary?.accessStatus === 'risk_blocked'
            ? t('billing.usage.secondary_label_status')
            : t('billing.usage.secondary_label_benefits')

  const secondaryValue =
    summary?.accessStatus === 'subscription'
      ? accessEndsAtLabel || t('billing.usage.value_not_synced')
      : summary?.accessStatus === 'trial'
        ? accessEndsAtLabel || t('billing.days_count', { n: summary.trialRemainingDays })
        : summary?.accessStatus === 'day_card'
          ? dayCardExpiresAtLabel || t('billing.usage.value_within_24h')
          : summary?.accessStatus === 'risk_blocked'
            ? t('billing.usage.value_restricted')
            : t('billing.usage.value_21_days')

  const dailyQuotaResetDescription = dailyQuotaReset?.hasResetToday
    ? t('billing.usage.reset_desc_used_up')
    : dailyQuotaReset?.canResetToday
      ? t('billing.usage.reset_desc_available', { days: dailyQuotaReset.costDays })
      : dailyQuotaReset?.reason || t('billing.usage.reset_desc_unavailable')

  return (
    <Container $compact={compact} $tone={tone}>
      <TopRow>
        <TopRowLeading>
          <Eyebrow>{eyebrowText}</Eyebrow>
          {showRefreshButton && (
            <Tooltip title={t('common.refresh')}>
              <RefreshButton
                type="button"
                aria-label={t('common.refresh')}
                disabled={refreshing}
                onMouseDown={(event) => {
                  event.preventDefault()
                  event.stopPropagation()
                }}
                onClick={handleRefreshClick}>
                <ArrowsClockwise size={13} className={refreshing ? 'is-spinning' : undefined} />
              </RefreshButton>
            </Tooltip>
          )}
        </TopRowLeading>
        <StatusPill $tone={tone}>{statusLabel}</StatusPill>
      </TopRow>

      <MainRow>
        <MoneyText>{`${formatMoney(used)} / ${formatMoney(limit)}`}</MoneyText>
        <PercentPill $tone={tone}>{t('billing.used_percent', { percent: formatPercent(usagePercent) })}</PercentPill>
      </MainRow>

      <ProgressWrap>
        <Progress
          percent={Number.isFinite(usagePercent) ? Math.min(usagePercent, 100) : 0}
          showInfo={false}
          strokeColor={palette.progress}
          trailColor="var(--billing-progress-trail)"
          size="small"
        />
      </ProgressWrap>

      <StatsGrid $compact={compact}>
        <StatItem>
          <StatLabel>{t('billing.usage.daily_limit')}</StatLabel>
          <StatValue>{formatMoney(limit)}</StatValue>
        </StatItem>
        <StatItem>
          <StatLabel>{secondaryLabel}</StatLabel>
          <StatValue>{secondaryValue}</StatValue>
        </StatItem>
      </StatsGrid>

      {!compact && (
        <ImageQuotaPanel>
          <ImageQuotaInfo>
            <StatLabel>{t('billing.usage.image_quota_label')}</StatLabel>
            <StatValue>
              {t('billing.usage.image_per_use', '按次计费')}
              <ImageQuotaBreakdown>
                {t('billing.usage.image_per_use_hint', '每次生图从通用额度扣除 ¥5')}
              </ImageQuotaBreakdown>
            </StatValue>
          </ImageQuotaInfo>
        </ImageQuotaPanel>
      )}

      {showDayCardQuota && (
        <DayCardQuotaPanel>
          <ImageQuotaInfo>
            <StatLabel>{t('billing.usage.day_card_label')}</StatLabel>
            <StatValue>
              {formatMoney(dayCardQuota.remainingCny)} / {formatMoney(dayCardQuota.totalQuotaCny)}
              <ImageQuotaBreakdown>
                {t('billing.usage.day_card_used', { amount: formatMoney(dayCardQuota.usedCny) })}
                {dayCardExpiresAtLabel
                  ? t('billing.usage.day_card_expires_suffix', { date: dayCardExpiresAtLabel })
                  : ''}
              </ImageQuotaBreakdown>
            </StatValue>
          </ImageQuotaInfo>
          {onSubscribe && !compact && (
            <ImageQuotaButton size="small" onClick={() => onSubscribe('day-card')}>
              {t('billing.buy_day_card')}
            </ImageQuotaButton>
          )}
        </DayCardQuotaPanel>
      )}

      {showDailyQuotaReset && (
        <DailyQuotaResetPanel>
          <DailyQuotaResetInfo>
            <DailyQuotaResetTitle>{t('billing.usage.reset_title')}</DailyQuotaResetTitle>
            <DailyQuotaResetDescription>{dailyQuotaResetDescription}</DailyQuotaResetDescription>
          </DailyQuotaResetInfo>
          <Tooltip
            title={dailyQuotaReset?.canResetToday ? t('billing.usage.reset_tooltip') : dailyQuotaResetDescription}>
            <DailyQuotaResetButtonWrap>
              <DailyQuotaResetButton
                size="small"
                disabled={resetUsedUp ? !canBuyDayCardFromReset : !canResetDailyQuota}
                loading={resettingDailyQuota}
                icon={
                  !resettingDailyQuota ? (
                    resetUsedUp ? (
                      <CreditCard size={14} />
                    ) : (
                      <ArrowsClockwise size={14} />
                    )
                  ) : undefined
                }
                onClick={handleDailyQuotaResetClick}>
                {resetUsedUp ? t('billing.buy_day_card') : t('billing.usage.reset_button')}
              </DailyQuotaResetButton>
            </DailyQuotaResetButtonWrap>
          </Tooltip>
        </DailyQuotaResetPanel>
      )}

      <Description>{description}</Description>

      {summary?.plan?.scheduledChange && (
        <InlineNote>
          {t('billing.usage.scheduled_change', {
            plan: summary.plan.scheduledChange.planName,
            cycle:
              summary.plan.scheduledChange.cycle === 'MONTHLY' ? t('billing.cycle_monthly') : t('billing.cycle_yearly')
          })}
        </InlineNote>
      )}

      {summary?.expiryWarning && summary.accessRemainingDays != null && summary.accessRemainingDays > 0 && (
        <InlineNote>{t('billing.usage.expiry_warning', { days: summary.accessRemainingDays })}</InlineNote>
      )}

      {summary?.riskMessage && summary.accessStatus !== 'risk_blocked' && (
        <InlineNote>{summary.riskMessage}</InlineNote>
      )}

      {showSubscribeButton && (
        <ActionButton type="primary" block onClick={() => onSubscribe()}>
          {actionLabel ?? t('billing.usage.action_subscribe_upgrade')}
        </ActionButton>
      )}
    </Container>
  )
}

const Container = styled.div<{ $compact: boolean; $tone: UsageTone }>`
  --billing-progress-trail: rgba(255, 255, 255, 0.55); position: relative; display: flex;
  flex-direction: column; gap: ${(props) => (props.$compact ? '10px' : '12px')};
  width: 100%; min-width: ${(props) => (props.$compact ? '248px' : '100%')};
  padding: ${(props) => (props.$compact ? '14px' : '18px')};
  border-radius: ${(props) => (props.$compact ? '16px' : '22px')};
  border: 1px solid ${(props) => TONE_MAP[props.$tone].border};
  background: ${(props) => TONE_MAP[props.$tone].background};
  box-shadow: ${(props) => TONE_MAP[props.$tone].shadow}; overflow: hidden;

  body[theme-mode='dark'] & {
    --billing-progress-trail: rgba(226, 232, 240, 0.14);
    border-color: ${(props) =>
      props.$tone === 'trial'
        ? 'rgba(52, 211, 153, 0.24)'
        : props.$tone === 'subscription'
          ? 'rgba(96, 165, 250, 0.24)'
          : props.$tone === 'day_card'
            ? 'rgba(45, 212, 191, 0.24)'
            : props.$tone === 'blocked'
              ? 'rgba(251, 191, 36, 0.24)'
              : 'rgba(148, 163, 184, 0.18)'};
    background: ${(props) =>
      props.$tone === 'trial'
        ? 'linear-gradient(135deg, rgba(18, 56, 46, 0.94) 0%, rgba(24, 38, 55, 0.92) 100%)'
        : props.$tone === 'subscription'
          ? 'linear-gradient(135deg, rgba(24, 45, 92, 0.94) 0%, rgba(57, 35, 105, 0.9) 100%)'
          : props.$tone === 'day_card'
            ? 'linear-gradient(135deg, rgba(19, 78, 74, 0.94) 0%, rgba(67, 56, 28, 0.9) 100%)'
            : props.$tone === 'blocked'
              ? 'linear-gradient(135deg, rgba(80, 45, 12, 0.94) 0%, rgba(67, 36, 14, 0.9) 100%)'
              : 'linear-gradient(135deg, rgba(31, 41, 55, 0.92) 0%, rgba(45, 55, 72, 0.88) 100%)'};
    box-shadow: 0 18px 36px rgba(0, 0, 0, 0.24);
  }
`

const TopRow = styled.div`
  display: flex; align-items: flex-start; justify-content: space-between; gap: 12px;
`

const TopRowLeading = styled.div`
  display: flex; align-items: center; gap: 6px; min-width: 0;
`

const Eyebrow = styled.div`
  font-size: 12px; font-weight: 700; letter-spacing: 0.08em;
  text-transform: uppercase; color: var(--color-text-2);
`

const RefreshButton = styled.button`
  display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; padding: 0;
  border: none; border-radius: 999px; background: rgba(255, 255, 255, 0.58); color: var(--color-text-2);
  cursor: pointer; flex-shrink: 0; transition: background 0.2s ease, color 0.2s ease, opacity 0.2s ease;

  &:hover:not(:disabled) { background: rgba(255, 255, 255, 0.82); color: var(--color-text); }

  &:disabled { cursor: default; opacity: 0.72; }

  .is-spinning { animation: billing-refresh-spin 0.9s linear infinite; }

  body[theme-mode='dark'] & {
    background: rgba(15, 23, 42, 0.62); color: rgba(226, 232, 240, 0.82);
    border: 1px solid rgba(148, 163, 184, 0.16);
  }

  @keyframes billing-refresh-spin {
    from { transform: rotate(0deg); }
    to { transform: rotate(360deg); }
  }
`

const StatusPill = styled.div<{ $tone: UsageTone }>`
  display: inline-flex; align-items: center; justify-content: center; padding: 5px 10px;
  border-radius: 999px; background: ${(props) => TONE_MAP[props.$tone].badgeBg};
  color: ${(props) => TONE_MAP[props.$tone].badgeColor}; font-size: 12px;
  font-weight: 700; white-space: nowrap;

  body[theme-mode='dark'] & {
    background: ${(props) =>
      props.$tone === 'trial'
        ? 'rgba(16, 185, 129, 0.16)'
        : props.$tone === 'subscription'
          ? 'rgba(59, 130, 246, 0.16)'
          : props.$tone === 'day_card'
            ? 'rgba(20, 184, 166, 0.16)'
            : props.$tone === 'blocked'
              ? 'rgba(245, 158, 11, 0.16)'
              : 'rgba(148, 163, 184, 0.14)'};
    color: ${(props) =>
      props.$tone === 'trial'
        ? '#4ade80'
        : props.$tone === 'subscription'
          ? '#93c5fd'
          : props.$tone === 'day_card'
            ? '#5eead4'
            : props.$tone === 'blocked'
              ? '#fbbf24'
              : 'rgba(226, 232, 240, 0.82)'};
    border: 1px solid
      ${(props) =>
        props.$tone === 'trial'
          ? 'rgba(74, 222, 128, 0.18)'
          : props.$tone === 'subscription'
            ? 'rgba(147, 197, 253, 0.18)'
            : props.$tone === 'day_card'
              ? 'rgba(94, 234, 212, 0.18)'
              : props.$tone === 'blocked'
                ? 'rgba(251, 191, 36, 0.18)'
                : 'rgba(148, 163, 184, 0.16)'};
  }
`

const MainRow = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
`

const MoneyText = styled.div`
  font-size: 22px; line-height: 1.15; font-weight: 700; color: var(--color-text);
`

const PercentPill = styled.div<{ $tone: UsageTone }>`
  padding: 6px 10px; border-radius: 999px; background: rgba(255, 255, 255, 0.6);
  color: ${(props) => TONE_MAP[props.$tone].badgeColor}; font-size: 12px;
  font-weight: 700; white-space: nowrap;

  body[theme-mode='dark'] & {
    background: rgba(15, 23, 42, 0.72); border: 1px solid rgba(148, 163, 184, 0.18);
  }
`

const ProgressWrap = styled.div`
  .ant-progress { margin: 0; }

  .ant-progress-bg { border-radius: 999px; }

  .ant-progress-inner { border-radius: 999px; background: var(--billing-progress-trail); }
`

const StatsGrid = styled.div<{ $compact: boolean }>`
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: ${(props) => (props.$compact ? '10px' : '12px')};
`

const StatItem = styled.div`
  padding: 10px 12px; border-radius: 14px; background: rgba(255, 255, 255, 0.58);
  border: 1px solid rgba(255, 255, 255, 0.42);

  body[theme-mode='dark'] & { background: rgba(15, 23, 42, 0.62); border-color: rgba(148, 163, 184, 0.16); }
`

const StatLabel = styled.div`
  font-size: 12px; color: var(--color-text-2); margin-bottom: 4px;
`

const StatValue = styled.div`
  font-size: 14px; font-weight: 700; color: var(--color-text);
`

const ImageQuotaPanel = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px;
  border-radius: 8px; background: rgba(255, 255, 255, 0.58); border: 1px solid rgba(255, 255, 255, 0.42);

  body[theme-mode='dark'] & { background: rgba(15, 23, 42, 0.62); border-color: rgba(148, 163, 184, 0.16); }
`

const DayCardQuotaPanel = styled(ImageQuotaPanel)``

const ImageQuotaInfo = styled.div`
  min-width: 0;
`

const ImageQuotaBreakdown = styled.span`
  display: block; margin-top: 3px; font-size: 11px; font-weight: 500; color: var(--color-text-2);
`

const ImageQuotaButton = styled(Button)`
  flex-shrink: 0; border-radius: 8px; font-weight: 700;
`

const DailyQuotaResetPanel = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px;
  border-radius: 8px; background: rgba(255, 255, 255, 0.58); border: 1px solid rgba(255, 255, 255, 0.42);

  body[theme-mode='dark'] & { background: rgba(15, 23, 42, 0.62); border-color: rgba(148, 163, 184, 0.16); }
`

const DailyQuotaResetInfo = styled.div`
  min-width: 0;
`

const DailyQuotaResetTitle = styled.div`
  font-size: 12px; color: var(--color-text-2); margin-bottom: 4px;
`

const DailyQuotaResetDescription = styled.div`
  color: var(--color-text); font-size: 12px; line-height: 1.55;
`

const DailyQuotaResetButtonWrap = styled.span`
  display: inline-flex; flex-shrink: 0;
`

const DailyQuotaResetButton = styled(Button)`
  border-radius: 8px; font-weight: 700;
`

const Description = styled(Typography.Text)`
  color: var(--color-text-2); line-height: 1.65;
`

const InlineNote = styled.div`
  padding: 10px 12px; border-radius: 14px; background: rgba(255, 255, 255, 0.52);
  color: var(--color-text-2); font-size: 12px; line-height: 1.6;

  body[theme-mode='dark'] & { background: rgba(15, 23, 42, 0.58); }
`

const ActionButton = styled(Button)`
  height: 42px; border: none; border-radius: 14px;
  background: linear-gradient(135deg, #16a34a 0%, #2563eb 100%) !important;
  box-shadow: 0 14px 28px rgba(37, 99, 235, 0.18);

  &:hover,
  &:focus { opacity: 0.94; }
`

export default BillingUsageCard
