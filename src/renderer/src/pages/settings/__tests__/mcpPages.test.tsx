/**
 * MCP settings: the side menu and back button, the built-in server list, the runtime install page
 * and the provider pages that fetch server lists from Bailian, ModelScope, Lanyun, 302.AI and MCP
 * Router. Recorded on the code as it was before the rewrite.
 */
import type * as Toolkit from '@reduxjs/toolkit'
import type * as Marketplace from '@renderer/services/McpMarketplaceService'
import { fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// a whole screen per test: slower than the default 5 s when the full run keeps every core busy
vi.setConfig({ testTimeout: 30_000 })

vi.mock('react-i18next', async () => (await import('./harness/mocks')).reactI18next)
vi.mock('@renderer/i18n', async () => (await import('./harness/mocks')).rendererI18n)
vi.mock('i18next', async () => (await import('./harness/mocks')).i18next)
vi.mock('@renderer/store', async () => (await import('./harness/storeModule')).storeModule)
vi.mock('@renderer/components/TopView', async () => (await import('./harness/mocks')).topView)
vi.mock('@renderer/components/VirtualList', async () => (await import('./harness/mocks')).virtualList)
vi.mock('@renderer/components/CodeEditor', async () => (await import('./harness/mocks')).codeEditor)
vi.mock('@renderer/databases', async () => (await import('./harness/mocks')).databases)
vi.mock('@renderer/services/McpMarketplaceService', async (importOriginal) => ({
  ...(await importOriginal<typeof Marketplace>()),
  fetchMcpMarketplacePage: async () => ({ entries: [], nextCursor: null })
}))
vi.mock('@reduxjs/toolkit', async (importOriginal) => {
  const actual = await importOriginal<typeof Toolkit>()
  let counter = 0
  return { ...actual, nanoid: (size = 21) => `nano${size}-${++counter}` }
})

import MCPSettings from '../MCPSettings'
import { onApi } from './harness/env'
import { settingsTable } from './harness/mocks'
import { asSent, clearRecords, recorded, renderScreen, screenOutline, settle } from './harness/render'

function installApis(uv: boolean, bun: boolean, python: Record<string, unknown> | null) {
  return () => {
    onApi('mcp.getInstallInfo', async () => ({ uvPath: 'C:/bin/uv.exe', bunPath: 'C:/bin/bun.exe', dir: 'C:/bin' }))
    onApi('isBinaryExist', async (name: string) => (name === 'uv' ? uv : bun))
    onApi('pythonRuntime.getInfo', async () => python)
    for (const list of ['mcp.listTools', 'mcp.listPrompts', 'mcp.listResources', 'mcp.getServerLogs'])
      onApi(list, async () => [])
  }
}

async function open(route: string, setup = installApis(true, true, { health: 'ready', version: '3.12.1' })) {
  const view = renderScreen(<MCPSettings />, {
    route,
    path: '/settings/mcp/*',
    state: { mcp: { servers: [{ id: '@mcprouter/known', name: 'Known', isActive: true }] } },
    setup
  })
  await settle()
  return view
}

const fetchCalls: unknown[] = []
type Reply = { status: number; body: unknown }
let replies: Reply[] = []

beforeEach(() => {
  localStorage.clear()
  fetchCalls.length = 0
  replies = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      fetchCalls.push({ url, method: init?.method, headers: init?.headers, body: init?.body })
      const reply = replies.shift()
      if (!reply) throw new Error('network down')
      return {
        status: reply.status,
        ok: reply.status >= 200 && reply.status < 300,
        json: async () => reply.body
      }
    })
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('MCP settings layout', () => {
  it.each([
    ['/settings/mcp', 'list'],
    ['/settings/mcp/builtin', 'built-in'],
    ['/settings/mcp/marketplaces', 'marketplaces'],
    ['/settings/mcp/modelscope', 'provider'],
    ['/settings/mcp/mcp-install', 'install page with back button'],
    ['/settings/mcp/settings/%40mcprouter%2Fknown', 'server page with back button']
  ])('%s shows the %s', async (route) => {
    await open(route)
    const menu = screen.getByText('settings.mcp.discover').parentElement?.parentElement as HTMLElement
    expect({
      menu: menu ? screenOutline().slice(0, 12) : [],
      backButton: Boolean(document.querySelector('a[href="/settings/mcp/servers"] button')),
      location: recorded().locations
    }).toMatchSnapshot()
  })

  it('moves between pages from the menu', async () => {
    await open('/settings/mcp/servers')
    fireEvent.click(screen.getByText('settings.mcp.builtinServers'))
    await settle()
    fireEvent.click(screen.getByText('provider.lanyun'))
    await settle()
    fireEvent.click(screen.getByText('settings.mcp.servers'))
    await settle()
    expect(recorded().locations).toMatchSnapshot()
  })
})

describe('MCP built-in servers page', () => {
  it('shows every built-in server as a card', async () => {
    await open('/settings/mcp/builtin')
    expect(screenOutline()).toMatchSnapshot()
  })
})

describe('MCP runtime install page', () => {
  it('shows uv, bun and python ready', async () => {
    await open('/settings/mcp/mcp-install')
    expect(screenOutline()).toMatchSnapshot('outline')
    expect(recorded()).toMatchSnapshot('records')
  })

  it('offers installs when uv and bun are missing and python is not found', async () => {
    await open(
      '/settings/mcp/mcp-install',
      installApis(false, false, { health: 'missing', source: 'missing', message: 'not found' })
    )
    expect(screenOutline()).toMatchSnapshot()
  })

  it('installs uv and bun, then checks again a second later', async () => {
    await open('/settings/mcp/mcp-install', installApis(false, false, null))
    clearRecords()
    fireEvent.click(screen.getAllByText('settings.mcp.install')[0])
    await settle()
    onApi('installBunBinary', async () => {
      throw new Error('offline')
    })
    fireEvent.click(screen.getAllByText('settings.mcp.install')[0])
    await new Promise((resolve) => setTimeout(resolve, 1100))
    await settle()
    expect(recorded()).toMatchSnapshot()
  })

  it('chooses, restores, rechecks and opens the python runtime', async () => {
    await open(
      '/settings/mcp/mcp-install',
      installApis(true, true, {
        health: 'ready',
        version: '3.11.0',
        runtimeRoot: 'C:/py',
        executablePath: 'C:/py/python.exe',
        source: 'bundled'
      })
    )
    onApi('select', async () => 'D:/python/python.exe')
    onApi('pythonRuntime.selectInterpreter', async (path: string) => ({
      health: 'ready',
      version: '3.13.0',
      source: 'custom',
      executablePath: path
    }))
    onApi('pythonRuntime.restoreBundled', async () => {
      throw new Error('no bundle')
    })
    clearRecords()
    fireEvent.click(screen.getByText('settings.mcp.python.select_interpreter'))
    await settle()
    fireEvent.click(screen.getByText('settings.mcp.python.restore_bundled'))
    await settle()
    fireEvent.click(screen.getByText('settings.mcp.python.recheck'))
    await settle()
    fireEvent.click(screen.getByText('settings.mcp.python.open_dir'))
    fireEvent.click(screen.getByText('C:/bin/uv.exe'))
    fireEvent.click(screen.getByText('settings.mcp.installHelp'))
    await settle()
    expect(recorded()).toMatchSnapshot('records')
    expect(screenOutline()).toMatchSnapshot('outline')
  })

  it('sends the mini status button to the install page', async () => {
    await open('/settings/mcp/servers', installApis(true, false, null))
    fireEvent.click(document.querySelector('.ant-btn-variant-filled') as HTMLElement)
    await settle()
    expect(recorded().locations).toMatchSnapshot()
  })
})

const providerCases: [string, string, Reply[]][] = [
  [
    'bailian',
    'bailian_token',
    [
      {
        status: 200,
        body: {
          success: true,
          total: 21,
          data: [
            {
              id: 'a1',
              name: 'Amap',
              description: 'Maps',
              operationalUrl: 'https://dash/a1',
              type: 'sse',
              active: true,
              logoUrl: 'https://l/a1.png',
              provider: 'Ali',
              providerUrl: 'https://ali',
              tags: ['map']
            },
            { id: 'a2', name: '', operationalUrl: '' },
            ...Array.from({ length: 18 }, (_, i) => ({
              id: `f${i}`,
              name: `Filler ${i}`,
              operationalUrl: `https://dash/f${i}`,
              active: false
            }))
          ]
        }
      },
      {
        status: 200,
        body: {
          success: true,
          total: 21,
          data: [{ id: 'b1', name: 'Bing', operationalUrl: 'https://dash/b1', type: 'streamableHttp', active: false }]
        }
      }
    ]
  ],
  [
    'modelscope',
    'modelscope_token',
    [
      {
        status: 200,
        body: {
          Data: {
            Result: [
              {
                id: 'ms1',
                name: 'fetch',
                chinese_name: '抓取',
                description: 'Fetches',
                operational_urls: [{ url: 'https://ms/ms1/sse' }],
                tags: ['web'],
                logo_url: 'https://ms/logo.png'
              },
              { id: 'ms2', name: 'calc', operational_urls: [{ url: 'https://ms/ms2/mcp' }] },
              { id: 'ms3', name: 'no-url' }
            ]
          }
        }
      }
    ]
  ],
  [
    'lanyun',
    'tokenLanyunToken',
    [
      {
        status: 200,
        body: {
          code: 200,
          data: [
            {
              id: 'l1',
              chineseName: '文档',
              description: 'Docs',
              operationalUrls: [{ url: 'https://ly/l1' }],
              logoUrl: 'https://ly/l1.png'
            },
            { id: 'l2', locales: { en: { name: 'Search' } }, operationalUrls: [{ url: 'https://ly/l2' }], tags: ['s'] },
            { id: 'l3' }
          ]
        }
      }
    ]
  ],
  [
    '302ai',
    'ai302_token',
    [
      {
        status: 200,
        body: {
          mcps: [
            {
              name: 'search',
              description: 'Search',
              type: 'sse',
              baseUrl: 'https://302/search',
              isActive: true,
              provider: '302',
              tags: ['s']
            }
          ]
        }
      }
    ]
  ],
  [
    'mcprouter',
    'mcprouter_token',
    [
      {
        status: 200,
        body: {
          data: {
            servers: [
              {
                server_key: 'known',
                name: 'known',
                title: 'Known Server',
                description: 'Already added',
                server_url: 'https://r/known'
              },
              { server_key: 'news', name: 'news', server_url: 'https://r/news' }
            ]
          }
        }
      }
    ]
  ]
]

/**
 * The listed server whose add button each case presses. 302.AI listed nothing before the rewrite
 * (its sync never filled `allServers`); its list and add steps were recorded after the fix.
 */
const addTargets: Record<string, string | undefined> = {
  bailian: 'Amap',
  modelscope: '抓取',
  lanyun: '文档',
  '302ai': 'search',
  mcprouter: 'news'
}

describe('MCP provider pages', () => {
  it.each(providerCases)(
    '%s: keeps the token, fetches the list, saves it and adds a server',
    async (key, storageKey, list) => {
      await open(`/settings/mcp/${key}`)
      expect(screenOutline()).toMatchSnapshot('empty page')
      const token = screen.getByPlaceholderText('settings.mcp.sync.tokenPlaceholder') as HTMLInputElement
      fireEvent.change(token, { target: { value: 'secret-token' } })
      expect(localStorage.getItem(storageKey)).toBe('secret-token')
      replies = list
      clearRecords()
      fireEvent.click(screen.getByText('settings.mcp.fetch.button'))
      await settle(5)
      expect(
        asSent({ fetches: fetchCalls, stored: settingsTable.get(`mcp:provider:${key}:servers`), ...recorded() })
      ).toMatchSnapshot('fetched')
      expect(screenOutline()).toMatchSnapshot('list')
      const pick = addTargets[key]
      if (!pick) return
      let row: HTMLElement | null = screen.getByText(pick)
      while (row && !row.querySelector('button')) row = row.parentElement
      clearRecords()
      fireEvent.click(row?.querySelector('button') as HTMLElement)
      await settle()
      expect({ outline: screenOutline().slice(-6), ...recorded() }).toMatchSnapshot('added')
    }
  )

  it.each([
    ['bailian', 'bailian_token', 401],
    ['bailian', 'bailian_token', 500],
    ['modelscope', 'modelscope_token', 403],
    ['modelscope', 'modelscope_token', 502],
    ['lanyun', 'tokenLanyunToken', 401],
    ['302ai', 'ai302_token', 401],
    ['mcprouter', 'mcprouter_token', 500]
  ])('%s answers %s', async (key, storageKey, status) => {
    await open(`/settings/mcp/${key}`)
    fireEvent.change(screen.getByPlaceholderText('settings.mcp.sync.tokenPlaceholder'), { target: { value: 'tok' } })
    replies = [{ status, body: {} }]
    clearRecords()
    fireEvent.click(screen.getByText('settings.mcp.fetch.button'))
    await settle(5)
    expect({ token: localStorage.getItem(storageKey), ui: recorded().ui }).toMatchSnapshot()
  })

  it('reports codes inside a Lanyun reply, an empty list and a network failure', async () => {
    await open('/settings/mcp/lanyun')
    fireEvent.change(screen.getByPlaceholderText('settings.mcp.sync.tokenPlaceholder'), { target: { value: 'tok' } })
    const results: unknown[] = []
    for (const reply of [
      { status: 200, body: { code: 401 } },
      { status: 200, body: { code: 500 } },
      { status: 200, body: { code: 200, data: [] } }
    ]) {
      replies = [reply]
      clearRecords()
      fireEvent.click(screen.getByText('settings.mcp.fetch.button'))
      await settle(5)
      results.push({ token: localStorage.getItem('tokenLanyunToken'), ui: recorded().ui })
      fireEvent.change(screen.getByPlaceholderText('settings.mcp.sync.tokenPlaceholder'), { target: { value: 'tok' } })
    }
    replies = []
    clearRecords()
    fireEvent.click(screen.getByText('settings.mcp.fetch.button'))
    await settle(5)
    results.push({ ui: recorded().ui })
    expect(results).toMatchSnapshot()
  })

  it('lists the servers saved by an earlier fetch and filters them', async () => {
    renderScreen(<MCPSettings />, {
      route: '/settings/mcp/modelscope',
      path: '/settings/mcp/*',
      setup: () => {
        installApis(true, true, null)()
        localStorage.setItem('modelscope_token', 'kept')
        settingsTable.set('mcp:provider:modelscope:servers', [
          { id: '@modelscope/z', name: 'zeta', description: 'last', isActive: true },
          { id: '@modelscope/a', name: 'alpha', description: 'no logo', isActive: true },
          { id: '@modelscope/m', name: 'mid', description: 'has logo', logoUrl: 'https://m.png', isActive: true }
        ])
      }
    })
    await settle()
    expect(screenOutline()).toMatchSnapshot('sorted')
    fireEvent.change(screen.getByPlaceholderText('settings.mcp.search.placeholder'), { target: { value: 'LOGO' } })
    await settle()
    expect(screenOutline()).toMatchSnapshot('filtered')
  })

  it('needs a token before fetching', async () => {
    await open('/settings/mcp/302ai')
    expect((screen.getByText('settings.mcp.fetch.button').closest('button') as HTMLButtonElement).disabled).toBe(true)
  })
})
