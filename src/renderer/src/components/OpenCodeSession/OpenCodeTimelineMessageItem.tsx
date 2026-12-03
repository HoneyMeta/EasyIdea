import OpenCodeSessionMessageShell from '@renderer/components/OpenCodeSession/OpenCodeSessionMessageShell'
import { useSettings } from '@renderer/hooks/useSettings'
import i18n from '@renderer/i18n'
import OpenCodeAwareMessageBody from '@renderer/pages/home/Messages/OpenCodeAwareMessageBody'
import type { OpenCodeMessagePart } from '@renderer/pages/project/plan-mode/openCodeMessageParts'
import OpenCodeMessageParts from '@renderer/pages/project/shared/OpenCodeMessageParts'
import type { ThinkingMessageBlock } from '@renderer/types/newMessage'
import type { Message } from '@renderer/types/newMessage'
import type { HTMLAttributes, ReactNode, Ref } from 'react'
import styled from 'styled-components'

type TimelineRole = 'assistant' | 'user'
type TimelineTimestamp = Date | number | string | null | undefined

/**
 * What a wrapping antd Dropdown or Tooltip hands its child (the module chat's right-click menu): a ref
 * and event handlers, which go on the item's root element.
 */
const ROOT_PROP_NAMES = [
  'ref',
  'className',
  'onClick',
  'onContextMenu',
  'onMouseDown',
  'onMouseEnter',
  'onMouseLeave',
  'onPointerDown',
  'onTouchStart',
  'onFocus',
  'onBlur'
] as const

type RootProps = Pick<HTMLAttributes<HTMLDivElement>, Exclude<(typeof ROOT_PROP_NAMES)[number], 'ref'>> & {
  ref?: Ref<HTMLDivElement>
}

type BaseProps = RootProps & {
  actionSlot?: ReactNode
  body?: ReactNode
  children?: ReactNode
  fontSize?: number
  maxWidth?: string
  metaLabel?: string
  researchClaw?: boolean
  role: TimelineRole
  showTimestamp?: boolean
  timestamp?: TimelineTimestamp
}

type FromMessageProps = BaseProps & {
  kind: 'message'
  message: Message
  syntheticThinkingBlock?: ThinkingMessageBlock | null
}

type FromPartsProps = BaseProps & {
  kind: 'parts'
  content?: string
  parts?: OpenCodeMessagePart[]
}

type Props = FromMessageProps | FromPartsProps

function toTimelineDate(value: TimelineTimestamp) {
  if (!value) {
    return null
  }

  const date = value instanceof Date ? value : new Date(value)
  return Number.isFinite(date.getTime()) ? date : null
}

/** The message time in the UI language: "2026年11月29日 17:30" in Chinese, "Nov 29, 2026, 17:30" in English. */
export function formatOpenCodeTimelineTimestamp(value: TimelineTimestamp, language: string = i18n.language) {
  const date = toTimelineDate(value)
  if (!date) {
    return ''
  }

  if (!language || language.toLowerCase().startsWith('zh')) {
    const pad = (numberValue: number) => String(numberValue).padStart(2, '0')
    return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(
      date.getMinutes()
    )}`
  }
  return new Intl.DateTimeFormat(language, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).format(date)
}

export function shouldShowOpenCodeTimelineTimestampForRoleSequence(messages: Array<{ role?: string }>, index: number) {
  const message = messages[index]
  if (!message || message.role !== 'assistant') {
    return true
  }

  return messages[index + 1]?.role !== 'assistant'
}

export default function OpenCodeTimelineMessageItem(props: Props) {
  const { messageFont, fontSize: settingsFontSize } = useSettings()
  const fontSize = props.fontSize ?? settingsFontSize
  const maxWidth = props.maxWidth ?? '800px'
  const fallbackTimestamp =
    props.kind === 'message'
      ? props.role === 'user'
        ? props.message.createdAt
        : props.message.updatedAt || props.message.createdAt
      : undefined
  const timestampLabel =
    props.showTimestamp === false ? '' : formatOpenCodeTimelineTimestamp(props.timestamp ?? fallbackTimestamp)
  const metaLabel = props.metaLabel ?? (timestampLabel || undefined)
  const rootProps = Object.fromEntries(ROOT_PROP_NAMES.map((name) => [name, props[name]])) as RootProps

  const body =
    props.body ??
    (props.kind === 'message' ? (
      <OpenCodeAwareMessageBody
        message={props.message}
        syntheticThinkingBlock={props.syntheticThinkingBlock}
        forceAutoCollapseThinking={!!props.researchClaw}
      />
    ) : props.role === 'assistant' ? (
      <OpenCodeMessageParts content={props.content} parts={props.parts} />
    ) : (
      <UserText>{props.content || ''}</UserText>
    ))

  return (
    <ItemContainer {...rootProps}>
      <OpenCodeSessionMessageShell
        actionSlot={props.actionSlot}
        body={body}
        fontFamily={messageFont === 'serif' ? 'var(--font-family-serif)' : 'var(--font-family)'}
        fontSize={fontSize}
        maxWidth={maxWidth}
        metaLabel={metaLabel}
        researchClaw={!!props.researchClaw}
        role={props.role}
      />
      {props.children}
    </ItemContainer>
  )
}

const ItemContainer = styled.div`
  display: flex; width: 100%; min-width: 0; flex-direction: column; position: relative;
`

const UserText = styled.div`
  white-space: pre-wrap; word-break: break-word;
`
