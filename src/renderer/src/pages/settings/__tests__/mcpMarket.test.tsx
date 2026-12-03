/**
 * MCP settings: the marketplace page (MCP registry): cards, filters, the details drawer and the
 * three install routes (remote, npm, PyPI). Recorded on the code as it was before its restyle.
 */
import type * as Toolkit from '@reduxjs/toolkit'
import type * as Marketplace from '@renderer/services/McpMarketplaceService'
import type { McpRegistryEntry } from '@shared/mcpMarketplace'
import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// a whole screen per test: slower than the default 5 s when the full run keeps every core busy
vi.setConfig({ testTimeout: 30_000 })

const market = vi.hoisted(() => ({
  queries: [] as unknown[],
  pages: [] as { entries: unknown[]; nextCursor: string | null }[],
  counters: new Map<number, number>()
}))

vi.mock('react-i18next', async () => (await import('./harness/mocks')).reactI18next)
vi.mock('@renderer/i18n', async () => (await import('./harness/mocks')).rendererI18n)
vi.mock('i18next', async () => (await import('./harness/mocks')).i18next)
vi.mock('@renderer/store', async () => (await import('./harness/storeModule')).storeModule)
vi.mock('@renderer/components/TopView', async () => (await import('./harness/mocks')).topView)
vi.mock('@renderer/components/VirtualList', async () => (await import('./harness/mocks')).virtualList)
vi.mock('@renderer/databases', async () => (await import('./harness/mocks')).databases)
vi.mock('@renderer/services/McpMarketplaceService', async (importOriginal) => ({
  ...(await importOriginal<typeof Marketplace>()),
  fetchMcpMarketplacePage: async (query: unknown) => {
    market.queries.push(query)
    return market.pages.shift() ?? { entries: [], nextCursor: null }
  }
}))
vi.mock('@reduxjs/toolkit', async (importOriginal) => {
  const actual = await importOriginal<typeof Toolkit>()
  const nanoid = (size = 21) => {
    const next = (market.counters.get(size) ?? 0) + 1
    market.counters.set(size, next)
    return `nano${size}-${next}`
  }
  return { ...actual, nanoid }
})

import MCPSettings from '../MCPSettings'
import { onApi } from './harness/env'
import { outline } from './harness/outline'
import { clearRecords, recorded, renderScreen, screenOutline, settle } from './harness/render'

const entries = [
  {
    id: 'io.example/weather',
    name: 'io.example/weather',
    title: 'Weather',
    description: 'Forecasts for any city',
    version: '1.2.0',
    websiteUrl: 'https://weather.example',
    repositoryUrl: 'https://github.com/example/weather',
    iconUrl: 'https://weather.example/icon.png',
    tags: [],
    installable: true,
    official: true,
    installOptions: [
      {
        id: 'remote-0',
        packageType: 'remote',
        label: 'Remote (HTTP)',
        installable: true,
        transportType: 'streamableHttp',
        url: 'https://weather.example/mcp',
        environmentVariables: [{ name: 'X-API-Key' }]
      },
      {
        id: 'npm-0',
        packageType: 'npm',
        label: 'npm',
        installable: true,
        identifier: '@example/weather',
        version: '1.2.0',
        registryBaseUrl: 'https://registry.npmjs.org',
        environmentVariables: [{ name: 'WEATHER_KEY' }, { name: 'UNITS' }],
        commandPreview: 'bunx -y @example/weather@1.2.0'
      },
      {
        id: 'oci-0',
        packageType: 'oci',
        label: 'Docker',
        installable: false,
        unsupportedReason: 'Containers are not supported'
      }
    ]
  },
  {
    id: 'io.other/notes',
    name: 'io.other/notes',
    tags: [],
    installable: true,
    official: false,
    installOptions: [
      {
        id: 'pypi-0',
        packageType: 'pypi',
        label: 'PyPI',
        installable: true,
        identifier: 'notes-mcp',
        commandPreview: 'uvx notes-mcp'
      }
    ]
  }
] as unknown as McpRegistryEntry[]

async function openMarket(servers: unknown[] = []) {
  market.pages = [{ entries, nextCursor: 'cursor-2' }]
  renderScreen(<MCPSettings />, {
    route: '/settings/mcp/marketplaces',
    path: '/settings/mcp/*',
    state: { mcp: { servers: servers as never } },
    setup: () => {
      for (const list of ['mcp.listTools', 'mcp.listPrompts', 'mcp.listResources', 'mcp.getServerLogs'])
        onApi(list, async () => [])
    }
  })
  await new Promise((resolve) => setTimeout(resolve, 300))
  await settle()
}

const drawerOutline = () => {
  const drawer = document.querySelector('.ant-drawer-content')
  return drawer ? outline(drawer) : []
}

beforeEach(() => {
  market.queries.length = 0
  market.counters.clear()
  vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)
})

describe('MCP marketplace', () => {
  it('lists registry entries as cards and asks for the first page', async () => {
    await openMarket([{ id: 'mine', name: 'io.other/notes', isActive: false }])
    expect(screenOutline().slice(11)).toMatchSnapshot('cards')
    expect(market.queries).toMatchSnapshot('queries')
  })

  it('loads more and filters by search, package type and sort', async () => {
    await openMarket()
    market.pages = [{ entries: [{ ...entries[1], id: 'io.third/x', name: 'io.third/x' }], nextCursor: null }]
    fireEvent.click(screen.getByText('settings.mcp.market.load_more'))
    await settle()
    expect(screenOutline().filter((line) => line.startsWith('io.') || line.includes('load_more'))).toMatchSnapshot(
      'after more'
    )
    fireEvent.change(screen.getByPlaceholderText('settings.mcp.market.search_placeholder'), {
      target: { value: 'notes' }
    })
    await new Promise((resolve) => setTimeout(resolve, 300))
    await settle()
    expect(market.queries).toMatchSnapshot('queries')
  })

  it('opens the details drawer of an entry', async () => {
    await openMarket()
    fireEvent.click(screen.getAllByText('settings.mcp.market.view_details')[0])
    await settle()
    expect(drawerOutline()).toMatchSnapshot()
  })

  it.each([
    ['remote', 0, 0],
    ['npm', 0, 1],
    ['pypi', 1, 0]
  ])('installs the %s option and opens the new server', async (_kind, entryIndex, optionIndex) => {
    await openMarket()
    fireEvent.click(screen.getAllByText('settings.mcp.market.view_details')[entryIndex])
    await settle()
    clearRecords()
    const buttons = [...document.querySelectorAll('.ant-drawer-content button')].filter(
      (button) => button.textContent === 'settings.mcp.market.install'
    )
    fireEvent.click(buttons[optionIndex])
    await settle()
    const { actions, ui, locations } = recorded()
    expect({ actions, ui, locations }).toMatchSnapshot()
  })

  it('updates a server installed from the registry in place', async () => {
    await openMarket([
      {
        id: 'mine',
        name: 'io.example/weather',
        isActive: true,
        installedAt: 5,
        searchKey: 'registry:io.example/weather'
      }
    ])
    fireEvent.click(screen.getAllByText('settings.mcp.market.view_details')[0])
    await settle()
    clearRecords()
    const install = [...document.querySelectorAll('.ant-drawer-content button')].filter(
      (button) => button.textContent === 'settings.mcp.market.install'
    )
    fireEvent.click(install[1])
    await settle()
    const { actions, ui, locations } = recorded()
    expect({ actions, ui, locations }).toMatchSnapshot('updated')
  })
})
