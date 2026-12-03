/**
 * The `table` element of rendered answers, with a toolbar that shows on hover: copy the table (its
 * markdown source as text plus the same table as HTML, so it pastes as a table into documents) and
 * export it to Excel. The source is cut from the message block's text by the lines the table spans.
 */
import { loggerService } from '@logger'
import { Check, FileXls } from '@phosphor-icons/react'
import { CopyIcon } from '@renderer/components/Icons'
import { useTemporaryValue } from '@renderer/hooks/useTemporaryValue'
import store from '@renderer/store'
import { messageBlocksSelectors } from '@renderer/store/messageBlock'
import { exportTableToExcel } from '@renderer/utils/exportExcel'
import { Tooltip } from 'antd'
import MarkdownIt from 'markdown-it'
import type { ReactNode } from 'react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'
import type { Position } from 'unist'

const log = loggerService.withContext('Table')

/** The table's lines in the block text (positions count lines from 1), or '' when they cannot be found. */
export function extractTableMarkdown(blockId: string, position: Position | undefined): string {
  if (!blockId || !position) return ''
  const block = messageBlocksSelectors.selectById(store.getState(), blockId) as { content?: unknown } | undefined
  if (typeof block?.content !== 'string') return ''
  return block.content
    .split('\n')
    .slice(position.start.line - 1, position.end.line)
    .join('\n')
    .trim()
}

const tableAsHtml = (source: string) => new MarkdownIt({ html: true, breaks: false, linkify: false }).render(source)

/** Text plus HTML where the clipboard takes several formats, else the text alone. */
async function copyTable(source: string) {
  const richClipboard = Boolean(navigator.clipboard && window.ClipboardItem)
  if (!richClipboard) return navigator.clipboard.writeText(source)
  const text = new Blob([source], { type: 'text/plain' })
  const html = new Blob([tableAsHtml(source)], { type: 'text/html' })
  return navigator.clipboard.write([new ClipboardItem({ 'text/plain': text, 'text/html': html })])
}

const COPIED_FOR_MS = 2000

interface Props {
  children: ReactNode
  node?: { position?: Position }
  blockId?: string
}

function Table({ children, node, blockId }: Props) {
  const { t } = useTranslation()
  const [justCopied, flashCopied] = useTemporaryValue(false, COPIED_FOR_MS)
  const warn = (key: string) => window.toast?.error(t(key))

  /** The table source, or undefined after telling the user it cannot be read. */
  const source = () => {
    const found = extractTableMarkdown(blockId ?? '', node?.position)
    if (!found) warn('message.error.table.invalid')
    return found || undefined
  }

  const onCopy = async () => {
    const markdown = source()
    if (!markdown) return
    try {
      await copyTable(markdown)
      flashCopied(true)
    } catch (error) {
      log.error('Failed to copy table to clipboard', { error })
      warn('message.copy.failed')
    }
  }

  const onExport = async () => {
    const markdown = source()
    if (!markdown) return
    try {
      if (await exportTableToExcel(markdown)) window.toast?.success(t('message.success.excel.export'))
    } catch (error) {
      log.error('Failed to export table to Excel', { error })
      warn('message.error.excel.export')
    }
  }

  const actions = [
    {
      label: t('common.copy'),
      run: onCopy,
      icon: justCopied ? <Check size={14} color="var(--color-primary)" /> : <CopyIcon size={14} />
    },
    { label: t('common.export.excel'), run: onExport, icon: <FileXls size={14} /> }
  ]

  return (
    <Frame className="table-wrapper">
      <table>{children}</table>
      <Toolbar className="table-toolbar">
        {actions.map(({ label, run, icon }) => (
          <Tooltip key={label} title={label} mouseEnterDelay={0.8}>
            <ToolbarButton role="button" aria-label={label} onClick={run}>
              {icon}
            </ToolbarButton>
          </Tooltip>
        ))}
      </Toolbar>
    </Frame>
  )
}

const Frame = styled.div`
  position: relative;
  .table-toolbar { opacity: 0; border-radius: 4px; transition: opacity 0.2s ease; transform: translateZ(0); will-change: opacity; }
  &:hover .table-toolbar { opacity: 1; }
`

const Toolbar = styled.div`
  /* top-right corner, above the table */
  position: absolute; top: 8px; right: 8px; z-index: 10;
  display: flex; gap: 4px;
`

const ToolbarButton = styled.div`
  display: flex; align-items: center; justify-content: center; width: 24px; height: 24px;
  border-radius: 4px; cursor: pointer; user-select: none; opacity: 1;
  color: var(--color-text-3); background-color: var(--color-background-mute);
  transition: all 0.2s ease; will-change: background-color, opacity;
  &:hover { background-color: var(--color-background-soft); }
`

export default memo(Table)
