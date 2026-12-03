import { CaretRight, Robot } from '@phosphor-icons/react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import type { OpenCodeToolMessagePart } from '../../../plan-mode/openCodeMessageParts'
import { useOpenCodeSessionScope } from './OpenCodeSessionScope'
import {
  buildSubagentTaskCardModel,
  formatSubagentElapsed,
  formatTokenCount,
  resolveSubagentChildSessionId,
  resolveSubagentElapsedMs,
  shouldShowSubagentAgentTag
} from './subagentModel'
import SubagentSessionDrawer from './SubagentSessionDrawer'
import { useSubagentSession } from './subagentSessionStore'
import SubagentStatusTag from './SubagentStatusTag'
import { useNow } from './useNow'
import { useOpenCodeAgentColors, useOpenCodeAgentNames } from './useOpenCodeAgents'

/** True while the element is on screen (always true where IntersectionObserver is missing). */
function useOnScreen<T extends Element>() {
  const ref = useRef<T | null>(null)
  const [visible, setVisible] = useState(typeof IntersectionObserver === 'undefined')

  useEffect(() => {
    const element = ref.current
    if (!element || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => {
      setVisible(entries.some((entry) => entry.isIntersecting))
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return { ref, visible }
}

/** A dispatched sub-agent ("task" tool part): who, what, live status; click to open its session. */
export default function SubagentTaskCard({ part }: { part: OpenCodeToolMessagePart }) {
  const { t } = useTranslation()
  const { workingDirectory } = useOpenCodeSessionScope()
  const agentNames = useOpenCodeAgentNames()
  const agentColors = useOpenCodeAgentColors()
  const { ref, visible } = useOnScreen<HTMLDivElement>()
  const [viewerOpen, setViewerOpen] = useState(false)

  const childSessionId = resolveSubagentChildSessionId(part)
  const baseModel = buildSubagentTaskCardModel(part, { agentNames })
  const baseRunning = baseModel.status === 'running' || baseModel.status === 'starting'
  const snapshot = useSubagentSession(childSessionId, {
    enabled: visible,
    live: visible && baseRunning,
    workingDirectory
  })
  const model = buildSubagentTaskCardModel(part, {
    agentNames,
    session: snapshot?.session,
    sessionUnavailable: Boolean(snapshot && !snapshot.session && snapshot.error),
    toolCallCount: snapshot?.toolCallCount
  })
  const running = model.status === 'running' || model.status === 'starting'
  const now = useNow(visible && running)
  const elapsed = formatSubagentElapsed(resolveSubagentElapsedMs(model.startedAt, model.finishedAt, now))
  const agentName = model.agentName || t('subagents.unknownAgent')
  // the task title leads; the agent type is only a small tag, and only when it is not `general`
  const title = model.description || agentName
  const showAgentTag = Boolean(model.description) && shouldShowSubagentAgentTag(model.agentId)
  const color = agentColors[model.agentId]
  const canOpen = Boolean(model.childSessionId)
  const tokens = formatTokenCount(model.totalTokens)

  const meta = [
    elapsed ? t('subagents.elapsed', { time: elapsed }) : '',
    typeof model.toolCallCount === 'number' ? t('subagents.toolCalls', { count: model.toolCallCount }) : '',
    model.totalTokens ? t('subagents.map.tokens', { tokens }) : ''
  ].filter(Boolean)

  return (
    <Row ref={ref} data-testid="subagent-task-card">
      <Rail>
        <RailIcon $color={color}>
          <Robot size={12} weight="bold" />
        </RailIcon>
        <RailLine />
      </Rail>
      <Card
        type="button"
        disabled={!canOpen}
        $clickable={canOpen}
        title={canOpen ? t('subagents.card.open') : undefined}
        aria-label={`${t('subagents.card.label')} ${title}`}
        onClick={() => setViewerOpen(true)}>
        <CardHeader>
          <TaskTitle>{title}</TaskTitle>
          <SubagentStatusTag status={model.status} />
          {canOpen ? (
            <OpenHint aria-hidden="true">
              <CaretRight size={13} weight="bold" />
            </OpenHint>
          ) : null}
        </CardHeader>
        {showAgentTag || meta.length > 0 ? (
          <MetaRow>
            {showAgentTag ? <AgentTag>{agentName}</AgentTag> : null}
            {meta.length > 0 ? <Meta>{meta.join(' · ')}</Meta> : null}
          </MetaRow>
        ) : null}
      </Card>
      {canOpen && viewerOpen ? (
        <SubagentSessionDrawer
          open={viewerOpen}
          onClose={() => setViewerOpen(false)}
          workingDirectory={workingDirectory}
          target={{
            agentId: model.agentId,
            description: model.description,
            prompt: model.prompt,
            sessionId: model.childSessionId as string,
            status: model.status
          }}
        />
      ) : null}
    </Row>
  )
}

const Row = styled.div`
  display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 10px; width: 100%; min-width: 0;
`

const Rail = styled.div`
  display: flex; flex-direction: column; align-items: center; width: 18px;
`

const RailIcon = styled.div<{ $color?: string }>`
  display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px;
  margin-top: 9px; border-radius: 5px;
  color: ${({ $color }) => $color || 'var(--color-primary)'};
  background: ${({ $color }) => `color-mix(in srgb, ${$color || 'var(--color-primary)'} 14%, var(--color-background))`};
`

const RailLine = styled.div`
  width: 1px; flex: 1; min-height: 18px; margin-top: 4px;
  background: color-mix(in srgb, var(--color-border) 78%, transparent);
`

const Card = styled.button<{ $clickable: boolean }>`
  display: flex; flex-direction: column; gap: 4px; min-width: 0; margin-bottom: 8px; padding: 8px 10px;
  border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-background-soft);
  color: inherit; font: inherit; text-align: left;
  cursor: ${({ $clickable }) => ($clickable ? 'pointer' : 'default')};
  transition: border-color 0.15s ease, background 0.15s ease;

  &:hover:not(:disabled) { border-color: color-mix(in srgb, var(--color-primary) 40%, var(--color-border)); }

  &:disabled { opacity: 1; }
`

const CardHeader = styled.div`
  display: flex; align-items: flex-start; gap: 8px; min-width: 0;
`

const TaskTitle = styled.span`
  display: -webkit-box; overflow: hidden; min-width: 0; color: var(--color-text-1); font-size: 13px;
  font-weight: 600; line-height: 1.45; word-break: break-word; -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
`

const OpenHint = styled.span`
  display: inline-flex; margin-left: auto; color: var(--color-text-3);
`

const MetaRow = styled.div`
  display: flex; align-items: center; gap: 8px; min-width: 0;
`

const AgentTag = styled.span`
  flex: 0 0 auto; padding: 0 6px; border-radius: 4px;
  background: color-mix(in srgb, var(--color-text-3) 12%, transparent); color: var(--color-text-2);
  font-size: 11px; line-height: 18px; white-space: nowrap;
`

const Meta = styled.div`
  overflow: hidden; color: var(--color-text-3); font-size: 11.5px; text-overflow: ellipsis;
  white-space: nowrap;
`
