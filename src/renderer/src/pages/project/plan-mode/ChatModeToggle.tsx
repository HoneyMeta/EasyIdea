import { ClipboardText, Lightning } from '@phosphor-icons/react'
import { Segmented, Tooltip } from 'antd'
import type { TFunction } from 'i18next'
import type { FC } from 'react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import type { ChatMode } from './planTypes'

type ChatModeToggleCopy = Record<
  ChatMode,
  {
    description: string
    recommendation: string
    shortLabel: string
    title: string
  }
>

interface Props {
  mode: ChatMode
  onChange: (mode: ChatMode) => void
  disabled?: boolean
}

export function buildChatModeToggleCopy(t: TFunction): ChatModeToggleCopy {
  return {
    vibe: {
      description: t(
        'moduleChat.chatMode.vibe.description',
        'Ask follow-up questions, request explanations, or make lightweight edits directly.'
      ),
      recommendation: t(
        'moduleChat.chatMode.vibe.recommendation',
        'Recommended for daily Q&A, quick clarifications, and lightweight changes.'
      ),
      shortLabel: t('moduleChat.chatMode.vibe.shortLabel', 'Chat'),
      title: t('moduleChat.chatMode.vibe.title', 'Direct chat')
    },
    plan: {
      description: t(
        'moduleChat.chatMode.plan.description',
        'Ask the assistant to outline the approach first and confirm before execution.'
      ),
      recommendation: t(
        'moduleChat.chatMode.plan.recommendation',
        'Recommended for complex, multi-step, or higher-risk tasks.'
      ),
      shortLabel: t('moduleChat.chatMode.plan.shortLabel', 'Plan'),
      title: t('moduleChat.chatMode.plan.title', 'Plan first')
    }
  }
}

const ChatModeToggle: FC<Props> = ({ mode, onChange, disabled }) => {
  const { t } = useTranslation()
  const copy = useMemo(() => buildChatModeToggleCopy(t), [t])

  return (
    <Container>
      <Segmented
        size="small"
        disabled={disabled}
        value={mode}
        onChange={(value) => onChange(value as ChatMode)}
        options={[
          {
            value: 'vibe',
            label: (
              <Tooltip
                placement="top"
                mouseLeaveDelay={0}
                arrow
                title={
                  <TooltipBody>
                    <TooltipTitle>{copy.vibe.title}</TooltipTitle>
                    <TooltipLine>{copy.vibe.description}</TooltipLine>
                    <TooltipRecommendation>{copy.vibe.recommendation}</TooltipRecommendation>
                  </TooltipBody>
                }>
                <ModeLabel>
                  <Lightning size={12} />
                  <span>{copy.vibe.shortLabel}</span>
                </ModeLabel>
              </Tooltip>
            )
          },
          {
            value: 'plan',
            label: (
              <Tooltip
                placement="top"
                mouseLeaveDelay={0}
                arrow
                title={
                  <TooltipBody>
                    <TooltipTitle>{copy.plan.title}</TooltipTitle>
                    <TooltipLine>{copy.plan.description}</TooltipLine>
                    <TooltipRecommendation>{copy.plan.recommendation}</TooltipRecommendation>
                  </TooltipBody>
                }>
                <ModeLabel>
                  <ClipboardText size={12} />
                  <span>{copy.plan.shortLabel}</span>
                </ModeLabel>
              </Tooltip>
            )
          }
        ]}
      />
    </Container>
  )
}

const Container = styled.div`
  .ant-segmented { background: var(--color-background-soft); padding: 2px; }

  .ant-segmented-item { min-width: 0; padding: 0 2px; }
`

const ModeLabel = styled.div`
  display: flex; align-items: center; gap: 4px; font-size: 11px; padding: 0 4px;
`

const TooltipBody = styled.div`
  display: flex; flex-direction: column; gap: 4px; max-width: 240px;
`

const TooltipTitle = styled.div`
  font-weight: 600;
`

const TooltipLine = styled.div`
  color: inherit;
`

const TooltipRecommendation = styled.div`
  color: rgba(255, 255, 255, 0.8);
`

export default ChatModeToggle
