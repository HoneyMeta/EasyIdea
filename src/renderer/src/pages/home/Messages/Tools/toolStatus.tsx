/**
 * How a tool call's progress is shown: the status a card displays, the card's colour tone, the status
 * badge, and the "耗时 / 已耗时" elapsed-time label that keeps counting while the call runs.
 *
 * Nothing asks the user to approve a call any more, so a call reported "pending" is shown as running,
 * and a call without any status yet as pending.
 */
import { Check, Warning, X } from '@phosphor-icons/react'
import { LoadingIcon } from '@renderer/components/Icons'
import type { MCPToolResponseStatus } from '@renderer/types'
import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

export type ToolStatus = MCPToolResponseStatus

export type ToolTone = 'default' | 'active' | 'success' | 'warning'

export const shownStatus = (status?: MCPToolResponseStatus): ToolStatus =>
  status === 'pending' ? 'invoking' : (status ?? 'pending')

export const isRunning = (status?: ToolStatus) =>
  status === 'pending' || status === 'invoking' || status === 'streaming'

export const isFinished = (status?: ToolStatus) => status === 'done' || status === 'error' || status === 'cancelled'

export function toneOf(status?: ToolStatus, failed = false): ToolTone {
  if (failed || status === 'error' || status === 'cancelled') return 'warning'
  if (status === 'done') return 'success'
  return isRunning(status) ? 'active' : 'default'
}

/** "0.4s" (never below 0.1s), "12.5s", "3m 7s". */
export function formatElapsed(ms: number): string {
  if (ms >= 60_000) return `${Math.floor(ms / 60_000)}m ${Math.floor((ms % 60_000) / 1000)}s`
  return `${(Math.max(ms, 100) / 1000).toFixed(1)}s`
}

/**
 * "已耗时 …" from the start until now while the call runs, "耗时 …" from the start to the last
 * update once it is over; null without a usable start time.
 */
export function getToolElapsedLabel(timing: {
  createdAt?: string
  updatedAt?: string
  status?: ToolStatus
  now?: number
}) {
  if (!timing.createdAt) return null
  const running = isRunning(timing.status)
  const start = new Date(timing.createdAt).getTime()
  const end = !running && timing.updatedAt ? new Date(timing.updatedAt).getTime() : (timing.now ?? Date.now())
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null
  return `${running ? '已耗时' : '耗时'} ${formatElapsed(Math.max(0, end - start))}`
}

/** The current time, refreshed five times a second while `ticking`. */
export function useTicker(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!ticking) return
    const timer = window.setInterval(() => setNow(Date.now()), 200)
    return () => window.clearInterval(timer)
  }, [ticking])
  return now
}

type BadgeIcon = 'spinner' | 'cross' | 'warning' | 'check'
type Badge = { key: string; icon: BadgeIcon; failure?: boolean }

/** Label key (under message.tools), icon and colour of each status; `done` fails when the result says so. */
const BADGES: Partial<Record<ToolStatus | 'failedDone', Badge>> = {
  streaming: { key: 'streaming', icon: 'spinner' },
  pending: { key: 'invoking', icon: 'spinner' },
  invoking: { key: 'invoking', icon: 'spinner' },
  cancelled: { key: 'cancelled', icon: 'cross', failure: true },
  done: { key: 'completed', icon: 'check' },
  failedDone: { key: 'error', icon: 'warning', failure: true },
  error: { key: 'error', icon: 'warning', failure: true }
}

const ICONS: Record<BadgeIcon, () => ReactNode> = {
  spinner: () => <LoadingIcon />,
  cross: () => <X size={13} className="lucide-custom" />,
  warning: () => <Warning size={13} className="lucide-custom" />,
  check: () => <Check size={13} className="lucide-custom" />
}

const ACCENT = 'var(--color-primary)'
const FAILURE = 'var(--color-status-error, #ff4d4f)'

/** The status shown at the right of a card header: label and icon. */
export function ToolStatusIndicator(props: { status: ToolStatus; hasError?: boolean }) {
  const { t } = useTranslation()
  const badge = BADGES[props.status === 'done' && props.hasError ? 'failedDone' : props.status]
  if (!badge) return null
  const label = badge.key === 'streaming' ? t('message.tools.streaming', 'Streaming') : t(`message.tools.${badge.key}`)
  return (
    <BadgeText $colour={badge.failure ? FAILURE : ACCENT}>
      {label}
      {ICONS[badge.icon]()}
    </BadgeText>
  )
}

const BadgeText = styled.span<{ $colour: string }>`
  display: inline-flex; align-items: center; gap: 4px;
  font-size: 12px; opacity: 0.85; color: ${({ $colour }) => $colour};
`
