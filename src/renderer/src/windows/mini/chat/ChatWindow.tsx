/**
 * The scrolling frame of the mini window's conversation. It needs both an assistant and a topic, and
 * hands everything else to the message list unchanged; ResearchClaw's route adds its own class.
 */
import Scrollbar from '@renderer/components/Scrollbar'
import type { OpenCodeContextMetrics } from '@renderer/services/OpenCodeContextMetricsService'
import type { OpenCodeProjectedMessage } from '@renderer/services/OpenCodeMessageProjectionService'
import type { Assistant, Topic } from '@renderer/types'
import type { FC, ReactNode } from 'react'
import styled from 'styled-components'

import Messages from './components/Messages'

interface Props {
  route: string
  assistant: Assistant | null
  topic: Topic | null
  isOutputted: boolean
  bottomStatus?: ReactNode
  emptyGuideText?: string
  currentOpenCodeModelId?: string
  pendingUserPreview?: string | null
  sessionReady?: boolean
  suppressResearchClawEmptyState?: boolean
  revertedMessageId?: string | null
  revertingMessageId?: string | null
  turnBusy?: boolean
  onOpenCodeContextMetricsChange?: (metrics: OpenCodeContextMetrics) => void
  onRevertResolved?: () => void
  onSubmitEditedLastUserMessage?: (message: OpenCodeProjectedMessage, content: string) => void | Promise<void>
  onRenderBusyChange?: (busy: boolean) => void
}

const ChatWindow: FC<Props> = ({ assistant, topic, turnBusy = false, ...listProps }) => {
  if (!assistant || !topic) return null
  const className = listProps.route === 'researchclaw' ? 'bubble researchclaw-chat' : 'bubble'
  return (
    <Frame className={className}>
      <Messages assistant={assistant} topic={topic} turnBusy={turnBusy} {...listProps} />
    </Frame>
  )
}

const Frame = styled(Scrollbar)`
  display: flex; flex-direction: row; flex: 1 1 auto; justify-content: flex-start; align-self: stretch;
  width: 100%; min-width: 0; min-height: 0; max-height: 100%; margin-bottom: auto; box-sizing: border-box;
  overflow-x: hidden; background-color: transparent !important; -webkit-app-region: none;
  > * { width: 100%; min-width: 0; flex: 1 1 auto; }
`

export default ChatWindow
