import { ArrowSquareOut, DownloadSimple, Funnel, Package } from '@phosphor-icons/react'
import { nanoid } from '@reduxjs/toolkit'
import { useMCPServers } from '@renderer/hooks/useMCPServers'
import {
  fetchMcpMarketplacePage,
  type McpMarketplacePage,
  mergeRegistryEntries
} from '@renderer/services/McpMarketplaceService'
import type { MCPServer } from '@renderer/types'
import type { McpRegistryEntry, McpRegistryInstallOption, McpRegistryPackageType } from '@shared/mcpMarketplace'
import { Alert, Button, Drawer, Empty, Input, Select, Space, Spin, Tag } from 'antd'
import type { FC } from 'react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'

import { SettingTitle } from '..'

const SEARCH_DEBOUNCE_MS = 250

type Sort = 'official' | 'updated' | 'name'
type PackageFilter = 'all' | McpRegistryPackageType

const PACKAGE_TYPES: { label: string; value: McpRegistryPackageType }[] = [
  { label: 'Remote', value: 'remote' },
  { label: 'npm', value: 'npm' },
  { label: 'PyPI', value: 'pypi' },
  { label: 'NuGet', value: 'nuget' },
  { label: 'OCI', value: 'oci' },
  { label: 'MCPB', value: 'mcpb' }
]

const css = {
  card: 'flex min-h-[184px] cursor-pointer flex-col gap-2.5 rounded-[var(--list-item-border-radius)] border-[0.5px] border-[var(--color-border)] bg-[var(--color-background)] px-4 py-3.5 hover:border-[var(--color-primary)] hover:shadow-[0_2px_8px_rgba(0,0,0,0.08)]',
  logoBox: 'flex h-7 w-7 items-center justify-center text-[var(--color-text-2)]',
  subtitle: 'truncate text-[var(--color-text-3)] text-xs',
  blurb: 'line-clamp-3 min-h-[62px] overflow-hidden text-[13px] text-[var(--color-text-2)] leading-[1.6]',
  option: 'rounded-xl border border-[var(--color-border)] bg-[var(--color-background-soft)] p-3',
  hint: 'mt-2 text-[var(--color-text-2)] text-xs'
}

/** Which installed server a registry entry already became: by registry id, else by name. */
function installedIndex(servers: MCPServer[]) {
  const index = new Map<string, MCPServer>()
  for (const server of servers) {
    if (server.searchKey?.startsWith('registry:')) index.set(server.searchKey.slice('registry:'.length), server)
    index.set(server.name, server)
  }
  return index
}

/** Each declared variable becomes an empty value to fill in (env for packages, headers for remotes). */
const blanks = (option: McpRegistryInstallOption) =>
  Object.fromEntries((option.environmentVariables ?? []).map((variable) => [variable.name, '']))

/** A new server for one install option of a registry entry; it starts inactive and untrusted. */
function serverFor(entry: McpRegistryEntry, option: McpRegistryInstallOption): MCPServer {
  const flavour = option.packageType === 'remote' ? [] : option.packageType === 'npm' ? ['npm'] : ['pypi']
  const shared = {
    id: nanoid(),
    name: entry.name,
    description: entry.description,
    provider: entry.official ? 'Official MCP Registry' : 'MCP Registry',
    providerUrl: entry.websiteUrl || entry.repositoryUrl,
    logoUrl: entry.iconUrl,
    tags: ['registry', ...flavour, ...(entry.official ? ['official'] : [])],
    isActive: false,
    installSource: 'registry' as const,
    isTrusted: false,
    installedAt: Date.now(),
    searchKey: `registry:${entry.id}`
  }
  const variables = blanks(option)
  const needsSetup = Object.keys(variables).length > 0
  const pinned = (separator: string) =>
    `${option.identifier || entry.name}${option.version ? `${separator}${option.version}` : ''}`

  if (option.packageType === 'remote') {
    return { ...shared, baseUrl: option.url, type: option.transportType, headers: variables, shouldConfig: needsSetup }
  }
  const launch =
    option.packageType === 'npm'
      ? { command: 'bunx', args: ['-y', pinned('@')] }
      : { command: 'uvx', args: [pinned('==')] }
  // only npm and PyPI packages take their settings as environment variables
  const takesEnv = option.packageType === 'npm' || option.packageType === 'pypi'
  return {
    ...shared,
    ...launch,
    registryUrl: option.registryBaseUrl,
    env: takesEnv ? variables : undefined,
    type: 'stdio',
    shouldConfig: takesEnv && needsSetup
  }
}

/** Servers of the public MCP registry, searchable and filterable, installed with one click per option. */
const McpMarketList: FC = () => {
  const { t } = useTranslation()
  const go = useNavigate()
  const store = useMCPServers()
  const [entries, setEntries] = useState<McpRegistryEntry[]>([])
  const [fetching, setFetching] = useState(false)
  const [search, setSearch] = useState('')
  const [order, setOrder] = useState<Sort>('official')
  const [kind, setKind] = useState<PackageFilter>('all')
  const [cursor, setCursor] = useState<string | null>(null)
  const [opened, setOpened] = useState<McpRegistryEntry | null>(null)

  const load = useCallback(
    async (fresh: boolean, after?: string | null) => {
      setFetching(true)
      try {
        const page: McpMarketplacePage = await fetchMcpMarketplacePage({
          cursor: fresh ? undefined : after || undefined,
          query: search,
          sort: order,
          packageType: kind
        })
        setEntries((shown) => (fresh ? page.entries : mergeRegistryEntries([...shown, ...page.entries])))
        setCursor(page.nextCursor)
      } catch (error) {
        window.toast.error((error as Error)?.message || t('settings.mcp.market.load_failed'))
      } finally {
        setFetching(false)
      }
    },
    [kind, order, search, t]
  )

  useEffect(() => {
    const timer = window.setTimeout(() => void load(true), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [load, kind, order, search])

  const installed = useMemo(() => installedIndex(store.mcpServers), [store.mcpServers])

  /** A filter change empties the list until the new first page arrives. */
  const restart =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      setEntries([])
      setCursor(null)
      set(value)
    }

  const install = (entry: McpRegistryEntry, option: McpRegistryInstallOption) => {
    if (!option.installable) {
      window.toast.info(option.unsupportedReason || t('settings.mcp.market.type_unsupported'))
      return
    }
    const previous = installed.get(entry.id) || installed.get(entry.name)
    const draft = serverFor(entry, option)
    if (previous) {
      store.updateMCPServer({
        ...previous,
        ...draft,
        id: previous.id,
        isActive: previous.isActive,
        installedAt: previous.installedAt || draft.installedAt
      })
    } else {
      store.addMCPServer(draft)
    }
    window.toast.success(t('settings.mcp.market.added_to_installed', { name: entry.title || entry.name }))
    go(`/settings/mcp/settings/${encodeURIComponent(previous?.id || draft.id)}`)
  }

  const badges = (entry: McpRegistryEntry) => (
    <>
      {entry.official && <Tag color="gold">Official</Tag>}
      {entry.version && <Tag color="blue">v{entry.version}</Tag>}
    </>
  )

  const card = (entry: McpRegistryEntry) => {
    const added = installed.has(entry.id) || installed.has(entry.name)
    return (
      <div key={entry.id} className={css.card} onClick={() => setOpened(entry)}>
        <div className="flex items-start gap-2.5">
          <div className={css.logoBox}>
            {entry.iconUrl ? (
              <img className="h-7 w-7 rounded-md object-cover" src={entry.iconUrl} alt={entry.name} />
            ) : (
              <Package size={18} />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-[15px] text-[var(--color-text-1)]">{entry.title || entry.name}</div>
            <div className={css.subtitle}>{entry.name}</div>
          </div>
          {added ? (
            <Tag color="success">{t('settings.mcp.market.installed')}</Tag>
          ) : (
            <Tag color="default">{t('settings.mcp.market.discoverable')}</Tag>
          )}
        </div>
        <div className={css.blurb}>{entry.description || t('settings.mcp.market.no_description')}</div>
        <div className="flex flex-wrap gap-1.5">
          {badges(entry)}
          {entry.installOptions.map((option) => (
            <Tag key={option.id} color={option.installable ? 'geekblue' : 'default'}>
              {option.label}
            </Tag>
          ))}
        </div>
        <div className="flex justify-end">
          <Button
            size="small"
            type="link"
            onClick={(event) => {
              event.stopPropagation()
              setOpened(entry)
            }}>
            {t('settings.mcp.market.view_details')}
          </Button>
        </div>
      </div>
    )
  }

  const optionCard = (entry: McpRegistryEntry, option: McpRegistryInstallOption) => {
    const variables = option.environmentVariables ?? []
    return (
      <div key={option.id} className={css.option}>
        <div className="flex justify-between gap-3">
          <div>
            <div className="font-semibold text-sm">{option.label}</div>
            {option.commandPreview && (
              <div className="mt-1 break-all text-[var(--color-text-3)] text-xs">{option.commandPreview}</div>
            )}
          </div>
          <Button
            type={option.installable ? 'primary' : 'default'}
            disabled={!option.installable}
            onClick={() => install(entry, option)}>
            {option.installable ? t('settings.mcp.market.install') : t('settings.mcp.market.unsupported')}
          </Button>
        </div>
        {variables.length > 0 && (
          <div className={css.hint}>
            {t('settings.mcp.market.need_config', { vars: variables.map((variable) => variable.name).join(', ') })}
          </div>
        )}
        {!option.installable && option.unsupportedReason && <div className={css.hint}>{option.unsupportedReason}</div>}
      </div>
    )
  }

  const siteButton = (url: string | undefined, label: string) =>
    url ? (
      <Button type="link" icon={<ArrowSquareOut size={14} />} onClick={() => window.open(url, '_blank')}>
        {label}
      </Button>
    ) : null

  return (
    <>
      <SettingTitle style={{ marginBottom: 10 }}>{t('settings.mcp.findMore')}</SettingTitle>
      <div className="mb-3 grid gap-3" style={{ gridTemplateColumns: 'minmax(220px, 1fr) 160px 150px' }}>
        <Input.Search
          allowClear
          value={search}
          placeholder={t('settings.mcp.market.search_placeholder')}
          onChange={(event) => restart(setSearch)(event.target.value)}
        />
        <Select
          value={kind}
          style={{ width: 160 }}
          suffixIcon={<Funnel size={14} />}
          onChange={restart(setKind)}
          options={[{ label: t('settings.mcp.market.type_all'), value: 'all' }, ...PACKAGE_TYPES]}
        />
        <Select
          value={order}
          style={{ width: 150 }}
          onChange={restart(setOrder)}
          options={[
            { label: t('settings.mcp.market.sort_official'), value: 'official' },
            { label: t('settings.mcp.market.sort_updated'), value: 'updated' },
            { label: t('settings.mcp.market.sort_name'), value: 'name' }
          ]}
        />
      </div>

      <Alert
        type="info"
        style={{ marginBottom: 12, borderRadius: 'var(--list-item-border-radius)' }}
        message={t('settings.mcp.market.registry_title')}
        description={t('settings.mcp.market.registry_description')}
      />

      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))' }}>
        {entries.map(card)}
      </div>

      {!fetching && entries.length === 0 && (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('settings.mcp.market.no_entries')} />
      )}

      <div className="flex justify-center py-[18px]">
        {fetching && <Spin />}
        {!fetching && cursor && (
          <Button icon={<DownloadSimple size={14} />} onClick={() => void load(false, cursor)}>
            {t('settings.mcp.market.load_more')}
          </Button>
        )}
      </div>

      <Drawer
        width={560}
        open={Boolean(opened)}
        onClose={() => setOpened(null)}
        title={opened ? opened.title || opened.name : t('settings.mcp.market.detail_title')}>
        {opened && (
          <div className="flex flex-col gap-3.5">
            <p>{opened.description || t('settings.mcp.market.no_description')}</p>
            <Space wrap>{badges(opened)}</Space>
            <div className="flex gap-2">
              {siteButton(opened.websiteUrl, t('settings.mcp.market.website'))}
              {siteButton(opened.repositoryUrl, t('settings.mcp.market.repository'))}
            </div>
            <div className="flex flex-col gap-3">
              {opened.installOptions.map((option) => optionCard(opened, option))}
            </div>
          </div>
        )}
      </Drawer>
    </>
  )
}

export default McpMarketList
