// AssistantService 与 store/assistants 互相引用；@renderer/store 被 mock 后要先加载切片，
// 否则 AssistantService 先初始化时会在 uuid 就绪前调用 getDefaultTopic
import '@renderer/store/assistants'

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

let mockTopicMessages: any[] = []

async function flushAsyncWork() {
  await act(async () => {
    for (let index = 0; index < 5; index += 1) {
      await Promise.resolve()
    }
  })
}

vi.mock('plotly.js-dist-min', () => ({
  default: {}
}))

vi.mock('@renderer/hooks/useMessageOperations', () => ({
  useTopicMessages: () => mockTopicMessages
}))

vi.mock('@renderer/hooks/useSettings', () => ({
  useSettings: () => ({
    enableSpellCheck: false,
    fontSize: 14,
    messageFont: 'sans',
    sendMessageShortcut: 'Enter'
  })
}))

vi.mock('@renderer/store', () => ({
  useAppSelector: (
    selector: (state: {
      messageBlocks: { entities: Record<string, unknown> }
      messages: { entities: Record<string, unknown>; ids: string[]; messageIdsByTopic: Record<string, string[]> }
      project: { activeProjectId: string }
      researchClaw: { task: { currentProjectId: string } }
    }) => unknown
  ) =>
    selector({
      messageBlocks: { entities: {} },
      messages: { entities: {}, ids: [], messageIdsByTopic: {} },
      project: { activeProjectId: 'project-1' },
      researchClaw: { task: { currentProjectId: 'project-1' } }
    })
}))

vi.mock('@renderer/databases', () => ({
  db: {
    projects: {
      get: vi.fn()
    }
  }
}))

vi.mock('dexie-react-hooks', () => ({
  useLiveQuery: () => ({ dataPath: 'D:\\EasyIdeaProjects\\SIGPRO1103_20260427162521' })
}))

vi.mock('@renderer/components/OpenCodeSession/OpenCodeTimelineMessageItem', () => ({
  default: ({
    body,
    content,
    role,
    showTimestamp
  }: {
    body?: ReactNode
    content?: string
    role: 'assistant' | 'user'
    showTimestamp?: boolean
  }) => (
    <div data-show-timestamp={showTimestamp === false ? 'false' : 'true'} data-testid={`timeline-${role}`}>
      {body || content || ''}
    </div>
  ),
  shouldShowOpenCodeTimelineTimestampForRoleSequence: (messages: Array<{ role?: string }>, index: number) => {
    const message = messages[index]
    return message?.role !== 'assistant' || messages[index + 1]?.role !== 'assistant'
  }
}))

vi.mock('./Message', () => ({
  default: ({ message, showTimestamp }: { message: { id: string; role: string }; showTimestamp?: boolean }) => (
    <div data-show-timestamp={showTimestamp === false ? 'false' : 'true'} data-testid={`message-${message.role}`}>
      {message.id}
    </div>
  )
}))

vi.mock('./OpenCodeProjectedMessageItem', () => ({
  default: ({
    actionSlot,
    aggregateOpenCodeParts,
    message,
    showTimestamp
  }: {
    actionSlot?: ReactNode
    aggregateOpenCodeParts?: unknown[]
    message: { id: string; role: string }
    showTimestamp?: boolean
  }) => (
    <div data-show-timestamp={showTimestamp === false ? 'false' : 'true'} data-testid={`projected-${message.id}`}>
      {`${message.id} aggregate:${aggregateOpenCodeParts?.length || 0}`}
      {actionSlot}
    </div>
  )
}))

vi.mock('@renderer/services/OpenCodeConversationBridge', () => ({
  openCodeConversationBridge: {
    listMessages: vi.fn(async () => [])
  }
}))

vi.mock('@renderer/services/OpenCodeMessageProjectionService', () => ({
  projectOpenCodeSessionMessages: vi.fn(() => [])
}))

vi.mock('@renderer/services/OpenCodeContextMetricsService', () => ({
  applyOpenCodeResolvedContextLimit: (metrics: unknown) => metrics,
  getOpenCodeContextMetrics: () => ({}),
  getOpenCodeContextMetricsModelId: () => '',
  resolveOpenCodeContextLimit: vi.fn(async () => null)
}))

import i18n from '@renderer/i18n'
import { openCodeConversationBridge } from '@renderer/services/OpenCodeConversationBridge'
import { projectOpenCodeSessionMessages } from '@renderer/services/OpenCodeMessageProjectionService'
import { AssistantMessageStatus } from '@renderer/types/newMessage'

import Messages from './Messages'

describe('ResearchClaw mini Messages placeholder', () => {
  // jsdom 报 en-US，这里的断言按中文界面写
  beforeAll(async () => {
    await i18n.changeLanguage('zh-CN')
  })

  beforeEach(() => {
    vi.clearAllMocks()
    mockTopicMessages = []
    vi.mocked(openCodeConversationBridge.listMessages).mockResolvedValue([])
    vi.mocked(projectOpenCodeSessionMessages).mockReturnValue([])
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('renders the assistant placeholder while the latest visible message is still the user turn', () => {
    mockTopicMessages = [{ id: 'user-1', role: 'user', createdAt: '2026-04-21T00:00:00.000Z' }]

    render(
      <Messages
        assistant={{ id: 'assistant-1' } as any}
        isOutputted
        route="researchclaw"
        topic={{ id: 'topic-1' } as any}
        turnBusy
      />
    )

    expect(screen.getByText('AI 正在生成中…')).toBeInTheDocument()
  })

  it('keeps the assistant placeholder after the visible user turn while OpenCode starts responding', async () => {
    mockTopicMessages = [
      {
        createdAt: '2026-04-21T00:00:03.000Z',
        id: 'local-user-2',
        role: 'user',
        updatedAt: '2026-04-21T00:00:03.000Z'
      }
    ]
    vi.mocked(openCodeConversationBridge.listMessages).mockResolvedValueOnce([{ id: 'raw-message' }])
    vi.mocked(projectOpenCodeSessionMessages).mockReturnValueOnce([
      {
        content: '上一轮回复',
        id: 'assistant-previous',
        openCodeParts: [],
        role: 'assistant',
        timestamp: 1
      }
    ])

    render(
      <Messages
        assistant={{ id: 'assistant-1' } as any}
        isOutputted
        route="researchclaw"
        topic={{ id: 'topic-1' } as any}
        turnBusy
      />
    )

    const userMessage = await screen.findByTestId('message-user')
    const placeholder = screen.getByText('AI 正在生成中…')

    expect(userMessage.compareDocumentPosition(placeholder) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('does not show a timestamp on the assistant placeholder while a turn is still running', () => {
    mockTopicMessages = [{ id: 'user-1', role: 'user', createdAt: '2026-04-21T00:00:00.000Z' }]

    render(
      <Messages
        assistant={{ id: 'assistant-1' } as any}
        isOutputted
        route="researchclaw"
        topic={{ id: 'topic-placeholder-timestamp' } as any}
        turnBusy
      />
    )

    expect(screen.getByTestId('timeline-assistant')).toHaveAttribute('data-show-timestamp', 'false')
  })

  it('hides the assistant placeholder once assistant-side content is the latest visible message', () => {
    mockTopicMessages = [{ id: 'assistant-1', role: 'assistant', createdAt: '2026-04-21T00:00:00.000Z' }]

    render(
      <Messages
        assistant={{ id: 'assistant-1' } as any}
        isOutputted
        route="researchclaw"
        topic={{ id: 'topic-1' } as any}
        turnBusy
      />
    )

    expect(screen.queryByText('AI 正在生成中…')).not.toBeInTheDocument()
  })

  it('does not overlap placeholder with the empty guide or loading state during a pending user preview', () => {
    render(
      <Messages
        assistant={{ id: 'assistant-1' } as any}
        isOutputted={false}
        pendingUserPreview="继续扩展这个节点"
        route="researchclaw"
        sessionReady={false}
        topic={{ id: 'topic-1' } as any}
        turnBusy
      />
    )

    expect(screen.getByText('AI 正在生成中…')).toBeInTheDocument()
    expect(screen.queryByText('开始一个新对话')).not.toBeInTheDocument()
  })

  it('reveals a scroll-to-bottom shortcut after the user scrolls away from the latest message', () => {
    mockTopicMessages = [
      { id: 'user-1', role: 'user', createdAt: '2026-04-21T00:00:00.000Z' },
      { id: 'assistant-1', role: 'assistant', createdAt: '2026-04-21T00:00:01.000Z' }
    ]

    render(
      <Messages
        assistant={{ id: 'assistant-1' } as any}
        isOutputted
        route="researchclaw"
        topic={{ id: 'topic-1' } as any}
      />
    )

    const container = document.getElementById('messages') as HTMLDivElement
    Object.defineProperty(container, 'clientHeight', { configurable: true, value: 400 })
    Object.defineProperty(container, 'scrollHeight', { configurable: true, value: 1200 })
    container.scrollTop = 200

    expect(screen.queryByRole('button', { name: '滚动到底部' })).not.toBeInTheDocument()

    fireEvent.scroll(container)

    const button = screen.getByRole('button', { name: '滚动到底部' })
    const scrollTo = vi.fn(({ top }: ScrollToOptions) => {
      container.scrollTop = Number(top)
    })
    container.scrollTo = scrollTo as unknown as typeof container.scrollTo

    fireEvent.click(button)

    expect(scrollTo).toHaveBeenCalledWith({ top: 1200, behavior: 'smooth' })
  })

  it('passes aggregate changed-file parts to the terminal OpenCode assistant message', async () => {
    vi.mocked(openCodeConversationBridge.listMessages).mockResolvedValueOnce([{ id: 'raw-message' }])
    vi.mocked(projectOpenCodeSessionMessages).mockReturnValueOnce([
      {
        content: '改一下',
        id: 'user-1',
        openCodeParts: [],
        role: 'user',
        timestamp: 1
      },
      {
        content: '',
        finish: 'tool-calls',
        id: 'assistant-tool-1',
        openCodeParts: [
          {
            id: 'tool-1',
            input: {
              filePath: 'D:/EasyIdeaProjects/SIGPRO1103_20260427162521/codes/smoke_test.py',
              newContent: 'line two',
              oldContent: 'line one'
            },
            output: '{"success":true}',
            status: 'done',
            toolCallId: 'tool-call-1',
            toolName: 'EasyideaDomainFileReplace',
            type: 'tool'
          }
        ],
        role: 'assistant',
        timestamp: 2
      },
      {
        content: '',
        finish: 'tool-calls',
        id: 'assistant-tool-2',
        openCodeParts: [
          {
            id: 'tool-2',
            input: {
              filePath: 'D:/EasyIdeaProjects/SIGPRO1103_20260427162521/codes/smoke_test.py',
              newContent: 'line three',
              oldContent: 'line two'
            },
            output: '{"success":true}',
            status: 'done',
            toolCallId: 'tool-call-2',
            toolName: 'EasyideaDomainFileReplace',
            type: 'tool'
          }
        ],
        role: 'assistant',
        timestamp: 3
      },
      {
        content: '已完成。',
        finish: 'stop',
        id: 'assistant-final',
        openCodeParts: [
          {
            id: 'text-1',
            text: '已完成。',
            type: 'text'
          }
        ],
        role: 'assistant',
        timestamp: 4
      }
    ])

    render(
      <Messages
        assistant={{ id: 'assistant-1' } as any}
        isOutputted
        route="researchclaw"
        topic={{ id: 'topic-1' } as any}
      />
    )

    expect(await screen.findByTestId('projected-assistant-final')).toHaveTextContent('assistant-final aggregate:2')
    expect(screen.getByTestId('projected-assistant-tool-1')).toHaveTextContent('assistant-tool-1 aggregate:0')
    expect(screen.getByTestId('projected-assistant-tool-2')).toHaveTextContent('assistant-tool-2 aggregate:0')
  })

  it('hides only the active projected assistant timestamp while a ResearchClaw turn is busy', async () => {
    vi.mocked(openCodeConversationBridge.listMessages).mockResolvedValueOnce([{ id: 'raw-message' }])
    vi.mocked(projectOpenCodeSessionMessages).mockReturnValueOnce([
      {
        content: '上一轮问题',
        id: 'projected-user-previous',
        openCodeParts: [],
        role: 'user',
        timestamp: 1
      },
      {
        content: '上一轮回复',
        finish: 'stop',
        id: 'projected-assistant-previous',
        openCodeParts: [],
        role: 'assistant',
        timestamp: 2
      },
      {
        content: '当前问题',
        id: 'projected-user-current',
        openCodeParts: [],
        role: 'user',
        timestamp: 3
      },
      {
        content: '正在回答',
        id: 'projected-assistant-current',
        openCodeParts: [],
        role: 'assistant',
        timestamp: 4
      }
    ])

    render(
      <Messages
        assistant={{ id: 'assistant-1' } as any}
        isOutputted
        route="researchclaw"
        topic={{ id: 'topic-active-projected-timestamp' } as any}
        turnBusy
      />
    )

    expect(await screen.findByTestId('projected-projected-assistant-current')).toHaveAttribute(
      'data-show-timestamp',
      'false'
    )
    expect(screen.getByTestId('projected-projected-assistant-previous')).toHaveAttribute('data-show-timestamp', 'true')
  })

  it('shows the projected assistant timestamp again after the ResearchClaw turn settles', async () => {
    vi.mocked(openCodeConversationBridge.listMessages).mockResolvedValueOnce([{ id: 'raw-message' }])
    vi.mocked(projectOpenCodeSessionMessages).mockReturnValueOnce([
      {
        content: '当前问题',
        id: 'projected-user-current-settled',
        openCodeParts: [],
        role: 'user',
        timestamp: 1
      },
      {
        content: '已经回答',
        finish: 'stop',
        id: 'projected-assistant-current-settled',
        openCodeParts: [],
        role: 'assistant',
        timestamp: 2
      }
    ])

    render(
      <Messages
        assistant={{ id: 'assistant-1' } as any}
        isOutputted
        route="researchclaw"
        topic={{ id: 'topic-settled-projected-timestamp' } as any}
      />
    )

    expect(await screen.findByTestId('projected-projected-assistant-current-settled')).toHaveAttribute(
      'data-show-timestamp',
      'true'
    )
  })

  it('edits the latest projected ResearchClaw user message inline before submitting', async () => {
    const onSubmitEditedLastUserMessage = vi.fn().mockResolvedValue(undefined)
    vi.mocked(openCodeConversationBridge.listMessages).mockResolvedValueOnce([{ id: 'raw-message' }])
    vi.mocked(projectOpenCodeSessionMessages).mockReturnValueOnce([
      {
        content: '上一轮问题',
        id: 'projected-user-previous',
        openCodeParts: [],
        role: 'user',
        timestamp: 1
      },
      {
        content: '上一轮回复',
        finish: 'stop',
        id: 'projected-assistant-previous',
        openCodeParts: [],
        role: 'assistant',
        timestamp: 2
      },
      {
        content: '当前问题',
        id: 'projected-user-current',
        openCodeParts: [],
        role: 'user',
        timestamp: 3
      },
      {
        content: '当前回复',
        finish: 'stop',
        id: 'projected-assistant-current',
        openCodeParts: [],
        role: 'assistant',
        timestamp: 4
      }
    ])

    render(
      <Messages
        assistant={{ id: 'assistant-1' } as any}
        isOutputted
        onSubmitEditedLastUserMessage={onSubmitEditedLastUserMessage}
        route="researchclaw"
        topic={{ id: 'topic-edit-last-user' } as any}
      />
    )

    const latestUser = await screen.findByTestId('projected-projected-user-current')
    const previousUser = screen.getByTestId('projected-projected-user-previous')
    const editButton = within(latestUser).getByRole('button', { name: '编辑并重发' })

    expect(within(previousUser).queryByRole('button', { name: '编辑并重发' })).not.toBeInTheDocument()

    fireEvent.click(editButton)

    const editor = await screen.findByTestId('projected-projected-user-current-editor')
    const textarea = within(editor).getByLabelText('编辑上一条消息')
    expect(textarea).toHaveValue('当前问题')

    fireEvent.change(textarea, { target: { value: '修改后的问题' } })
    fireEvent.click(within(editor).getByRole('button', { name: '发送' }))

    await waitFor(() => {
      expect(onSubmitEditedLastUserMessage).toHaveBeenCalledTimes(1)
    })
    expect(onSubmitEditedLastUserMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        content: '当前问题',
        id: 'projected-user-current',
        role: 'user'
      }),
      '修改后的问题'
    )
  })

  it('cancels inline editing of the latest projected ResearchClaw user message', async () => {
    vi.mocked(openCodeConversationBridge.listMessages).mockResolvedValueOnce([{ id: 'raw-message' }])
    vi.mocked(projectOpenCodeSessionMessages).mockReturnValueOnce([
      {
        content: '当前问题',
        id: 'projected-user-current-cancel',
        openCodeParts: [],
        role: 'user',
        timestamp: 1
      },
      {
        content: '当前回复',
        finish: 'stop',
        id: 'projected-assistant-current-cancel',
        openCodeParts: [],
        role: 'assistant',
        timestamp: 2
      }
    ])

    render(
      <Messages
        assistant={{ id: 'assistant-1' } as any}
        isOutputted
        onSubmitEditedLastUserMessage={vi.fn()}
        route="researchclaw"
        topic={{ id: 'topic-cancel-inline-edit' } as any}
      />
    )

    const latestUser = await screen.findByTestId('projected-projected-user-current-cancel')
    fireEvent.click(within(latestUser).getByRole('button', { name: '编辑并重发' }))

    const editor = await screen.findByTestId('projected-projected-user-current-cancel-editor')
    fireEvent.click(within(editor).getByRole('button', { name: '取消' }))

    expect(screen.queryByTestId('projected-projected-user-current-cancel-editor')).not.toBeInTheDocument()
    expect(screen.getByTestId('projected-projected-user-current-cancel')).toBeInTheDocument()
  })

  it('hides the reverted projected user message and following OpenCode messages', async () => {
    vi.mocked(openCodeConversationBridge.listMessages).mockResolvedValueOnce([{ id: 'raw-message' }])
    vi.mocked(projectOpenCodeSessionMessages).mockReturnValueOnce([
      {
        content: '上一轮问题',
        id: 'projected-user-previous',
        openCodeParts: [],
        role: 'user',
        timestamp: 1
      },
      {
        content: '上一轮回复',
        finish: 'stop',
        id: 'projected-assistant-previous',
        openCodeParts: [],
        role: 'assistant',
        timestamp: 2
      },
      {
        content: '待编辑问题',
        id: 'projected-user-reverted',
        openCodeParts: [],
        role: 'user',
        timestamp: 3
      },
      {
        content: '待替换回复',
        finish: 'stop',
        id: 'projected-assistant-reverted',
        openCodeParts: [],
        role: 'assistant',
        timestamp: 4
      }
    ])

    render(
      <Messages
        assistant={{ id: 'assistant-1' } as any}
        isOutputted
        revertedMessageId="projected-user-reverted"
        route="researchclaw"
        topic={{ id: 'topic-hide-reverted-turn' } as any}
      />
    )

    expect(await screen.findByTestId('projected-projected-assistant-previous')).toBeInTheDocument()
    expect(screen.queryByTestId('projected-projected-user-reverted')).not.toBeInTheDocument()
    expect(screen.queryByTestId('projected-projected-assistant-reverted')).not.toBeInTheDocument()
  })

  it('clears local revert state after OpenCode sync no longer includes the reverted message', async () => {
    const onRevertResolved = vi.fn()
    vi.mocked(openCodeConversationBridge.listMessages).mockResolvedValueOnce([{ id: 'raw-message' }])
    vi.mocked(projectOpenCodeSessionMessages).mockReturnValueOnce([
      {
        content: '保留的问题',
        id: 'projected-user-survived',
        openCodeParts: [],
        role: 'user',
        timestamp: 1
      },
      {
        content: '保留的回复',
        finish: 'stop',
        id: 'projected-assistant-survived',
        openCodeParts: [],
        role: 'assistant',
        timestamp: 2
      }
    ])

    render(
      <Messages
        assistant={{ id: 'assistant-1' } as any}
        isOutputted
        onRevertResolved={onRevertResolved}
        revertedMessageId="projected-user-removed"
        route="researchclaw"
        topic={{ id: 'topic-resolve-reverted-turn' } as any}
      />
    )

    await screen.findByTestId('projected-projected-assistant-survived')

    await waitFor(() => {
      expect(onRevertResolved).toHaveBeenCalledTimes(1)
    })
  })

  it('does not hold the parent busy state after visible local assistant content has completed', async () => {
    const onRenderBusyChange = vi.fn()
    mockTopicMessages = [
      {
        assistantId: 'assistant-1',
        blocks: [],
        content: 'done',
        createdAt: '2026-04-21T00:00:02.000Z',
        id: 'local-assistant-complete',
        role: 'assistant',
        status: AssistantMessageStatus.SUCCESS,
        topicId: 'topic-render-complete',
        updatedAt: '2026-04-21T00:00:02.000Z'
      }
    ]
    vi.mocked(openCodeConversationBridge.listMessages).mockResolvedValueOnce([{ id: 'raw-message' }])
    vi.mocked(projectOpenCodeSessionMessages).mockReturnValueOnce([
      {
        content: 'older projected response',
        id: 'projected-assistant-older',
        openCodeParts: [],
        role: 'assistant',
        timestamp: 1
      }
    ])

    render(
      <Messages
        assistant={{ id: 'assistant-1' } as any}
        isOutputted
        onRenderBusyChange={onRenderBusyChange}
        route="researchclaw"
        topic={{ id: 'topic-render-complete' } as any}
      />
    )

    await flushAsyncWork()

    expect(screen.getByTestId('message-assistant')).toBeInTheDocument()
    expect(onRenderBusyChange).not.toHaveBeenCalledWith(true)
    expect(onRenderBusyChange).toHaveBeenLastCalledWith(false)
  })

  it('releases the parent busy state once local assistant text is visible even before status settles', async () => {
    const onRenderBusyChange = vi.fn()
    mockTopicMessages = [
      {
        assistantId: 'assistant-1',
        blocks: [],
        content: 'visible answer',
        createdAt: '2026-04-21T00:00:02.000Z',
        id: 'local-assistant-visible',
        role: 'assistant',
        status: AssistantMessageStatus.PENDING,
        topicId: 'topic-render-visible',
        updatedAt: '2026-04-21T00:00:02.000Z'
      }
    ]
    vi.mocked(openCodeConversationBridge.listMessages).mockResolvedValueOnce([{ id: 'raw-message' }])
    vi.mocked(projectOpenCodeSessionMessages).mockReturnValueOnce([
      {
        content: '',
        id: 'projected-assistant-stale',
        openCodeParts: [],
        role: 'assistant',
        timestamp: 1
      }
    ])

    render(
      <Messages
        assistant={{ id: 'assistant-1' } as any}
        isOutputted
        onRenderBusyChange={onRenderBusyChange}
        route="researchclaw"
        topic={{ id: 'topic-render-visible' } as any}
      />
    )

    await flushAsyncWork()

    expect(screen.getByTestId('message-assistant')).toBeInTheDocument()
    expect(onRenderBusyChange).not.toHaveBeenCalledWith(true)
    expect(onRenderBusyChange).toHaveBeenLastCalledWith(false)
  })

  it('does not repeat unchanged parent busy notifications when callback identity changes', async () => {
    const firstRenderBusyChange = vi.fn()
    const secondRenderBusyChange = vi.fn()

    const { rerender } = render(
      <Messages
        assistant={{ id: 'assistant-1' } as any}
        isOutputted
        onRenderBusyChange={firstRenderBusyChange}
        route="researchclaw"
        topic={{ id: 'topic-render-busy-stable-callback' } as any}
      />
    )

    await flushAsyncWork()

    expect(firstRenderBusyChange).toHaveBeenCalledTimes(1)
    expect(firstRenderBusyChange).toHaveBeenLastCalledWith(false)

    rerender(
      <Messages
        assistant={{ id: 'assistant-1' } as any}
        isOutputted
        onRenderBusyChange={secondRenderBusyChange}
        route="researchclaw"
        topic={{ id: 'topic-render-busy-stable-callback' } as any}
      />
    )

    await flushAsyncWork()

    expect(firstRenderBusyChange).toHaveBeenCalledTimes(1)
    expect(secondRenderBusyChange).not.toHaveBeenCalled()
  })

  it('backs off ResearchClaw OpenCode message polling while idle', async () => {
    vi.useFakeTimers()
    vi.mocked(openCodeConversationBridge.listMessages).mockResolvedValue([])

    render(
      <Messages
        assistant={{ id: 'assistant-1' } as any}
        isOutputted
        route="researchclaw"
        topic={{ id: 'topic-poll-idle' } as any}
      />
    )

    await flushAsyncWork()
    expect(openCodeConversationBridge.listMessages).toHaveBeenCalledTimes(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(700)
    })
    expect(openCodeConversationBridge.listMessages).toHaveBeenCalledTimes(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(14_300)
    })
    expect(openCodeConversationBridge.listMessages).toHaveBeenCalledTimes(2)
  })

  it('uses a shorter ResearchClaw OpenCode polling interval while a turn is busy', async () => {
    vi.useFakeTimers()
    vi.mocked(openCodeConversationBridge.listMessages).mockResolvedValue([])

    render(
      <Messages
        assistant={{ id: 'assistant-1' } as any}
        isOutputted
        route="researchclaw"
        topic={{ id: 'topic-poll-active' } as any}
        turnBusy
      />
    )

    await flushAsyncWork()
    expect(openCodeConversationBridge.listMessages).toHaveBeenCalledTimes(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1499)
    })
    expect(openCodeConversationBridge.listMessages).toHaveBeenCalledTimes(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(openCodeConversationBridge.listMessages).toHaveBeenCalledTimes(2)
  })
})
