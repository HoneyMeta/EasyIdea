import { ArrowsClockwise } from '@phosphor-icons/react'
import EnterpriseService from '@renderer/services/EnterpriseService'
import { useAppSelector } from '@renderer/store'
import type { EnterpriseUsageSummary } from '@renderer/types'
import { Progress, Tooltip } from 'antd'
import type { FC, MouseEvent as ReactMouseEvent } from 'react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

interface Props {
  compact?: boolean
  onOpenEnterprise?: () => void
}

function formatFen(value: number): string {
  const cny = value / 100
  return `￥${Number.isInteger(cny) ? cny : cny.toFixed(2)}`
}

function formatPercent(value: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    return '0%'
  }

  return `${Number.isInteger(value) ? value : value.toFixed(1)}%`
}

const EnterpriseUsageCard: FC<Props> = ({ compact = false, onOpenEnterprise }) => {
  const { t } = useTranslation()
  const enterprise = useAppSelector((state) => state.enterprise)
  const [usage, setUsage] = useState<EnterpriseUsageSummary | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const organization = enterprise.organizationSummary
  const isEnterpriseActive = enterprise.activationStatus === 'active' && enterprise.licenseStatus === 'active'
  const usedFen = usage?.usedFen ?? 0
  const quotaFen = usage?.quotaFen ?? organization?.quotaFen ?? 0
  const remainingFen = usage?.remainingFen ?? Math.max(0, quotaFen - usedFen)
  const usagePercent = usage?.usagePercent ?? (quotaFen > 0 ? Number(((usedFen / quotaFen) * 100).toFixed(2)) : 0)

  const refresh = useCallback(async () => {
    if (!isEnterpriseActive) {
      setUsage(null)
      return
    }

    setLoading(true)
    setError(null)
    try {
      setUsage(await EnterpriseService.getUsage())
    } catch (err) {
      setError(err instanceof Error ? err.message : t('billing.enterprise.sync_failed'))
    } finally {
      setLoading(false)
    }
  }, [isEnterpriseActive])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const handleRefreshClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.preventDefault()
    event.stopPropagation()
    void refresh()
  }

  const handleOpenClick = () => {
    onOpenEnterprise?.()
  }

  return (
    <Container $compact={compact} $interactive={!!onOpenEnterprise} onClick={handleOpenClick}>
      <TopRow>
        <TopRowLeading>
          <Eyebrow>{t('billing.enterprise.eyebrow')}</Eyebrow>
          <Tooltip title={t('common.refresh')}>
            <RefreshButton
              type="button"
              aria-label={t('common.refresh')}
              disabled={loading}
              onMouseDown={(event) => {
                event.preventDefault()
                event.stopPropagation()
              }}
              onClick={handleRefreshClick}>
              <ArrowsClockwise size={13} className={loading ? 'is-spinning' : undefined} />
            </RefreshButton>
          </Tooltip>
        </TopRowLeading>
        <StatusPill>{organization?.planName || t('billing.enterprise.plan_fallback')}</StatusPill>
      </TopRow>

      <MainRow>
        <MoneyText>{`${formatFen(usedFen)} / ${formatFen(quotaFen)}`}</MoneyText>
        <PercentPill>{t('billing.used_percent', { percent: formatPercent(usagePercent) })}</PercentPill>
      </MainRow>

      <ProgressWrap>
        <Progress
          percent={Number.isFinite(usagePercent) ? Math.min(usagePercent, 100) : 0}
          showInfo={false}
          strokeColor="#0f766e"
          trailColor="var(--enterprise-progress-trail)"
          size="small"
        />
      </ProgressWrap>

      <StatsGrid $compact={compact}>
        <StatItem>
          <StatLabel>{t('billing.enterprise.remaining_quota')}</StatLabel>
          <StatValue>{formatFen(remainingFen)}</StatValue>
        </StatItem>
        <StatItem>
          <StatLabel>{t('billing.enterprise.seats')}</StatLabel>
          <StatValue>{organization ? `${organization.activeSeatCount}/${organization.seatLimit}` : '-'}</StatValue>
        </StatItem>
        <StatItem>
          <StatLabel>{t('billing.enterprise.image_billing_label', '生图计费')}</StatLabel>
          <StatValue>{t('billing.enterprise.image_billing_value', '¥5/次·扣通用额度')}</StatValue>
        </StatItem>
      </StatsGrid>

      <Description>
        {error ||
          (organization
            ? t('billing.enterprise.usage_description', {
                name: organization.name,
                day: usage?.dayKey || t('billing.today')
              })
            : t('billing.enterprise.syncing'))}
      </Description>
    </Container>
  )
}

const Container = styled.div<{ $compact: boolean; $interactive: boolean }>`
  --enterprise-progress-trail: rgba(255, 255, 255, 0.55); display: flex; flex-direction: column;
  gap: ${(props) => (props.$compact ? '10px' : '12px')}; width: 100%;
  min-width: ${(props) => (props.$compact ? '248px' : '100%')};
  padding: ${(props) => (props.$compact ? '14px' : '18px')}; border: 1px solid rgba(13, 148, 136, 0.22);
  border-radius: ${(props) => (props.$compact ? '16px' : '22px')};
  background: linear-gradient(135deg, rgba(20, 184, 166, 0.17) 0%, rgba(59, 130, 246, 0.1) 100%);
  box-shadow: 0 18px 36px rgba(13, 148, 136, 0.12);
  cursor: ${(props) => (props.$interactive ? 'pointer' : 'default')}; overflow: hidden;

  body[theme-mode='dark'] & {
    --enterprise-progress-trail: rgba(226, 232, 240, 0.14); border-color: rgba(45, 212, 191, 0.22);
    background: linear-gradient(135deg, rgba(18, 66, 61, 0.94) 0%, rgba(24, 45, 92, 0.9) 100%);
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
  color: var(--color-text-2); font-size: 12px; font-weight: 700;
`

const RefreshButton = styled.button`
  display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px;
  padding: 0; border: none; border-radius: 999px; background: rgba(255, 255, 255, 0.58);
  color: var(--color-text-2); cursor: pointer; flex-shrink: 0;

  &:hover:not(:disabled) { background: rgba(255, 255, 255, 0.82); color: var(--color-text); }

  &:disabled { cursor: default; opacity: 0.72; }

  .is-spinning { animation: enterprise-refresh-spin 0.9s linear infinite; }

  body[theme-mode='dark'] & {
    background: rgba(15, 23, 42, 0.62); color: rgba(226, 232, 240, 0.82);
    border: 1px solid rgba(148, 163, 184, 0.16);
  }

  @keyframes enterprise-refresh-spin {
    from { transform: rotate(0deg); }
    to { transform: rotate(360deg); }
  }
`

const StatusPill = styled.div`
  display: inline-flex; align-items: center; justify-content: center;
  padding: 5px 10px; border-radius: 999px; background: rgba(13, 148, 136, 0.14);
  color: #0f766e; font-size: 12px; font-weight: 700; white-space: nowrap;

  body[theme-mode='dark'] & {
    color: #5eead4; background: rgba(20, 184, 166, 0.16); border: 1px solid rgba(94, 234, 212, 0.16);
  }
`

const MainRow = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
`

const MoneyText = styled.div`
  color: var(--color-text); font-size: 22px; font-weight: 700; line-height: 1.15;
`

const PercentPill = styled.div`
  padding: 6px 10px; border-radius: 999px; background: rgba(255, 255, 255, 0.6);
  color: #0f766e; font-size: 12px; font-weight: 700; white-space: nowrap;

  body[theme-mode='dark'] & {
    background: rgba(15, 23, 42, 0.72); border: 1px solid rgba(148, 163, 184, 0.18); color: #5eead4;
  }
`

const ProgressWrap = styled.div`
  .ant-progress { margin: 0; }

  .ant-progress-bg,
  .ant-progress-inner { border-radius: 999px; }

  .ant-progress-inner { background: var(--enterprise-progress-trail); }
`

const StatsGrid = styled.div<{ $compact: boolean }>`
  display: grid; grid-template-columns: repeat(${(props) => (props.$compact ? 2 : 4)}, minmax(0, 1fr));
  gap: ${(props) => (props.$compact ? '10px' : '12px')};
`

const StatItem = styled.div`
  padding: 10px 12px; border: 1px solid rgba(255, 255, 255, 0.42);
  border-radius: 14px; background: rgba(255, 255, 255, 0.58);

  body[theme-mode='dark'] & { background: rgba(15, 23, 42, 0.62); border-color: rgba(148, 163, 184, 0.16); }
`

const StatLabel = styled.div`
  margin-bottom: 4px; color: var(--color-text-2); font-size: 12px;
`

const StatValue = styled.div`
  color: var(--color-text); font-size: 14px; font-weight: 700;
`

const Description = styled.div`
  color: var(--color-text-2); font-size: 12px; line-height: 1.65;
`

export default EnterpriseUsageCard
