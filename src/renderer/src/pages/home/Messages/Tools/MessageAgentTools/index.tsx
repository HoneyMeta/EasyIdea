/**
 * The card of a tool call that is not an MCP call: OpenCode's tools (Bash, Read, Edit, …) get their own
 * card, every other tool the generic one. The header carries the elapsed time and the status; while
 * the call runs, its partly streamed arguments are shown with placeholders for what is missing, and
 * the output only once it is complete. TodoWrite calls get no card (the pinned to-do panel shows them).
 */
import type { NormalToolResponse } from '@renderer/types'
import { Collapse } from 'antd'
import { parse as parsePartialJson } from 'partial-json'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { frameless, headerArrow, headerCard, openHeaderJoinsBody, toneCss } from '../toolCardStyles'
import { getToolElapsedLabel, shownStatus, toneOf, ToolStatusIndicator, type ToolTone, useTicker } from '../toolStatus'
import { editView, multiEditView, readView, writeView } from './fileTools'
import { genericView } from './genericTool'
import { StreamingContext } from './parts'
import { bashView, skillView, taskView } from './runTools'
import { globView, grepView, webFetchView, webSearchView } from './searchTools'
import type { ToolViewFactory } from './types'

const CARDS: Record<string, ToolViewFactory> = {
  Read: readView,
  Task: taskView,
  Bash: bashView,
  Glob: globView,
  WebSearch: webSearchView,
  Grep: grepView,
  Write: writeView,
  WebFetch: webFetchView,
  Edit: editView,
  MultiEdit: multiEditView,
  Skill: skillView
}

/** Classes of the card body (Tailwind). */
const BODY_CLASSES = 'bg-foreground-50 p-2 text-foreground-900 dark:bg-foreground-100 max-h-96 min-w-0 overflow-auto'

/** Whatever part of the streamed argument JSON can be read so far. */
function partialArguments(json?: string): unknown {
  if (!json) return undefined
  try {
    return parsePartialJson(json)
  } catch {
    return undefined
  }
}

interface Props {
  /** The call as stored on the tool block. */
  call: NormalToolResponse
  createdAt?: string
  updatedAt?: string
}

export function MessageAgentTools({ call, createdAt, updatedAt }: Props) {
  const { t } = useTranslation()
  const { tool, status, response } = call
  const streamed = useMemo(() => partialArguments(call.partialArguments), [call.partialArguments])
  const shown = shownStatus(status)
  const running = shown === 'streaming' || shown === 'invoking'
  const now = useTicker(running)

  if (tool?.name === 'TodoWrite') return null

  const input = call.arguments ?? streamed
  const output = running ? undefined : response
  const card = tool?.name ? CARDS[tool.name] : undefined
  const view = card ? card(input ?? {}, output, t) : genericView(tool?.name ?? 'Tool', input, output, t)
  const elapsed = getToolElapsedLabel({ createdAt, updatedAt, status: shown, now })

  const item = {
    key: view.key,
    label: (
      <HeaderRow>
        <div className="min-w-0">{view.label}</div>
        <HeaderMeta>
          {elapsed && <Elapsed>{elapsed}</Elapsed>}
          <ToolStatusIndicator status={shown} hasError={status === 'error'} />
        </HeaderMeta>
      </HeaderRow>
    ),
    children: view.children,
    classNames: { body: BODY_CLASSES }
  }

  return (
    <StreamingContext value={running}>
      <CardCollapse
        className="w-full min-w-0 max-w-full"
        $tone={toneOf(shown, status === 'error')}
        expandIconPosition="end"
        size="small"
        defaultActiveKey={[]}
        items={[item]}
      />
    </StreamingContext>
  )
}

const IDLE = { border: 'var(--color-border)', background: 'var(--color-background)' }

const CardCollapse = styled(Collapse)<{ $tone: ToolTone }>`
  ${frameless}
  > .ant-collapse-item > .ant-collapse-header {
    ${headerCard('11px 14px')}
    ${({ $tone }) => toneCss($tone, { idle: IDLE, wideSweep: true })}
    .ant-collapse-expand-icon { ${headerArrow} }
  }
  ${openHeaderJoinsBody}
  > .ant-collapse-item > .ant-collapse-content { border: none; background: transparent; }
  > .ant-collapse-item > .ant-collapse-content > .ant-collapse-content-box {
    padding: 8px 0 0 0 !important; user-select: text; -webkit-user-select: text;
  }
`

const HeaderRow = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  width: 100%; min-width: 0; box-sizing: border-box;
  > .min-w-0 { flex: 1; min-width: 0; }
`

const HeaderMeta = styled.div`
  display: inline-flex; align-items: center; gap: 10px; flex: 0 0 auto; margin-left: auto; white-space: nowrap;
`

const Elapsed = styled.span`
  display: inline-flex; align-items: center; color: var(--color-text-2); font-size: 12px; line-height: 1;
`
