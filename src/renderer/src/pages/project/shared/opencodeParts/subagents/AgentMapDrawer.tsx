import { ArrowClockwise } from '@phosphor-icons/react'
import { OPENCODE_SUBAGENT_LIMIT_MAX, OPENCODE_SUBAGENT_LIMIT_MIN } from '@shared/openCodeAgents'
import { Button, Drawer, InputNumber, Tooltip } from 'antd'
import { type SyntheticEvent, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled, { css, keyframes } from 'styled-components'

import type { AgentMapNode, AgentMapRoot, AgentMapStatus, AgentMapTree } from './agentMapModel'
import { resolveAgentMapModelName } from './agentMapModelName'
import {
  formatSubagentElapsed,
  formatTokenCount,
  resolveSubagentAgentName,
  resolveSubagentElapsedMs,
  shouldShowSubagentAgentTag
} from './subagentModel'
import SubagentSessionDrawer, { type SubagentSessionTarget } from './SubagentSessionDrawer'
import { SUBAGENT_STATUS_LABEL_KEYS } from './SubagentStatusTag'
import { useNow } from './useNow'
import { useOpenCodeAgentNames } from './useOpenCodeAgents'
import { describeSubagentActivity, useSubagentLimit } from './useSubagentLimit'

/** Card geometry; connectors meet the cards at their vertical middle. */
const CARD_HEIGHT = 60
const CARD_ANCHOR = CARD_HEIGHT / 2
const CARD_WIDTH = 248
const ROOT_CARD_WIDTH = 264
const CONNECTOR = 32
/** Below this canvas width the tree is drawn top-down (indented) instead of left-to-right. */
const COMPACT_BREAKPOINT = ROOT_CARD_WIDTH + CONNECTOR + CARD_WIDTH + 64

function useCompactLayout() {
  // callback ref: the canvas only exists while the drawer is open
  const [element, setElement] = useState<HTMLDivElement | null>(null)
  const [compact, setCompact] = useState(false)

  useEffect(() => {
    if (!element || typeof ResizeObserver === 'undefined') return
    const update = () => setCompact(element.clientWidth > 0 && element.clientWidth < COMPACT_BREAKPOINT)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])

  return { compact, ref: setElement }
}

type Props = {
  onClose: () => void
  onRefresh?: () => void
  open: boolean
  tree: AgentMapTree | undefined
  workingDirectory?: string
}

/** Claude Code style agent map: the main session on the left, its sub-agents (and theirs) to the right. */
export default function AgentMapDrawer({ onClose, onRefresh, open, tree, workingDirectory }: Props) {
  const { t } = useTranslation()
  const agentNames = useOpenCodeAgentNames()
  const { compact, ref } = useCompactLayout()
  const [detail, setDetail] = useState<(SubagentSessionTarget & { directory?: string }) | null>(null)
  const now = useNow(open && (tree?.running ?? 0) > 0)
  const { limit, setLimit } = useSubagentLimit()
  const activity = describeSubagentActivity(tree, limit)

  const openNode = (node: AgentMapNode) =>
    setDetail({
      agentId: node.agentId,
      description: node.title,
      directory: node.directory,
      sessionId: node.id,
      status: node.status
    })

  const renderNode = (node: AgentMapNode) => {
    const elapsed = formatSubagentElapsed(resolveSubagentElapsedMs(node.startedAt, node.finishedAt, now))
    const tokens = formatTokenCount(node.totalTokens)
    const meta = [elapsed, tokens ? t('subagents.map.tokens', { tokens }) : ''].filter(Boolean).join(' · ')
    const title = node.title || resolveSubagentAgentName(node.agentId, agentNames) || t('subagents.unknownAgent')
    const tooltip = shouldShowSubagentAgentTag(node.agentId)
      ? `${title}\n${resolveSubagentAgentName(node.agentId, agentNames)}`
      : title

    return (
      <Branch key={node.id} $compact={compact}>
        <Tooltip title={<TooltipText>{tooltip}</TooltipText>} placement="top" mouseEnterDelay={0.4}>
          <MapCard
            type="button"
            $compact={compact}
            $width={CARD_WIDTH}
            data-testid="agent-map-node"
            aria-label={title}
            onClick={() => openNode(node)}>
            <CardTitleRow>
              <StatusDot $status={node.status} aria-label={t(SUBAGENT_STATUS_LABEL_KEYS[node.status])} />
              <CardTitle>{title}</CardTitle>
            </CardTitleRow>
            <CardMeta>{node.status === 'running' && !meta ? t('subagents.status.running') : meta}</CardMeta>
          </MapCard>
        </Tooltip>
        {node.children.length > 0 ? <Children $compact={compact}>{node.children.map(renderChild)}</Children> : null}
      </Branch>
    )
  }

  const renderChild = (node: AgentMapNode) => (
    <ChildItem key={node.id} $compact={compact}>
      {renderNode(node)}
    </ChildItem>
  )

  const root: AgentMapRoot | undefined = tree?.root
  const rootTitle = root?.title || t('subagents.map.rootFallback')
  const modelName = resolveAgentMapModelName(root?.providerId, root?.modelId)
  const contextTokens = formatTokenCount(root?.contextTokens)
  const rootMeta = [modelName, contextTokens ? t('subagents.map.context', { tokens: contextTokens }) : '']
    .filter(Boolean)
    .join(' · ')

  return (
    <EventBoundary
      onClick={stopPropagation}
      onContextMenu={stopPropagation}
      onDoubleClick={stopPropagation}
      onKeyDown={stopPropagation}
      onMouseDown={stopPropagation}
      onMouseUp={stopPropagation}>
      <Drawer
        open={open}
        onClose={onClose}
        placement="right"
        width="min(1080px, 100vw)"
        destroyOnHidden
        styles={{ body: { padding: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' } }}
        title={
          <Header>
            <HeaderTitle>{t('subagents.map.title')}</HeaderTitle>
            <HeaderSubtitle>{t('subagents.map.subtitle', { count: (tree?.total ?? 0) + 1 })}</HeaderSubtitle>
          </Header>
        }
        extra={
          <HeaderExtra>
            <Tooltip title={t('subagents.limit.explain')} placement="bottomRight">
              <LimitControl data-testid="agent-map-limit" data-at-limit={activity.atLimit ? 'true' : 'false'}>
                <LimitRunning $state={activity.atLimit ? 'full' : activity.running > 0 ? 'running' : 'idle'}>
                  {t('subagents.limit.running', { running: activity.running })}
                </LimitRunning>
                <span>/</span>
                <span>{t('subagents.limit.short')}</span>
                <InputNumber
                  size="small"
                  min={OPENCODE_SUBAGENT_LIMIT_MIN}
                  max={OPENCODE_SUBAGENT_LIMIT_MAX}
                  precision={0}
                  value={limit}
                  aria-label={t('subagents.limit.label')}
                  onChange={(value) => setLimit(value)}
                  style={{ width: 58 }}
                />
              </LimitControl>
            </Tooltip>
            {onRefresh ? (
              <Tooltip title={t('common.refresh', '刷新')}>
                <Button
                  type="text"
                  size="small"
                  aria-label={t('common.refresh', '刷新')}
                  icon={<ArrowClockwise size={15} />}
                  onClick={onRefresh}
                />
              </Tooltip>
            ) : null}
          </HeaderExtra>
        }>
        <Canvas ref={ref} data-testid="agent-map-canvas" data-layout={compact ? 'compact' : 'wide'}>
          <Branch $compact={compact}>
            <MapCard as="div" $root $compact={compact} $width={ROOT_CARD_WIDTH} data-testid="agent-map-root">
              <CardTitleRow>
                <StatusDot $status={root?.status ?? 'done'} />
                <Tooltip title={rootTitle} placement="top" mouseEnterDelay={0.4}>
                  <CardTitle>{rootTitle}</CardTitle>
                </Tooltip>
              </CardTitleRow>
              <CardMeta>{rootMeta}</CardMeta>
            </MapCard>
            {root && root.children.length > 0 ? (
              <Children $compact={compact}>{root.children.map(renderChild)}</Children>
            ) : null}
          </Branch>
          {tree && tree.total === 0 ? <EmptyHint>{t('subagents.map.empty')}</EmptyHint> : null}
        </Canvas>
        {detail ? (
          <SubagentSessionDrawer
            open
            onClose={() => setDetail(null)}
            target={detail}
            workingDirectory={detail.directory || workingDirectory}
          />
        ) : null}
      </Drawer>
    </EventBoundary>
  )
}

const stopPropagation = (event: SyntheticEvent) => event.stopPropagation()

const EventBoundary = styled.span`
  display: contents;
`

const Header = styled.div`
  display: flex; flex-direction: column; gap: 2px; min-width: 0;
`

const HeaderTitle = styled.div`
  color: var(--color-text-1); font-size: 15px; font-weight: 600;
`

const HeaderExtra = styled.div`
  display: flex; align-items: center; gap: 10px;
`

const LimitControl = styled.div`
  display: inline-flex; align-items: center; gap: 6px; color: var(--color-text-3); font-size: 12px;
  white-space: nowrap;
`

const LimitRunning = styled.span<{ $state: 'idle' | 'running' | 'full' }>`
  color: ${({ $state }) =>
    $state === 'full'
      ? 'var(--color-warning, #d97706)'
      : $state === 'running'
        ? 'var(--color-primary)'
        : 'var(--color-text-3)'};
  font-weight: ${({ $state }) => ($state === 'idle' ? 400 : 600)};
`

const HeaderSubtitle = styled.div`
  color: var(--color-text-3); font-size: 12px; font-weight: 400;
`

const Canvas = styled.div`
  flex: 1; min-height: 0; padding: 28px 32px 40px; overflow: auto; background: var(--color-background);
`

const Branch = styled.div<{ $compact: boolean }>`
  display: flex;
  flex-direction: ${({ $compact }) => ($compact ? 'column' : 'row')};
  align-items: flex-start; min-width: 0;
  ${({ $compact }) => ($compact ? '' : 'width: max-content;')}
`

const Children = styled.div<{ $compact: boolean }>`
  display: flex; flex-direction: column; min-width: 0;

  ${({ $compact }) =>
    $compact
      ? css`
          align-self: stretch;
          margin-left: 14px;
          padding-top: 10px;
        `
      : ''}
`

const LINE = 'color-mix(in srgb, var(--color-border) 85%, var(--color-text-3) 15%)'

/** One child: an elbow from the spine to the card, and its share of the spine. */
const ChildItem = styled.div<{ $compact: boolean }>`
  position: relative;
  padding-left: ${({ $compact }) => ($compact ? 20 : CONNECTOR)}px;

  &:not(:last-child) {
    padding-bottom: ${({ $compact }) => ($compact ? 10 : 12)}px;
  }

  &::before {
    content: ''; position: absolute;
    top: ${CARD_ANCHOR}px;
    left: 0;
    width: ${({ $compact }) => ($compact ? 20 : CONNECTOR)}px;
    border-top: 1px solid ${LINE};
  }

  &::after {
    content: ''; position: absolute; top: 0; bottom: 0; left: 0;
    border-left: 1px solid ${LINE};
  }

  ${({ $compact }) =>
    $compact
      ? css`
          /* the spine starts under the parent card */
          &:first-child::after {
            top: -10px;
          }

          &:last-child::after {
            bottom: auto;
            height: ${CARD_ANCHOR}px;
          }

          &:first-child:last-child::after {
            height: ${CARD_ANCHOR + 10}px;
          }
        `
      : css`
          /* the parent card sits level with the first child, so the spine starts at that elbow */
          &:first-child::after {
            top: ${CARD_ANCHOR}px;
          }

          &:last-child::after {
            bottom: auto;
            height: ${CARD_ANCHOR}px;
          }

          &:first-child:last-child::after {
            display: none;
          }
        `}
`

const pulse = keyframes`
  0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--color-primary) 45%, transparent); }
  70% { box-shadow: 0 0 0 6px color-mix(in srgb, var(--color-primary) 0%, transparent); }
  100% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--color-primary) 0%, transparent); }
`

const StatusDot = styled.span<{ $status: AgentMapStatus }>`
  flex: 0 0 auto; width: 8px; height: 8px; border-radius: 999px;
  background: ${({ $status }) =>
    $status === 'running'
      ? 'var(--color-primary)'
      : $status === 'failed'
        ? 'var(--color-error)'
        : $status === 'stopped'
          ? 'var(--color-warning, #faad14)'
          : 'color-mix(in srgb, var(--color-text-3) 55%, transparent)'};

  ${({ $status }) =>
    $status === 'running'
      ? css`
          animation: ${pulse} 1.6s ease-out infinite;
        `
      : ''}
`

const MapCard = styled.button<{ $compact: boolean; $root?: boolean; $width: number }>`
  display: flex; flex: 0 0 auto; flex-direction: column; justify-content: center; gap: 4px;
  width: ${({ $compact, $width }) => ($compact ? '100%' : `${$width}px`)};
  max-width: ${({ $compact }) => ($compact ? '420px' : 'none')};
  height: ${CARD_HEIGHT}px;
  padding: 0 14px;
  border: 1px solid
    ${({ $root }) => ($root ? 'color-mix(in srgb, var(--color-text-3) 35%, var(--color-border))' : 'var(--color-border)')};
  border-radius: 10px;
  background: ${({ $root }) => ($root ? 'var(--color-background-soft)' : 'var(--color-background)')};
  color: inherit; font: inherit; text-align: left;
  cursor: ${({ $root }) => ($root ? 'default' : 'pointer')};
  transition: border-color 0.15s ease, background 0.15s ease;

  ${({ $root }) =>
    $root
      ? ''
      : css`
          &:hover,
          &:focus-visible {
            border-color: color-mix(in srgb, var(--color-primary) 45%, var(--color-border));
            background: var(--color-background-soft);
            outline: none;
          }
        `}
`

const CardTitleRow = styled.div`
  display: flex; align-items: center; gap: 8px; min-width: 0;
`

const CardTitle = styled.span`
  overflow: hidden; color: var(--color-text-1); font-size: 13px; font-weight: 600; line-height: 20px;
  text-overflow: ellipsis; white-space: nowrap;
`

const CardMeta = styled.div`
  min-height: 18px; overflow: hidden; padding-left: 16px; color: var(--color-text-3); font-size: 12px;
  line-height: 18px; text-overflow: ellipsis; white-space: nowrap;
`

const EmptyHint = styled.div`
  margin-top: 20px; color: var(--color-text-3); font-size: 12.5px;
`

const TooltipText = styled.span`
  white-space: pre-line;
`
