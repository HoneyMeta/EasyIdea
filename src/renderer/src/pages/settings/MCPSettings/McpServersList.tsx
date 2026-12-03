import { loggerService } from '@logger'
import type { McpError } from '@modelcontextprotocol/sdk/types.js'
import { Plus } from '@phosphor-icons/react'
import { nanoid } from '@reduxjs/toolkit'
import SearchToggle from '@renderer/components/CollapsibleSearchBar'
import { Sortable, useDndReorder } from '@renderer/components/dnd'
import { EditIcon } from '@renderer/components/Icons'
import Scrollbar from '@renderer/components/Scrollbar'
import { useMCPServers } from '@renderer/hooks/useMCPServers'
import { useMCPServerTrust } from '@renderer/hooks/useMCPServerTrust'
import { useWorkspaceMcpServers } from '@renderer/hooks/useWorkspaceMcpServers'
import { mergeWorkspaceMcpServers } from '@renderer/services/WorkspaceMcpConfigService'
import { isBuiltinMCPServer, type MCPServer } from '@renderer/types'
import { formatMcpError } from '@renderer/utils/error'
import { matchKeywordsInString } from '@renderer/utils/match'
import { Button, Dropdown, Empty, Typography } from 'antd'
import type { FC, ReactNode } from 'react'
import { startTransition, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'

import { SettingTitle as Title } from '..'
import AddMcpServerModal from './AddMcpServerModal'
import EditMcpJsonPopup from './EditMcpJsonPopup'
import { askToRemove, failureDialog, isWorkspaceServer, notice, refuseWorkspace } from './feedback'
import RuntimesButton from './InstallNpxUv'
import McpServerCard from './McpServerCard'

const log = loggerService.withContext('McpServersList')

/** Where the list remembers how far it was scrolled, for this session. */
const SCROLL_KEY = 'mcp-list-scroll'

const pageOf = (server: MCPServer) => `/settings/mcp/settings/${encodeURIComponent(server.id)}`
const openSite = (url: string) => window.open(url, '_blank')

/** A stdio server with nothing filled in, as "create" adds it. */
const blankServer = (): MCPServer => ({
  id: nanoid(),
  name: `new-mcp-${nanoid(6)}`,
  type: 'stdio',
  command: '',
  args: [],
  env: {},
  isActive: false,
  timeout: 60,
  installSource: 'manual'
})

/** Every whitespace-separated word must appear in the name, description or tags. */
function matching(servers: MCPServer[], query: string): MCPServer[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return servers
  const haystack = (server: MCPServer) =>
    [server.name, server.description || '', server.tags?.join(' ') || ''].join(' ')
  return servers.filter((server) => matchKeywordsInString(words, haystack(server)))
}

const sortableLayout = {
  layout: 'list',
  horizontal: false,
  gap: '12px',
  listStyle: { display: 'flex', flexDirection: 'column', width: '100%' },
  itemStyle: { width: '100%' },
  restrictions: { scrollableAncestor: true },
  useDragOverlay: true,
  showGhost: true
} as const

const css = {
  section: 'flex flex-col gap-2',
  sectionHead: 'flex items-center justify-between gap-3',
  page: 'flex w-full flex-1 flex-col gap-[15px] p-5 pt-[15px]',
  header: 'flex w-full items-center justify-between',
  actions: 'flex items-center gap-2'
}
const ROUND = { borderRadius: 20 }
const TITLE_GAP = { gap: 6 }

const Section: FC<{ title: string; aside?: ReactNode; children: ReactNode }> = ({ title, aside, children }) => (
  <div className={css.section}>
    <div className={css.sectionHead}>
      <div className="font-semibold text-[13px] text-[var(--color-text-2)]">{title}</div>
      {aside}
    </div>
    {children}
  </div>
)

/** The MCP server list: built-in, the user's own (drag to reorder) and those from the workspace .mcp.json. */
const ServerList: FC = () => {
  const { t } = useTranslation()
  const go = useNavigate()
  const store = useMCPServers()
  const { mcpServers, userMcpServers } = store
  const workspace = useWorkspaceMcpServers()
  const trust = useMCPServerTrust()
  const [words, setWords] = useState('')
  const [versions, setVersions] = useState<Record<string, string | null>>({})
  const [busyIds, setBusyIds] = useState<string[]>([])
  const [importing, setImporting] = useState<{ open: boolean; method: 'json' | 'dxt' }>({ open: false, method: 'json' })
  const scroller = useRef<HTMLDivElement>(null)

  const workspaceOnly = useMemo(
    () => mergeWorkspaceMcpServers(mcpServers, workspace.workspaceMcpServers).filter(isWorkspaceServer),
    [mcpServers, workspace.workspaceMcpServers]
  )
  const shown = useMemo(
    () => ({
      builtin: matching(store.builtinMcpServers, words),
      user: matching(userMcpServers, words),
      workspace: matching(workspaceOnly, words)
    }),
    [store.builtinMcpServers, userMcpServers, workspaceOnly, words]
  )

  const reorder = useDndReorder({
    originalList: userMcpServers,
    filteredList: shown.user,
    onUpdate: store.updateMcpServers,
    itemKey: 'id'
  })

  useEffect(() => {
    const element = scroller.current
    if (element === null) return
    const saved = sessionStorage.getItem(SCROLL_KEY)
    if (saved) element.scrollTop = Number(saved)
    const remember = () => sessionStorage.setItem(SCROLL_KEY, String(element.scrollTop))
    element.addEventListener('scroll', remember)
    return () => element.removeEventListener('scroll', remember)
  }, [])

  /** Asks a running server for its version; a server that does not answer shows none. */
  const readVersion = async (server: MCPServer) => {
    if (server.isActive !== true) return
    const answer = await window.api.mcp.getServerVersion(server).catch(() => null)
    setVersions((known) => ({ ...known, [server.id]: answer }))
  }

  useEffect(() => {
    for (const server of [...mcpServers, ...workspaceOnly]) void readVersion(server)
  }, [mcpServers, workspaceOnly])

  /** Switching on only marks the server active (after the trust prompt) and asks for its version. */
  const setRunning = async (server: MCPServer, on: boolean) => {
    if (isWorkspaceServer(server)) {
      refuseWorkspace()
      return
    }
    const target = on ? await trust.ensureServerTrusted(server) : server
    if (!target) return

    setBusyIds((ids) => [...ids, target.id])
    log.silly('toggle activate', { serverId: target.id, active: on })
    try {
      if (on) await readVersion({ ...target, isActive: true })
      else {
        await window.api.mcp.stopServer(target)
        setVersions((known) => ({ ...known, [target.id]: null }))
      }
      store.updateMCPServer({ ...target, isActive: on })
    } catch (failure) {
      failureDialog('settings.mcp.startError', formatMcpError(failure as McpError))
      store.updateMCPServer({ ...target, isActive: target.isActive })
    } finally {
      setBusyIds((ids) => ids.filter((id) => id !== target.id))
    }
  }

  const createBlank = () => {
    const server = blankServer()
    store.addMCPServer(server)
    go(pageOf(server))
  }

  const card = (server: MCPServer) => (
    <McpServerCard
      key={server.id}
      server={server}
      version={versions[server.id]}
      busy={busyIds.includes(server.id)}
      builtin={isBuiltinMCPServer(server)}
      fromWorkspace={isWorkspaceServer(server)}
      actions={{
        setRunning: (on) => setRunning(server, on),
        remove: () => askToRemove(server, store.deleteMCPServer),
        open: () => go(pageOf(server)),
        visit: openSite
      }}
    />
  )

  const importWith = (method: 'json' | 'dxt') => () => setImporting({ open: true, method })
  const closeImport = () => setImporting((now) => ({ ...now, open: false }))
  const addMenu = [
    { key: 'manual', label: t('settings.mcp.addServer.create'), onClick: createBlank },
    { key: 'json', label: t('settings.mcp.addServer.importFrom.json'), onClick: importWith('json') },
    { key: 'dxt', label: t('settings.mcp.addServer.importFrom.dxt'), onClick: importWith('dxt') }
  ]

  const searching = words.trim() !== ''
  const heading = t('settings.mcp.newServer')
  const searchTip = t('settings.mcp.search.tooltip')
  const searchHint = t('settings.mcp.search.placeholder')
  const search = (text: string) => startTransition(() => setWords(text))
  const nothing = shown.builtin.length + shown.user.length + shown.workspace.length === 0
  const emptyText = mcpServers.length === 0 ? t('settings.mcp.noServers') : t('common.no_results')
  const userTitle = t('settings.mcp.section.user')

  let userSection: ReactNode = null
  if (searching && shown.user.length > 0) userSection = <Section title={userTitle}>{shown.user.map(card)}</Section>
  if (!searching && userMcpServers.length > 0) {
    userSection = (
      <Section title={userTitle}>
        <Sortable {...sortableLayout} items={shown.user} itemKey="id" onSortEnd={reorder.onSortEnd} renderItem={card} />
      </Section>
    )
  }

  return (
    <Scrollbar
      ref={scroller}
      className={css.page}
      style={{ height: 'calc(100vh - var(--navbar-height))', overflowY: 'auto' }}>
      <div className={css.header}>
        <Title style={TITLE_GAP}>
          <span>{heading}</span>
          <SearchToggle style={ROUND} tooltip={searchTip} placeholder={searchHint} onSearch={search} />
        </Title>
        <div className={css.actions}>
          <RuntimesButton mini />
          <Button shape="round" type="default" icon={<EditIcon size={14} />} onClick={() => EditMcpJsonPopup.show()}>
            {t('common.edit')}
          </Button>
          <Dropdown trigger={['click']} placement="bottomRight" menu={{ items: addMenu }}>
            <Button shape="round" type="default" icon={<Plus size={16} />}>
              {t('common.add')}
            </Button>
          </Dropdown>
        </div>
      </div>

      {shown.builtin.length > 0 && (
        <Section title={t('settings.mcp.section.builtin')}>{shown.builtin.map(card)}</Section>
      )}
      {userSection}
      {shown.workspace.length > 0 && (
        <Section
          title={t('settings.mcp.section.workspace')}
          aside={
            workspace.configPath && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }} ellipsis={{ tooltip: workspace.configPath }}>
                {workspace.configPath}
              </Typography.Text>
            )
          }>
          {shown.workspace.map(card)}
        </Section>
      )}
      {nothing && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} style={{ marginTop: 20 }} />}

      <AddMcpServerModal
        open={importing.open}
        method={importing.method}
        known={mcpServers}
        onClose={closeImport}
        onAdded={(server) => {
          store.addMCPServer(server)
          closeImport()
          notice.done('settings.mcp.addSuccess')
        }}
      />
    </Scrollbar>
  )
}

export default ServerList
