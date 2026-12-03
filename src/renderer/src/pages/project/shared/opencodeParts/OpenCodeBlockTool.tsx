import type { ReactNode } from 'react'
import styled from 'styled-components'

import type { OpenCodeToolMessagePart } from '../../plan-mode/openCodeMessageParts'

export type OpenCodeCardState =
  | OpenCodeToolMessagePart['status']
  | 'waiting'
  | 'streaming'
  | 'invoking'
  | 'pending'
  | 'cancelled'

export function getOpenCodeCardAccentColor(state: OpenCodeCardState) {
  if (state === 'error' || state === 'cancelled') {
    return 'var(--color-status-error, var(--color-error))'
  }

  if (state === 'waiting') {
    return 'var(--color-status-warning, #faad14)'
  }

  if (state === 'running' || state === 'streaming' || state === 'invoking' || state === 'pending') {
    return 'var(--color-primary)'
  }

  return 'var(--color-border)'
}

export function OpenCodeCardShell({
  actions,
  cardTestId,
  children,
  state,
  title,
  titleTestId
}: {
  actions?: ReactNode
  cardTestId?: string
  children: ReactNode
  state: OpenCodeCardState
  title: ReactNode
  titleTestId?: string
}) {
  return (
    <BlockToolCardContainer $state={state} data-testid={cardTestId}>
      <BlockToolHeader>
        <BlockToolTitle data-testid={titleTestId}>{title}</BlockToolTitle>
        {actions ? <BlockToolActions>{actions}</BlockToolActions> : null}
      </BlockToolHeader>
      <BlockToolBody>{children}</BlockToolBody>
    </BlockToolCardContainer>
  )
}

export const LoadedList = styled.div`
  display: flex; flex-direction: column; gap: 4px; padding-left: 36px;
`

export const LoadedPath = styled.div`
  color: var(--color-text-3); font-size: 12px;
`

export const BlockToolCardContainer = styled.div<{ $state: OpenCodeCardState }>`
  display: flex; flex-direction: column; gap: 10px; padding: 12px 14px; margin-top: 4px;
  border-left: 3px solid ${({ $state }) => getOpenCodeCardAccentColor($state)};
  background: var(--color-bg-2); border-radius: 8px;
`

export const BlockToolHeader = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
`

export const BlockToolTitle = styled.div`
  min-width: 0; color: var(--color-text-2); font-size: 12px; line-height: 1.4; font-weight: 500;
`

export const BlockToolActions = styled.div`
  display: inline-flex; align-items: center; gap: 8px; flex-shrink: 0;
`

export const BlockToolBody = styled.div`
  display: flex; flex-direction: column; gap: 10px;
`

export const DiffSection = styled.div`
  display: flex; flex-direction: column; gap: 6px;
`

export const DiffTitle = styled.div`
  color: var(--color-text-1); font-size: 12px; font-weight: 500;
`

export const DiffPre = styled.pre`
  margin: 0; padding: 10px; max-height: 320px; overflow: auto; white-space: pre-wrap; word-break: break-word;
  border-radius: 6px; background: var(--color-bg-3); color: var(--color-text-1); font-size: 11px;
  line-height: 1.45;
`

export const CodePreview = styled.pre`
  margin: 0; padding: 10px; max-height: 260px; overflow: auto; white-space: pre-wrap; word-break: break-word;
  border-radius: 6px; background: var(--color-bg-3); color: var(--color-text-1); font-size: 11px;
  line-height: 1.45;
`

export const DiagnosticList = styled.div`
  display: flex; flex-direction: column; gap: 4px;
`

export const DiagnosticRow = styled.div`
  color: var(--color-warning); font-size: 12px; line-height: 1.45;
`

export const TodoList = styled.div`
  display: flex; flex-direction: column; gap: 6px;
`

export const TodoItemRow = styled.div`
  display: flex; align-items: flex-start; gap: 8px;
`

export const TodoStatus = styled.span`
  min-width: 80px; color: var(--color-text-3); font-size: 11px; text-transform: uppercase;
`

export const TodoContent = styled.span`
  color: var(--color-text-1); font-size: 12px; line-height: 1.45;
`

export const ErrorText = styled.pre`
  margin: 0; white-space: pre-wrap; word-break: break-word; color: var(--color-error); font-size: 12px;
  line-height: 1.45;
`

export const Section = styled.div`
  display: flex; flex-direction: column; gap: 6px;
`

export const SectionTitle = styled.div`
  color: var(--color-text-2); font-size: 11px; font-weight: 600; letter-spacing: 0.02em;
  text-transform: uppercase;
`

export const RichText = styled.div`
  color: var(--color-text-1); font-size: 12px; line-height: 1.55;

  > :first-child { margin-top: 0; }

  > :last-child { margin-bottom: 0; }

  p, ul, ol, pre, blockquote { margin: 0 0 8px; }

  code { font-family: var(--font-family-mono, monospace); }

  pre {
    padding: 10px; border-radius: 6px; background: var(--color-bg-3); overflow: auto; white-space: pre-wrap;
    word-break: break-word;
  }
`

export const MetaList = styled.div`
  display: flex; flex-wrap: wrap; gap: 8px;
`

export const MetaItem = styled.div`
  padding: 4px 8px; border-radius: 999px; background: var(--color-bg-3); color: var(--color-text-2);
  font-size: 11px; line-height: 1.4;
`

export const TruncateNote = styled.div`
  color: var(--color-text-3); font-size: 11px; line-height: 1.4;
`
