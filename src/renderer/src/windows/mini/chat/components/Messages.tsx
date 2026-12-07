import { Copy, NotePencil } from '@phosphor-icons/react'
import InlineUserMessageEditor from '@renderer/components/InlineUserMessageEditor'
import FiledQuestionNotice, { useFiledQuestionNotices } from '@renderer/components/MindMap/FiledQuestionNotice'
import OpenCodeTimelineMessageItem, {
  shouldShowOpenCodeTimelineTimestampForRoleSequence
} from '@renderer/components/OpenCodeSession/OpenCodeTimelineMessageItem'
import Scrollbar from '@renderer/components/Scrollbar'
import ScrollToBottomButton from '@renderer/components/ScrollToBottomButton'
import { db } from '@renderer/databases'
import { useTopicMessages } from '@renderer/hooks/useMessageOperations'
import type { OpenCodeMessagePart } from '@renderer/pages/project/plan-mode/openCodeMessageParts'
import { resolveLatestOpenCodeSessionIdFromMessages } from '@renderer/services/OpenCodeCompactionService'
import {
  applyOpenCodeResolvedContextLimit,
  getOpenCodeContextMetrics,
  getOpenCodeContextMetricsModelId,
  type OpenCodeContextMetrics,
  resolveOpenCodeContextLimit
} from '@renderer/services/OpenCodeContextMetricsService'
import { openCodeConversationBridge } from '@renderer/services/OpenCodeConversationBridge'
import {
  type OpenCodeProjectedMessage,
  projectOpenCodeSessionMessages
} from '@renderer/services/OpenCodeMessageProjectionService'
import { isImportedTranscriptMessage } from '@renderer/services/SessionTransferService'
import { useAppSelector } from '@renderer/store'
import { selectMessagesForTopic } from '@renderer/store/newMessage'
import type { Assistant, Topic } from '@renderer/types'
import { AssistantMessageStatus, type Message, type MessageBlock } from '@renderer/types/newMessage'
import { MessageBlockType } from '@renderer/types/newMessage'
import { getMessageVisibleText } from '@renderer/utils/messageVisibleText'
import { getMessageOpenCodeParts } from '@renderer/utils/opencodeMessageParts'
import { Tooltip } from 'antd'
import { useLiveQuery } from 'dexie-react-hooks'
import type { FC, ReactNode } from 'react'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import MessageItem from './Message'
import OpenCodeProjectedMessageItem from './OpenCodeProjectedMessageItem'
import ResearchClawAssistantPlaceholder, {
  RESEARCH_CLAW_ASSISTANT_PENDING_TEXT
} from './ResearchClawAssistantPlaceholder'
import { shouldShowResearchClawAssistantPlaceholder } from './researchClawMessageState'

interface Props {
  assistant: Assistant
  bottomStatus?: ReactNode
  currentOpenCodeModelId?: string
  emptyGuideText?: string
  onOpenCodeContextMetricsChange?: (metrics: OpenCodeContextMetrics) => void
  onRenderBusyChange?: (busy: boolean) => void
  onRevertResolved?: () => void
  onSubmitEditedLastUserMessage?: (message: OpenCodeProjectedMessage, content: string) => void | Promise<void>
  pendingUserPreview?: string | null
  revertedMessageId?: string | null
  revertingMessageId?: string | null
  turnBusy?: boolean
  topic: Topic
  route: string
  isOutputted: boolean
  sessionReady?: boolean
  suppressResearchClawEmptyState?: boolean
}

interface ContainerProps {
  right?: boolean
  $route: string
}

const RESEARCH_CLAW_AUTO_SCROLL_THRESHOLD = 64
const INITIAL_RESEARCH_CLAW_VISIBLE_MESSAGES = 24
const RESEARCH_CLAW_VISIBLE_MESSAGES_STEP = 24
const RESEARCH_CLAW_OPEN_CODE_MESSAGE_LIMIT = 200
const RESEARCH_CLAW_OPEN_CODE_ACTIVE_SYNC_INTERVAL_MS = 1500
const RESEARCH_CLAW_OPEN_CODE_IDLE_SYNC_INTERVAL_MS = 15_000
const RESEARCH_CLAW_OPEN_CODE_HIDDEN_SYNC_INTERVAL_MS = 60_000
const researchClawProjectedMessageCache = new Map<string, OpenCodeProjectedMessage[]>()
const ACTIVE_ASSISTANT_STATUSES = new Set<AssistantMessageStatus>([
  AssistantMessageStatus.PROCESSING,
  AssistantMessageStatus.PENDING,
  AssistantMessageStatus.SEARCHING
])

function toLocalMessageTimestamp(value?: string) {
  const timestamp = value ? Date.parse(value) : Number.NaN
  return Number.isFinite(timestamp) ? timestamp : 0
}

function areProjectedMessagesEqual(left: OpenCodeProjectedMessage[], right: OpenCodeProjectedMessage[]) {
  if (left.length !== right.length) {
    return false
  }

  return left.every((message, index) => {
    const next = right[index]
    return (
      message.id === next.id &&
      message.role === next.role &&
      message.content === next.content &&
      message.finish === next.finish &&
      JSON.stringify(message.images || []) === JSON.stringify(next.images || []) &&
      JSON.stringify(message.filePaths || []) === JSON.stringify(next.filePaths || []) &&
      message.timestamp === next.timestamp &&
      JSON.stringify(message.openCodeParts) === JSON.stringify(next.openCodeParts)
    )
  })
}

function hasAttachmentBlocks(message: Message, blockEntities: Record<string, MessageBlock | undefined>) {
  return (message.blocks || []).some((blockId) => {
    const block = blockEntities[blockId]
    return block?.type === MessageBlockType.IMAGE || block?.type === MessageBlockType.FILE
  })
}

const NO_PROJECTED_MESSAGES: OpenCodeProjectedMessage[] = []

function getProjectedUserOrdinal(messages: OpenCodeProjectedMessage[], messageId: string) {
  let userOrdinal = -1
  for (const message of messages) {
    if (message.role === 'user') {
      userOrdinal += 1
    }
    if (message.id === messageId) {
      return message.role === 'user' ? userOrdinal : -1
    }
  }
  return -1
}

function toResearchClawMessageRoles(messages: Array<{ role: string }>) {
  return messages
    .map((message) => message.role)
    .filter((role): role is 'assistant' | 'user' => role === 'assistant' || role === 'user')
}

function getMessageToolParts(message: OpenCodeProjectedMessage): OpenCodeMessagePart[] {
  return (Array.isArray(message.openCodeParts) ? message.openCodeParts : []).filter(
    (part): part is Extract<OpenCodeMessagePart, { type: 'tool' }> => part.type === 'tool'
  )
}

function buildTerminalReviewPartsByMessageId(messages: OpenCodeProjectedMessage[]) {
  const reviewPartsByMessageId = new Map<string, OpenCodeMessagePart[]>()
  let turnToolParts: OpenCodeMessagePart[] = []

  for (const message of messages) {
    if (message.role === 'user') {
      turnToolParts = []
      continue
    }

    if (message.role !== 'assistant') {
      continue
    }

    const toolParts = getMessageToolParts(message)
    if (toolParts.length > 0) {
      turnToolParts = [...turnToolParts, ...toolParts]
    }

    const finish = String(message.finish || '')
      .trim()
      .toLowerCase()
    if (!finish || finish === 'tool-calls') {
      continue
    }

    const completedToolParts = turnToolParts.filter(
      (part): part is Extract<OpenCodeMessagePart, { type: 'tool' }> => part.type === 'tool' && part.status === 'done'
    )
    if (completedToolParts.length > 0) {
      reviewPartsByMessageId.set(message.id, completedToolParts)
    }
    turnToolParts = []
  }

  return reviewPartsByMessageId
}

function buildEditableTextFromOpenCodeMessage(message: OpenCodeProjectedMessage) {
  const content = String(message.content || '').trim()
  const filePaths = (message.filePaths || []).map((filePath) => String(filePath || '').trim()).filter(Boolean)
  const images = (message.images || []).map((image) => String(image || '').trim()).filter(Boolean)
  const lines = [content]

  if (filePaths.length > 0) {
    lines.push(`已引用文件：\n${filePaths.map((filePath) => `- ${filePath}`).join('\n')}`)
  }

  if (images.length > 0) {
    lines.push(
      `已引用图片：\n${images
        .map((image, index) => {
          if (/^(?:file:|https?:|[a-zA-Z]:[\\/]|\\\\|\/)/.test(image) && image.length <= 260) {
            return `- 图片${index + 1}：${image}`
          }
          return `- 图片${index + 1}`
        })
        .join('\n')}`
    )
  }

  return lines.filter(Boolean).join('\n\n')
}

function copyTextWithFallback(text: string) {
  const value = String(text || '')
  if (!value.trim()) {
    return false
  }

  if (navigator.clipboard?.writeText) {
    return navigator.clipboard
      .writeText(value)
      .then(() => true)
      .catch(() => {
        return fallbackCopyText(value)
      })
  }

  return fallbackCopyText(value)
}

function fallbackCopyText(text: string) {
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', 'true')
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  textarea.style.pointerEvents = 'none'
  document.body.appendChild(textarea)
  textarea.select()
  const success = document.execCommand('copy')
  document.body.removeChild(textarea)
  return success
}

function getResearchClawMessageTimestamp(message: { createdAt?: string; timestamp?: number; updatedAt?: string }) {
  if (typeof message.timestamp === 'number' && Number.isFinite(message.timestamp)) {
    return message.timestamp
  }

  return toLocalMessageTimestamp(message.updatedAt || message.createdAt)
}

function shouldHideActiveResearchClawAssistantTimestamp(
  messages: Array<{ createdAt?: string; role?: string; timestamp?: number; updatedAt?: string }>,
  index: number,
  turnBusy: boolean,
  pendingUserTimestamp: number | null
) {
  const message = messages[index]
  if (!turnBusy || message?.role !== 'assistant') {
    return false
  }

  if (pendingUserTimestamp) {
    const messageTimestamp = getResearchClawMessageTimestamp(message)
    return messageTimestamp ? messageTimestamp >= pendingUserTimestamp : index === messages.length - 1
  }

  const latestUserIndex = messages.reduce((latestIndex, item, itemIndex) => {
    return item.role === 'user' ? itemIndex : latestIndex
  }, -1)

  return latestUserIndex >= 0 ? index > latestUserIndex : index === messages.length - 1
}

function shouldShowResearchClawMessageTimestamp(
  messages: Array<{ createdAt?: string; role?: string; timestamp?: number; updatedAt?: string }>,
  index: number,
  turnBusy: boolean,
  pendingUserTimestamp: number | null
) {
  return (
    shouldShowOpenCodeTimelineTimestampForRoleSequence(messages, index) &&
    !shouldHideActiveResearchClawAssistantTimestamp(messages, index, turnBusy, pendingUserTimestamp)
  )
}

const Messages: FC<Props> = ({
  assistant,
  bottomStatus,
  currentOpenCodeModelId,
  topic,
  route,
  isOutputted,
  onOpenCodeContextMetricsChange,
  onRenderBusyChange,
  onRevertResolved,
  onSubmitEditedLastUserMessage,
  pendingUserPreview,
  revertedMessageId,
  revertingMessageId,
  emptyGuideText,
  sessionReady = true,
  suppressResearchClawEmptyState = false,
  turnBusy = false
}) => {
  const { t } = useTranslation()
  const messages = useTopicMessages(topic.id)
  const messageBlockEntities = useAppSelector((state) => state.messageBlocks.entities)
  // 话题最初绑定的 OpenCode 会话可能因目录不匹配被主进程分叉替换（真实会话 id 随每条消息
  // 记录在元数据里）。同步消息与上下文用量必须跟随最新真实会话，否则上下文指标会永远停留
  // 在旧会话最后一轮的数值上。
  const effectiveOpenCodeSessionId = useAppSelector((state) =>
    topic.id ? resolveLatestOpenCodeSessionIdFromMessages(selectMessagesForTopic(state, topic.id)) : undefined
  )
  const currentProjectId = useAppSelector(
    (state) => state.researchClaw?.task?.currentProjectId || state.project?.activeProjectId
  )
  const currentProject = useLiveQuery(
    () => (currentProjectId ? db.projects.get(currentProjectId) : undefined),
    [currentProjectId]
  )
  const containerRef = useRef<HTMLDivElement | null>(null)
  const pendingAssistantTimestampRef = useRef<number | null>(null)
  const pendingUserTimestampRef = useRef<number | null>(null)
  const shouldStickToBottomRef = useRef(true)
  const lastRenderBusyRef = useRef<boolean | null>(null)
  const onRenderBusyChangeRef = useRef(onRenderBusyChange)
  const resolvedContextLimitCacheRef = useRef(new Map<string, number | null>())
  const isResearchClaw = route === 'researchclaw'
  const [showScrollToBottom, setShowScrollToBottom] = useState(false)
  const [visibleMessageCount, setVisibleMessageCount] = useState(INITIAL_RESEARCH_CLAW_VISIBLE_MESSAGES)
  const [openCodeMessages, setOpenCodeMessages] = useState<OpenCodeProjectedMessage[]>(() =>
    isResearchClaw ? researchClawProjectedMessageCache.get(topic.id) || [] : []
  )
  const [editingProjectedMessageId, setEditingProjectedMessageId] = useState<string | null>(null)
  const [submittingEditedMessageId, setSubmittingEditedMessageId] = useState<string | null>(null)
  const [hasLoadedOpenCodeMessages, setHasLoadedOpenCodeMessages] = useState(
    () => isResearchClaw && (researchClawProjectedMessageCache.get(topic.id)?.length || 0) > 0
  )
  // 导入会话物化出的本地消息升格为投影消息（OpenCode 会话里没有它们的记录），
  // 与实时会话消息拼接后走同一条投影渲染管线，避免被当成流式占位显示成"正在生成中"。
  const importedProjectedMessages = useMemo<OpenCodeProjectedMessage[]>(() => {
    if (!isResearchClaw) {
      return []
    }
    const projected: OpenCodeProjectedMessage[] = []
    for (const message of messages) {
      if (!isImportedTranscriptMessage(message)) continue
      const role = message.role === 'user' ? 'user' : 'assistant'
      // 新版导入把完整投影 parts（含工具/MCP 块、压缩标记）存在消息元数据里，直接复用
      const storedParts = getMessageOpenCodeParts(message)
      if (storedParts && storedParts.length > 0) {
        const content = storedParts
          .filter(
            (part): part is Extract<OpenCodeMessagePart, { type: 'text' }> =>
              part.type === 'text' && part.synthetic !== true
          )
          .map((part) => part.text)
          .join('')
          .trim()
        projected.push({
          id: `imported-${message.id}`,
          role,
          content,
          openCodeParts: storedParts,
          timestamp: toLocalMessageTimestamp(message.createdAt)
        })
        continue
      }
      // 旧版导入只有正文块，按纯文本升格
      const content = (message.blocks || [])
        .map((blockId) => messageBlockEntities[String(blockId)])
        .filter((block): block is NonNullable<typeof block> => !!block && block.type === MessageBlockType.MAIN_TEXT)
        .map((block) => ('content' in block ? String(block.content || '') : ''))
        .join('\n')
        .trim()
      if (!content) continue
      projected.push({
        id: `imported-${message.id}`,
        role,
        content,
        openCodeParts: [{ id: `imported-${message.id}-text`, type: 'text', text: content }],
        timestamp: toLocalMessageTimestamp(message.createdAt)
      })
    }
    return projected
  }, [isResearchClaw, messageBlockEntities, messages])
  const combinedProjectedMessages = useMemo(
    () =>
      importedProjectedMessages.length > 0 ? [...importedProjectedMessages, ...openCodeMessages] : openCodeMessages,
    [importedProjectedMessages, openCodeMessages]
  )
  const visibleOpenCodeMessages = useMemo(() => {
    if (!isResearchClaw || !revertedMessageId) {
      return combinedProjectedMessages
    }

    const revertIndex = combinedProjectedMessages.findIndex((message) => message.id === revertedMessageId)
    return revertIndex >= 0 ? combinedProjectedMessages.slice(0, revertIndex) : combinedProjectedMessages
  }, [isResearchClaw, combinedProjectedMessages, revertedMessageId])
  const latestProjectedTimestamp =
    combinedProjectedMessages.length > 0 ? combinedProjectedMessages[combinedProjectedMessages.length - 1].timestamp : 0
  const useProjectedRendering = isResearchClaw && hasLoadedOpenCodeMessages && combinedProjectedMessages.length > 0
  const pendingLocalMessages = useMemo(
    () =>
      useProjectedRendering
        ? messages.filter(
            (message) =>
              !isImportedTranscriptMessage(message) &&
              toLocalMessageTimestamp(message.updatedAt || message.createdAt) > latestProjectedTimestamp
          )
        : [],
    [useProjectedRendering, latestProjectedTimestamp, messages]
  )
  const activeResearchClawMessages = useProjectedRendering ? visibleOpenCodeMessages : messages
  const activeResearchClawMessageCount = activeResearchClawMessages.length + pendingLocalMessages.length
  const hasEarlierMessages = isResearchClaw && activeResearchClawMessages.length > visibleMessageCount
  const orderedMessages = useMemo(
    () =>
      isResearchClaw
        ? activeResearchClawMessages.slice(Math.max(0, activeResearchClawMessages.length - visibleMessageCount))
        : [...messages].reverse(),
    [activeResearchClawMessages, isResearchClaw, messages, visibleMessageCount]
  )
  const terminalReviewPartsByMessageId = useMemo(
    () => (isResearchClaw ? buildTerminalReviewPartsByMessageId(visibleOpenCodeMessages) : new Map()),
    [isResearchClaw, visibleOpenCodeMessages]
  )
  // the "filed in the daily mind map" line under Research Claw answers
  const filedNotices = useFiledQuestionNotices(
    useProjectedRendering ? visibleOpenCodeMessages : NO_PROJECTED_MESSAGES,
    {
      busy: turnBusy,
      conversationId: topic.id
    }
  )
  const lastEditableResearchClawUserMessageId = useMemo(() => {
    if (!isResearchClaw || !hasLoadedOpenCodeMessages) {
      return null
    }

    return (
      [...visibleOpenCodeMessages]
        .reverse()
        .find((message) => message.role === 'user' && !message.id.startsWith('imported-'))?.id || null
    )
  }, [hasLoadedOpenCodeMessages, isResearchClaw, visibleOpenCodeMessages])
  const renderResearchClawEditAction = useCallback(
    (message: OpenCodeProjectedMessage) => {
      const editableText = buildEditableTextFromOpenCodeMessage(message)
      if (
        !isResearchClaw ||
        !onSubmitEditedLastUserMessage ||
        message.role !== 'user' ||
        message.id !== lastEditableResearchClawUserMessageId ||
        message.id === editingProjectedMessageId ||
        !editableText.trim() ||
        turnBusy ||
        !!pendingUserPreview
      ) {
        return undefined
      }

      const disabled = revertingMessageId === message.id || submittingEditedMessageId === message.id
      return (
        <ResearchClawMessageActions>
          <Tooltip title={t('common.copy')} mouseEnterDelay={0.5} mouseLeaveDelay={0} placement="top">
            <ResearchClawMessageActionButton
              type="button"
              aria-label={t('common.copy')}
              disabled={disabled}
              onClick={(event) => {
                event.stopPropagation()
                void Promise.resolve(copyTextWithFallback(editableText)).then((copied) => {
                  if (copied) {
                    window.toast.success(t('common.copied'))
                  } else {
                    window.toast.warning(t('openclaw.messages.nothing_to_copy'))
                  }
                })
              }}>
              <Copy size={14} />
              <span>{t('common.copy')}</span>
            </ResearchClawMessageActionButton>
          </Tooltip>
          <Tooltip
            title={disabled ? t('openclaw.messages.sending') : t('openclaw.messages.edit_and_resend')}
            mouseEnterDelay={0.5}
            mouseLeaveDelay={0}
            placement="top">
            <ResearchClawMessageActionButton
              type="button"
              aria-label={t('openclaw.messages.edit_and_resend')}
              aria-busy={disabled}
              disabled={disabled}
              onClick={(event) => {
                event.stopPropagation()
                setEditingProjectedMessageId(message.id)
              }}>
              <NotePencil size={14} />
              <span>{t('openclaw.messages.edit_resend_short')}</span>
            </ResearchClawMessageActionButton>
          </Tooltip>
        </ResearchClawMessageActions>
      )
    },
    [
      isResearchClaw,
      editingProjectedMessageId,
      lastEditableResearchClawUserMessageId,
      onSubmitEditedLastUserMessage,
      pendingUserPreview,
      revertingMessageId,
      submittingEditedMessageId,
      t,
      turnBusy
    ]
  )
  const messageMap = useMemo(() => new Map(messages.map((message) => [message.id, message])), [messages])
  const localUserMessages = useMemo(() => messages.filter((message) => message.role === 'user'), [messages])
  const getLocalAttachmentUserMessage = useCallback(
    (projectedMessage: OpenCodeProjectedMessage) => {
      if (projectedMessage.role !== 'user') {
        return null
      }
      if ((projectedMessage.images?.length || 0) > 0 || (projectedMessage.filePaths?.length || 0) > 0) {
        return null
      }

      const userOrdinal = getProjectedUserOrdinal(openCodeMessages, projectedMessage.id)
      const localMessage = userOrdinal >= 0 ? localUserMessages[userOrdinal] : null
      return localMessage && hasAttachmentBlocks(localMessage, messageBlockEntities) ? localMessage : null
    },
    [localUserMessages, messageBlockEntities, openCodeMessages]
  )
  const showResearchClawLoadingState =
    isResearchClaw &&
    !suppressResearchClawEmptyState &&
    !pendingUserPreview &&
    (!sessionReady || (!hasLoadedOpenCodeMessages && messages.length === 0 && !isOutputted))
  const showResearchClawEmptyGuide =
    isResearchClaw &&
    !suppressResearchClawEmptyState &&
    sessionReady &&
    openCodeMessages.length === 0 &&
    messages.length === 0 &&
    !pendingUserPreview &&
    isOutputted
  const showResearchClawAssistantPlaceholder = useMemo(
    () =>
      isResearchClaw &&
      shouldShowResearchClawAssistantPlaceholder({
        activeMessageRoles: toResearchClawMessageRoles(activeResearchClawMessages),
        pendingLocalMessageRoles: toResearchClawMessageRoles(pendingLocalMessages),
        pendingUserPreview,
        turnBusy
      }),
    [activeResearchClawMessages, isResearchClaw, pendingLocalMessages, pendingUserPreview, turnBusy]
  )

  if (pendingUserPreview && pendingUserTimestampRef.current === null) {
    pendingUserTimestampRef.current = Date.now()
  } else if (!pendingUserPreview) {
    pendingUserTimestampRef.current = null
  }

  if (showResearchClawAssistantPlaceholder && pendingAssistantTimestampRef.current === null) {
    pendingAssistantTimestampRef.current = Date.now()
  } else if (!showResearchClawAssistantPlaceholder) {
    pendingAssistantTimestampRef.current = null
  }

  const latestLocalAssistantMessage = useMemo(
    () => [...messages].reverse().find((message) => message.role === 'assistant') || null,
    [messages]
  )
  const latestProjectedAssistantMessage = useMemo(
    () => [...openCodeMessages].reverse().find((message) => message.role === 'assistant') || null,
    [openCodeMessages]
  )
  const latestLocalAssistantVisibleText = useMemo(() => {
    if (!latestLocalAssistantMessage) {
      return ''
    }
    const blocks = (latestLocalAssistantMessage.blocks || [])
      .map((blockId) => messageBlockEntities[blockId])
      .filter(Boolean)
    return getMessageVisibleText(latestLocalAssistantMessage, blocks)
  }, [latestLocalAssistantMessage, messageBlockEntities])
  const latestProjectedAssistantVisibleText = useMemo(
    () => latestProjectedAssistantMessage?.content?.trim() || '',
    [latestProjectedAssistantMessage]
  )
  const hasPendingAssistantProjection = useMemo(
    () => pendingLocalMessages.some((message) => message.role === 'assistant'),
    [pendingLocalMessages]
  )
  const latestLocalAssistantIsActive =
    latestLocalAssistantMessage?.role === 'assistant' &&
    ACTIVE_ASSISTANT_STATUSES.has(latestLocalAssistantMessage.status as AssistantMessageStatus)
  const hasAssistantRenderLag = useMemo(() => {
    if (!isResearchClaw || turnBusy) {
      return false
    }
    if (!latestLocalAssistantMessage) {
      return false
    }
    const hasVisibleLocalAssistantText = latestLocalAssistantVisibleText.trim().length > 0
    if (hasVisibleLocalAssistantText) {
      return false
    }
    if (hasPendingAssistantProjection) {
      return latestLocalAssistantIsActive
    }
    if (!latestProjectedAssistantMessage) {
      return latestLocalAssistantIsActive
    }
    const latestLocalAssistantTimestamp = toLocalMessageTimestamp(
      latestLocalAssistantMessage.updatedAt || latestLocalAssistantMessage.createdAt
    )
    const latestProjectedAssistantTimestamp = latestProjectedAssistantMessage.timestamp || 0
    if (latestLocalAssistantTimestamp < latestProjectedAssistantTimestamp) {
      return false
    }
    return (
      latestLocalAssistantIsActive &&
      latestLocalAssistantVisibleText.trim().length > latestProjectedAssistantVisibleText.trim().length
    )
  }, [
    hasPendingAssistantProjection,
    isResearchClaw,
    latestLocalAssistantIsActive,
    latestLocalAssistantMessage,
    latestLocalAssistantVisibleText,
    latestProjectedAssistantMessage,
    latestProjectedAssistantVisibleText,
    turnBusy
  ])

  useEffect(() => {
    onRenderBusyChangeRef.current = onRenderBusyChange
  }, [onRenderBusyChange])

  useEffect(() => {
    if (!isResearchClaw || !revertedMessageId || !hasLoadedOpenCodeMessages || openCodeMessages.length === 0) {
      return
    }

    if (!openCodeMessages.some((message) => message.id === revertedMessageId)) {
      onRevertResolved?.()
    }
  }, [hasLoadedOpenCodeMessages, isResearchClaw, onRevertResolved, openCodeMessages, revertedMessageId])

  useEffect(() => {
    setEditingProjectedMessageId(null)
    setSubmittingEditedMessageId(null)
  }, [topic.id])

  useEffect(() => {
    if (!editingProjectedMessageId) {
      return
    }

    const editableMessageStillVisible = visibleOpenCodeMessages.some(
      (message) => message.id === editingProjectedMessageId && message.role === 'user'
    )
    if (!editableMessageStillVisible) {
      setEditingProjectedMessageId(null)
    }
  }, [editingProjectedMessageId, visibleOpenCodeMessages])

  const renderResearchClawInlineEditor = useCallback(
    (message: OpenCodeProjectedMessage) => {
      if (
        !isResearchClaw ||
        !onSubmitEditedLastUserMessage ||
        message.role !== 'user' ||
        message.id !== editingProjectedMessageId
      ) {
        return null
      }

      const initialValue = buildEditableTextFromOpenCodeMessage(message)
      const submitting = submittingEditedMessageId === message.id || revertingMessageId === message.id

      return (
        <ResearchClawInlineEditorRow key={`${message.id}-inline-editor`} data-testid={`projected-${message.id}-editor`}>
          <InlineUserMessageEditor
            disabled={turnBusy || !!pendingUserPreview}
            initialValue={initialValue}
            submitting={submitting}
            variant="research-claw"
            onCancel={() => setEditingProjectedMessageId(null)}
            onSubmit={async (content) => {
              if (!content.trim()) {
                window.toast.warning(t('openclaw.messages.no_sendable_content'))
                return
              }

              setSubmittingEditedMessageId(message.id)
              try {
                await onSubmitEditedLastUserMessage(message, content)
                setEditingProjectedMessageId(null)
              } finally {
                setSubmittingEditedMessageId(null)
              }
            }}
          />
        </ResearchClawInlineEditorRow>
      )
    },
    [
      editingProjectedMessageId,
      isResearchClaw,
      onSubmitEditedLastUserMessage,
      pendingUserPreview,
      revertingMessageId,
      submittingEditedMessageId,
      t,
      turnBusy
    ]
  )

  const notifyRenderBusyChange = useCallback((busy: boolean) => {
    if (lastRenderBusyRef.current === busy) {
      return
    }

    lastRenderBusyRef.current = busy
    onRenderBusyChangeRef.current?.(busy)
  }, [])

  useEffect(() => {
    notifyRenderBusyChange(hasAssistantRenderLag)
    return () => {
      notifyRenderBusyChange(false)
    }
  }, [hasAssistantRenderLag, notifyRenderBusyChange])

  useEffect(() => {
    if (!isResearchClaw || !topic.id) {
      setOpenCodeMessages([])
      setHasLoadedOpenCodeMessages(false)
      onOpenCodeContextMetricsChange?.(getOpenCodeContextMetrics([], currentOpenCodeModelId))
      return
    }

    const syncSessionId = effectiveOpenCodeSessionId || topic.id

    const cachedMessages = researchClawProjectedMessageCache.get(topic.id)
    if (cachedMessages && cachedMessages.length > 0) {
      setOpenCodeMessages(cachedMessages)
      setHasLoadedOpenCodeMessages(true)
    }

    let cancelled = false
    let inFlight = false
    let timer: number | undefined

    function getNextSyncDelay() {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return RESEARCH_CLAW_OPEN_CODE_HIDDEN_SYNC_INTERVAL_MS
      }

      return turnBusy || hasAssistantRenderLag
        ? RESEARCH_CLAW_OPEN_CODE_ACTIVE_SYNC_INTERVAL_MS
        : RESEARCH_CLAW_OPEN_CODE_IDLE_SYNC_INTERVAL_MS
    }

    function clearScheduledSync() {
      if (timer !== undefined) {
        window.clearTimeout(timer)
        timer = undefined
      }
    }

    function scheduleNextSync() {
      if (cancelled) {
        return
      }

      clearScheduledSync()
      timer = window.setTimeout(() => {
        void syncOpenCodeMessages()
      }, getNextSyncDelay())
    }

    async function resolveContextLimitForMetrics(metrics: OpenCodeContextMetrics) {
      const modelId = getOpenCodeContextMetricsModelId(metrics, currentOpenCodeModelId)?.trim()
      if (!modelId) {
        return undefined
      }

      if (resolvedContextLimitCacheRef.current.has(modelId)) {
        return resolvedContextLimitCacheRef.current.get(modelId) ?? undefined
      }

      const resolvedLimit = await resolveOpenCodeContextLimit(modelId)
      resolvedContextLimitCacheRef.current.set(modelId, resolvedLimit ?? null)
      return resolvedLimit
    }

    async function syncOpenCodeMessages() {
      if (cancelled || inFlight) {
        return
      }

      inFlight = true
      try {
        const rawMessages = await openCodeConversationBridge.listMessages({
          limit: RESEARCH_CLAW_OPEN_CODE_MESSAGE_LIMIT,
          sessionId: syncSessionId
        })
        const baseContextMetrics = getOpenCodeContextMetrics(rawMessages, currentOpenCodeModelId)
        const resolvedContextLimit = await resolveContextLimitForMetrics(baseContextMetrics)
        onOpenCodeContextMetricsChange?.(applyOpenCodeResolvedContextLimit(baseContextMetrics, resolvedContextLimit))
        const projectedMessages = projectOpenCodeSessionMessages(rawMessages)
        if (cancelled) {
          return
        }
        setHasLoadedOpenCodeMessages(true)
        researchClawProjectedMessageCache.set(topic.id, projectedMessages)
        setOpenCodeMessages((current) =>
          areProjectedMessagesEqual(current, projectedMessages) ? current : projectedMessages
        )
      } catch {
        if (!cancelled) {
          setHasLoadedOpenCodeMessages(false)
          onOpenCodeContextMetricsChange?.(getOpenCodeContextMetrics([], currentOpenCodeModelId))
        }
      } finally {
        inFlight = false
        scheduleNextSync()
      }
    }

    void syncOpenCodeMessages()

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') {
        return
      }

      clearScheduledSync()
      void syncOpenCodeMessages()
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      clearScheduledSync()
    }
  }, [
    currentOpenCodeModelId,
    effectiveOpenCodeSessionId,
    hasAssistantRenderLag,
    isResearchClaw,
    onOpenCodeContextMetricsChange,
    topic.id,
    turnBusy
  ])

  const revealEarlierMessages = useCallback(() => {
    const container = containerRef.current
    const previousScrollHeight = container?.scrollHeight || 0

    setVisibleMessageCount((current) =>
      Math.min(activeResearchClawMessages.length, current + RESEARCH_CLAW_VISIBLE_MESSAGES_STEP)
    )

    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const nextContainer = containerRef.current
        if (!nextContainer) {
          return
        }

        nextContainer.scrollTop += nextContainer.scrollHeight - previousScrollHeight
      })
    })
  }, [activeResearchClawMessages.length])

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    const container = containerRef.current
    if (!container) return

    const scroll = () => {
      if (behavior === 'smooth') {
        container.scrollTo({ top: container.scrollHeight, behavior })
      } else {
        container.scrollTop = container.scrollHeight
      }
    }

    shouldStickToBottomRef.current = true
    setShowScrollToBottom(false)
    scroll()
    if (behavior !== 'smooth') {
      requestAnimationFrame(scroll)
    }
  }, [])

  const updateStickToBottomState = useCallback(() => {
    const container = containerRef.current
    if (!isResearchClaw || !container) return

    const distanceToBottom = container.scrollHeight - container.clientHeight - container.scrollTop
    const isNearBottom = distanceToBottom <= RESEARCH_CLAW_AUTO_SCROLL_THRESHOLD
    shouldStickToBottomRef.current = isNearBottom
    setShowScrollToBottom(!isNearBottom)
  }, [isResearchClaw])

  useEffect(() => {
    if (!isResearchClaw || !containerRef.current) return
    shouldStickToBottomRef.current = true
    setShowScrollToBottom(false)
    scrollToBottom()
  }, [isResearchClaw, scrollToBottom, topic.id])

  useEffect(() => {
    setVisibleMessageCount(INITIAL_RESEARCH_CLAW_VISIBLE_MESSAGES)
  }, [topic.id])

  useEffect(() => {
    const container = containerRef.current
    if (!isResearchClaw || !container) return

    const observer = new MutationObserver(() => {
      if (!shouldStickToBottomRef.current) return
      scrollToBottom()
    })

    observer.observe(container, {
      childList: true,
      subtree: true,
      characterData: true
    })

    return () => observer.disconnect()
  }, [isResearchClaw, scrollToBottom])

  useEffect(() => {
    if (!isResearchClaw || !shouldStickToBottomRef.current) return
    scrollToBottom()
  }, [activeResearchClawMessages.length, isOutputted, isResearchClaw, scrollToBottom])

  const renderedResearchClawMessages =
    isResearchClaw && hasLoadedOpenCodeMessages ? [...orderedMessages, ...pendingLocalMessages] : orderedMessages

  const renderedMessageItems = useProjectedRendering
    ? [
        ...orderedMessages.map((message, index) => {
          const inlineEditor = renderResearchClawInlineEditor(message as OpenCodeProjectedMessage)
          if (inlineEditor) {
            return inlineEditor
          }

          const localAttachmentMessage = getLocalAttachmentUserMessage(message as OpenCodeProjectedMessage)
          const showTimestamp = shouldShowResearchClawMessageTimestamp(
            renderedResearchClawMessages,
            index,
            turnBusy,
            pendingUserTimestampRef.current
          )
          if (localAttachmentMessage) {
            return (
              <MessageItem
                key={`${message.id}-${localAttachmentMessage.id}`}
                actionSlot={renderResearchClawEditAction(message as OpenCodeProjectedMessage)}
                message={localAttachmentMessage}
                askMessage={localAttachmentMessage.askId ? messageMap.get(localAttachmentMessage.askId) : undefined}
                index={index}
                showTimestamp={showTimestamp}
                total={activeResearchClawMessages.length}
                route={route}
              />
            )
          }
          const previousUserMessage =
            message.role === 'assistant'
              ? (() => {
                  const allMessages = combinedProjectedMessages
                  const absoluteIndex = allMessages.findIndex((item) => item.id === message.id)
                  for (let cursor = absoluteIndex - 1; cursor >= 0; cursor -= 1) {
                    const candidate = allMessages[cursor]
                    if (candidate?.role === 'user') {
                      return candidate
                    }
                  }
                  return null
                })()
              : null
          const filedNotice = filedNotices.get(message.id)
          return (
            <Fragment key={message.id}>
              <OpenCodeProjectedMessageItem
                actionSlot={renderResearchClawEditAction(message as OpenCodeProjectedMessage)}
                message={message as OpenCodeProjectedMessage}
                aggregateOpenCodeParts={terminalReviewPartsByMessageId.get(message.id)}
                previousUserMessage={previousUserMessage}
                index={index}
                projectDataPath={currentProject?.dataPath || null}
                projectId={currentProjectId || null}
                showTimestamp={showTimestamp}
                total={activeResearchClawMessages.length}
                route={route}
              />
              {filedNotice ? <FiledQuestionNotice notice={filedNotice} /> : null}
            </Fragment>
          )
        }),
        ...pendingLocalMessages.map((message, index) => {
          const combinedIndex = orderedMessages.length + index
          return (
            <MessageItem
              key={message.id}
              message={message}
              askMessage={message.askId ? messageMap.get(message.askId) : undefined}
              index={combinedIndex}
              showTimestamp={shouldShowResearchClawMessageTimestamp(
                renderedResearchClawMessages,
                combinedIndex,
                turnBusy,
                pendingUserTimestampRef.current
              )}
              total={activeResearchClawMessageCount}
              route={route}
            />
          )
        })
      ]
    : orderedMessages.map((message, index) => (
        <MessageItem
          key={message.id}
          message={message}
          askMessage={message.askId ? messageMap.get(message.askId) : undefined}
          index={index}
          showTimestamp={
            isResearchClaw
              ? shouldShowResearchClawMessageTimestamp(
                  renderedResearchClawMessages,
                  index,
                  turnBusy,
                  pendingUserTimestampRef.current
                )
              : undefined
          }
          total={messages.length}
          route={route}
        />
      ))

  return (
    <MessagesViewport>
      <Container id="messages" key={assistant.id} ref={containerRef} $route={route} onScroll={updateStickToBottomState}>
        {pendingUserPreview ? (
          <OpenCodeTimelineMessageItem
            kind="parts"
            content={pendingUserPreview}
            maxWidth="100%"
            timestamp={pendingUserTimestampRef.current}
            role="user"
          />
        ) : null}
        {showResearchClawLoadingState ? (
          <ResearchClawStateCard>
            <ResearchClawStateBar />
          </ResearchClawStateCard>
        ) : null}
        {showResearchClawEmptyGuide ? (
          <ResearchClawEmptyGuide>
            <ResearchClawGuideTitle>{t('openclaw.messages.empty_guide_title')}</ResearchClawGuideTitle>
            <ResearchClawGuideText>{emptyGuideText || t('openclaw.messages.empty_guide_text')}</ResearchClawGuideText>
          </ResearchClawEmptyGuide>
        ) : null}
        {hasEarlierMessages && (
          <LoadEarlierButton type="button" onClick={revealEarlierMessages}>
            {t('openclaw.messages.load_earlier', {
              count: activeResearchClawMessages.length - visibleMessageCount
            })}
          </LoadEarlierButton>
        )}
        {renderedMessageItems}
        {showResearchClawAssistantPlaceholder ? (
          <OpenCodeTimelineMessageItem
            kind="parts"
            body={
              <ResearchClawAssistantPlaceholder>
                {RESEARCH_CLAW_ASSISTANT_PENDING_TEXT}
              </ResearchClawAssistantPlaceholder>
            }
            maxWidth="100%"
            researchClaw
            showTimestamp={false}
            timestamp={pendingAssistantTimestampRef.current}
            role="assistant"
          />
        ) : null}
      </Container>
      {bottomStatus ? <BottomStatusSlot>{bottomStatus}</BottomStatusSlot> : null}
      {isResearchClaw && (
        <ScrollToBottomButton
          label={t('openclaw.messages.scroll_to_bottom')}
          visible={showScrollToBottom}
          onClick={() => scrollToBottom('smooth')}
        />
      )}
    </MessagesViewport>
  )
}

const MessagesViewport = styled.div`
  position: relative; display: flex; align-self: stretch; flex: 1 1 auto; width: 100%; min-width: 0;
  min-height: 0;
`

const BottomStatusSlot = styled.div`
  position: absolute; left: 50%; bottom: 60px; z-index: 4; width: min(620px, calc(100% - 28px));
  pointer-events: none; transform: translateX(-50%);

  > * { pointer-events: auto; }
`

const Container = styled(Scrollbar)<ContainerProps>`
  display: flex;
  flex-direction: ${({ $route }) => ($route === 'researchclaw' ? 'column' : 'column-reverse')};
  align-items: ${({ $route }) => ($route === 'researchclaw' ? 'stretch' : 'center')};
  align-self: stretch;
  justify-content: ${({ $route }) => ($route === 'researchclaw' ? 'flex-start' : 'flex-end')};
  flex: 1 1 auto; width: 100%; min-height: 0;
  padding-top: ${({ $route }) => ($route === 'researchclaw' ? '2px' : '0')};
  padding-bottom: 20px; overflow-x: hidden; min-width: 0; box-sizing: border-box;
  background-color: transparent !important;

  > * { width: 100%; min-width: 0; max-width: 100%; }
`

const LoadEarlierButton = styled.button`
  align-self: center; margin: 4px 0 6px; padding: 8px 14px;
  border: 1px solid var(--researchclaw-bubble-assistant-border); border-radius: 999px;
  background: var(--researchclaw-bubble-assistant-bg); color: var(--researchclaw-bubble-assistant-text);
  font-size: 12px; line-height: 1; cursor: pointer;

  &:hover { opacity: 0.92; }
`

const ResearchClawMessageActions = styled.div`
  display: inline-flex; align-items: center; justify-content: flex-end; gap: 6px; max-width: 100%;
`

const ResearchClawMessageActionButton = styled.button`
  display: inline-flex; align-items: center; justify-content: center; gap: 5px; height: 25px; flex: 0 0 auto;
  min-width: 0; padding: 0 9px; border: 1px solid var(--researchclaw-bubble-user-border); border-radius: 8px;
  background: color-mix(in srgb, var(--researchclaw-bubble-user-bg) 88%, var(--researchclaw-bubble-user-marker) 12%);
  color: var(--researchclaw-bubble-user-meta); cursor: pointer; font-size: 12px; font-weight: 600;
  line-height: 23px; letter-spacing: 0;
  transition: background 0.16s ease, border-color 0.16s ease, color 0.16s ease, opacity 0.16s ease;

  &:hover:not(:disabled) {
    border-color: color-mix(in srgb, var(--researchclaw-bubble-user-marker) 48%, var(--researchclaw-bubble-user-border));
    background: color-mix(in srgb, var(--researchclaw-bubble-user-bg) 72%, var(--researchclaw-bubble-user-marker) 28%);
    color: var(--researchclaw-bubble-user-text);
  }

  svg { flex: 0 0 auto; }

  span { min-width: 0; white-space: nowrap; }

  &:disabled { cursor: default; opacity: 0.62; }
`

const ResearchClawInlineEditorRow = styled.div`
  display: flex; width: 100%; min-width: 0; justify-content: flex-end;
`

const ResearchClawStateCard = styled.div`
  width: 100%; min-width: 0; padding: 18px 16px; border-radius: 18px;
  border: 1px solid var(--researchclaw-bubble-assistant-border);
  background: var(--researchclaw-bubble-assistant-bg);
`

const ResearchClawStateBar = styled.div`
  width: 100%; height: 56px; border-radius: 999px;
  background: linear-gradient(90deg, rgba(52, 201, 123, 0.18) 0%, rgba(52, 201, 123, 0.26) 48%, rgba(52, 201, 123, 0.18) 100%);
`

const ResearchClawEmptyGuide = styled.div`
  width: 100%; min-width: 0; padding: 18px 18px 6px; border-radius: 18px;
  border: 1px dashed var(--researchclaw-bubble-assistant-border);
  background: color-mix(in srgb, var(--researchclaw-bubble-assistant-bg) 88%, white 12%);
  color: var(--researchclaw-bubble-assistant-text);
`

const ResearchClawGuideTitle = styled.div`
  font-size: 15px; font-weight: 700; margin-bottom: 8px;
`

const ResearchClawGuideText = styled.div`
  font-size: 13px; line-height: 1.7; color: var(--researchclaw-bubble-assistant-meta); white-space: pre-wrap;
`

export default Messages
