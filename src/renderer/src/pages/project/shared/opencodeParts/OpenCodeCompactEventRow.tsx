import { CaretDown, CheckCircle, Circle, SpinnerGap, WarningCircle } from '@phosphor-icons/react'
import type { ReactNode } from 'react'
import { useState } from 'react'
import styled, { css, keyframes } from 'styled-components'

type RowStatus = 'done' | 'error' | 'info' | 'running' | 'waiting'
type RowTone = 'default' | 'reasoning'

type Props = {
  defaultCollapsed?: boolean
  details?: ReactNode
  showRunningHint?: boolean
  status: RowStatus
  subtitle?: string
  titleBadge?: ReactNode
  tone?: RowTone
  title: string
}

export default function OpenCodeCompactEventRow({
  defaultCollapsed = true,
  details,
  showRunningHint = false,
  status,
  subtitle,
  titleBadge,
  tone = 'default',
  title
}: Props) {
  const [expanded, setExpanded] = useState(!defaultCollapsed)
  const collapsible = Boolean(details)
  const effectiveSubtitle = subtitle || ''

  return (
    <RowContainer data-tone={tone}>
      <Rail>
        <Dot $status={status} $tone={tone}>
          {status === 'running' && showRunningHint ? (
            <SpinnerGap size={12} weight="bold" />
          ) : status === 'running' ? (
            <Circle size={12} weight="fill" />
          ) : status === 'done' ? (
            <CheckCircle size={12} weight="fill" />
          ) : status === 'error' ? (
            <WarningCircle size={12} weight="fill" />
          ) : (
            <Circle size={12} weight="fill" />
          )}
        </Dot>
        <RailLine />
      </Rail>
      <Main>
        <Header $clickable={collapsible} onClick={collapsible ? () => setExpanded((current) => !current) : undefined}>
          <Title $tone={tone}>{title}</Title>
          <HeaderTrailing>
            {titleBadge}
            {collapsible ? (
              <Chevron $expanded={expanded} aria-hidden="true">
                <CaretDown size={14} weight="bold" />
              </Chevron>
            ) : null}
          </HeaderTrailing>
        </Header>
        {effectiveSubtitle ? <Subtitle>{effectiveSubtitle}</Subtitle> : null}
        {collapsible && expanded ? <Details>{details}</Details> : null}
      </Main>
    </RowContainer>
  )
}

const spin = keyframes`
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
`

const RowContainer = styled.div`
  display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 10px; width: 100%; min-width: 0;
`

const Rail = styled.div`
  position: relative; display: flex; flex-direction: column; align-items: center; width: 18px;
`

const Dot = styled.div<{ $status: RowStatus; $tone: RowTone }>`
  position: relative; z-index: 1; display: inline-flex; align-items: center; justify-content: center;
  width: 16px; height: 16px; border-radius: 999px; background: var(--color-background);
  color: ${({ $status, $tone }) => {
    if ($tone === 'reasoning') {
      return $status === 'running'
        ? 'var(--opencode-reasoning-accent-active, #8b5cf6)'
        : 'var(--opencode-reasoning-accent, #7c3aed)'
    }

    return $status === 'running'
      ? 'var(--color-primary)'
      : $status === 'done'
        ? 'var(--color-success, #22c55e)'
        : $status === 'error'
          ? 'var(--color-error)'
          : 'var(--color-text-3)'
  }};

  svg {
    ${({ $status }) =>
      $status === 'running'
        ? css`
            animation: ${spin} 1s linear infinite;
          `
        : ''}
  }
`

const RailLine = styled.div`
  width: 1px; flex: 1; min-height: 18px; margin-top: 4px;
  background: color-mix(in srgb, var(--color-border) 78%, transparent);
`

const Main = styled.div`
  display: flex; flex-direction: column; gap: 6px; min-width: 0; padding-bottom: 8px;
`

const Header = styled.button<{ $clickable: boolean }>`
  display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; min-width: 0;
  padding: 0; border: none; background: transparent;
  cursor: ${({ $clickable }) => ($clickable ? 'pointer' : 'default')};
  text-align: left;
`

const Title = styled.div<{ $tone: RowTone }>`
  min-width: 0;
  color: ${({ $tone }) =>
    $tone === 'reasoning'
      ? 'var(--opencode-reasoning-accent-text, var(--opencode-reasoning-accent, #7c3aed))'
      : 'var(--color-text-1)'};
  font-size: 13px; font-weight: 600; line-height: 1.45; word-break: break-word;
`

const Subtitle = styled.div`
  color: var(--color-text-3); font-size: 12px; line-height: 1.5;
`

const HeaderTrailing = styled.div`
  display: inline-flex; align-items: center; gap: 10px; flex-shrink: 0;
`

const Chevron = styled.span<{ $expanded: boolean }>`
  display: inline-flex; align-items: center; justify-content: center; color: var(--color-text-3);
  transform: rotate(${({ $expanded }) => ($expanded ? '180deg' : '0deg')});
  transition: transform 0.18s ease;
`

const Details = styled.div`
  min-width: 0; padding: 2px 0 0;
`
