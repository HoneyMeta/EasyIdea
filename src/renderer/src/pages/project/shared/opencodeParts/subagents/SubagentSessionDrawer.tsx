import { ArrowClockwise, Robot } from '@phosphor-icons/react'
import { projectOpenCodeSessionMessages } from '@renderer/services/OpenCodeMessageProjectionService'
import { Button, Drawer, Skeleton, Tooltip } from 'antd'
import { type SyntheticEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import OpenCodeMessageParts from '../../OpenCodeMessageParts'
import { type AgentMapStatus, flattenAgentMap } from './agentMapModel'
import { useOpenCodeSessionScope } from './OpenCodeSessionScope'
import {
  formatSubagentElapsed,
  formatTokenCount,
  readChildSessionAgentId,
  readChildSessionStatus,
  readChildSessionTimes,
  readChildSessionTokens,
  resolveSubagentAgentName,
  resolveSubagentElapsedMs,
  shouldShowSubagentAgentTag,
  stripSubagentTitleSuffix,
  type SubagentStatus
} from './subagentModel'
import { getSubagentSessionSnapshot, refreshSubagentSession, useSubagentSession } from './subagentSessionStore'
import SubagentStatusTag from './SubagentStatusTag'
import { useAgentMapTree } from './useAgentMapTree'
import { useNow } from './useNow'
import { useOpenCodeAgentColors, useOpenCodeAgentNames } from './useOpenCodeAgents'

export type SubagentSessionTarget = {
  agentId?: string
  description?: string
  prompt?: string
  sessionId: string
  /** Status the opener already knows (from the task part) until the session loads. */
  status?: SubagentStatus
}

type Props = {
  onClose: () => void
  open: boolean
  target: SubagentSessionTarget | null
  workingDirectory?: string
}

/** Child-session viewer: the sub-agent's own conversation, rendered with the normal parts renderer. */
export default function SubagentSessionDrawer({ onClose, open, target, workingDirectory }: Props) {
  const { t } = useTranslation()
  const scope = useOpenCodeSessionScope()
  const cwd = workingDirectory || scope.workingDirectory
  const agentNames = useOpenCodeAgentNames()
  const agentColors = useOpenCodeAgentColors()
  const sessionId = target?.sessionId
  const cachedStatus =
    readChildSessionStatus(getSubagentSessionSnapshot(sessionId)?.session) ?? target?.status ?? 'running'
  const snapshot = useSubagentSession(sessionId, {
    enabled: open,
    live: open && (cachedStatus === 'running' || cachedStatus === 'starting'),
    workingDirectory: cwd
  })
  const session = snapshot?.session
  const status: SubagentStatus = readChildSessionStatus(session) ?? target?.status ?? 'running'
  const running = status === 'running' || status === 'starting'
  const now = useNow(open && running)

  const agentId = target?.agentId || readChildSessionAgentId(session)
  const agentName = resolveSubagentAgentName(agentId, agentNames) || t('subagents.unknownAgent')
  const times = readChildSessionTimes(session)
  const elapsed = formatSubagentElapsed(
    resolveSubagentElapsedMs(times.created, running ? undefined : times.updated, now)
  )
  const messages = useMemo(
    () => (snapshot?.messages ? projectOpenCodeSessionMessages(snapshot.messages) : []),
    [snapshot?.messages]
  )
  const title = target?.description || stripSubagentTitleSuffix(session?.title) || agentName
  const showAgentTag = shouldShowSubagentAgentTag(agentId)
  const tokens = formatTokenCount(readChildSessionTokens(session))
  // sub-agents this sub-agent started itself
  const { tree: subtree } = useAgentMapTree(sessionId, { enabled: open, live: open && running, workingDirectory: cwd })
  const nestedChildren = subtree?.root.children ?? []
  const [nestedTarget, setNestedTarget] = useState<(SubagentSessionTarget & { directory?: string }) | null>(null)

  const bodyRef = useRef<HTMLDivElement | null>(null)
  const stickToBottomRef = useRef(true)
  useLayoutEffect(() => {
    const element = bodyRef.current
    if (element && stickToBottomRef.current) {
      element.scrollTop = element.scrollHeight
    }
  }, [messages])

  return (
    // The drawer is portaled, but React events still bubble to the message that rendered the card
    // (context menus, selection handlers); stop them here.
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
        width="min(640px, 92vw)"
        destroyOnHidden
        styles={{ body: { padding: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' } }}
        title={
          <DrawerTitle>
            <AgentIcon $color={agentColors[agentId]}>
              <Robot size={15} weight="bold" />
            </AgentIcon>
            <DrawerTitleText title={title}>{title}</DrawerTitleText>
            <SubagentStatusTag status={status} />
          </DrawerTitle>
        }
        extra={
          sessionId ? (
            <Tooltip title={t('common.refresh', '刷新')}>
              <Button
                type="text"
                size="small"
                aria-label={t('common.refresh', '刷新')}
                icon={<ArrowClockwise size={15} />}
                onClick={() => void refreshSubagentSession(sessionId, { workingDirectory: cwd })}
              />
            </Tooltip>
          ) : undefined
        }>
        <MetaBar>
          <MetaLine>
            {showAgentTag ? <AgentTag>{agentName}</AgentTag> : null}
            {elapsed ? <span>{t('subagents.elapsed', { time: elapsed })}</span> : null}
            {typeof snapshot?.toolCallCount === 'number' ? (
              <span>{t('subagents.toolCalls', { count: snapshot.toolCallCount })}</span>
            ) : null}
            {tokens ? <span>{t('subagents.map.tokens', { tokens })}</span> : null}
          </MetaLine>
          {nestedChildren.length > 0 ? (
            <NestedSection data-testid="subagent-nested-children">
              <NestedLabel>
                {t('subagents.viewer.children', { count: subtree?.total ?? nestedChildren.length })}
              </NestedLabel>
              <NestedList>
                {nestedChildren.map((node) => {
                  const nodeElapsed = formatSubagentElapsed(
                    resolveSubagentElapsedMs(node.startedAt, node.finishedAt, now)
                  )
                  const nodeTokens = formatTokenCount(node.totalTokens)
                  const nodeTitle = node.title || resolveSubagentAgentName(node.agentId, agentNames)
                  const nested = flattenAgentMap(node.children).length
                  return (
                    <NestedRow
                      key={node.id}
                      type="button"
                      title={nodeTitle}
                      onClick={() =>
                        setNestedTarget({
                          agentId: node.agentId,
                          description: node.title,
                          directory: node.directory,
                          sessionId: node.id,
                          status: node.status
                        })
                      }>
                      <NestedDot $status={node.status} />
                      <NestedTitle>{nodeTitle}</NestedTitle>
                      <NestedMeta>
                        {[
                          nodeElapsed,
                          nodeTokens ? t('subagents.map.tokens', { tokens: nodeTokens }) : '',
                          nested > 0 ? `+${nested}` : ''
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </NestedMeta>
                    </NestedRow>
                  )
                })}
              </NestedList>
            </NestedSection>
          ) : null}
        </MetaBar>
        <Body
          ref={bodyRef}
          onScroll={(event) => {
            const element = event.currentTarget
            stickToBottomRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48
          }}>
          {!snapshot ? (
            <>
              {target?.prompt ? (
                <TaskBlock>
                  <TaskLabel>{t('subagents.viewer.task')}</TaskLabel>
                  <TaskText>{target.prompt}</TaskText>
                </TaskBlock>
              ) : null}
              <Skeleton active paragraph={{ rows: 3 }} />
            </>
          ) : messages.length === 0 ? (
            <EmptyText>{snapshot.error ? t('subagents.viewer.loadFailed') : t('subagents.viewer.empty')}</EmptyText>
          ) : (
            messages.map((message, index) =>
              message.role === 'user' ? (
                <TaskBlock key={message.id}>
                  <TaskLabel>{index === 0 ? t('subagents.viewer.task') : t('subagents.viewer.message')}</TaskLabel>
                  <TaskText>{message.content}</TaskText>
                </TaskBlock>
              ) : (
                <AssistantBlock key={message.id}>
                  <OpenCodeMessageParts content={message.content} parts={message.openCodeParts} />
                </AssistantBlock>
              )
            )
          )}
          {snapshot?.error && messages.length > 0 ? <ErrorText>{t('subagents.viewer.loadFailed')}</ErrorText> : null}
        </Body>
        {nestedTarget ? (
          <SubagentSessionDrawer
            open
            onClose={() => setNestedTarget(null)}
            target={nestedTarget}
            workingDirectory={nestedTarget.directory || cwd}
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

const DrawerTitle = styled.div`
  display: flex; align-items: center; gap: 8px; min-width: 0;
`

const DrawerTitleText = styled.span`
  overflow: hidden; font-size: 14px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap;
`

const AgentIcon = styled.span<{ $color?: string }>`
  display: inline-flex; flex: 0 0 auto; align-items: center; justify-content: center; width: 24px;
  height: 24px; border-radius: 7px;
  color: ${({ $color }) => $color || 'var(--color-primary)'};
  background: ${({ $color }) => `color-mix(in srgb, ${$color || 'var(--color-primary)'} 14%, transparent)`};
`

const MetaBar = styled.div`
  display: flex; flex-direction: column; gap: 4px; padding: 10px 20px;
  border-bottom: 1px solid var(--color-border);
`

const AgentTag = styled.span`
  padding: 0 6px; border-radius: 4px; background: color-mix(in srgb, var(--color-text-3) 12%, transparent);
  color: var(--color-text-2); font-size: 11px; line-height: 18px;
`

const NestedSection = styled.div`
  display: flex; flex-direction: column; gap: 4px; margin-top: 6px;
`

const NestedLabel = styled.div`
  color: var(--color-text-3); font-size: 11.5px; font-weight: 600;
`

const NestedList = styled.div`
  display: flex; flex-direction: column; max-height: 168px; overflow-y: auto;
`

const NestedRow = styled.button`
  display: flex; align-items: center; gap: 8px; min-width: 0; padding: 5px 6px; border: none;
  border-radius: 6px; background: transparent; color: inherit; font: inherit; text-align: left;
  cursor: pointer;

  &:hover { background: var(--color-background-soft); }
`

const NestedDot = styled.span<{ $status: AgentMapStatus }>`
  flex: 0 0 auto; width: 7px; height: 7px; border-radius: 999px;
  background: ${({ $status }) =>
    $status === 'running'
      ? 'var(--color-primary)'
      : $status === 'failed'
        ? 'var(--color-error)'
        : $status === 'stopped'
          ? 'var(--color-warning, #faad14)'
          : 'color-mix(in srgb, var(--color-text-3) 55%, transparent)'};
`

const NestedTitle = styled.span`
  flex: 1; overflow: hidden; color: var(--color-text-1); font-size: 12.5px; text-overflow: ellipsis;
  white-space: nowrap;
`

const NestedMeta = styled.span`
  flex: 0 0 auto; color: var(--color-text-3); font-size: 11.5px;
`

const MetaLine = styled.div`
  display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; color: var(--color-text-3);
  font-size: 12px;
`

const Body = styled.div`
  display: flex; flex: 1; flex-direction: column; gap: 12px; min-height: 0; padding: 14px 20px 20px;
  overflow-y: auto;
`

const TaskBlock = styled.div`
  display: flex; flex-direction: column; gap: 4px; padding: 10px 12px; border: 1px solid var(--color-border);
  border-radius: 8px; background: var(--color-background-soft);
`

const TaskLabel = styled.div`
  color: var(--color-text-3); font-size: 11px; font-weight: 600;
`

const TaskText = styled.div`
  max-height: 220px; overflow-y: auto; color: var(--color-text-1); font-size: 13px; line-height: 1.6;
  white-space: pre-wrap; word-break: break-word;
`

const AssistantBlock = styled.div`
  min-width: 0;
`

const EmptyText = styled.div`
  padding: 24px 0; color: var(--color-text-3); font-size: 13px; text-align: center;
`

const ErrorText = styled.div`
  color: var(--color-error); font-size: 12px;
`
