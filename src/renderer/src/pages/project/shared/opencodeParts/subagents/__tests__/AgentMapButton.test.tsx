import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ButtonHTMLAttributes } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// The real parts renderer pulls in the Markdown stack; the viewer only needs to hand it the parts.
vi.mock('@renderer/pages/project/shared/OpenCodeMessageParts', () => ({
  default: ({ parts = [] }: { parts?: Array<{ id: string; type: string; text?: string }> }) => (
    <div>{parts.map((part) => (part.type === 'text' ? <p key={part.id}>{part.text}</p> : null))}</div>
  )
}))

import i18n from '@renderer/i18n'

import AgentMapButton from '../AgentMapButton'
import { resetSubagentSessionStore } from '../subagentSessionStore'
import { setOpenCodeAgentsForTest } from '../useOpenCodeAgents'
import { resetSubagentLimitForTest } from '../useSubagentLimit'

type Session = Record<string, unknown>

const model = { providerID: 'test-provider', id: 'test-model-x' }
const tokens = (input: number, output: number, read: number) => ({
  input,
  output,
  reasoning: 0,
  cache: { read, write: 0 }
})

function session(
  id: string,
  title: string,
  extra: { created: number; updated: number; status: string; agent?: string }
) {
  return {
    id,
    title,
    directory: 'D:/papers/uatr',
    time: { created: extra.created, updated: extra.updated },
    easyidea: { status: extra.status, agent: extra.agent ?? 'general', model, cost: 0, tokens: tokens(1000, 200, 300) }
  }
}

const children: Record<string, Session[]> = {
  ses_root: [
    session('ses_search', '检索近三年水声目标识别论文', { created: 10_000, updated: 320_000, status: 'idle' }),
    session('ses_figure', '画出各方法准确率对比图', {
      created: 20_000,
      updated: 25_000,
      status: 'running',
      agent: 'figure-drawing'
    })
  ],
  ses_search: [session('ses_screen', '筛选 2024 年的论文', { created: 12_000, updated: 15_000, status: 'failed' })],
  ses_figure: [],
  ses_screen: []
}

const rootSession = {
  id: 'ses_root',
  title: 'EasyIdea · researchclaw · p1 · global · 水声小样本综述',
  time: { created: 1, updated: 2 },
  easyidea: { status: 'running', model, cost: 0, tokens: tokens(0, 0, 0) }
}

const HeaderButton = (props: ButtonHTMLAttributes<HTMLButtonElement>) => <button type="button" {...props} />

describe('AgentMapButton', () => {
  const originalApi = (window as any).api
  const listChildrenFromFixture = async ({ sessionId }: { sessionId: string }) => children[sessionId] ?? []
  const listChildSessions = vi.fn(listChildrenFromFixture)
  const getSession = vi.fn(async ({ sessionId }: { sessionId: string }) =>
    sessionId === 'ses_root'
      ? rootSession
      : (Object.values(children)
          .flat()
          .find((item) => item.id === sessionId) ?? {})
  )
  const listMessages = vi.fn(async ({ sessionId }: { sessionId: string }) =>
    sessionId === 'ses_root'
      ? [{ info: { id: 'm1', role: 'assistant', tokens: tokens(12_000, 800, 33_200) }, parts: [] }]
      : [
          {
            info: { id: 'c1', role: 'user', time: { created: 1 } },
            parts: [{ id: 'p1', type: 'text', text: '找论文' }]
          },
          {
            info: { id: 'c2', role: 'assistant', parentID: 'c1', time: { created: 2 } },
            parts: [{ id: 'p2', type: 'text', text: '找到 5 篇相关论文。' }]
          }
        ]
  )

  const getSubagentLimit = vi.fn(async () => 4)
  const setSubagentLimit = vi.fn(async (value: number) => Math.min(16, Math.max(1, value)))

  beforeAll(async () => {
    await i18n.changeLanguage('zh-CN')
  })

  beforeEach(() => {
    resetSubagentSessionStore()
    setOpenCodeAgentsForTest([
      {
        id: 'figure-drawing',
        name: '绘图',
        description: 'Figures',
        mode: 'subagent',
        system: '...',
        builtin: true,
        readOnly: false
      }
    ])
    listChildSessions.mockReset()
    listChildSessions.mockImplementation(listChildrenFromFixture)
    getSession.mockClear()
    listMessages.mockClear()
    getSubagentLimit.mockClear()
    setSubagentLimit.mockClear()
    resetSubagentLimitForTest()
    ;(window as any).api = {
      ...originalApi,
      openCodeAgents: { getSubagentLimit, setSubagentLimit },
      openCodeConversation: { listChildSessions, getSession, listMessages }
    }
  })

  afterEach(() => {
    ;(window as any).api = originalApi
    setOpenCodeAgentsForTest(null)
  })

  it('counts every sub-agent and draws the tree with titles, durations and tokens', async () => {
    render(<AgentMapButton button={HeaderButton} sessionId="ses_root" workingDirectory="D:/papers/uatr" />)

    // one sub-agent is running: the button is "alive" and the badge counts the running ones
    const button = screen.getByTestId('agent-map-button')
    const anchor = screen.getByTestId('agent-map-button-anchor')
    await waitFor(() => expect(anchor).toHaveAttribute('data-running', 'true'))
    expect(screen.getByTestId('agent-map-running-ring')).toBeInTheDocument()
    expect(screen.getByTestId('agent-map-badge')).toHaveTextContent('1')
    expect(button).toHaveAttribute('aria-busy', 'true')
    expect(button).toHaveAccessibleName('Agent 地图：1 个子 Agent 运行中，共 3 个')
    expect(listChildSessions).toHaveBeenCalledWith({ sessionId: 'ses_search', workingDirectory: 'D:/papers/uatr' })

    await userEvent.click(button)

    expect(await screen.findByText('Agent 地图')).toBeInTheDocument()
    expect(screen.getByText('共 4 个 Agent · 点击查看详情')).toBeInTheDocument()

    // running / limit in the header, editable in place
    const limitControl = screen.getByTestId('agent-map-limit')
    expect(within(limitControl).getByText('运行中 1')).toBeInTheDocument()
    const limitInput = within(limitControl).getByRole('spinbutton', { name: '同时运行的子 Agent 上限' })
    await waitFor(() => expect(limitInput).toHaveValue('4'))
    await userEvent.clear(limitInput)
    await userEvent.type(limitInput, '6')
    await waitFor(() => expect(setSubagentLimit).toHaveBeenCalledWith(6))
    expect(setSubagentLimit).toHaveBeenCalledTimes(1)

    const root = screen.getByTestId('agent-map-root')
    expect(within(root).getByText('水声小样本综述')).toBeInTheDocument()
    expect(await within(root).findByText('test-model-x · 上下文 45.2k tokens')).toBeInTheDocument()

    const nodes = screen.getAllByTestId('agent-map-node')
    expect(nodes.map((node) => node.getAttribute('aria-label'))).toEqual([
      '检索近三年水声目标识别论文',
      '筛选 2024 年的论文',
      '画出各方法准确率对比图'
    ])
    expect(within(nodes[0]).getByText('5m 10s · 1.5k tokens')).toBeInTheDocument()
    expect(within(nodes[1]).getByText('3s · 1.5k tokens')).toBeInTheDocument()
    expect(within(nodes[0]).getByLabelText('已完成')).toBeInTheDocument()
    expect(within(nodes[1]).getByLabelText('失败')).toBeInTheDocument()
    expect(within(nodes[2]).getByLabelText('运行中')).toBeInTheDocument()

    // the nested sub-agent sits in its parent's branch
    expect(within(nodes[0].parentElement as HTMLElement).getByText('筛选 2024 年的论文')).toBeInTheDocument()
    expect(within(nodes[2].parentElement as HTMLElement).queryByText('筛选 2024 年的论文')).toBeNull()

    // details: the child-session viewer, titled with the task
    await userEvent.click(nodes[0])
    expect(await screen.findByText('找到 5 篇相关论文。')).toBeInTheDocument()
    await waitFor(() =>
      expect(getSession).toHaveBeenCalledWith({ sessionId: 'ses_search', workingDirectory: 'D:/papers/uatr' })
    )
    const nested = await screen.findByTestId('subagent-nested-children')
    expect(within(nested).getByText('子 Agent（1）')).toBeInTheDocument()
    expect(within(nested).getByText('筛选 2024 年的论文')).toBeInTheDocument()
  })

  it('is calm when nothing runs: grey total badge, no ring', async () => {
    listChildSessions.mockImplementation(async ({ sessionId }: { sessionId: string }) =>
      (children[sessionId] ?? []).map((item) => ({
        ...item,
        easyidea: { ...(item.easyidea as Record<string, unknown>), status: 'idle' }
      }))
    )
    render(<AgentMapButton button={HeaderButton} sessionId="ses_root" />)

    const badge = await screen.findByTestId('agent-map-badge')
    expect(badge).toHaveTextContent('3')
    expect(screen.getByTestId('agent-map-button-anchor')).toHaveAttribute('data-running', 'false')
    expect(screen.queryByTestId('agent-map-running-ring')).toBeNull()
    expect(screen.getByTestId('agent-map-button')).not.toHaveAttribute('aria-busy')
  })

  it('shows the empty hint when the session has no sub-agents', async () => {
    listChildSessions.mockImplementation(async () => [])
    render(<AgentMapButton button={HeaderButton} sessionId="ses_root" />)

    await userEvent.click(screen.getByTestId('agent-map-button'))
    expect(await screen.findByText('还没有子 Agent。主 Agent 分派子任务后会显示在这里。')).toBeInTheDocument()
    expect(screen.getByText('共 1 个 Agent · 点击查看详情')).toBeInTheDocument()
    expect(screen.queryByTestId('agent-map-node')).toBeNull()
    expect(screen.queryByTestId('agent-map-badge')).toBeNull()
  })
})
