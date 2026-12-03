import { loggerService } from '@logger'
import type { McpError } from '@modelcontextprotocol/sdk/types.js'
import { FloppyDisk } from '@phosphor-icons/react'
import { DeleteIcon } from '@renderer/components/Icons'
import Scrollbar from '@renderer/components/Scrollbar'
import { useTheme } from '@renderer/context/ThemeProvider'
import { useMCPServers } from '@renderer/hooks/useMCPServers'
import { useMCPServerTrust } from '@renderer/hooks/useMCPServerTrust'
import { useWorkspaceMcpServers } from '@renderer/hooks/useWorkspaceMcpServers'
import { mergeWorkspaceMcpServers } from '@renderer/services/WorkspaceMcpConfigService'
import { isBuiltinMCPServer, type MCPPrompt, type MCPResource, type MCPServer, type MCPTool } from '@renderer/types'
import { formatMcpError } from '@renderer/utils/error'
import type { TabsProps } from 'antd'
import { Alert, Badge, Button, Empty, Form, Switch, Tabs } from 'antd'
import type { FC, ReactNode } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router'
import styled from 'styled-components'

import { SettingContainer, SettingDivider, SettingGroup, SettingTitle } from '..'
import { askToRemove, failureDialog, isWorkspaceServer, messageOf, notice, refuseWorkspace } from './feedback'
import MCPDescription from './McpDescription'
import MCPPromptsSection from './McpPrompt'
import MCPResourcesSection from './McpResource'
import MCPToolsSection from './McpTool'
import ServerForm, { type RegistryState } from './ServerForm'
import ServerLogsModal, { useServerLogs } from './ServerLogsModal'
import {
  type EditedServer,
  fromFormValues,
  isCustomRegistry,
  mirrorsFor,
  type ServerFormValues,
  toFormValues
} from './serverValues'

const log = loggerService.withContext('McpSettings')

type Tab = 'settings' | 'description' | 'tools' | 'prompts' | 'resources'

/** What a running server offers; empty while it is off. */
type Offer = { tools: MCPTool[]; prompts: MCPPrompt[]; resources: MCPResource[] }

const NO_OFFER: Offer = { tools: [], prompts: [], resources: [] }
const CUSTOM = 'custom'
const counted = (label: string, items: unknown[]) => (items.length > 0 ? `${label} (${items.length})` : label)
const row = (gap: string) => `flex items-center ${gap}`

/** The bordered panel every server page (and the "not found" note) sits in. */
const Frame: FC<{ children: ReactNode }> = ({ children }) => {
  const theme = useTheme().theme
  return (
    <SettingContainer theme={theme} style={{ backgroundColor: 'transparent', paddingTop: 55, width: '100%' }}>
      <SettingGroup style={{ borderRadius: 'var(--list-item-border-radius)', marginBottom: 0 }}>
        {children}
      </SettingGroup>
    </SettingContainer>
  )
}

/** The page of one MCP server (/settings/mcp/settings/:serverId), user, built-in or from the workspace. */
const McpSettings: FC = () => {
  const { t } = useTranslation()
  const params = useParams<{ serverId: string }>()
  const wanted = params.serverId ? decodeURIComponent(params.serverId) : ''
  const servers = useMCPServers().mcpServers
  const workspace = useWorkspaceMcpServers()
  const server = useMemo(
    () => mergeWorkspaceMcpServers(servers, workspace.workspaceMcpServers).find((candidate) => candidate.id === wanted),
    [wanted, servers, workspace.workspaceMcpServers]
  )

  return (
    <Scrollbar style={{ height: 'calc(100vh - var(--navbar-height))' }}>
      {server ? (
        <ServerPage key={server.id} server={server} configPath={workspace.configPath} />
      ) : (
        <Frame>
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('settings.mcp.notFound', 'MCP not found')} />
        </Frame>
      )}
    </Scrollbar>
  )
}

const ServerPage: FC<{ server: MCPServer; configPath?: string }> = ({ server, configPath }) => {
  const { t } = useTranslation()
  const leave = useNavigate()
  const store = useMCPServers()
  const trust = useMCPServerTrust()
  const [form] = Form.useForm<ServerFormValues>()
  const logs = useServerLogs(server)
  const locked = isWorkspaceServer(server)
  const running = server.isActive

  const [transport, setTransport] = useState<MCPServer['type']>('stdio')
  const [registry, setRegistry] = useState<RegistryState>({ custom: false, customUrl: '' })
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [busy, setBusy] = useState(false)
  const [tab, setTab] = useState<Tab>('settings')
  const [offer, setOffer] = useState<Offer>(NO_OFFER)
  const [version, setVersion] = useState<string | null>(null)
  const [logsOpen, setLogsOpen] = useState(false)
  const command: string | undefined = Form.useWatch('command', form)
  const mirrors = transport === 'stdio' ? mirrorsFor(command) : undefined

  // the form follows the stored server, also after a change made elsewhere on the page
  useEffect(() => {
    const values = toFormValues(server)
    setTransport(values.transport)
    if (server.command && server.registryUrl) {
      const custom = isCustomRegistry(server.registryUrl, mirrorsFor(server.command))
      setRegistry({ custom, customUrl: custom ? server.registryUrl : '' })
    }
    form.setFieldsValue(values)
  }, [server, form])

  // a running server: read what it offers, each list on its own so one failure leaves the others
  useEffect(() => {
    if (running) {
      const api = window.api.mcp
      const keep =
        <K extends keyof Offer>(key: K) =>
        (items: Offer[K]) =>
          setOffer((now) => ({ ...now, [key]: items }))
      setBusy(true)
      api
        .listTools(server)
        .then(keep('tools'), () => keep('tools')([]))
        .finally(() => setBusy(false))
      api.listPrompts(server).then(keep('prompts'), () => keep('prompts')([]))
      api.listResources(server).then(keep('resources'), () => keep('resources')([]))
      api.getServerVersion(server).then(setVersion, () => setVersion(null))
      void logs.loadHistory()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server.id, running])

  /** Everything a server offers, read in a fixed order; throws when it does not answer. */
  const readOffer = async (target: MCPServer) => {
    const api = window.api.mcp
    const tools = await api.listTools(target)
    const prompts = await api.listPrompts(target)
    const resources = await api.listResources(target)
    const answer = await api.getServerVersion(target)
    setOffer({ tools, prompts, resources })
    setVersion(answer)
  }

  /**
   * Saves the form; a running server is restarted with it. Fields that are not on screen (the
   * registry of a command without mirrors, say) are left out and so cleared. Resolves to the saved
   * server, or null when nothing was saved.
   */
  const save = async (): Promise<MCPServer | null> => {
    if (locked) {
      refuseWorkspace()
      return null
    }
    setSaving(true)
    try {
      const next: EditedServer = fromFormValues(server, await form.validateFields())
      if (running) {
        try {
          await window.api.mcp.restartServer(next as MCPServer)
        } catch (failure) {
          store.updateMCPServer({ ...next, isActive: false })
          failureDialog('settings.mcp.updateError', messageOf(failure))
          return null
        }
      }
      const saved: MCPServer = { ...next, isActive: running }
      store.updateMCPServer(saved)
      notice.done('settings.mcp.updateSuccess')
      setDirty(false)
      return saved
    } catch (failure) {
      log.error('Failed to save MCP server settings:', failure as Error)
      return null
    } finally {
      setSaving(false)
    }
  }

  const setRunning = async (on: boolean) => {
    if (locked) {
      refuseWorkspace()
      return
    }
    let base = server
    if (on && dirty) {
      // unsaved edits are saved first and the saved server is the one started
      const saved = await save()
      if (!saved) return
      base = saved
    }
    const valid = await form.validateFields().then(
      () => true,
      () => false
    )
    const target = valid && (on ? await trust.ensureServerTrusted(base) : base)
    if (!target) return

    setBusy(true)
    try {
      if (on) await readOffer(target)
      else {
        await window.api.mcp.stopServer(target)
        setVersion(null)
      }
      store.updateMCPServer({ ...target, isActive: on })
    } catch (failure) {
      failureDialog('settings.mcp.startError', formatMcpError(failure as McpError))
      store.updateMCPServer({ ...target, isActive: target.isActive })
    } finally {
      setBusy(false)
    }
  }

  /** Adds or removes a tool name in one of the server's per-tool lists. */
  const flagTool = (list: 'disabledTools' | 'disabledAutoApproveTools', tool: MCPTool, allowed: boolean) => {
    if (locked) {
      refuseWorkspace()
      return
    }
    const names = server[list] ?? []
    const without = names.filter((name) => name !== tool.name)
    store.updateMCPServer({
      ...server,
      [list]: allowed ? without : names.includes(tool.name) ? names : [...names, tool.name]
    })
  }

  const pickRegistry = (url: string) => {
    if (url === CUSTOM) {
      setRegistry((now) => ({ ...now, custom: true }))
      return
    }
    setRegistry({ custom: false, customUrl: '' })
    if (mirrorsFor(form.getFieldValue('command') || '')) form.setFieldValue('registryUrl', url)
    setDirty(true)
  }

  const typeRegistry = (url: string) => {
    setRegistry({ custom: true, customUrl: url })
    form.setFieldValue('registryUrl', url)
    setDirty(true)
  }

  const general = (
    <ServerForm
      form={form}
      server={server}
      transport={transport}
      mirrors={mirrors}
      registry={registry}
      readOnly={locked}
      onTransport={setTransport}
      onEdited={() => setDirty(true)}
      onPickRegistry={pickRegistry}
      onCustomRegistry={typeRegistry}
    />
  )
  const tools = (
    <MCPToolsSection
      tools={offer.tools}
      server={server}
      readOnly={locked}
      onUse={(tool, on) => flagTool('disabledTools', tool, on)}
      onAutoApprove={(tool, on) => flagTool('disabledAutoApproveTools', tool, on)}
    />
  )

  const tabs: NonNullable<TabsProps['items']> = [
    { key: 'settings', label: t('settings.mcp.tabs.general'), children: general }
  ]
  const about = server.searchKey
  if (about)
    tabs.push({
      key: 'description',
      label: t('settings.mcp.tabs.description'),
      children: <MCPDescription searchKey={about} />
    })
  if (running) {
    tabs.push({ key: 'tools', label: counted(t('settings.mcp.tabs.tools'), offer.tools), children: tools })
    tabs.push({
      key: 'prompts',
      label: counted(t('settings.mcp.tabs.prompts'), offer.prompts),
      children: <MCPPromptsSection prompts={offer.prompts} />
    })
    tabs.push({
      key: 'resources',
      label: counted(t('settings.mcp.tabs.resources'), offer.resources),
      children: <MCPResourcesSection resources={offer.resources} />
    })
  }

  const viewLogs = t('settings.mcp.logs', 'View Logs')
  const readOnlyTitle = t('settings.mcp.workspaceReadonly', '工作区导入 MCP 为只读')

  return (
    <>
      <Frame>
        <SettingTitle>
          <div className={`mr-2.5 justify-between ${row('gap-[5px]')}`}>
            <div className={row('gap-2')}>
              <span className="text-nowrap font-medium text-sm">{server.name}</span>
              {version ? <VersionBadge color="blue" count={version} /> : null}
            </div>
            <Button size="small" onClick={() => setLogsOpen(true)}>
              {viewLogs}
            </Button>
            <Button
              danger
              type="text"
              disabled={locked || isBuiltinMCPServer(server)}
              icon={<DeleteIcon className="lucide-custom" size={14} />}
              onClick={() => askToRemove(server, store.deleteMCPServer, () => leave('/settings/mcp'))}
            />
          </div>
          <div className={row('gap-4')}>
            <Switch key={server.id} value={running} loading={busy} disabled={locked} onChange={setRunning} />
            <Button
              type="primary"
              shape="round"
              icon={<FloppyDisk size={14} />}
              loading={saving}
              disabled={locked || !dirty || tab !== 'settings'}
              onClick={save}>
              {t('common.save')}
            </Button>
          </div>
        </SettingTitle>
        <SettingDivider />
        {locked ? (
          <Alert
            showIcon
            type="info"
            style={{ marginBottom: 12 }}
            message={readOnlyTitle}
            description={
              configPath ||
              t('settings.mcp.workspaceReadonlyDescription', '当前服务器来自工作区 .mcp.json，仅支持查看。')
            }
          />
        ) : null}
        <Tabs
          items={tabs}
          onChange={(key) => setTab(key as Tab)}
          style={{ backgroundColor: 'transparent', marginTop: 8 }}
        />
      </Frame>
      <ServerLogsModal
        open={logsOpen}
        logs={logs.entries}
        onClose={() => setLogsOpen(false)}
        onOpened={logs.loadHistory}
      />
    </>
  )
}

/** The version pill next to the server name. */
const VersionBadge = styled(Badge)`
  .ant-badge-count {
    height: 18px;
    min-width: 18px;
    padding: 0 6px;
    border-radius: 9px;
    line-height: 18px;
    font-size: 11px;
    font-weight: 500;
    color: #fff;
    background: var(--color-primary);
    box-shadow: 0 1px 2px rgb(0 0 0 / 10%);
  }
`

export default McpSettings
