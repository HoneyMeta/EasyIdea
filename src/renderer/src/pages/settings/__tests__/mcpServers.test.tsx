/**
 * MCP settings: the server list, its cards and the three ways to add servers (manual, JSON, DXT)
 * plus the whole-list JSON editor. Recorded on the code as it was before the rewrite.
 */
import type * as Toolkit from '@reduxjs/toolkit'
import type * as WorkspaceMcp from '@renderer/services/WorkspaceMcpConfigService'
import type { MCPServer } from '@renderer/types'
import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// a whole screen per test: slower than the default 5 s when the full run keeps every core busy
vi.setConfig({ testTimeout: 30_000 })

const ids = vi.hoisted(() => ({ counters: new Map<number, number>() }))
const workspace = vi.hoisted(() => ({ source: null as null | Record<string, unknown> }))

vi.mock('react-i18next', async () => (await import('./harness/mocks')).reactI18next)
vi.mock('@renderer/i18n', async () => (await import('./harness/mocks')).rendererI18n)
vi.mock('i18next', async () => (await import('./harness/mocks')).i18next)
vi.mock('@renderer/store', async () => (await import('./harness/storeModule')).storeModule)
vi.mock('@renderer/components/TopView', async () => (await import('./harness/mocks')).topView)
vi.mock('@renderer/components/VirtualList', async () => (await import('./harness/mocks')).virtualList)
vi.mock('@renderer/components/CodeEditor', async () => (await import('./harness/mocks')).codeEditor)
vi.mock('@renderer/databases', async () => (await import('./harness/mocks')).databases)
vi.mock('@reduxjs/toolkit', async (importOriginal) => {
  const actual = await importOriginal<typeof Toolkit>()
  const nanoid = (size = 21) => {
    const next = (ids.counters.get(size) ?? 0) + 1
    ids.counters.set(size, next)
    return `nano${size}-${next}`
  }
  return { ...actual, nanoid }
})
vi.mock('@renderer/services/WorkspaceMcpConfigService', async (importOriginal) => ({
  ...(await importOriginal<typeof WorkspaceMcp>()),
  WorkspaceMcpConfigService: { load: async () => workspace.source }
}))

import MCPSettings from '../MCPSettings'
import { answerConfirmWith, onApi } from './harness/env'
import { clearRecords, dialogOutline, recorded, renderScreen, screenOutline, settle } from './harness/render'

const userServers: MCPServer[] = [
  {
    id: 'srv-stdio',
    name: 'files',
    description: 'Reads local files',
    type: 'stdio',
    command: 'npx',
    args: ['-y', '@scope/files'],
    env: { ROOT: '/tmp' },
    isActive: true,
    provider: 'Acme',
    providerUrl: 'https://acme.dev',
    logoUrl: 'https://acme.dev/logo.png',
    tags: ['fs', 'local'],
    installSource: 'manual'
  },
  {
    id: 'srv-sse',
    name: 'events',
    description: 'Server-sent events',
    type: 'sse',
    baseUrl: 'http://localhost:3000/sse',
    headers: { Authorization: 'Bearer x' },
    isActive: false
  },
  {
    id: 'srv-http',
    name: 'remote',
    type: 'streamableHttp',
    baseUrl: 'https://mcp.example.com/mcp',
    isActive: false,
    installSource: 'registry',
    tags: ['registry']
  },
  {
    id: 'srv-proto',
    name: 'from-link',
    type: 'stdio',
    command: 'uvx',
    args: ['tool', '--flag'],
    isActive: false,
    installSource: 'protocol',
    isTrusted: false
  }
]

const state = { mcp: { servers: userServers, isUvInstalled: true, isBunInstalled: false } }

function defaultApis() {
  onApi('mcp.getInstallInfo', async () => ({ uvPath: 'C:/bin/uv.exe', bunPath: 'C:/bin/bun.exe', dir: 'C:/bin' }))
  onApi('isBinaryExist', async (name: string) => name === 'uv')
  onApi('pythonRuntime.getInfo', async () => ({ health: 'ready', version: '3.12.1', source: 'bundled' }))
  onApi('mcp.getServerVersion', async (server: MCPServer) => `${server.name}-1.0`)
  for (const list of ['mcp.listTools', 'mcp.listPrompts', 'mcp.listResources', 'mcp.getServerLogs']) {
    onApi(list, async () => [])
  }
}

async function openList() {
  const view = renderScreen(<MCPSettings />, {
    route: '/settings/mcp/servers',
    path: '/settings/mcp/*',
    state,
    setup: defaultApis
  })
  await settle()
  return view
}

/** The card that shows a server name: the closest ancestor holding the card's switch. */
function cardOf(name: string): HTMLElement {
  let element: HTMLElement | null = screen.getByText(name)
  while (element && !element.querySelector('[role="switch"]')) element = element.parentElement
  if (!element) throw new Error(`no card for ${name}`)
  return element
}

const cardButtons = (name: string) => [...cardOf(name).querySelectorAll('button:not([role="switch"])')]
const cardSwitch = (name: string) => cardOf(name).querySelector('[role="switch"]') as HTMLElement

async function chooseAddMenu(itemKey: string) {
  fireEvent.click(screen.getByText('common.add'))
  await settle(1)
  fireEvent.click(screen.getByText(itemKey))
  await settle()
}

const editorOf = () => screen.getAllByTestId('text-editor').at(-1) as HTMLTextAreaElement

async function submitModal(okText = 'OK') {
  const buttons = screen.getAllByRole('button').filter((button) => button.textContent === okText)
  fireEvent.click(buttons.at(-1) as HTMLElement)
  await settle()
}

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)
  sessionStorage.clear()
  ids.counters.clear()
  workspace.source = null
})

describe('MCP server list', () => {
  it('lists built-in, user and workspace sections with their cards', async () => {
    await openList()
    expect(screenOutline()).toMatchSnapshot('outline')
    expect(recorded()).toMatchSnapshot('records')
  })

  it('filters on name, description and tags, every keyword has to match', async () => {
    await openList()
    clearRecords()
    fireEvent.change(screen.getByPlaceholderText('settings.mcp.search.placeholder'), { target: { value: 'FS local' } })
    await settle()
    expect(screenOutline()).toMatchSnapshot('one match')
    fireEvent.change(screen.getByPlaceholderText('settings.mcp.search.placeholder'), {
      target: { value: 'nothing-here' }
    })
    await settle()
    expect(screenOutline()).toMatchSnapshot('no match')
  })

  it('switches a server on: version check first, then the stored flag', async () => {
    await openList()
    clearRecords()
    fireEvent.click(cardSwitch('events'))
    await settle()
    expect(recorded()).toMatchSnapshot()
  })

  it('switches a server off: stops it and forgets its version', async () => {
    await openList()
    clearRecords()
    fireEvent.click(cardSwitch('files'))
    await settle()
    expect(recorded()).toMatchSnapshot()
    expect(screenOutline()).toMatchSnapshot('card without version')
  })

  it('shows the start error and keeps the old flag when a server cannot start', async () => {
    await openList()
    onApi('mcp.getServerVersion', async () => {
      throw new Error('spawn failed')
    })
    clearRecords()
    fireEvent.click(cardSwitch('remote'))
    await settle()
    expect(recorded()).toMatchSnapshot()
  })

  it('asks before starting a server added from an install link', async () => {
    await openList()
    clearRecords()
    fireEvent.click(cardSwitch('from-link'))
    await settle()
    expect(recorded()).toMatchSnapshot('confirmed')

    await openList()
    answerConfirmWith('cancel')
    clearRecords()
    fireEvent.click(cardSwitch('from-link'))
    await settle()
    expect(recorded()).toMatchSnapshot('declined')
  })

  it('deletes a user server after confirmation', async () => {
    await openList()
    clearRecords()
    const [deleteButton] = cardButtons('events')
    fireEvent.click(deleteButton)
    await settle()
    expect(recorded()).toMatchSnapshot()
  })

  it('opens the editor of a server from its card and its provider page from the link button', async () => {
    await openList()
    clearRecords()
    const [openUrl] = cardButtons('files')
    fireEvent.click(openUrl)
    await settle()
    fireEvent.click(screen.getByText('Reads local files'))
    await settle()
    expect(recorded()).toMatchSnapshot()
  })

  it('shows workspace servers read-only under their config path', async () => {
    workspace.source = {
      workspaceRoot: 'D:/proj',
      configPath: 'D:/proj/.mcp.json',
      servers: [
        {
          id: 'ws-tool',
          name: 'ws-tool',
          type: 'stdio',
          command: 'node',
          args: ['t.js'],
          isActive: true,
          origin: 'workspace-mcp'
        },
        { id: 'ws-dup', name: 'files', type: 'stdio', command: 'npx', isActive: false, origin: 'workspace-mcp' }
      ]
    }
    renderScreen(<MCPSettings />, {
      route: '/settings/mcp/servers',
      path: '/settings/mcp/*',
      state: { ...state, project: { activeProjectId: 'p1' } },
      setup: defaultApis
    })
    await settle()
    expect(screenOutline().slice(-24)).toMatchSnapshot('section')
    clearRecords()
    fireEvent.click(screen.getByText('ws-tool'))
    await settle()
    expect(recorded().locations).toMatchSnapshot('opens its page')
  })

  it('creates an empty stdio server and opens it', async () => {
    await openList()
    clearRecords()
    await chooseAddMenu('settings.mcp.addServer.create')
    expect(recorded()).toMatchSnapshot()
  })
})

describe('MCP JSON import', () => {
  async function importJson(text: string) {
    await openList()
    onApi('mcp.checkMcpConnectivity', async () => true)
    await chooseAddMenu('settings.mcp.addServer.importFrom.json')
    clearRecords()
    fireEvent.change(editorOf(), { target: { value: text } })
    await submitModal()
    await settle()
    return { outline: dialogOutline(), records: recorded() }
  }

  it('shows the dialog with the example as placeholder', async () => {
    await openList()
    await chooseAddMenu('settings.mcp.addServer.importFrom.json')
    expect(dialogOutline()).toMatchSnapshot()
  })

  it('imports a stdio server with env and checks it in the background', async () => {
    const result = await importJson(
      JSON.stringify({ mcpServers: { fetcher: { command: 'npx', args: ['-y', 'fetcher'], env: { TOKEN: 'abc' } } } })
    )
    expect(result.records).toMatchSnapshot()
  })

  it('imports an SSE server given by url', async () => {
    const result = await importJson(
      JSON.stringify({ mcpServers: { stream: { type: 'sse', url: 'http://localhost:9000/sse', name: 'Stream' } } })
    )
    expect(result.records).toMatchSnapshot()
  })

  it('imports a streamable HTTP server with headers, and a url without type as streamable HTTP', async () => {
    const withHeaders = await importJson(
      JSON.stringify({
        mcpServers: {
          web: { type: 'streamableHttp', url: 'http://localhost:3001', headers: { Authorization: 'Bearer t' } }
        }
      })
    )
    expect(withHeaders.records).toMatchSnapshot('typed')
    const untyped = await importJson(JSON.stringify({ mcpServers: { bare: { url: 'https://x.example/mcp' } } }))
    expect(untyped.records).toMatchSnapshot('untyped')
  })

  it('rejects text that is not JSON, several servers at once and a name in use', async () => {
    expect((await importJson('{ not json')).outline).toMatchSnapshot('not json')
    expect(
      (await importJson(JSON.stringify({ mcpServers: { a: { command: 'x' }, b: { command: 'y' } } }))).outline
    ).toMatchSnapshot('several')
    const taken = await importJson(JSON.stringify({ mcpServers: { files: { command: 'npx' } } }))
    expect(taken.outline).toMatchSnapshot('name in use')
    expect(taken.records.actions).toEqual([])
    expect((await importJson(JSON.stringify({ mcpServers: {} }))).outline).toMatchSnapshot('empty list')
  })

  it('reports a failed background check', async () => {
    await openList()
    onApi('mcp.checkMcpConnectivity', async () => {
      throw new Error('refused')
    })
    await chooseAddMenu('settings.mcp.addServer.importFrom.json')
    clearRecords()
    fireEvent.change(editorOf(), { target: { value: JSON.stringify({ mcpServers: { down: { command: 'x' } } }) } })
    await submitModal()
    await settle()
    expect(recorded()).toMatchSnapshot()
  })
})

describe('MCP DXT import', () => {
  it('needs a file, then installs the package with its manifest', async () => {
    await openList()
    await chooseAddMenu('settings.mcp.addServer.importFrom.dxt')
    expect(dialogOutline()).toMatchSnapshot('dialog')
    clearRecords()
    await submitModal()
    expect(recorded()).toMatchSnapshot('no file')

    onApi('mcp.uploadDxt', async () => ({
      success: true,
      data: {
        extractDir: 'C:/ext/weather',
        manifest: {
          dxt_version: '0.1',
          name: 'weather',
          display_name: 'Weather',
          description: 'Forecasts',
          icon: 'icon.png',
          author: { name: 'Sky' },
          homepage: 'https://sky.example',
          keywords: ['weather'],
          server: {
            mcp_config: {
              command: 'node',
              args: ['${__dirname}/server.js', '--key=${user_config.api_key}', '--units', 'metric'],
              env: { MODE: 'prod' }
            }
          }
        }
      }
    }))
    onApi('mcp.checkMcpConnectivity', async () => false)
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['zip'], 'weather.dxt')] } })
    await settle()
    expect(dialogOutline()).toMatchSnapshot('file chosen')
    clearRecords()
    await submitModal()
    await new Promise((resolve) => setTimeout(resolve, 1100))
    await settle()
    expect(recorded()).toMatchSnapshot('installed')
  })

  it('refuses a package whose name is taken and reports a failed upload', async () => {
    await openList()
    await chooseAddMenu('settings.mcp.addServer.importFrom.dxt')
    onApi('mcp.uploadDxt', async () => ({
      success: true,
      data: {
        extractDir: 'C:/ext/files',
        manifest: { name: 'files', server: { mcp_config: { command: 'node', args: [] } } }
      }
    }))
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['zip'], 'files.dxt')] } })
    await settle()
    clearRecords()
    await submitModal()
    expect(recorded()).toMatchSnapshot('name taken')

    onApi('mcp.uploadDxt', async () => ({ success: false, error: 'bad archive' }))
    clearRecords()
    await submitModal()
    expect(recorded()).toMatchSnapshot('upload failed')
  })
})

describe('MCP list JSON editor', () => {
  it('shows every user server keyed by id and saves an edited list', async () => {
    await openList()
    fireEvent.click(screen.getByText('common.edit'))
    await settle()
    expect(dialogOutline()).toMatchSnapshot('editor')
    clearRecords()
    fireEvent.change(editorOf(), {
      target: {
        value: JSON.stringify({ mcpServers: { kept: { command: 'npx', args: ['a'] }, web: { url: 'http://h/mcp' } } })
      }
    })
    await submitModal()
    expect(recorded()).toMatchSnapshot('saved')
  })

  it('clears the list on empty text and reports invalid text', async () => {
    await openList()
    fireEvent.click(screen.getByText('common.edit'))
    await settle()
    clearRecords()
    fireEvent.change(editorOf(), { target: { value: '   ' } })
    await submitModal()
    expect(recorded()).toMatchSnapshot('emptied')

    await openList()
    fireEvent.click(screen.getByText('common.edit'))
    await settle()
    clearRecords()
    fireEvent.change(editorOf(), { target: { value: '{"mcpServers": {"x": {"command": 5}}}' } })
    await submitModal()
    expect(dialogOutline()).toMatchSnapshot('invalid outline')
    expect(recorded()).toMatchSnapshot('invalid records')
  })
})
