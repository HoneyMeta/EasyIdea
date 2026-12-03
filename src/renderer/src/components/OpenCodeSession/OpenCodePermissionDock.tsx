import { CaretDown, CaretUp } from '@phosphor-icons/react'
import type { OpenCodeSessionPermissionRequest } from '@renderer/store/openCodeSessionRequests'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

type Props = {
  disabled?: boolean
  onReply: (reply: 'always' | 'once' | 'reject') => void | Promise<void>
  queueLength?: number
  queuePosition?: number
  request: OpenCodeSessionPermissionRequest
  submitting?: boolean
}

export default function OpenCodePermissionDock({
  disabled = false,
  onReply,
  queueLength = 1,
  queuePosition = 1,
  request,
  submitting = false
}: Props) {
  const { t } = useTranslation()
  const [collapsed, setCollapsed] = useState(false)
  const defaultCollapsed = useMemo(
    () => (request.patterns?.length || 0) > 2 || !!request.metadata,
    [request.metadata, request.patterns]
  )

  useEffect(() => {
    setCollapsed(defaultCollapsed)
  }, [defaultCollapsed, request.id])

  return (
    <DockContainer>
      <DockHeader>
        <DockTitleRow>
          <DockTitleGroup>
            <DockTitle>{t('opencode.permissionDock.title')}</DockTitle>
            <DockBadge>
              {queueLength > 1
                ? t('opencode.permissionDock.queueBadge', { position: queuePosition, total: queueLength })
                : t('opencode.permissionDock.badge')}
            </DockBadge>
          </DockTitleGroup>
          <CollapseButton
            disabled={disabled || submitting}
            onClick={() => setCollapsed((value) => !value)}
            type="button">
            {collapsed ? <CaretDown size={14} /> : <CaretUp size={14} />}
          </CollapseButton>
        </DockTitleRow>
        <DockMeta>{request.permission}</DockMeta>
      </DockHeader>

      {collapsed ? null : (
        <>
          {request.patterns?.length ? (
            <PatternList>
              {request.patterns.map((pattern) => (
                <PatternChip key={pattern}>{pattern}</PatternChip>
              ))}
            </PatternList>
          ) : null}
          {request.metadata ? <MetadataText>{JSON.stringify(request.metadata, null, 2)}</MetadataText> : null}
        </>
      )}

      <DockActions>
        <DockSecondaryButton disabled={disabled || submitting} onClick={() => void onReply('reject')} type="button">
          {t('opencode.permissionDock.reject')}
        </DockSecondaryButton>
        <DockSecondaryButton disabled={disabled || submitting} onClick={() => void onReply('always')} type="button">
          {t('opencode.permissionDock.always')}
        </DockSecondaryButton>
        <DockPrimaryButton disabled={disabled || submitting} onClick={() => void onReply('once')} type="button">
          {t('opencode.permissionDock.once')}
        </DockPrimaryButton>
      </DockActions>
    </DockContainer>
  )
}

const DockContainer = styled.div`
  --permission-dock-accent: #d97706; --permission-dock-badge-text: #b45309;
  --permission-dock-border: rgba(245, 158, 11, 0.22);
  --permission-dock-bg: linear-gradient(180deg, rgba(255, 252, 245, 0.98) 0%, rgba(255, 248, 232, 0.96) 100%);
  --permission-dock-shadow: 0 10px 24px rgba(15, 23, 42, 0.06);
  --permission-dock-subtle-bg: rgba(255, 255, 255, 0.82);
  --permission-dock-chip-bg: rgba(255, 255, 255, 0.9);
  --permission-dock-panel-bg: rgba(255, 255, 255, 0.86);
  --permission-dock-badge-bg: rgba(245, 158, 11, 0.12);

  display: flex; flex-direction: column; gap: 10px; padding: 12px 14px;
  border: 1px solid var(--permission-dock-border); border-radius: 14px;
  background: var(--permission-dock-bg); box-shadow: var(--permission-dock-shadow);

  body[theme-mode='dark'] & {
    --permission-dock-accent: #fdba74; --permission-dock-badge-text: #fdba74;
    --permission-dock-border: color-mix(in srgb, #f59e0b 42%, var(--color-border) 58%);
    --permission-dock-bg: linear-gradient(180deg, rgba(44, 28, 10, 0.96) 0%, rgba(28, 19, 8, 0.94) 100%);
    --permission-dock-shadow: 0 14px 28px rgba(0, 0, 0, 0.32);
    --permission-dock-subtle-bg: rgba(255, 255, 255, 0.08);
    --permission-dock-chip-bg: rgba(38, 30, 21, 0.92); --permission-dock-panel-bg: rgba(22, 16, 10, 0.88);
    --permission-dock-badge-bg: rgba(245, 158, 11, 0.2);
  }
`

const DockHeader = styled.div`
  display: flex; flex-direction: column; gap: 6px;
`

const DockTitleRow = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
`

const DockTitleGroup = styled.div`
  display: flex; align-items: center; gap: 8px;
`

const DockTitle = styled.div`
  color: var(--color-text); font-size: 14px; font-weight: 700;
`

const DockBadge = styled.div`
  padding: 4px 8px; border-radius: 999px; background: var(--permission-dock-badge-bg);
  color: var(--permission-dock-badge-text); font-size: 11px; font-weight: 700;
`

const CollapseButton = styled.button`
  display: inline-flex; align-items: center; justify-content: center; width: 24px;
  height: 24px; border: none; border-radius: 999px;
  background: var(--permission-dock-subtle-bg); color: var(--color-text-2); cursor: pointer;
`

const DockMeta = styled.div`
  color: var(--permission-dock-accent); font-size: 11px; text-transform: uppercase;
`

const PatternList = styled.div`
  display: flex; flex-wrap: wrap; gap: 6px;
`

const PatternChip = styled.code`
  padding: 4px 8px; border-radius: 999px; background: var(--permission-dock-chip-bg);
  color: var(--color-text-2); font-size: 11px;
`

const MetadataText = styled.pre`
  margin: 0; padding: 10px 12px; white-space: pre-wrap; word-break: break-word; color: var(--color-text-3);
  font-size: 11px; line-height: 1.4; border-radius: 12px; background: var(--permission-dock-panel-bg);
`

const DockActions = styled.div`
  display: flex; justify-content: flex-end; gap: 8px;
`

const DockButtonBase = styled.button`
  min-width: 104px; padding: 8px 14px; border-radius: 12px;
  font-size: 12px; font-weight: 700; cursor: pointer;
`

const DockSecondaryButton = styled(DockButtonBase)`
  border: 1px solid var(--color-border); background: var(--color-background); color: var(--color-text-2);
`

const DockPrimaryButton = styled(DockButtonBase)`
  border: 1px solid rgba(245, 158, 11, 0.8);
  background: linear-gradient(180deg, #f59e0b 0%, #d97706 100%); color: #fff;
`
