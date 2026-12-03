/**
 * The card of an MCP tool call, as stored by the chat before it ran on OpenCode: "server : tool" with
 * a shield when the tool may run without asking, the elapsed time, the status and a button that copies
 * the arguments and the result as JSON. Opened, it lists the arguments (the partly streamed ones while
 * they arrive) and shows the result highlighted as JSON, text parts pretty-printed when they hold JSON.
 * The card opens by itself while arguments stream and closes when the call ends.
 */
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { CaretRight, Check, ShieldCheck } from '@phosphor-icons/react'
import { CopyIcon } from '@renderer/components/Icons'
import { useCodeStyle } from '@renderer/context/CodeStyleProvider'
import { useSettings } from '@renderer/hooks/useSettings'
import { useTimer } from '@renderer/hooks/useTimer'
import type { MCPToolResponse } from '@renderer/types'
import type { ToolMessageBlock } from '@renderer/types/newMessage'
import { isToolAutoApproved } from '@renderer/utils/mcp-tools'
import { Collapse, type CollapseProps, Flex, message as antdMessage, Tooltip } from 'antd'
import { parse as parsePartialJson } from 'partial-json'
import type { MouseEvent } from 'react'
import { memo, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { TruncatedIndicator } from './MessageAgentTools/parts'
import { ArgRows, argRows, FieldsBlock, FieldsTitle, ResultBlock } from './shared/ArgsTable'
import { truncateOutput } from './shared/truncateOutput'
import { frameless, headerArrow, headerCard, openHeaderJoinsBody, toneCss } from './toolCardStyles'
import * as status from './toolStatus'

/** One content part of an MCP result as text, or null for parts that show nothing. */
function partText(part: any): string | null {
  switch (part.type) {
    case 'image':
      return `[Image: ${part.mimeType ?? 'image/png'}]`
    case 'resource':
      return `[Resource: ${part.resource?.uri ?? 'unknown'}]`
    case 'text':
      if (!part.text) return null
      try {
        return JSON.stringify(JSON.parse(part.text), null, 2)
      } catch {
        return part.text
      }
    default:
      return null
  }
}

/** The result as text: the parts of an MCP tool result one after another, anything else as JSON. */
function resultText(response: unknown): string {
  if (!response) return ''
  const checked = CallToolResultSchema.safeParse(response)
  if (!checked.success) return JSON.stringify(response, null, 2)
  return checked.data.content
    .map(partText)
    .filter((text): text is string => text !== null)
    .join('\n\n')
}

/** Arguments as an object, reading as much of a streamed JSON string as is there. */
function readArguments(args: unknown): unknown {
  if (typeof args !== 'string') return args ?? null
  try {
    return parsePartialJson(args)
  } catch {
    return null
  }
}

interface DetailsProps {
  open: boolean
  args: unknown
  streaming: boolean
  response?: unknown
}

/** The opened card: argument table and highlighted result (highlighted after the card opened). */
function CallDetails({ open, args, streaming, response }: DetailsProps) {
  const highlighter = useCodeStyle()
  const [highlighted, setHighlighted] = useState('')
  const [cut, setCut] = useState({ isTruncated: false, originalLength: 0 })
  const parsed = useMemo(() => readArguments(args), [args])
  const highlight = highlighter.highlightCode

  useEffect(() => {
    if (!open || !response) return
    const pending = setTimeout(async () => {
      const shown = truncateOutput(resultText(response))
      setCut({ isTruncated: shown.isTruncated, originalLength: shown.originalLength })
      setHighlighted(await highlight(shown.data, 'json'))
    }, 0)
    return () => clearTimeout(pending)
  }, [open, response, highlight])

  if (!open) return null
  const rows = parsed && typeof parsed === 'object' ? argRows(parsed as Record<string, unknown>) : []
  const hasResult = response !== undefined && response !== null && Boolean(highlighted)

  return (
    <div>
      {rows.length > 0 && (
        <FieldsBlock>
          <FieldsTitle>Arguments</FieldsTitle>
          <ArgRows rows={rows} streaming={streaming} />
        </FieldsBlock>
      )}
      {hasResult && (
        <ResultBlock>
          <FieldsTitle>Response</FieldsTitle>
          <HighlightedJson className="markdown" dangerouslySetInnerHTML={{ __html: highlighted }} />
          {cut.isTruncated && <TruncatedIndicator originalLength={cut.originalLength} />}
        </ResultBlock>
      )}
    </div>
  )
}

/** The copy button shows a check for two seconds after copying. */
function useCopiedFlag() {
  const [copied, setCopied] = useState(false)
  const timers = useTimer()
  const flash = () => {
    setCopied(true)
    timers.setTimeoutTimer('copyContent', () => setCopied(false), 2000)
  }
  return [copied, flash] as const
}

/** Collapse settings of the card; the class name is what other styles look for. */
const CARD_PROPS = {
  ghost: true,
  size: 'small',
  className: 'message-tools-container',
  expandIconPosition: 'end',
  expandIcon: ({ isActive }) => <Arrow $open={!!isActive} size={18} color="var(--color-text-3)" strokeWidth={1.5} />
} satisfies Partial<CollapseProps>

const SUCCESS_COLOUR = 'var(--status-color-success)'

function MessageMcpTool({ block }: { block: ToolMessageBlock }) {
  const { t } = useTranslation()
  const settings = useSettings()
  const [openKeys, setOpenKeys] = useState<string[]>([])
  const [copied, flashCopied] = useCopiedFlag()

  const call = block.metadata?.rawMcpToolResponse as MCPToolResponse
  const { id, tool, response } = call
  const shown = status.shownStatus(call.status)
  const now = status.useTicker(status.isRunning(shown))
  const streaming = call.status === 'streaming'
  const ended = call.status === 'done' || call.status === 'error'
  const autoApproved = isToolAutoApproved(tool)

  useEffect(() => {
    if (streaming) setOpenKeys((keys) => (keys.includes(id) ? keys : [...keys, id]))
    else if (ended) setOpenKeys((keys) => keys.filter((key) => key !== id))
  }, [streaming, ended, id])

  const copyCall = (event: MouseEvent) => {
    event.stopPropagation()
    navigator.clipboard.writeText(JSON.stringify({ params: call.arguments, response: call.response }, null, 2))
    antdMessage.success({ key: 'copy-message', content: t('message.copied') })
    flashCopied()
  }

  const elapsed = status.getToolElapsedLabel({
    createdAt: block.createdAt,
    updatedAt: block.updatedAt,
    status: shown,
    now
  })
  const font = settings.messageFont === 'serif' ? 'var(--font-family-serif)' : 'var(--font-family)'

  const header = (
    <CallHeader>
      <CallTitle>
        <ServerAndTool align="center" gap={4}>
          {tool.serverName}
          {' : '}
          {tool.name}
          {autoApproved && (
            <Tooltip mouseLeaveDelay={0} title={t('message.tools.autoApproveEnabled')}>
              <ShieldCheck size={14} color={SUCCESS_COLOUR} />
            </Tooltip>
          )}
        </ServerAndTool>
      </CallTitle>
      <CallMeta>
        {elapsed && <Elapsed>{elapsed}</Elapsed>}
        <status.ToolStatusIndicator status={shown} hasError={response?.isError === true} />
        {call.status !== 'pending' && (
          <Tooltip mouseEnterDelay={0.5} title={t('common.copy')}>
            <CopyButton className="message-action-button" onClick={copyCall} aria-label={t('common.copy')}>
              {copied ? <Check size={14} color={SUCCESS_COLOUR} /> : <CopyIcon size={14} />}
            </CopyButton>
          </Tooltip>
        )}
      </CallMeta>
    </CallHeader>
  )

  const details = (
    <DetailsFrame style={{ fontFamily: font, fontSize: settings.fontSize }}>
      <CallDetails
        open={openKeys.includes(id)}
        args={streaming ? call.partialArguments : call.arguments}
        streaming={streaming}
        response={ended ? response : undefined}
      />
    </DetailsFrame>
  )

  return (
    <CardSpace>
      <CardClip>
        <CardCollapse
          {...CARD_PROPS}
          $tone={status.toneOf(shown, call.status === 'error')}
          activeKey={openKeys}
          onChange={(keys) => setOpenKeys(Array.isArray(keys) ? keys : [keys])}
          items={[{ key: id, label: header, children: details }]}
        />
      </CardClip>
    </CardSpace>
  )
}

const IDLE = {
  border: 'var(--researchclaw-tool-card-border, var(--color-border))',
  background: 'var(--researchclaw-tool-card-bg, var(--color-background))'
}

const CardSpace = styled.div`
  width: 100%; max-width: 100%; min-width: 0; box-sizing: border-box; margin: 10px 0;
  &:first-child { margin-top: 0; padding-top: 0; }
`

const CardClip = styled.div`
  width: 100%; max-width: 100%; min-width: 0; box-sizing: border-box; border-radius: 14px; overflow: hidden;
`

/** Icons inside the card use --status-color-success (the primary colour). */
const CardCollapse = styled(Collapse)<{ $tone: status.ToolTone }>`
  --status-color-success: var(--color-primary, green);
  ${frameless}
  border-radius: 14px; overflow: hidden;
  > .ant-collapse-item > .ant-collapse-header {
    ${headerCard('11px 14px')}
    ${({ $tone }) => toneCss($tone, { idle: IDLE, wideSweep: false })}
    .ant-collapse-expand-icon { ${headerArrow} }
  }
  ${openHeaderJoinsBody}
  > .ant-collapse-item > .ant-collapse-content { border: none; background: transparent; }
  > .ant-collapse-item > .ant-collapse-content > .ant-collapse-content-box {
    padding: 8px 0 0 0 !important; user-select: text; -webkit-user-select: text;
  }
`

const Arrow = styled(CaretRight)<{ $open: boolean }>`
  transition: transform 0.2s; transform: rotate(${({ $open }) => ($open ? 90 : 0)}deg);
`

const HighlightedJson = styled.div`
  & pre { background: transparent !important; span { white-space: pre-wrap; } }
`

const CallHeader = styled.div`
  display: flex; flex-direction: row; align-items: center; justify-content: space-between; gap: 10px;
  width: 100%; min-width: 0; padding: 0; box-sizing: border-box;
`

const CallTitle = styled.div`
  display: flex; flex-direction: row; align-items: center; gap: 8px; flex: 1; min-width: 0;
`

const ServerAndTool = styled(Flex)`
  color: var(--color-text); font-weight: 500; font-size: 13px;
`

const CallMeta = styled.div`
  display: flex; align-items: center; gap: 6px; flex: 0 0 auto; margin-left: auto;
`

const Elapsed = styled.span`
  font-size: 12px; color: var(--color-text-2); white-space: nowrap;
`

const CopyButton = styled.button`
  display: flex; align-items: center; justify-content: center; gap: 4px; min-width: 28px; height: 28px;
  padding: 4px; border: none; border-radius: 4px; background: none; color: var(--color-text-2);
  cursor: pointer; opacity: 0.7; transition: all 0.2s;
  &:hover { opacity: 1; color: var(--color-text); background-color: var(--color-bg-3); }
  &:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; opacity: 1; }
`

const DetailsFrame = styled.div`
  position: relative; max-height: 300px; overflow: auto; border-top: none; border-radius: 0 0 4px 4px;
`

const MemoMcpToolCard = memo(MessageMcpTool)
export default MemoMcpToolCard
