import { TreeStructure } from '@phosphor-icons/react'
import { Tooltip } from 'antd'
import { type ElementType, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled, { css, keyframes } from 'styled-components'

import AgentMapDrawer from './AgentMapDrawer'
import { useAgentMapTree } from './useAgentMapTree'
import { describeSubagentActivity, formatBadgeCount, useSubagentLimit } from './useSubagentLimit'

type Props = {
  /** Poll while true (e.g. while the parent turn is busy); polling also runs while any sub-agent is running. */
  active?: boolean
  /** The surface's own toolbar button component, so the button matches its neighbours. */
  button: ElementType
  iconSize?: number
  /** Changing it reloads the tree (e.g. the message count). */
  refreshKey?: unknown
  sessionId?: string
  workingDirectory?: string
}

/**
 * Toolbar button for the agent map. While sub-agents run, a light orbits the icon and the badge shows how
 * many are running; otherwise the badge quietly shows the total.
 */
export default function AgentMapButton({
  active = false,
  button: ButtonComponent,
  iconSize = 15,
  refreshKey,
  sessionId,
  workingDirectory
}: Props) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const { limit } = useSubagentLimit()
  const { refresh, tree } = useAgentMapTree(sessionId, {
    live: active || open,
    withRootDetails: open,
    workingDirectory
  })
  const activity = describeSubagentActivity(tree, limit)
  const running = activity.state === 'running'

  useEffect(() => {
    if (refreshKey !== undefined) void refresh()
  }, [refreshKey, refresh])

  const label = t('subagents.map.title')
  const tooltip = running
    ? t('subagents.map.tooltipRunning', { running: activity.running, count: activity.total })
    : activity.total > 0
      ? t('subagents.map.tooltipIdle', { count: activity.total })
      : label

  return (
    <>
      <Tooltip title={tooltip} mouseLeaveDelay={0}>
        <BadgeAnchor
          $running={running}
          data-no-window-drag="true"
          data-running={running ? 'true' : 'false'}
          data-testid="agent-map-button-anchor">
          {running ? <RunningRing aria-hidden="true" data-testid="agent-map-running-ring" /> : null}
          <ButtonComponent
            aria-label={running ? tooltip : label}
            aria-busy={running || undefined}
            disabled={!sessionId}
            data-testid="agent-map-button"
            onClick={() => setOpen(true)}>
            <TreeStructure size={iconSize} weight="bold" />
          </ButtonComponent>
          {activity.badge > 0 ? (
            <CountBadge $running={running} data-testid="agent-map-badge" aria-hidden="true">
              {formatBadgeCount(activity.badge)}
            </CountBadge>
          ) : null}
        </BadgeAnchor>
      </Tooltip>
      {open ? (
        <AgentMapDrawer
          open
          onClose={() => setOpen(false)}
          onRefresh={() => void refresh()}
          tree={tree}
          workingDirectory={workingDirectory}
        />
      ) : null}
    </>
  )
}

const orbit = keyframes`
  from { transform: translate(-50%, -50%) rotate(0deg); }
  to { transform: translate(-50%, -50%) rotate(360deg); }
`

const BadgeAnchor = styled.span<{ $running: boolean }>`
  position: relative; display: inline-flex; isolation: isolate;

  > button { position: relative; z-index: 1; }

  ${({ $running }) =>
    $running
      ? css`
          > button,
          > button svg {
            color: var(--color-primary);
          }
        `
      : ''}
`

/**
 * A 2 px band just outside the button (the mask keeps only the padding box). Inside it a conic "comet" -
 * bright head, fading tail, the rest clear - turns once every 1.4 s over a faint static tint. Only
 * `transform` animates, so it runs on the compositor and never touches layout.
 */
const RunningRing = styled.span`
  position: absolute; inset: -3px; z-index: 0; overflow: hidden; padding: 2px; border-radius: 11px;
  pointer-events: none; -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor; mask-composite: exclude;

  &::before,
  &::after { content: ''; position: absolute; }

  &::after { z-index: 0; inset: 0; background: color-mix(in srgb, var(--color-primary) 18%, transparent); }

  &::before {
    z-index: 1; top: 50%; left: 50%; width: 200%; aspect-ratio: 1;
    background: conic-gradient(
      from 0deg,
      transparent 0deg 150deg,
      color-mix(in srgb, var(--color-primary) 25%, transparent) 220deg,
      var(--color-primary) 320deg,
      color-mix(in srgb, var(--color-primary) 45%, #fff) 360deg
    );
    transform: translate(-50%, -50%);
    animation: ${orbit} 1.4s linear infinite;
    will-change: transform;
  }

  @media (prefers-reduced-motion: reduce) {
    &::before { animation: none; background: color-mix(in srgb, var(--color-primary) 70%, transparent); }
  }
`

const CountBadge = styled.span<{ $running: boolean }>`
  position: absolute; top: -6px; right: -6px; z-index: 2; min-width: 15px; height: 15px; padding: 0 4px;
  border-radius: 999px;
  background: ${({ $running }) =>
    $running ? 'var(--color-primary)' : 'color-mix(in srgb, var(--color-text-3) 70%, transparent)'};
  color: #fff; font-size: 10px; font-weight: 700; line-height: 15px; text-align: center; pointer-events: none;
  box-shadow: 0 0 0 1.5px var(--color-background);
`
