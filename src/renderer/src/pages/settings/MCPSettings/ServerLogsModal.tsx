import { loggerService } from '@logger'
import Scrollbar from '@renderer/components/Scrollbar'
import type { MCPServer } from '@renderer/types'
import type { MCPServerLogEntry } from '@shared/config/types'
import { Modal, Tag, Typography } from 'antd'
import type { FC } from 'react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

const log = loggerService.withContext('McpServerLogs')

/** How many log lines the page keeps per server. */
const KEEP = 200

type Entry = MCPServerLogEntry & { serverId?: string }

const DIALOG = {
  centered: true,
  footer: null,
  width: 720,
  transitionName: 'animation-move-down',
  styles: { body: { maxHeight: '70vh', minHeight: '40vh', overflowY: 'auto' as const } }
}

const LEVEL_COLOR: Record<string, string> = {
  error: 'red',
  stderr: 'red',
  warn: 'orange',
  info: 'blue',
  stdout: 'blue'
}

/**
 * The log of one server: live lines from the main process (only this server's) plus the
 * history it keeps, read on demand.
 */
export function useServerLogs(server: MCPServer) {
  const [entries, setEntries] = useState<Entry[]>([])

  useEffect(() => {
    setEntries([])
    const unsubscribe = window.api.mcp.onServerLog((entry: Entry) => {
      if (entry.serverId && entry.serverId !== server.id) return
      setEntries((kept) => [...kept, entry].slice(-KEEP))
    })
    return () => unsubscribe?.()
  }, [server.id])

  const loadHistory = useCallback(async () => {
    try {
      setEntries(await window.api.mcp.getServerLogs(server))
    } catch (error) {
      log.warn('Failed to load server logs', error as Error)
    }
  }, [server])

  return { entries, loadHistory }
}

interface Props {
  open: boolean
  logs: Entry[]
  onClose: () => void
  onOpened: () => void
}

const ServerLogsModal: FC<Props> = ({ open, logs, onClose, onOpened }) => {
  const { t } = useTranslation()
  const heading = t('settings.mcp.logs', 'Server Logs')
  return (
    <Modal
      {...DIALOG}
      title={heading}
      open={open}
      onCancel={onClose}
      afterOpenChange={(visible) => visible && onOpened()}>
      <Scrollbar className="flex flex-col gap-3 pt-[5px] pb-[15px]">
        {logs.length === 0 && (
          <Typography.Text type="secondary">{t('settings.mcp.noLogs', 'No logs yet')}</Typography.Text>
        )}
        {logs.map((entry, index) => (
          <div
            key={`${entry.timestamp}-${index}`}
            className="rounded-lg border border-[var(--color-border,rgba(255,255,255,0.08))] bg-[var(--color-background-mute,#1f1f1f)] px-3 py-2.5 text-[var(--color-text-1,#e6e6e6)]">
            <div className="flex items-baseline gap-2">
              <span className="text-[var(--color-text-3,#9aa2b1)] text-xs">
                {new Date(entry.timestamp).toLocaleTimeString()}
              </span>
              <Tag color={LEVEL_COLOR[entry.level] ?? 'default'}>{entry.level}</Tag>
              <Typography.Text>{entry.message}</Typography.Text>
            </div>
            {entry.data && (
              <pre className="mt-1.5 mb-0 whitespace-pre-wrap break-words rounded-md border border-[var(--color-border,rgba(255,255,255,0.08))] bg-[var(--color-bg-3,#111418)] p-2 text-[var(--color-text-1,#e6e6e6)] text-xs">
                {typeof entry.data === 'string' ? entry.data : JSON.stringify(entry.data, null, 2)}
              </pre>
            )}
          </div>
        ))}
      </Scrollbar>
    </Modal>
  )
}

export default ServerLogsModal
