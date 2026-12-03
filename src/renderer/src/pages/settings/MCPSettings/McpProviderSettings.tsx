import { loggerService } from '@logger'
import { ArrowSquareUpRight, Check, Plus } from '@phosphor-icons/react'
import SearchToggle from '@renderer/components/CollapsibleSearchBar'
import Scrollbar from '@renderer/components/Scrollbar'
import db from '@renderer/databases'
import { useMCPServers } from '@renderer/hooks/useMCPServers'
import type { MCPServer } from '@renderer/types'
import { Button, Divider, Input } from 'antd'
import Link from 'antd/es/typography/Link'
import type { FC } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SettingHelpLink as HelpLink, SettingHelpTextRow as HelpRow, SettingSubtitle as Subtitle } from '..'
import { messageOf, notice } from './feedback'
import { keepToken, type McpSyncSource, readToken } from './providers/common'
import { getProviderDisplayName } from './providers/config'

const log = loggerService.withContext('McpProviderSettings')

/** The Dexie settings row where the last fetched list of a provider is kept. */
const savedListId = (source: McpSyncSource) => `mcp:provider:${source.key}:servers`

/** Servers with a logo first, then by name. */
const byLogoThenName = (a: MCPServer, b: MCPServer) =>
  Number(!a.logoUrl) - Number(!b.logoUrl) || a.name.localeCompare(b.name)

const mentions = (server: MCPServer, needle: string) =>
  server.name.toLowerCase().includes(needle) || !!server.description?.toLowerCase().includes(needle)

const css = {
  offer:
    'flex items-center justify-between rounded-lg border border-[var(--color-border)] bg-[var(--color-background)] px-4 py-3 hover:border-[var(--color-primary)]',
  identity: 'flex flex-1 items-center gap-3',
  logo: 'flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-md bg-gray-100 dark:bg-gray-800',
  text: 'flex min-w-0 flex-1 flex-col',
  header: 'flex items-center justify-between',
  brand: 'flex items-center',
  list: 'mt-2 flex flex-col gap-3'
}
const PAGE_STYLE = {
  height: 'calc(100vh - var(--navbar-height))',
  padding: 20,
  display: 'flex',
  flexDirection: 'column'
} as const
const GAP_LEFT = { marginLeft: 10 }
const ROUND = { borderRadius: 20 }

const OfferedServer: FC<{ server: MCPServer; added: boolean; onAdd: () => void }> = ({ server, added, onAdd }) => (
  <div className={css.offer}>
    <div className={css.identity}>
      {server.logoUrl ? (
        <div className={css.logo}>
          <img className="h-full w-full object-cover" src={server.logoUrl} alt={server.name} />
        </div>
      ) : null}
      <div className={css.text}>
        <div className="mb-1 font-medium text-sm">{server.name}</div>
        <div className="text-[var(--color-text-secondary)] text-xs">{server.description}</div>
      </div>
    </div>
    <Button disabled={added} icon={added ? <Check size={14} /> : <Plus size={14} />} onClick={onAdd} style={GAP_LEFT} />
  </div>
)

interface Props {
  provider: McpSyncSource
  /** Every server the user has now; offered servers with one of their ids show as added. */
  existingServers: MCPServer[]
}

/** One MCP marketplace: its API token, the "fetch servers" action and the servers it offers. */
const McpProviderSettings: FC<Props> = ({ provider, existingServers: known }) => {
  const { t } = useTranslation()
  const { addMCPServer: add } = useMCPServers()
  const [token, setToken] = useState('')
  const [offered, setOffered] = useState<MCPServer[]>([])
  const [fetching, setFetching] = useState(false)
  const [filter, setFilter] = useState('')

  useEffect(() => setToken(readToken(provider) || ''), [provider])

  useEffect(() => {
    let current = true
    db.settings
      .get(savedListId(provider))
      .then((row) => current && setOffered(row?.value || []))
      .catch((failure) => {
        log.error('Could not read the saved server list', failure as Error)
        if (current) setOffered([])
      })
    return () => {
      current = false
    }
  }, [provider])

  const ordered = useMemo(() => [...offered].sort(byLogoThenName), [offered])
  const visible = useMemo(() => {
    const needle = filter.trim().toLowerCase()
    return needle ? ordered.filter((server) => mentions(server, needle)) : ordered
  }, [ordered, filter])

  const typeToken = (value: string) => {
    setToken(value)
    if (value.trim()) keepToken(provider, value)
  }

  const fetchServers = async () => {
    if (token.trim() === '') {
      notice.failed('settings.mcp.sync.tokenRequired', { defaultValue: 'API Token is required' })
      return
    }
    setFetching(true)
    try {
      keepToken(provider, token)
      const answer = await provider.sync(token, known)
      if (answer.success === false) {
        window.toast.error(answer.message)
        return
      }
      const list = answer.allServers || []
      setOffered(list)
      await db.settings.put({ id: savedListId(provider), value: list })
      notice.done('settings.mcp.fetch.success', { defaultValue: 'Successfully fetched MCP servers' })
    } catch (failure) {
      log.error('Fetching the provider list failed', failure as Error)
      const reason = messageOf(failure)
      window.toast.error(`${t('settings.mcp.sync.error')}: ${reason}`)
    } finally {
      setFetching(false)
    }
  }

  const isAdded = (server: MCPServer) => known.some((existing) => existing.id === server.id)
  const text = {
    name: getProviderDisplayName(provider, t),
    fetch: t('settings.mcp.fetch.button', 'Fetch Servers'),
    keyLabel: t('settings.provider.api_key.label'),
    keyHint: t('settings.mcp.sync.tokenPlaceholder', 'Enter API token here'),
    getKey: t('settings.provider.get_api_key'),
    listTitle: t('settings.mcp.servers', 'Available MCP Servers'),
    searchTip: t('settings.mcp.search.tooltip', 'Search servers'),
    searchHint: t('settings.mcp.search.placeholder', 'Search servers...')
  }

  return (
    <Scrollbar style={PAGE_STYLE}>
      <div className={css.header}>
        <div className={css.brand}>
          <span className="-mr-0.5 font-medium text-sm">{text.name}</span>
          {provider.discoverUrl ? (
            <Link href={provider.discoverUrl} target="_blank" style={{ display: 'flex' }}>
              <Button size="small" type="text">
                <ArrowSquareUpRight size={14} />
              </Button>
            </Link>
          ) : null}
        </div>
        <Button type="primary" disabled={fetching || !token} onClick={fetchServers}>
          {text.fetch}
        </Button>
      </div>
      <Divider style={{ margin: '10px 0', width: '100%' }} />
      <Subtitle style={{ marginTop: 5 }}>{text.keyLabel}</Subtitle>
      <Input.Password
        spellCheck={false}
        value={token}
        placeholder={text.keyHint}
        onChange={(event) => typeToken(event.target.value)}
        style={{ marginTop: 5, width: '100%' }}
      />
      <HelpRow>
        {provider.apiKeyUrl ? (
          <HelpLink href={provider.apiKeyUrl} target="_blank">
            {text.getKey}
          </HelpLink>
        ) : null}
      </HelpRow>

      {ordered.length > 0 ? (
        <>
          <div className={`mt-5 ${css.header}`}>
            <Subtitle style={{ margin: 0 }}>{text.listTitle}</Subtitle>
            <SearchToggle
              maxWidth={200}
              style={ROUND}
              tooltip={text.searchTip}
              placeholder={text.searchHint}
              onSearch={setFilter}
            />
          </div>
          <div className={css.list}>
            {visible.map((server) => {
              const added = isAdded(server)
              const addIt = () => {
                if (added) return
                add(server)
                notice.done('settings.mcp.addSuccess')
              }
              return <OfferedServer key={server.id} server={server} added={added} onAdd={addIt} />
            })}
          </div>
        </>
      ) : null}
    </Scrollbar>
  )
}

export default McpProviderSettings
