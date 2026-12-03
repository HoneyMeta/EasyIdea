/**
 * Characterisation of the tool-call cards of a message: which card a tool block gets (MCP tools, the
 * removed builtin web search, OpenCode's tools by name, everything else), the header of each card (icon,
 * label, summary, stats, elapsed time, status), what each card shows once opened, streaming arguments,
 * truncated output, errors and cancelled calls, the copy button of MCP cards and the two notices the
 * OpenCode tool parts reuse. Recorded on the code inherited from the fork; the rewrite must give the same
 * recordings.
 *
 * The code viewer is a stand-in; code highlighting is a deterministic fake.
 */
import type { ToolMessageBlock } from '@renderer/types/newMessage'
import { MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { message as antdMessage } from 'antd'
import { Provider } from 'react-redux'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { clickSettled, outline, rendered } from '../../../__tests__/support'

const probe = vi.hoisted(() => ({ highlighted: [] as string[][] }))

vi.mock('react-i18next', async (importOriginal) => {
  const { echoTranslation } = await import('../../../__tests__/support')
  return { ...(await importOriginal<object>()), useTranslation: () => echoTranslation() }
})
vi.mock('@renderer/i18n', async () => {
  const { echoT } = await import('../../../__tests__/support')
  return { default: { t: echoT } }
})
vi.mock('@phosphor-icons/react', async (importOriginal) => {
  const { iconModule } = await import('../../../__tests__/support')
  return iconModule(await importOriginal<Record<string, unknown>>())
})
vi.mock('@renderer/components/Icons', async (importOriginal) => {
  const { iconModule } = await import('../../../__tests__/support')
  return iconModule(await importOriginal<Record<string, unknown>>())
})
vi.mock('@renderer/store', async () => (await import('../../../__tests__/support')).testStoreModule())
vi.mock('@renderer/hooks/useSettings', () => ({ useSettings: () => ({ messageFont: 'serif', fontSize: 15 }) }))
vi.mock('@renderer/context/CodeStyleProvider', () => ({
  useCodeStyle: () => ({
    highlightCode: async (code: string, language: string) => {
      probe.highlighted.push([language, code.slice(0, 40)])
      return `<pre data-language="${language}"><code>${code.replace(/</g, '&lt;')}</code></pre>`
    }
  })
}))
vi.mock('@renderer/components/CodeViewer', () => ({
  default: (props: any) => (
    <div
      data-stand-in="code-viewer"
      data-language={props.language}
      data-max-height={props.maxHeight}
      data-expanded={String(props.expanded)}
      data-options={JSON.stringify(props.options)}>
      {props.value}
    </div>
  )
}))

import store from '@renderer/store'
import { addMCPServer } from '@renderer/store/mcp'

import PersistedToolOutputNotice from '../MessageAgentTools/PersistedToolOutputNotice'
import ToolFileChangesNotice from '../MessageAgentTools/ToolFileChangesNotice'
import MessageTools from '../MessageTools'
import { countLines, truncateOutput } from '../shared/truncateOutput'

/** Short names for the stored enums used throughout the fixtures. */
const Kind = MessageBlockType
const State = MessageBlockStatus

function toolBlock(response: Record<string, unknown>, extra: Partial<ToolMessageBlock> = {}): ToolMessageBlock {
  return {
    id: 'tb',
    messageId: 'msg',
    type: Kind.TOOL,
    toolId: 'call-1',
    createdAt: '2026-03-01T08:00:00.000Z',
    updatedAt: '2026-03-01T08:00:01.250Z',
    status: State.SUCCESS,
    metadata: { rawMcpToolResponse: { id: 'call-1', toolCallId: 'call-1', ...response } as any },
    ...extra
  }
}

const provider = (name: string) => ({ id: `id-${name}`, name, description: name, type: 'provider' })

function card(block: ToolMessageBlock) {
  const view = render(
    <Provider store={store}>
      <MessageTools block={block} />
    </Provider>
  )
  return { view, text: () => rendered(view.container) }
}

/** Opens the card and returns what it shows. */
async function opened(block: ToolMessageBlock) {
  const { view, text } = card(block)
  const header = view.container.querySelector('.ant-collapse-header')
  if (header && header.getAttribute('aria-expanded') !== 'true') act(() => void fireEvent.click(header))
  await act(() => vi.advanceTimersByTimeAsync(50))
  return { view, text: text() }
}

beforeEach(() => {
  probe.highlighted = []
  vi.useFakeTimers({ now: new Date('2026-03-01T08:00:04.000Z') })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('OpenCode tools by name', () => {
  const CASES: Record<string, Record<string, unknown>> = {
    Bash: { input: { command: 'ls -la\nsecond line', description: 'List files' }, response: 'total 0\nfile' },
    BashNoDescription: { name: 'Bash', input: { command: `echo ${'x'.repeat(100)}\nnext` }, response: 'out' },
    BashEmptyOutput: { name: 'Bash', input: { command: 'true' }, response: '' },
    Read: {
      input: { file_path: '/repo/src/index.ts', offset: 1 },
      response: 'line 1\n<system-reminder>hidden</system-reminder>line 2\n# heading'
    },
    ReadArray: {
      name: 'Read',
      input: { file_path: 'C:/x/notes.md' },
      response: [
        { type: 'text', text: 'part one ' },
        { type: 'image', text: 'skip' },
        { type: 'text', text: 'part two' }
      ]
    },
    Edit: {
      input: { file_path: '/repo/a.ts', old_string: 'old\nline', new_string: 'new\n\nline' },
      response: 'Edited'
    },
    MultiEdit: {
      input: {
        file_path: '/repo/b.ts',
        edits: [
          { old_string: 'a', new_string: 'b' },
          { old_string: '', new_string: 'c' }
        ]
      },
      response: 'ok'
    },
    MultiEditNoEdits: { name: 'MultiEdit', input: { file_path: '/repo/c.ts', edits: 'nope' }, response: 'ok' },
    Write: { input: { file_path: '/repo/new.py', content: 'print(1)\n' }, response: 'written' },
    Grep: { input: { pattern: 'TODO', output_mode: 'content' }, response: 'a.ts:1: TODO\n\nb.ts:2: TODO\n' },
    Glob: { input: { pattern: '**/*.ts', path: '/repo' }, response: 'a.ts\nb.ts\nc.ts' },
    WebFetch: { input: { url: 'https://example.com/page', prompt: 'summarise' }, response: 'Page text' },
    WebSearch: { input: { query: 'vitest snapshots' }, response: 'r1\nr2' },
    Task: {
      input: { description: 'Explore code', prompt: 'Look **around**', subagent_type: 'general' },
      response: [
        { type: 'text', text: 'Found **things**' },
        { type: 'text', text: 'More' }
      ]
    },
    TaskNoOutput: { name: 'Task', input: { description: 'Waiting', prompt: 'p' }, response: [] },
    Skill: { input: { skill: 'pdf', args: '--fast' }, response: 'Skill loaded' },
    SkillNoArgs: { name: 'Skill', input: { skill: 'docx' }, response: '' },
    ApplyPatch: { input: { patch: '*** Begin Patch' }, response: { ok: true, files: ['a'] } },
    ResearchClaw: { name: 'researchclaw_open_project', input: { projectId: 'p1' }, response: 'opened' },
    McpPrefixed: { name: 'mcp__server__do__thing', input: 'raw string input', response: 42 },
    NoData: { name: 'List' },
    ArrayInput: { name: 'Custom', input: [1, 2, { a: null }], response: null }
  }

  for (const [label, { name, input, response }] of Object.entries(CASES)) {
    it(`renders ${label}`, async () => {
      const block = toolBlock({ tool: provider((name as string) ?? label), arguments: input, response, status: 'done' })
      expect((await opened(block)).text).toMatchSnapshot()
    })
  }

  it('hides TodoWrite calls (the pinned panel shows them)', () => {
    const { view } = card(toolBlock({ tool: provider('TodoWrite'), arguments: { todos: [] }, status: 'done' }))
    expect(view.container.innerHTML).toBe('')
  })

  it('shows every status in the header, with the elapsed time', async () => {
    for (const status of ['pending', 'invoking', 'streaming', 'done', 'error', 'cancelled', undefined]) {
      const block = toolBlock({ tool: provider('Glob'), arguments: { pattern: '*.md' }, response: 'a.md', status })
      const { view } = card(block)
      expect(outline(view.container.querySelector('.ant-collapse-header'))).toMatchSnapshot(String(status))
      cleanup()
    }
  })

  it('counts the elapsed time up while the call runs', () => {
    const block = toolBlock({ tool: provider('Bash'), arguments: { command: 'sleep 9' }, status: 'invoking' })
    const { view } = card(block)
    const header = () => view.container.querySelector('.ant-collapse-header')!.textContent
    expect(header()).toContain('已耗时 4.0s')
    act(() => void vi.advanceTimersByTime(61_000))
    expect(header()).toContain('已耗时 1m 5s')
  })

  it('renders streaming arguments with skeletons and no output', async () => {
    const block = toolBlock({
      tool: provider('Bash'),
      partialArguments: '{"command": "npm te',
      response: 'not shown yet',
      status: 'streaming'
    })
    expect((await opened(block)).text).toMatchSnapshot()
    cleanup()
    const fresh = toolBlock({ tool: provider('Read'), partialArguments: '{"file_pa', status: 'invoking' })
    expect((await opened(fresh)).text).toMatchSnapshot('nothing parsed yet')
    cleanup()
    const broken = toolBlock({ tool: provider('Write'), partialArguments: '}}not json', status: 'streaming' })
    expect((await opened(broken)).text).toMatchSnapshot('unparsable')
  })

  it('prefers complete arguments over partial ones', async () => {
    const block = toolBlock({
      tool: provider('Glob'),
      arguments: { pattern: 'final' },
      partialArguments: '{"pattern": "partial"}',
      status: 'done',
      response: 'x'
    })
    const { text } = await opened(block)
    expect(text).toContain('"final"')
    expect(text).not.toContain('partial')
  })

  it('marks failed calls and truncates long output', async () => {
    const long = Array.from({ length: 6000 }, (_, index) => `line ${index} ${'z'.repeat(5)}`).join('\n')
    const failed = toolBlock({ tool: provider('Bash'), arguments: { command: 'x' }, response: long, status: 'error' })
    const { view } = await opened(failed)
    expect(outline(view.container.querySelector('.ant-collapse-header'))).toMatchSnapshot('header')
    const pre = view.container.querySelector('pre')!
    expect(pre.textContent!.length).toBeLessThan(50_001)
    expect(pre.textContent!.endsWith('zzzzz')).toBe(true)
    expect(
      rendered(view.container)
        .split('\n')
        .filter((line) => line.includes('truncated'))
    ).toMatchSnapshot('truncated')
  })
})

describe('builtin and MCP tools', () => {
  it('renders the removed builtin web search as a searching line, then a result count; provider searches show nothing', () => {
    const tool = { id: 'w', name: 'builtin_web_search', type: 'builtin' }
    const searching = card(toolBlock({ tool, arguments: { additionalContext: 'query words' }, status: 'pending' }))
    expect(searching.text()).toMatchSnapshot('searching')
    cleanup()
    const done = card(toolBlock({ tool, status: 'done', response: { results: [{}, {}, {}] } }))
    expect(done.text()).toMatchSnapshot('done')
    cleanup()
    const providerSearch = card(toolBlock({ tool: { ...tool, type: 'provider' }, status: 'done' }))
    expect(providerSearch.view.container.innerHTML).toBe('')
    cleanup()
    const otherBuiltin = card(
      toolBlock({
        tool: { id: 'k', name: 'builtin_knowledge_search', type: 'builtin' },
        status: 'done',
        response: 'hits'
      })
    )
    expect(otherBuiltin.text()).toMatchSnapshot('other builtin')
  })

  it('renders nothing for a block without a tool response', () => {
    const { view } = card({ ...toolBlock({}), metadata: {} })
    expect(view.container.innerHTML).toBe('')
  })

  const mcpTool = {
    id: 'srv1-fetch',
    name: 'fetch',
    serverId: 'srv1',
    serverName: 'Web Server',
    type: 'mcp',
    inputSchema: { type: 'object', properties: {} }
  }

  it('renders an MCP call: server and tool name, status, copy button, arguments and highlighted response', async () => {
    const block = toolBlock({
      tool: mcpTool,
      arguments: { url: 'https://example.com', depth: 2, flags: ['a'], nothing: null },
      status: 'done',
      response: {
        content: [
          { type: 'text', text: '{"title":"Example","n":1}' },
          { type: 'text', text: 'plain <b>text</b>' },
          { type: 'image', data: 'AAAA', mimeType: 'image/jpeg' },
          { type: 'resource', resource: { uri: 'file:///r.txt', text: 'x' } }
        ]
      }
    })
    const { text } = await opened(block)
    expect(text).toMatchSnapshot()
    expect(probe.highlighted.map(([language]) => language)).toEqual(['json'])
  })

  it('shows the auto-approve shield for tools of a server that auto-approves them', () => {
    store.dispatch(
      addMCPServer({ id: 'srv1', name: 'Web Server', isActive: true, disabledAutoApproveTools: ['other'] } as any)
    )
    const { view } = card(toolBlock({ tool: mcpTool, arguments: {}, status: 'done', response: { content: [] } }))
    expect(outline(view.container.querySelector('.ant-collapse-header'))).toMatchSnapshot()
    cleanup()
    const builtIn = card(toolBlock({ tool: { ...mcpTool, serverId: 'nope', isBuiltIn: true }, status: 'done' }))
    expect(builtIn.view.container.querySelector('[data-icon="ShieldCheck"]')).not.toBeNull()
    cleanup()
    const unknownServer = card(toolBlock({ tool: { ...mcpTool, serverId: 'nope' }, status: 'done' }))
    expect(unknownServer.view.container.querySelector('[data-icon="ShieldCheck"]')).toBeNull()
  })

  it('shows MCP responses that are not tool results as JSON, errors and truncation', async () => {
    const odd = toolBlock({
      tool: mcpTool,
      arguments: [1, 2],
      status: 'error',
      response: { isError: true, message: 'failed' }
    })
    expect((await opened(odd)).text).toMatchSnapshot('error')
    cleanup()
    const huge = toolBlock({
      tool: mcpTool,
      arguments: {},
      status: 'done',
      response: { content: [{ type: 'text', text: 'y'.repeat(60_000) }] }
    })
    const { view } = await opened(huge)
    expect(view.container.querySelector('.markdown')!.textContent!.length).toBe(50_000)
    expect(
      rendered(view.container)
        .split('\n')
        .filter((line) => line.includes('truncated'))
    ).toMatchSnapshot('truncated')
  })

  it('expands while streaming arguments, collapses when done, and shows the parsed partial arguments', () => {
    const streaming = toolBlock({ tool: mcpTool, partialArguments: '{"url": "https://ex', status: 'streaming' })
    const { view } = card(streaming)
    expect(view.container.querySelector('.ant-collapse-item-active')).not.toBeNull()
    expect(rendered(view.container.querySelector('.ant-collapse-content')!)).toMatchSnapshot('streaming')
    view.rerender(
      <Provider store={store}>
        <MessageTools
          block={toolBlock({
            tool: mcpTool,
            arguments: { url: 'https://example.com' },
            status: 'done',
            response: { content: [] }
          })}
        />
      </Provider>
    )
    expect(view.container.querySelector('.ant-collapse-item-active')).toBeNull()
  })

  it('shows a pending MCP call as invoking', () => {
    const { view } = card(toolBlock({ tool: mcpTool, arguments: { url: 'x' }, status: 'pending' }))
    expect(rendered(view.container)).toMatchSnapshot()
  })

  it('copies the arguments and the response as JSON', async () => {
    const writes: string[] = []
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: (text: string) => void writes.push(text) }
    })
    const success = vi.spyOn(antdMessage, 'success').mockImplementation(() => undefined as any)
    const block = toolBlock({
      tool: mcpTool,
      arguments: { url: 'u' },
      status: 'done',
      response: { content: [{ type: 'text', text: 'r' }] }
    })
    const { view } = card(block)
    fireEvent.click(view.container.querySelector('[aria-label="common.copy"]')!)
    expect(writes).toEqual([
      JSON.stringify({ params: { url: 'u' }, response: { content: [{ type: 'text', text: 'r' }] } }, null, 2)
    ])
    expect(success).toHaveBeenCalledWith({ content: 'message.copied', key: 'copy-message' })
    const copyIcon = () =>
      view.container.querySelector('[aria-label="common.copy"] [data-icon]')!.getAttribute('data-icon')
    expect(copyIcon()).toBe('Check')
    expect(view.container.querySelector('.ant-collapse-item-active')).toBeNull()
    act(() => void vi.advanceTimersByTime(2000))
    expect(copyIcon()).toBe('CopyIcon')
    success.mockRestore()
  })
})

describe('shared helpers', () => {
  it('truncates at a line break near the limit', () => {
    expect(truncateOutput(undefined)).toEqual({ data: '', isTruncated: false, originalLength: 0 })
    expect(truncateOutput('short')).toEqual({ data: 'short', isTruncated: false, originalLength: 5 })
    expect(truncateOutput('aaaa\nbbbbbbbbbb', 10)).toEqual({
      data: 'aaaa\nbbbbb',
      isTruncated: true,
      originalLength: 15
    })
    expect(truncateOutput('aaaaaaaaa\nbbbbbb', 10)).toEqual({
      data: 'aaaaaaaaa',
      isTruncated: true,
      originalLength: 16
    })
    expect(truncateOutput('x'.repeat(50_001)).data.length).toBe(50_000)
    expect(countLines('a\n\n  \nb\n')).toBe(2)
    expect(countLines(null)).toBe(0)
  })
})

describe('notices reused by the OpenCode tool parts', () => {
  it('shows a saved large output and opens it or its folder', async () => {
    const openPath = vi.fn(async () => undefined)
    const showInFolder = vi.fn(async () => Promise.reject(new Error('gone')))
    const toast = { error: vi.fn() }
    Object.defineProperty(window, 'api', { configurable: true, value: { file: { openPath, showInFolder } } })
    Object.defineProperty(window, 'toast', { configurable: true, value: toast })
    const view = render(
      <PersistedToolOutputNotice persistedOutput={{ outputPath: 'C:/out/big.txt', preview: 'first lines' }} />
    )
    expect(rendered(view.container)).toMatchSnapshot()
    const [openButton, folderButton] = Array.from(view.container.querySelectorAll('button'))
    await clickSettled(openButton)
    await clickSettled(folderButton)
    expect(openPath).toHaveBeenCalledWith('C:/out/big.txt')
    expect(showInFolder).toHaveBeenCalledWith('C:/out/big.txt')
    expect(toast.error).toHaveBeenCalledWith('files.error.open_path{"path":"C:/out/big.txt"}')
  })

  it('lists the files a tool changed, with long diffs cut', () => {
    const diff = Array.from({ length: 30 }, (_, index) => `+line ${index}`).join('\n')
    const view = render(
      <ToolFileChangesNotice
        toolName="Edit"
        input={{ filePath: '/repo/x.ts', oldString: 'a', newString: 'b' }}
        output="done"
        providerMetadata={{
          opencode: { metadata: { diff, filediff: { file: '/repo/x.ts', additions: 30, deletions: 0 } } }
        }}
      />
    )
    expect(rendered(view.container)).toMatchSnapshot()
    cleanup()
    const none = render(<ToolFileChangesNotice toolName="Read" input={{ filePath: '/x' }} />)
    expect(none.container.innerHTML).toBe('')
  })
})
