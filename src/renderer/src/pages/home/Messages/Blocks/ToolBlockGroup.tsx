/**
 * Consecutive tool calls of a reply (the module chat groups them) in one card: "n tool calls", the
 * elapsed time and status of the first call still running (else of the last one), and the calls
 * listed inside, finished ones slightly faded. While the group is open the running call is scrolled
 * into view. Images the tools produced are shown under the card.
 */
import { Wrench } from '@phosphor-icons/react'
import type { ToolMessageBlock } from '@renderer/types/newMessage'
import { extractGeneratedImageSourcesFromToolBlocks } from '@renderer/utils/openCodeGeneratedImages'
import { Collapse } from 'antd'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import MessageTools from '../Tools/MessageTools'
import { frameless, headerArrow, headerCard, toneCss } from '../Tools/toolCardStyles'
import * as status from '../Tools/toolStatus'
import { ProducedImages } from './ToolBlock'

const GROUP_KEY = 'tool-group'

const callStatus = (block: ToolMessageBlock) => block.metadata?.rawMcpToolResponse?.status

const shownStatusOf = (block: ToolMessageBlock) => status.shownStatus(callStatus(block))

function groupTone(blocks: ToolMessageBlock[]): status.ToolTone {
  const shown = blocks.map(shownStatusOf)
  if (shown.some((value) => status.isRunning(value))) return 'active'
  return shown.some((value) => value === 'error' || value === 'cancelled') ? 'warning' : 'success'
}

function GroupSummary({ blocks, focus }: { blocks: ToolMessageBlock[]; focus?: ToolMessageBlock }) {
  const { t } = useTranslation()
  const shown = focus ? shownStatusOf(focus) : undefined
  const now = status.useTicker(status.isRunning(shown))
  const elapsed = focus
    ? status.getToolElapsedLabel({ createdAt: focus.createdAt, updatedAt: focus.updatedAt, status: shown, now })
    : null

  return (
    <Summary>
      <SummaryTitle>
        <Wrench size={16} className="tool-icon" />
        <span className="tool-count">{t('message.tools.groupHeader', { count: blocks.length })}</span>
      </SummaryTitle>
      <SummaryMeta>
        {elapsed && <SummaryElapsed>{elapsed}</SummaryElapsed>}
        {shown && <status.ToolStatusIndicator status={shown} />}
      </SummaryMeta>
    </Summary>
  )
}

function ToolBlockGroup({ blocks }: { blocks: ToolMessageBlock[] }) {
  const [openKeys, setOpenKeys] = useState<string[]>([GROUP_KEY])
  const listRef = useRef<HTMLDivElement>(null)
  const running = useMemo(() => blocks.find((block) => !status.isFinished(shownStatusOf(block))), [blocks])
  const images = useMemo(() => extractGeneratedImageSourcesFromToolBlocks(blocks), [blocks])
  const open = openKeys.includes(GROUP_KEY)

  useEffect(() => {
    if (!open || !running || !listRef.current) return
    listRef.current
      .querySelector(`[data-block-id="${running.id}"]`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [open, running])

  const list = (
    <CallList ref={listRef}>
      {blocks.map((block) => (
        <CallEntry key={block.id} data-block-id={block.id} $faded={status.isFinished(callStatus(block))}>
          <MessageTools block={block} />
        </CallEntry>
      ))}
    </CallList>
  )

  return (
    <>
      <GroupCard
        $tone={groupTone(blocks)}
        ghost
        size="small"
        expandIconPosition="end"
        activeKey={openKeys}
        onChange={(keys) => setOpenKeys(Array.isArray(keys) ? keys : [keys])}
        items={[
          { key: GROUP_KEY, label: <GroupSummary blocks={blocks} focus={running ?? blocks.at(-1)} />, children: list }
        ]}
      />
      {images.length > 0 && <ProducedImages images={images} variant="generated" />}
    </>
  )
}

const IDLE = { border: 'var(--color-border)', background: 'var(--color-background)' }

const GroupCard = styled(Collapse)<{ $tone: status.ToolTone }>`
  ${frameless}
  > .ant-collapse-item > .ant-collapse-header {
    ${headerCard('12px 14px')}
    ${({ $tone }) => toneCss($tone, { idle: IDLE, wideSweep: true })}
    .ant-collapse-expand-icon { ${headerArrow} height: auto !important; }
  }
  > .ant-collapse-item > .ant-collapse-content {
    border: none; background: transparent;
    > .ant-collapse-content-box {
      display: flex; flex-direction: column; gap: 8px; width: 100%; box-sizing: border-box;
      padding: 8px 0 0 0 !important; background: transparent; user-select: text; -webkit-user-select: text;
    }
  }
`

const Summary = styled.div`
  display: flex; align-items: center; gap: 10px; width: 100%; min-width: 0; box-sizing: border-box;
`

const SummaryTitle = styled.div`
  display: flex; align-items: center; gap: 8px; flex: 1; min-width: 0;
  .tool-icon { flex-shrink: 0; color: var(--color-primary); }
  .tool-count { white-space: nowrap; font-size: 13px; font-weight: 600; color: var(--color-text-1); }
`

const SummaryMeta = styled.div`
  display: flex; align-items: center; justify-content: flex-end; gap: 10px; min-width: 0; margin-left: auto;
`

const SummaryElapsed = styled.span`
  display: inline-flex; align-items: center; font-size: 12px; line-height: 1; white-space: nowrap; color: var(--color-text-2);
`

const CallList = styled.div`
  display: flex; flex-direction: column; gap: 8px; width: 100%; max-height: 320px; overflow-y: auto;
`

const CallEntry = styled.div<{ $faded: boolean }>`
  width: 100%; opacity: ${({ $faded }) => ($faded ? 0.88 : 1)}; transition: opacity 0.2s ease;
`

export default memo(ToolBlockGroup)
