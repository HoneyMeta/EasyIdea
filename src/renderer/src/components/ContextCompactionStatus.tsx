import { SpinnerGap } from '@phosphor-icons/react'
import i18n from '@renderer/i18n'
import { useTranslation } from 'react-i18next'
import styled, { keyframes } from 'styled-components'

// i18n keys of the context-compaction texts; the places that show them translate them
export const CONTEXT_COMPACTION_TOOLTIP = 'moduleChat.compaction.tooltip'
export const CONTEXT_COMPACTION_DISABLED_TOOLTIP = 'moduleChat.compaction.disabledTooltip'
export const CONTEXT_COMPACTION_RUNNING_TITLE = 'moduleChat.compaction.runningTitle'
export const CONTEXT_COMPACTION_RUNNING_BODY = 'moduleChat.compaction.runningBody'
export const CONTEXT_COMPACTION_SUCCESS_TOAST = 'moduleChat.compaction.successToast'
export const CONTEXT_COMPACTION_ERROR_TOAST = 'moduleChat.compaction.errorToast'

export function getContextCompactionErrorToast(error: unknown) {
  const message = error instanceof Error ? error.message.trim() : ''
  if (!message || /opencode/i.test(message)) {
    return i18n.t(CONTEXT_COMPACTION_ERROR_TOAST)
  }

  return message
}

type Props = {
  className?: string
}

export default function ContextCompactionStatus({ className }: Props) {
  const { t } = useTranslation()
  return (
    <StatusRow className={className} role="status" aria-live="polite">
      <StatusIcon aria-hidden="true">
        <SpinnerGap size={14} weight="bold" />
      </StatusIcon>
      <StatusCopy>
        <StatusTitle>{t(CONTEXT_COMPACTION_RUNNING_TITLE)}</StatusTitle>
        <StatusBody>{t(CONTEXT_COMPACTION_RUNNING_BODY)}</StatusBody>
      </StatusCopy>
    </StatusRow>
  )
}

const spin = keyframes`
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
`

const StatusRow = styled.div`
  display: flex; align-items: flex-start; gap: 9px; width: 100%; min-width: 0; padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 24%, var(--color-border) 76%);
  border-radius: 10px;
  /* 用不透明的基础背景色 (--color-background)，而不是带 alpha 的 --color-background-soft，
     否则浮层会半透明、透出后面的聊天历史。再加一层投影让它像一张悬浮卡片。 */
  background: color-mix(in srgb, var(--color-primary) 8%, var(--color-background) 92%);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.14); color: var(--color-text); box-sizing: border-box;
`

const StatusIcon = styled.span`
  display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto;
  width: 18px; height: 18px; margin-top: 1px; border-radius: 999px; color: var(--color-primary);

  svg { animation: ${spin} 1s linear infinite; }
`

const StatusCopy = styled.span`
  display: flex; flex-direction: column; gap: 2px; min-width: 0;
`

const StatusTitle = styled.span`
  color: var(--color-text-1); font-size: 12px; font-weight: 600; line-height: 1.35;
`

const StatusBody = styled.span`
  color: var(--color-text-3); font-size: 12px; line-height: 1.45; word-break: break-word;
`
