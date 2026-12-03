import type { ReactNode } from 'react'
import styled from 'styled-components'

import MessageSelectionAssistant from './MessageSelectionAssistant'

type Props = {
  actionSlot?: ReactNode
  body: ReactNode
  fontFamily?: string
  fontSize?: number | string
  maxWidth?: string
  metaLabel?: string
  researchClaw?: boolean
  role: 'user' | 'assistant'
}

const getResearchClawBubbleBorder = (isAssistantMessage: boolean) =>
  isAssistantMessage ? 'var(--researchclaw-bubble-assistant-border)' : 'var(--researchclaw-bubble-user-border)'

const getResearchClawBubbleBackground = (isAssistantMessage: boolean) =>
  isAssistantMessage ? 'var(--researchclaw-bubble-assistant-bg)' : 'var(--researchclaw-bubble-user-bg)'

const getResearchClawBubbleTextColor = (isAssistantMessage: boolean) =>
  isAssistantMessage ? 'var(--researchclaw-bubble-assistant-text)' : 'var(--researchclaw-bubble-user-text)'

const getResearchClawBubbleMarkerColor = (isAssistantMessage: boolean) =>
  isAssistantMessage ? 'var(--researchclaw-bubble-assistant-marker)' : 'var(--researchclaw-bubble-user-marker)'

const getResearchClawBubbleMetaColor = (isAssistantMessage: boolean) =>
  isAssistantMessage ? 'var(--researchclaw-bubble-assistant-meta)' : 'var(--researchclaw-bubble-user-meta)'

export default function OpenCodeSessionMessageShell({
  actionSlot,
  body,
  fontFamily,
  fontSize,
  maxWidth = '100%',
  metaLabel,
  researchClaw = false,
  role
}: Props) {
  const isAssistantMessage = role === 'assistant'

  return (
    <MessageContainer $assistant={isAssistantMessage} style={{ maxWidth }}>
      <MessageContentContainer
        $assistant={isAssistantMessage}
        $researchclaw={researchClaw}
        style={{
          fontFamily,
          fontSize
        }}>
        <MessageSelectionAssistant>{body}</MessageSelectionAssistant>
        {metaLabel ? (
          <MessageMetaRow $assistant={isAssistantMessage} $researchclaw={researchClaw}>
            {metaLabel}
          </MessageMetaRow>
        ) : null}
      </MessageContentContainer>
      {actionSlot ? (
        <MessageActionRow className="opencode-message-action-row" $assistant={isAssistantMessage}>
          {actionSlot}
        </MessageActionRow>
      ) : null}
    </MessageContainer>
  )
}

const MessageContainer = styled.div<{ $assistant: boolean }>`
  display: flex; width: 100%; max-width: 100%; min-width: 0; flex-direction: column;
  align-self: ${({ $assistant }) => ($assistant ? 'stretch' : 'flex-end')};
  align-items: ${({ $assistant }) => ($assistant ? 'stretch' : 'flex-end')}; position: relative;

  &:hover .opencode-message-action-row,
  &:focus-within .opencode-message-action-row {
    opacity: 1; pointer-events: auto; transform: translateY(0);
  }
`

const MessageContentContainer = styled.div<{ $researchclaw: boolean; $assistant: boolean }>`
  box-sizing: border-box; width: ${({ $assistant }) => ($assistant ? '100%' : 'fit-content')};
  max-width: ${({ $assistant, $researchclaw }) =>
    $assistant ? '100%' : $researchclaw ? 'min(86%, 680px)' : 'min(100%, 760px)'};
  min-width: 0; position: relative; z-index: 0; display: flex; flex: 0 0 auto;
  flex-direction: column; overflow: hidden; overflow-wrap: break-word; word-break: break-word;
  isolation: isolate; user-select: text; -webkit-user-select: text; -webkit-app-region: no-drag;
  margin-top: ${({ $researchclaw, $assistant }) => ($assistant ? '8px' : $researchclaw ? '12px' : '14px')};
  padding: ${({ $researchclaw, $assistant }) => ($assistant ? '0' : $researchclaw ? '11px 15px' : '11px 15px')};
  border-radius: ${({ $assistant, $researchclaw }) => ($assistant ? '0' : $researchclaw ? '15px 15px 6px 15px' : '10px')};
  border: ${({ $researchclaw, $assistant }) =>
    $assistant
      ? 'none'
      : $researchclaw
        ? `1px solid ${getResearchClawBubbleBorder(false)}`
        : '1px solid color-mix(in srgb, var(--color-primary) 28%, var(--color-border))'};
  background: ${({ $researchclaw, $assistant }) =>
    $assistant
      ? 'transparent'
      : $researchclaw
        ? getResearchClawBubbleBackground(false)
        : 'color-mix(in srgb, var(--color-primary) 10%, var(--chat-background-user))'};
  color: ${({ $researchclaw, $assistant }) => ($assistant ? 'inherit' : $researchclaw ? getResearchClawBubbleTextColor(false) : 'inherit')};
  box-shadow: ${({ $researchclaw, $assistant }) =>
    $assistant
      ? 'none'
      : $researchclaw
        ? 'var(--researchclaw-bubble-user-shadow)'
        : '0 8px 22px rgba(15, 23, 42, 0.08)'};

  &::before {
    content: ${({ $assistant, $researchclaw }) => ($assistant || $researchclaw ? 'none' : "''")};
    position: absolute; inset: 10px auto 10px 0; width: 3px; border-radius: 999px;
    background: ${({ $researchclaw, $assistant }) =>
      $assistant ? 'transparent' : $researchclaw ? getResearchClawBubbleMarkerColor(false) : 'var(--color-primary)'};
    opacity: 0.82;
  }

  body[theme-mode='dark'] & {
    ${({ $researchclaw, $assistant }) =>
      !$assistant && !$researchclaw
        ? `
      background: color-mix(in srgb, var(--color-primary) 18%, var(--chat-background-user));
      border-color: color-mix(in srgb, var(--color-primary) 38%, var(--color-border));
      box-shadow: 0 10px 24px rgba(0, 0, 0, 0.2);
    `
        : ''}
  }

  ${({ $researchclaw, $assistant }) =>
    $researchclaw
      ? `
    --researchclaw-thinking-card-bg: rgba(245, 251, 247, 0.92);
    --researchclaw-thinking-card-border: rgba(130, 188, 151, 0.28);
    --researchclaw-thinking-body-bg: rgba(250, 253, 251, 0.96);
    --researchclaw-thinking-text-color: ${getResearchClawBubbleTextColor($assistant)};
    --researchclaw-thinking-muted-text-color: ${getResearchClawBubbleMetaColor($assistant)};
    --researchclaw-thinking-spacing: 10px;
    --researchclaw-tool-card-bg: rgba(244, 250, 246, 0.94);
    --researchclaw-tool-card-border: rgba(130, 188, 151, 0.28);
    --researchclaw-tool-card-body-bg: rgba(251, 253, 252, 0.97);
  `
      : $assistant
        ? `
    --researchclaw-thinking-card-bg: rgba(247, 249, 252, 0.96);
    --researchclaw-thinking-card-border: rgba(148, 163, 184, 0.24);
    --researchclaw-thinking-body-bg: rgba(252, 253, 255, 0.98);
    --researchclaw-thinking-text-color: var(--color-text);
    --researchclaw-thinking-muted-text-color: var(--color-text-2);
    --researchclaw-thinking-spacing: 12px;
    --researchclaw-tool-card-bg: rgba(247, 249, 252, 0.96);
    --researchclaw-tool-card-border: rgba(148, 163, 184, 0.24);
    --researchclaw-tool-card-body-bg: rgba(252, 253, 255, 0.98);
  `
        : ''}

  body[theme-mode='dark'] & {
    ${({ $researchclaw, $assistant }) =>
      $researchclaw
        ? `
      --researchclaw-thinking-card-bg: rgba(18, 55, 40, 0.72);
      --researchclaw-thinking-card-border: rgba(52, 201, 123, 0.28);
      --researchclaw-thinking-body-bg: rgba(10, 28, 21, 0.82);
      --researchclaw-thinking-text-color: ${getResearchClawBubbleTextColor($assistant)};
      --researchclaw-thinking-muted-text-color: ${getResearchClawBubbleMetaColor($assistant)};
      --researchclaw-tool-card-bg: rgba(18, 55, 40, 0.72);
      --researchclaw-tool-card-border: rgba(52, 201, 123, 0.28);
      --researchclaw-tool-card-body-bg: rgba(10, 28, 21, 0.82);
    `
        : $assistant
          ? `
      --researchclaw-thinking-card-bg: rgba(30, 41, 59, 0.88);
      --researchclaw-thinking-card-border: rgba(100, 116, 139, 0.42);
      --researchclaw-thinking-body-bg: rgba(15, 23, 42, 0.92);
      --researchclaw-thinking-text-color: var(--color-text);
      --researchclaw-thinking-muted-text-color: var(--color-text-2);
      --researchclaw-tool-card-bg: rgba(30, 41, 59, 0.9);
      --researchclaw-tool-card-border: rgba(100, 116, 139, 0.42);
      --researchclaw-tool-card-body-bg: rgba(15, 23, 42, 0.92);
    `
          : ''}
  }

  .markdown,
  .markdown > *:first-child {
    margin-top: 0;
  }

  .markdown,
  .markdown > *:last-child {
    margin-bottom: 0;
  }

  .markdown {
    padding-left: 0;
    color: inherit;
    line-height: ${({ $researchclaw }) => ($researchclaw ? '1.55' : '1.6')};
  }

  .markdown h1,
  .markdown h2,
  .markdown h3,
  .markdown h4,
  .markdown h5,
  .markdown h6 {
    margin: ${({ $researchclaw }) => ($researchclaw ? '1em 0 0.65em' : '1.5em 0 1em')};
    line-height: ${({ $researchclaw }) => ($researchclaw ? '1.25' : '1.3')};
  }

  .markdown p {
    margin: ${({ $researchclaw }) => ($researchclaw ? '0.78em 0' : '1.3em 0')};
    line-height: ${({ $researchclaw }) => ($researchclaw ? '1.55' : '1.6')};
  }

  .markdown ul,
  .markdown ol {
    margin: ${({ $researchclaw }) => ($researchclaw ? '0.75em 0' : '1em 0')};
    padding-left: ${({ $researchclaw }) => ($researchclaw ? '1.35em' : '1.5em')};
  }

  .markdown li {
    margin-bottom: ${({ $researchclaw }) => ($researchclaw ? '0.35em' : '0.5em')};
  }

  .markdown pre,
  .markdown table,
  .markdown blockquote,
  .markdown .markdown-alert {
    margin: ${({ $researchclaw }) => ($researchclaw ? '1em 0' : '1.5em 0')};
  }

  .markdown li::marker {
    color: ${({ $researchclaw, $assistant }) =>
      $researchclaw ? getResearchClawBubbleMarkerColor($assistant) : 'var(--color-text-3)'};
  }
`

const MessageMetaRow = styled.div<{ $assistant: boolean; $researchclaw: boolean }>`
  display: inline-flex; align-items: center; width: fit-content; max-width: 100%; margin-top: 9px;
  padding: 3px 7px; align-self: ${({ $assistant }) => ($assistant ? 'flex-start' : 'flex-end')};
  border: 1px solid
    ${({ $assistant, $researchclaw }) =>
      $researchclaw
        ? getResearchClawBubbleBorder($assistant)
        : $assistant
          ? 'color-mix(in srgb, var(--color-border) 72%, var(--color-primary) 28%)'
          : 'color-mix(in srgb, var(--color-primary) 28%, var(--color-border) 72%)'};
  border-radius: 999px;
  background: ${({ $assistant, $researchclaw }) =>
    $researchclaw
      ? $assistant
        ? 'color-mix(in srgb, var(--researchclaw-bubble-assistant-bg) 86%, var(--researchclaw-bubble-assistant-marker) 14%)'
        : 'color-mix(in srgb, var(--researchclaw-bubble-user-bg) 84%, var(--researchclaw-bubble-user-marker) 16%)'
      : $assistant
        ? 'color-mix(in srgb, var(--color-background-soft) 88%, var(--color-primary) 12%)'
        : 'color-mix(in srgb, var(--chat-background-user) 86%, var(--color-primary) 14%)'};
  font-size: 11px; font-weight: 500;
  color: ${({ $assistant, $researchclaw }) =>
    $researchclaw
      ? getResearchClawBubbleMetaColor($assistant)
      : $assistant
        ? 'color-mix(in srgb, var(--color-text-2) 78%, var(--color-primary) 22%)'
        : 'color-mix(in srgb, var(--color-text-2) 70%, var(--color-primary) 30%)'};
  line-height: 1.25; letter-spacing: 0; white-space: nowrap; user-select: text;

  body[theme-mode='dark'] & {
    border-color: ${({ $assistant, $researchclaw }) =>
      $researchclaw
        ? getResearchClawBubbleBorder($assistant)
        : $assistant
          ? 'color-mix(in srgb, var(--color-border) 64%, var(--color-primary) 36%)'
          : 'color-mix(in srgb, var(--color-primary) 34%, var(--color-border) 66%)'};
    background: ${({ $assistant, $researchclaw }) =>
      $researchclaw
        ? $assistant
          ? 'color-mix(in srgb, var(--researchclaw-bubble-assistant-bg) 78%, var(--researchclaw-bubble-assistant-marker) 22%)'
          : 'color-mix(in srgb, var(--researchclaw-bubble-user-bg) 76%, var(--researchclaw-bubble-user-marker) 24%)'
        : $assistant
          ? 'color-mix(in srgb, var(--color-background-soft) 78%, var(--color-primary) 22%)'
          : 'color-mix(in srgb, var(--chat-background-user) 76%, var(--color-primary) 24%)'};
  }
`

const MessageActionRow = styled.div<{ $assistant: boolean }>`
  display: flex; align-items: center;
  justify-content: ${({ $assistant }) => ($assistant ? 'flex-start' : 'flex-end')};
  gap: 7px; width: fit-content; max-width: 100%;
  align-self: ${({ $assistant }) => ($assistant ? 'flex-start' : 'flex-end')};
  margin-top: 6px; opacity: 0; pointer-events: none; transform: translateY(-2px);
  transition: opacity 0.16s ease, transform 0.16s ease; -webkit-app-region: no-drag;
`
