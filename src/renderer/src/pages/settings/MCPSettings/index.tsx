import { ArrowLeft, Package, ShoppingBag } from '@phosphor-icons/react'
import DividerWithText from '@renderer/components/DividerWithText'
import { McpLogo } from '@renderer/components/Icons'
import ListItem from '@renderer/components/ListItem'
import Scrollbar from '@renderer/components/Scrollbar'
import { useMCPServers } from '@renderer/hooks/useMCPServers'
import { Button } from 'antd'
import type { FC, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router'
import { Link } from 'react-router-dom'

import { SettingContainer } from '..'
import BuiltinMCPServerList from './BuiltinMCPServerList'
import InstallNpxUv from './InstallNpxUv'
import McpMarketList from './McpMarketList'
import McpProviderSettings from './McpProviderSettings'
import McpServersList from './McpServersList'
import McpSettings from './McpSettings'
import { getProviderDisplayName, providers } from './providers/config'

const BASE = '/settings/mcp'
const MENU_GAP = { margin: '10px 0 8px 0' }

/** Menu entry for a pathname: the page itself for the menu pages, "servers" for everything else. */
function activeEntry(pathname: string): string {
  const page = pathname.startsWith(`${BASE}/`) ? pathname.slice(BASE.length + 1) : ''
  const menuPages = ['builtin', 'marketplaces', ...providers.map((provider) => provider.key)]
  return menuPages.includes(page) ? page : 'servers'
}

/** Pages reached from the menu have no back button; the rest (a server's page, the install page) do. */
const isMenuPage = (pathname: string) =>
  [BASE, `${BASE}/servers`].includes(pathname) || activeEntry(pathname) !== 'servers'

const Padded: FC<{ children: ReactNode }> = ({ children }) => (
  <div className="h-full overflow-y-auto p-5">{children}</div>
)

const MEDIUM = { fontWeight: 500 }
const INHERIT = { backgroundColor: 'inherit' }
const MCP_ICON = <McpLogo width={18} height={18} style={{ opacity: 0.8 }} />

/** The fixed pages beside the menu (the provider pages are added per provider). */
const PAGES: [string, ReactNode][] = [
  ['servers', <McpServersList key="servers" />],
  ['settings/:serverId', <McpSettings key="server" />],
  [
    'mcp-install',
    <SettingContainer key="install" style={INHERIT}>
      <InstallNpxUv />
    </SettingContainer>
  ],
  [
    'builtin',
    <Padded key="builtin">
      <BuiltinMCPServerList />
    </Padded>
  ],
  [
    'marketplaces',
    <Padded key="market">
      <McpMarketList />
    </Padded>
  ]
]

/** The MCP centre: a side menu (servers, discovery, marketplaces) beside the selected page. */
const McpCentre: FC = () => {
  const { t } = useTranslation()
  const go = useNavigate()
  const here = useLocation().pathname
  const everyServer = useMCPServers().mcpServers
  const current = activeEntry(here)

  const entry = (key: string, title: string, icon: ReactNode) => (
    <ListItem
      key={key}
      icon={icon}
      title={title}
      active={current === key}
      titleStyle={MEDIUM}
      onClick={() => go(`${BASE}/${key}`)}
    />
  )
  const providerLogo = (src: string, alt: string) => (
    <img className="h-6 w-6 rounded-full bg-[var(--color-background-soft)] object-cover" src={src} alt={alt} />
  )

  return (
    <div className="flex flex-1">
      <div
        className="flex w-full flex-1 flex-row overflow-hidden"
        style={{ height: 'calc(100vh - var(--navbar-height) - 6px)' }}>
        <Scrollbar
          className="flex flex-col gap-[5px] border-[var(--color-border)] border-r-[0.5px] px-3 pt-3 pb-12"
          style={{ width: 'var(--settings-width)', height: 'calc(100vh - var(--navbar-height))' }}>
          {entry('servers', t('settings.mcp.servers', 'MCP Servers'), MCP_ICON)}
          <DividerWithText style={MENU_GAP} text={t('settings.mcp.discover', 'Discover')} />
          {entry('builtin', t('settings.mcp.builtinServers', 'Built-in Servers'), <Package size={18} />)}
          {entry('marketplaces', t('settings.mcp.marketplaces', 'Marketplaces'), <ShoppingBag size={18} />)}
          <DividerWithText style={MENU_GAP} text={t('settings.mcp.providers', 'Providers')} />
          {providers.map((source) =>
            entry(source.key, getProviderDisplayName(source, t), providerLogo(source.logo, source.logoAlt))
          )}
        </Scrollbar>
        <div className="relative flex-1">
          {isMenuPage(here) ? null : (
            <div className="absolute top-0 right-0 left-0 z-[1000] flex items-center bg-transparent px-5 py-2.5">
              <Link to={`${BASE}/servers`}>
                <Button size="small" shape="circle" type="default">
                  <ArrowLeft />
                </Button>
              </Link>
            </div>
          )}
          <Routes>
            <Route index element={<Navigate replace to="servers" />} />
            {PAGES.map(([path, page]) => (
              <Route key={path} path={path} element={page} />
            ))}
            {providers.map((source) => (
              <Route
                key={source.key}
                path={source.key}
                element={<McpProviderSettings provider={source} existingServers={everyServer} />}
              />
            ))}
          </Routes>
        </div>
      </div>
    </div>
  )
}

export default McpCentre
