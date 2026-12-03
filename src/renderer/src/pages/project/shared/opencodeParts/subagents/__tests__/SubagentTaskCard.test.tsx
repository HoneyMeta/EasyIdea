import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// The real parts renderer pulls in the Markdown stack; the viewer only needs to hand it the parts.
vi.mock('@renderer/pages/project/shared/OpenCodeMessageParts', () => ({
  default: ({ parts = [] }: { parts?: Array<{ id: string; type: string; text?: string }> }) => (
    <div data-testid="child-parts">
      {parts.map((part) => (part.type === 'text' ? <p key={part.id}>{part.text}</p> : null))}
    </div>
  )
}))

import i18n from '@renderer/i18n'

import type { OpenCodeToolMessagePart } from '../../../../plan-mode/openCodeMessageParts'
import { OpenCodeSessionScopeProvider } from '../OpenCodeSessionScope'
import { resetSubagentSessionStore } from '../subagentSessionStore'
import SubagentTaskCard from '../SubagentTaskCard'
import { setOpenCodeAgentsForTest } from '../useOpenCodeAgents'

const part: OpenCodeToolMessagePart = {
  id: 'part-task',
  type: 'tool',
  toolCallId: 'call-task',
  toolName: 'Task',
  status: 'done',
  input: {
    subagent_type: 'literature-search',
    description: '检索近三年水声目标识别论文',
    prompt: 'Search 2023-2026 papers on underwater acoustic target recognition.'
  },
  output: 'Sub-agent is working in the background.',
  providerMetadata: { sessionId: 'ses_child' }
}

const childMessages = [
  {
    info: { id: 'msg-user', role: 'user', time: { created: 1_000 } },
    parts: [{ id: 'p-user', type: 'text', text: 'Search 2023-2026 papers on underwater acoustic target recognition.' }]
  },
  {
    info: { id: 'msg-assistant', role: 'assistant', parentID: 'msg-user', time: { created: 2_000, completed: 9_000 } },
    parts: [
      { id: 'p-tool-1', type: 'tool', tool: 'websearch', callID: 'c1', state: { status: 'completed', input: {} } },
      { id: 'p-tool-2', type: 'tool', tool: 'read', callID: 'c2', state: { status: 'completed', input: {} } },
      { id: 'p-text', type: 'text', text: '找到 5 篇相关论文。' }
    ]
  }
]

describe('SubagentTaskCard', () => {
  const getSession = vi.fn()
  const listMessages = vi.fn()
  const originalApi = (window as any).api

  beforeAll(async () => {
    await i18n.changeLanguage('zh-CN')
  })

  beforeEach(() => {
    resetSubagentSessionStore()
    setOpenCodeAgentsForTest([
      {
        id: 'literature-search',
        name: '文献检索',
        nameEn: 'Literature search',
        description: 'Finds papers',
        mode: 'subagent',
        system: '...',
        color: '#2563eb',
        builtin: true,
        readOnly: false
      }
    ])
    getSession.mockReset()
    listMessages.mockReset().mockResolvedValue(childMessages)
    ;(window as any).api = { ...originalApi, openCodeConversation: { getSession, listMessages } }
  })

  afterEach(() => {
    ;(window as any).api = originalApi
    setOpenCodeAgentsForTest(null)
  })

  it('leads with the task title, tags the agent type and shows the finished child session', async () => {
    getSession.mockResolvedValue({
      id: 'ses_child',
      parentID: 'ses_parent',
      title: '检索近三年水声目标识别论文',
      time: { created: 1_000, updated: 9_000 },
      easyidea: {
        status: 'idle',
        agent: 'literature-search',
        tokens: { input: 1000, output: 200, reasoning: 0, cache: { read: 300, write: 0 } }
      }
    })

    render(
      <OpenCodeSessionScopeProvider sessionId="ses_parent" workingDirectory={'D:\\papers\\uatr'}>
        <SubagentTaskCard part={part} />
      </OpenCodeSessionScopeProvider>
    )

    const card = screen.getByTestId('subagent-task-card')
    expect(card.querySelector('button')).toHaveAccessibleName('子 Agent 检索近三年水声目标识别论文')
    expect(screen.getByText('检索近三年水声目标识别论文')).toBeInTheDocument()
    // agent type as a small tag, because it is not `general`
    expect(screen.getByText('文献检索')).toBeInTheDocument()
    // background task before the child session is loaded
    expect(screen.getByText('运行中')).toBeInTheDocument()

    expect(await screen.findByText('已完成')).toBeInTheDocument()
    expect(screen.getByText('用时 8s · 工具调用 2 次 · 1.5k tokens')).toBeInTheDocument()
    expect(getSession).toHaveBeenCalledWith({ sessionId: 'ses_child', workingDirectory: 'D:\\papers\\uatr' })
    expect(listMessages).toHaveBeenCalledWith({ sessionId: 'ses_child', workingDirectory: 'D:\\papers\\uatr' })

    await userEvent.click(screen.getByTestId('subagent-task-card').querySelector('button') as HTMLButtonElement)
    expect(await screen.findByText('找到 5 篇相关论文。')).toBeInTheDocument()
    expect(screen.getByText('任务')).toBeInTheDocument()
  })

  it('keeps polling a running child and shows failure', async () => {
    getSession
      .mockResolvedValueOnce({ id: 'ses_child', time: { created: 1_000 }, easyidea: { status: 'running' } })
      .mockResolvedValue({ id: 'ses_child', time: { created: 1_000, updated: 3_000 }, easyidea: { status: 'failed' } })

    render(<SubagentTaskCard part={part} />)

    await waitFor(() => expect(getSession).toHaveBeenCalledTimes(1))
    expect(screen.getByText('运行中')).toBeInTheDocument()
    expect(await screen.findByText('失败', undefined, { timeout: 4_000 })).toBeInTheDocument()
    expect(getSession).toHaveBeenCalledTimes(2)
  })

  it('shows a sub-agent the user stopped as stopped', async () => {
    getSession.mockResolvedValue({
      id: 'ses_child',
      time: { created: 1_000, updated: 26_000 },
      easyidea: { status: 'idle', outcome: 'interrupted', agent: 'literature-search' }
    })

    render(<SubagentTaskCard part={part} />)

    expect(await screen.findByText('已停止')).toBeInTheDocument()
    expect(screen.queryByText('已完成')).not.toBeInTheDocument()
    expect(screen.getByTestId('subagent-task-card').querySelector('[data-status]')).toHaveAttribute(
      'data-status',
      'stopped'
    )
  })

  it('does not tag general sub-agents', async () => {
    getSession.mockResolvedValue({
      id: 'ses_child',
      time: { created: 1_000, updated: 2_000 },
      easyidea: { status: 'idle' }
    })
    render(<SubagentTaskCard part={{ ...part, input: { ...part.input, subagent_type: 'general' } }} />)

    expect(await screen.findByText('已完成')).toBeInTheDocument()
    expect(screen.getByText('检索近三年水声目标识别论文')).toBeInTheDocument()
    expect(screen.queryByText('general')).toBeNull()
    expect(screen.queryByText('通用')).toBeNull()
  })

  it('cannot be opened before the child session exists', () => {
    render(<SubagentTaskCard part={{ ...part, status: 'running', output: undefined, providerMetadata: undefined }} />)

    expect(screen.getByText('启动中')).toBeInTheDocument()
    expect(screen.getByTestId('subagent-task-card').querySelector('button')).toBeDisabled()
    expect(getSession).not.toHaveBeenCalled()
  })
})
