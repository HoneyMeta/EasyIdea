/**
 * One row of the mini window's conversation, drawn by the OpenCode timeline item.
 *
 * In ResearchClaw a reply with deep thinking on but no thinking block of its own gets a stand-in
 * thinking block, and a reply that is still running ticks every second and shows no time yet. The
 * summary and explanation views leave out their last row.
 */
import OpenCodeTimelineMessageItem from '@renderer/components/OpenCodeSession/OpenCodeTimelineMessageItem'
import { useSettings } from '@renderer/hooks/useSettings'
import { useAppSelector } from '@renderer/store'
import {
  AssistantMessageStatus,
  type Message,
  MessageBlockStatus,
  MessageBlockType,
  type ThinkingMessageBlock
} from '@renderer/types/newMessage'
import type { FC, ReactNode } from 'react'
import { memo, useEffect, useMemo, useState } from 'react'
import styled from 'styled-components'

interface Props {
  actionSlot?: ReactNode
  message: Message
  askMessage?: Message
  index?: number
  showTimestamp?: boolean
  total: number
  route: string
}

const STILL_RUNNING: ReadonlySet<string> = new Set([
  AssistantMessageStatus.PROCESSING,
  AssistantMessageStatus.PENDING,
  AssistantMessageStatus.SEARCHING
])

/** The shortest time a stand-in thinking block reports. */
const MIN_THINKING_MS = 1000
const THINKING_NOW = '科研Claw 正在深度思考，请稍候…'
const THOUGHT_BEFORE = '本轮回复包含深度思考内容。'

const epochOf = (iso?: string) => {
  const parsed = iso ? Date.parse(iso) : Number.NaN
  return Number.isFinite(parsed) ? parsed : 0
}

/** The current time, refreshed every second while `ticking`. */
function useClock(ticking: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!ticking) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [ticking])
  return now
}

/**
 * How long a ResearchClaw reply has taken: its recorded duration once it is done, otherwise the time
 * since its question (or itself) was created, never less than the recorded duration.
 */
function replyDuration(reply: Message, question: Message | undefined, running: boolean, now: number) {
  const recorded = reply.metrics?.time_completion_millsec || reply.metrics?.time_thinking_millsec || 0
  if (!running && recorded > 0) return recorded
  const startedAt = epochOf(question?.createdAt || reply.createdAt)
  if (!startedAt) return recorded
  const endedAt = running ? now : epochOf(reply.updatedAt || reply.createdAt) || now
  return Math.max(recorded, endedAt - startedAt, 0)
}

const MessageItem: FC<Props> = ({ actionSlot, message, askMessage, index, showTimestamp, total, route }) => {
  const { fontSize } = useSettings()
  const inResearchClaw = route === 'researchclaw'
  const isReply = message.role === 'assistant'
  const running = inResearchClaw && isReply && STILL_RUNNING.has(message.status)
  const now = useClock(running)

  const deepThinking = useAppSelector((state) => state.researchClaw.task.deepThinkEnabled)
  const blocks = useAppSelector((state) => state.messageBlocks.entities)
  const hasOwnThinking = (message.blocks || []).some((id) => blocks[id]?.type === MessageBlockType.THINKING)
  const duration = inResearchClaw && isReply ? replyDuration(message, askMessage, running, now) : 0

  const standIn = useMemo<ThinkingMessageBlock | null>(() => {
    if (!inResearchClaw || !isReply || !deepThinking || !message.askId || hasOwnThinking) return null
    const shortest = running ? MIN_THINKING_MS : Math.max(MIN_THINKING_MS, duration || 0)
    return {
      id: `researchclaw-thinking-fallback-${message.id}`,
      messageId: message.id,
      type: MessageBlockType.THINKING,
      status: running ? MessageBlockStatus.STREAMING : MessageBlockStatus.SUCCESS,
      createdAt: message.createdAt,
      updatedAt: message.updatedAt,
      content: running ? THINKING_NOW : THOUGHT_BEFORE,
      thinking_millsec: Math.max(message.metrics?.time_thinking_millsec || 0, shortest)
    }
  }, [
    deepThinking,
    duration,
    hasOwnThinking,
    inResearchClaw,
    isReply,
    message.askId,
    message.createdAt,
    message.id,
    message.metrics?.time_thinking_millsec,
    message.updatedAt,
    running
  ])

  const lastOfSummary = (route === 'summary' || route === 'explanation') && index === total - 1
  if (lastOfSummary) return null

  return (
    <Row className={isReply ? 'message message-assistant' : 'message message-user'}>
      <OpenCodeTimelineMessageItem
        kind="message"
        message={message}
        syntheticThinkingBlock={standIn}
        fontSize={fontSize}
        maxWidth={inResearchClaw ? '100%' : '800px'}
        actionSlot={actionSlot}
        researchClaw={inResearchClaw}
        showTimestamp={running ? false : showTimestamp}
        role={isReply ? 'assistant' : 'user'}
      />
    </Row>
  )
}

const Row = styled.div`
  position: relative; display: flex; flex-direction: column; width: 100%; min-width: 0;
  transition: background-color 0.3s ease;
  &.message-highlight { background-color: var(--color-primary-mute); }
  .menubar { opacity: 0; transition: opacity 0.2s ease; }
  .menubar.show, &:hover .menubar { opacity: 1; }
`

export default memo(MessageItem)
