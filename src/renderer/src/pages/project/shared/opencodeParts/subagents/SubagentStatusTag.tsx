import { CheckCircle, SpinnerGap, StopCircle, WarningCircle } from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'
import styled, { css, keyframes } from 'styled-components'

import type { SubagentStatus } from './subagentModel'

export const SUBAGENT_STATUS_LABEL_KEYS: Record<SubagentStatus, string> = {
  done: 'subagents.status.done',
  failed: 'subagents.status.failed',
  running: 'subagents.status.running',
  starting: 'subagents.status.starting',
  stopped: 'subagents.status.stopped'
}

/** Colour of a status: failed red, done green, stopped amber, running/starting the primary colour. */
const subagentStatusColor = (status: SubagentStatus) =>
  status === 'failed'
    ? 'var(--color-error)'
    : status === 'done'
      ? 'var(--color-success, #22c55e)'
      : status === 'stopped'
        ? 'var(--color-warning, #faad14)'
        : 'var(--color-primary)'

export default function SubagentStatusTag({ status }: { status: SubagentStatus }) {
  const { t } = useTranslation()
  const running = status === 'running' || status === 'starting'

  return (
    <Tag $status={status} data-status={status}>
      {running ? (
        <SpinnerGap size={11} weight="bold" />
      ) : status === 'failed' ? (
        <WarningCircle size={11} weight="fill" />
      ) : status === 'stopped' ? (
        <StopCircle size={11} weight="fill" />
      ) : (
        <CheckCircle size={11} weight="fill" />
      )}
      <span>{t(SUBAGENT_STATUS_LABEL_KEYS[status])}</span>
    </Tag>
  )
}

const spin = keyframes`
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
`

const Tag = styled.span<{ $status: SubagentStatus }>`
  display: inline-flex; flex: 0 0 auto; align-items: center; gap: 3px; padding: 0 7px; border-radius: 999px;
  color: ${({ $status }) => subagentStatusColor($status)};
  background: ${({ $status }) => `color-mix(in srgb, ${subagentStatusColor($status)} 12%, transparent)`};
  font-size: 11px; font-weight: 600; line-height: 18px; white-space: nowrap;

  svg {
    ${({ $status }) =>
      $status === 'running' || $status === 'starting'
        ? css`
            animation: ${spin} 1s linear infinite;
          `
        : ''}
  }
`
