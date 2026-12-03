/**
 * MCP settings: the page of one server (/settings/mcp/settings/:id) with its form, the tools,
 * prompts and resources tabs, the logs dialog and the read-only workspace case. Recorded on the
 * code as it was before the rewrite.
 */
import type * as WorkspaceMcp from '@renderer/services/WorkspaceMcpConfigService'
import type { MCPServer } from '@renderer/types'
import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// a whole screen per test: slower than the default 5 s when the full run keeps every core busy
vi.setConfig({ testTimeout: 30_000 })

const workspace = vi.hoisted(() => ({ source: null as null | Record<string, unknown> }))

vi.mock('react-i18next', async () => (await import('./harness/mocks')).reactI18next)
vi.mock('@renderer/i18n', async () => (await import('./harness/mocks')).rendererI18n)
vi.mock('i18next', async () => (await import('./harness/mocks')).i18next)
vi.mock('@renderer/store', async () => (await import('./harness/storeModule')).storeModule)
vi.mock('@renderer/components/TopView', async () => (await import('./harness/mocks')).topView)
vi.mock('@renderer/components/VirtualList', async () => (await import('./harness/mocks')).virtualList)
vi.mock('@renderer/components/CodeEditor', async () => (await import('./harness/mocks')).codeEditor)
vi.mock('@renderer/databases', async () => (await import('./harness/mocks')).databases)
vi.mock('npx-scope-finder', () => ({
  npxFinder: async (key: string) => [{ original: { readme: `# readme of ${key}` } }]
}))
vi.mock('@renderer/services/WorkspaceMcpConfigService', async (importOriginal) => ({
  ...(await importOriginal<typeof WorkspaceMcp>()),
  WorkspaceMcpConfigService: { load: async () => workspace.source }
}))

import MCPSettings from '../MCPSettings'
import { onApi } from './harness/env'
import { clearRecords, dialogOutline, recorded, renderScreen, screenOutline, settle } from './harness/render'

const servers: MCPServer[] = [
  {
    id: 'srv-stdio',
    name: 'files',
    description: 'Reads local files',
    type: 'stdio',
    command: 'npx',
    args: ['-y', '@scope/files'],
    env: { ROOT: '/tmp', MODE: 'ro' },
    registryUrl: 'https://registry.npmmirror.com',
    isActive: true,
    provider: 'Acme',
    providerUrl: 'https://acme.dev',
    logoUrl: 'https://acme.dev/logo.png',
    tags: ['fs'],
    timeout: 30,
    longRunning: true,
    disabledTools: ['delete_file'],
    disabledAutoApproveTools: ['write_file']
  },
  {
    id: 'srv-sse',
    name: 'events',
    type: 'sse',
    baseUrl: 'http://localhost:3000/sse',
    headers: { Authorization: 'Bearer x', 'X-Team': 'a' },
    isActive: false,
    searchKey: '@scope/events'
  },
  {
    id: 'srv-uv',
    name: 'pyserver',
    type: 'stdio',
    command: 'uvx',
    args: ['pyserver'],
    isActive: false
  },
  {
    id: 'srv-custom-registry',
    name: 'private',
    type: 'stdio',
    command: 'bunx',
    args: ['private-pkg'],
    registryUrl: 'https://npm.company.com',
    isActive: false
  }
]

const tools = [
  {
    id: 'tool-read',
    name: 'read_file',
    description: 'Reads a file',
    serverId: 'srv-stdio',
    serverName: 'files',
    inputSchema: {
      type: 'object',
      required: ['path'],
      properties: {
        path: { type: 'string', description: 'File to read' },
        encoding: { type: 'string', enum: ['utf8', 'base64'] },
        limit: { type: 'number' }
      }
    }
  },
  { id: 'tool-write', name: 'write_file', serverId: 'srv-stdio', serverName: 'files', inputSchema: { type: 'object' } },
  {
    id: 'tool-delete',
    name: 'delete_file',
    serverId: 'srv-stdio',
    serverName: 'files',
    inputSchema: { type: 'object' }
  }
]

const prompts = [
  {
    id: 'p1',
    name: 'summarise',
    description: 'Summarises a file',
    arguments: [{ name: 'path', description: 'Which file', required: true }, { name: 'style' }],
    serverId: 'srv-stdio',
    serverName: 'files'
  }
]

const resources = [
  {
    uri: 'file:///notes.txt',
    name: 'notes',
    description: 'x'.repeat(120),
    mimeType: 'text/plain',
    size: 2048,
    text: 'hello',
    serverId: 'srv-stdio',
    serverName: 'files'
  },
  { uri: 'file:///img.png', name: 'image', blob: 'AAAA', serverId: 'srv-stdio', serverName: 'files' }
]

function apis() {
  onApi('mcp.listTools', async () => tools)
  onApi('mcp.listPrompts', async () => prompts)
  onApi('mcp.listResources', async () => resources)
  onApi('mcp.getServerVersion', async () => '2.1.0')
  onApi('mcp.getInstallInfo', async () => ({ uvPath: 'uv', bunPath: 'bun', dir: 'bin' }))
  onApi('mcp.getServerLogs', async () => [
    { timestamp: 0, level: 'info', message: 'started' },
    { timestamp: 1000, level: 'stderr', message: 'warning line', data: { code: 7 } },
    { timestamp: 2000, level: 'debug', message: 'raw', data: 'text payload' }
  ])
}

async function openServer(id: string, extra: Record<string, unknown> = {}) {
  const view = renderScreen(<MCPSettings />, {
    route: `/settings/mcp/settings/${encodeURIComponent(id)}`,
    path: '/settings/mcp/*',
    state: { mcp: { servers }, ...extra },
    setup: apis
  })
  await settle()
  return view
}

const input = (placeholder: string) => {
  const found = [...document.querySelectorAll('[placeholder]')].find(
    (el) => el.getAttribute('placeholder') === placeholder
  )
  if (!found) throw new Error(`no field with placeholder ${JSON.stringify(placeholder)}`)
  return found as HTMLInputElement
}
const change = (element: Element, value: string) => fireEvent.change(element, { target: { value } })

async function clickText(text: string) {
  fireEvent.click(screen.getByText(text))
  await settle()
}

async function save() {
  fireEvent.click(screen.getByText('common.save'))
  await settle()
}

beforeEach(() => {
  workspace.source = null
  vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)
})

describe('MCP server page', () => {
  it('shows the general tab of an active stdio server and loads what it offers', async () => {
    await openServer('srv-stdio')
    expect(screenOutline()).toMatchSnapshot('outline')
    expect(recorded()).toMatchSnapshot('records')
  })

  it('shows the tools with their switches and input schema', async () => {
    await openServer('srv-stdio')
    await clickText('settings.mcp.tabs.tools (3)')
    expect(screenOutline()).toMatchSnapshot('tools')
    const expanders = document.querySelectorAll('.ant-table-row-expand-icon')
    fireEvent.click(expanders[0])
    await settle()
    expect(screenOutline()).toMatchSnapshot('schema of read_file')
  })

  it('stores which tools are enabled and which are approved automatically', async () => {
    await openServer('srv-stdio')
    await clickText('settings.mcp.tabs.tools (3)')
    clearRecords()
    const switches = () => [...document.querySelectorAll('.ant-table [role="switch"]')] as HTMLElement[]
    fireEvent.click(switches()[0]) // read_file: enabled -> disabled
    await settle()
    fireEvent.click(switches()[4]) // delete_file: disabled -> enabled
    await settle()
    fireEvent.click(switches()[3]) // write_file auto-approve: off -> on
    await settle()
    expect(recorded()).toMatchSnapshot()
  })

  it('shows prompts and resources', async () => {
    await openServer('srv-stdio')
    await clickText('settings.mcp.tabs.prompts (1)')
    await clickText('summarise')
    expect(screenOutline()).toMatchSnapshot('prompts')
    await clickText('settings.mcp.tabs.resources (2)')
    await clickText('notes (file:///notes.txt)')
    await clickText('image (file:///img.png)')
    expect(screenOutline()).toMatchSnapshot('resources')
  })

  it('saves an active server by restarting it', async () => {
    await openServer('srv-stdio')
    clearRecords()
    change(input('common.name'), 'files-2')
    change(input('arg1\narg2'), '-y\n\n @scope/files@2 \n--verbose')
    change(input('KEY1=value1\nKEY2=value2'), 'ROOT=/data\n# comment\nEMPTY=\nA=b=c')
    change(input('60'), '45')
    await save()
    expect(recorded()).toMatchSnapshot()
  })

  it('marks the server off when the restart fails', async () => {
    await openServer('srv-stdio')
    onApi('mcp.restartServer', async () => {
      throw new Error('crashed')
    })
    change(input('common.name'), 'files-3')
    clearRecords()
    await save()
    expect(recorded()).toMatchSnapshot()
  })

  it('saves an inactive SSE server without restarting it, with parsed headers', async () => {
    await openServer('srv-sse')
    expect(screenOutline()).toMatchSnapshot('outline')
    clearRecords()
    change(input('http://localhost:3000/sse'), 'http://localhost:4000/sse')
    change(input('Content-Type=application/json\nAuthorization=Bearer token'), 'Authorization=Bearer y')
    await save()
    expect(recorded()).toMatchSnapshot('records')
  })

  it('keeps the save button off until something changes and refuses an empty name', async () => {
    await openServer('srv-sse')
    expect((screen.getByText('common.save').closest('button') as HTMLButtonElement).disabled).toBe(true)
    change(input('common.name'), '')
    clearRecords()
    await save()
    expect(recorded()).toMatchSnapshot()
  })

  it('offers pip mirrors for uvx and stores the chosen one', async () => {
    await openServer('srv-uv')
    expect(screenOutline()).toMatchSnapshot('outline')
    clearRecords()
    await clickText('阿里云')
    await save()
    expect(recorded()).toMatchSnapshot('records')
  })

  it('switches the npm registry to a custom address', async () => {
    await openServer('srv-custom-registry')
    expect(screenOutline()).toMatchSnapshot('custom already chosen')
    clearRecords()
    change(input('settings.mcp.customRegistryPlaceholder'), 'https://npm.other.com')
    await save()
    expect(recorded()).toMatchSnapshot('custom saved')
    await clickText('淘宝 NPM Mirror')
    expect(screenOutline()).toMatchSnapshot('mirror chosen')
  })

  it('shows the registry choice as soon as the command mentions npx', async () => {
    await openServer('srv-uv')
    change(input('uvx or npx'), 'npx')
    await settle()
    expect(screenOutline()).toMatchSnapshot('npm mirrors')
    change(input('uvx or npx'), 'python')
    await settle()
    expect(screenOutline()).toMatchSnapshot('no registry')
  })

  it('shows the advanced fields on demand and saves them', async () => {
    await openServer('srv-sse')
    await clickText('common.advanced_settings')
    expect(screenOutline()).toMatchSnapshot('advanced')
    clearRecords()
    change(input('settings.mcp.providerPlaceholder'), 'Events Inc')
    change(input('https://provider-website.com'), '')
    await save()
    expect(recorded()).toMatchSnapshot('saved')
  })

  it('turns a server on from its page and loads tools, prompts, resources and version', async () => {
    await openServer('srv-sse')
    clearRecords()
    fireEvent.click(screen.getAllByRole('switch')[0])
    await settle()
    expect(recorded()).toMatchSnapshot('records')
    expect(screenOutline()).toMatchSnapshot('outline')
  })

  it('saves pending edits instead of only starting when switched on', async () => {
    await openServer('srv-sse')
    change(input('common.name'), 'events-renamed')
    clearRecords()
    fireEvent.click(screen.getAllByRole('switch')[0])
    await settle()
    expect(recorded()).toMatchSnapshot()
  })

  it('turns a server off from its page', async () => {
    await openServer('srv-stdio')
    clearRecords()
    fireEvent.click(screen.getAllByRole('switch')[0])
    await settle()
    expect(recorded()).toMatchSnapshot()
  })

  it('reports a server that fails to start from its page', async () => {
    await openServer('srv-sse')
    onApi('mcp.listTools', async () => {
      throw new Error('boom')
    })
    clearRecords()
    fireEvent.click(screen.getAllByRole('switch')[0])
    await settle()
    expect(recorded()).toMatchSnapshot()
  })

  it('deletes the server and goes back to the list', async () => {
    await openServer('srv-sse')
    clearRecords()
    const deleteButton = document.querySelector('button.ant-btn-dangerous') as HTMLElement
    fireEvent.click(deleteButton)
    await settle()
    expect(recorded()).toMatchSnapshot()
  })

  it('shows the description tab for servers found by a search key', async () => {
    await openServer('srv-sse')
    await clickText('settings.mcp.tabs.description')
    expect(screenOutline()).toMatchSnapshot()
  })

  it('shows the logs dialog', async () => {
    await openServer('srv-stdio')
    clearRecords()
    await clickText('settings.mcp.logs')
    // the history is read once the dialog has finished opening
    await vi.waitFor(() => expect(recorded().api.length).toBeGreaterThan(0))
    expect(dialogOutline()).toMatchSnapshot('dialog')
    expect(recorded()).toMatchSnapshot('records')
  })

  it('locks the name of a built-in in-memory server and offers only args and env', async () => {
    await openServer('builtin:@easyidea/fetch')
    expect(screenOutline()).toMatchSnapshot()
  })

  it('says so when the id is unknown', async () => {
    await openServer('missing')
    expect(screenOutline()).toMatchSnapshot()
  })

  it('shows a workspace server read-only', async () => {
    workspace.source = {
      workspaceRoot: 'D:/proj',
      configPath: 'D:/proj/.mcp.json',
      servers: [
        {
          id: 'ws-tool',
          name: 'ws-tool',
          type: 'stdio',
          command: 'node',
          args: ['tool.js'],
          isActive: true,
          origin: 'workspace-mcp'
        }
      ]
    }
    await openServer('ws-tool', { project: { activeProjectId: 'p1' } })
    expect(screenOutline()).toMatchSnapshot('outline')
    clearRecords()
    fireEvent.click(screen.getAllByRole('switch')[0])
    await settle()
    expect(recorded()).toMatchSnapshot('switch refused')
  })
})
