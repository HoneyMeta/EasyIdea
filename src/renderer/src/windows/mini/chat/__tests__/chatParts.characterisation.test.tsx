/**
 * The mini window's chat frame (ChatWindow) and its message row (Message): what they pass on to the
 * message list and to the OpenCode timeline item, the stand-in thinking block of a ResearchClaw reply
 * with deep thinking on, and the hidden last row of the summary views. Recorded on the code inherited
 * from the fork; the rewrite must give the same recordings.
 */
import { AssistantMessageStatus, type Message, MessageBlockType } from '@renderer/types/newMessage'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const probe = vi.hoisted(() => ({
  listProps: [] as Array<Record<string, unknown>>,
  itemProps: [] as Array<Record<string, any>>,
  state: {
    researchClaw: { task: { deepThinkEnabled: false } },
    messageBlocks: { entities: {} as Record<string, unknown> }
  }
}))

vi.mock('@renderer/components/Scrollbar', () => ({
  default: ({ children, className }: { children: unknown; className?: string }) => (
    <div data-testid="scroller" className={className}>
      {children as never}
    </div>
  )
}))
vi.mock('@renderer/windows/mini/chat/components/Messages', () => ({
  default: (props: Record<string, unknown>) => {
    probe.listProps.push(props)
    return <div data-testid="messages" />
  }
}))
vi.mock('@renderer/components/OpenCodeSession/OpenCodeTimelineMessageItem', () => ({
  default: (props: Record<string, unknown>) => {
    probe.itemProps.push(props)
    return <div data-testid="timeline-item" />
  }
}))
vi.mock('@renderer/hooks/useSettings', () => ({ useSettings: () => ({ fontSize: 15 }) }))
vi.mock('@renderer/store', () => ({
  useAppSelector: (select: (state: unknown) => unknown) => select(probe.state)
}))

import ChatWindow from '../ChatWindow'
import MessageItem from '../components/Message'

const assistant = { id: 'a1', name: 'Claw' } as any
const topic = { id: 't1', name: 'T' } as any

function message(extra: Partial<Message> = {}): Message {
  return {
    id: 'm1',
    role: 'assistant',
    assistantId: 'a1',
    topicId: 't1',
    createdAt: '2026-03-01T08:00:00.000Z',
    updatedAt: '2026-03-01T08:00:07.000Z',
    status: AssistantMessageStatus.SUCCESS,
    blocks: [],
    ...extra
  } as Message
}

beforeEach(() => {
  probe.listProps = []
  probe.itemProps = []
  probe.state = { researchClaw: { task: { deepThinkEnabled: false } }, messageBlocks: { entities: {} } }
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('ChatWindow', () => {
  it('renders nothing without an assistant or a topic', () => {
    expect(
      render(<ChatWindow route="researchclaw" assistant={null} topic={topic} isOutputted={false} />).container.innerHTML
    ).toBe('')
    expect(
      render(<ChatWindow route="researchclaw" assistant={assistant} topic={null} isOutputted={false} />).container
        .innerHTML
    ).toBe('')
  })

  it('hands everything to the message list inside a bubble scroller', () => {
    const handlers = { onRevertResolved: vi.fn(), onRenderBusyChange: vi.fn() }
    const { getByTestId } = render(
      <ChatWindow
        route="researchclaw"
        assistant={assistant}
        topic={topic}
        isOutputted
        emptyGuideText="guide"
        pendingUserPreview="draft"
        sessionReady
        revertedMessageId="m0"
        {...handlers}
      />
    )
    expect(getByTestId('scroller').className).toContain('bubble researchclaw-chat')
    expect(probe.listProps.at(-1)).toEqual({
      assistant,
      topic,
      route: 'researchclaw',
      isOutputted: true,
      emptyGuideText: 'guide',
      pendingUserPreview: 'draft',
      sessionReady: true,
      revertedMessageId: 'm0',
      turnBusy: false,
      bottomStatus: undefined,
      currentOpenCodeModelId: undefined,
      onOpenCodeContextMetricsChange: undefined,
      onSubmitEditedLastUserMessage: undefined,
      suppressResearchClawEmptyState: undefined,
      revertingMessageId: undefined,
      ...handlers
    })
    cleanup()
    render(<ChatWindow route="chat" assistant={assistant} topic={topic} isOutputted={false} turnBusy />)
    expect(document.querySelector('[data-testid="scroller"]')!.className).toMatch(/(^| )bubble( |$)/)
    expect(document.querySelector('[data-testid="scroller"]')!.className).not.toContain('researchclaw-chat')
    expect(probe.listProps.at(-1)!.turnBusy).toBe(true)
  })
})

describe('Message', () => {
  const last = () => probe.itemProps.at(-1)!
  const shown = (props: Record<string, any>) => {
    const { syntheticThinkingBlock, ...rest } = props
    return { ...rest, synthetic: syntheticThinkingBlock }
  }

  it('passes a user message on as a timeline item', () => {
    const view = render(
      <MessageItem message={message({ role: 'user' })} total={3} index={0} route="chat" showTimestamp />
    )
    expect(view.container.firstElementChild!.className).toMatch(/message message-user/)
    expect(shown(last())).toEqual({
      kind: 'message',
      message: message({ role: 'user' }),
      synthetic: null,
      fontSize: 15,
      maxWidth: '800px',
      actionSlot: undefined,
      researchClaw: false,
      showTimestamp: true,
      role: 'user'
    })
  })

  it('hides the last row of the summary and explanation views only', () => {
    for (const route of ['summary', 'explanation']) {
      expect(render(<MessageItem message={message()} total={2} index={1} route={route} />).container.innerHTML).toBe('')
      cleanup()
    }
    render(<MessageItem message={message()} total={2} index={0} route="summary" />)
    expect(probe.itemProps.length).toBe(1)
  })

  it('adds a stand-in thinking block to a finished ResearchClaw reply with deep thinking on', () => {
    probe.state.researchClaw.task.deepThinkEnabled = true
    const slot = <b>actions</b>
    const view = render(
      <MessageItem
        message={message({ askId: 'u1', metrics: { time_thinking_millsec: 300 } as any })}
        askMessage={message({ id: 'u1', role: 'user', createdAt: '2026-03-01T07:59:58.000Z' })}
        total={2}
        route="researchclaw"
        actionSlot={slot}
        showTimestamp
      />
    )
    expect(view.container.firstElementChild!.className).toMatch(/message message-assistant/)
    expect(shown(last())).toEqual({
      kind: 'message',
      message: message({ askId: 'u1', metrics: { time_thinking_millsec: 300 } as any }),
      synthetic: {
        id: 'researchclaw-thinking-fallback-m1',
        messageId: 'm1',
        type: MessageBlockType.THINKING,
        status: 'success',
        createdAt: '2026-03-01T08:00:00.000Z',
        updatedAt: '2026-03-01T08:00:07.000Z',
        content: '本轮回复包含深度思考内容。',
        // the stored thinking time (300 ms) is used as the duration, and the stand-in shows at least 1 s
        thinking_millsec: 1000
      },
      fontSize: 15,
      maxWidth: '100%',
      actionSlot: slot,
      researchClaw: true,
      showTimestamp: true,
      role: 'assistant'
    })
  })

  it('ticks while a ResearchClaw reply is still running and hides its time', async () => {
    vi.useFakeTimers({ now: new Date('2026-03-01T08:00:05.000Z') })
    probe.state.researchClaw.task.deepThinkEnabled = true
    render(
      <MessageItem
        message={message({ askId: 'u1', status: AssistantMessageStatus.PROCESSING, updatedAt: undefined })}
        total={1}
        route="researchclaw"
        showTimestamp
      />
    )
    const first = last()
    await act(async () => void (await vi.advanceTimersByTimeAsync(2000)))
    expect({
      showTimestamp: first.showTimestamp,
      status: first.syntheticThinkingBlock.status,
      content: first.syntheticThinkingBlock.content,
      ms: first.syntheticThinkingBlock.thinking_millsec,
      rerendered: probe.itemProps.length > 1
    }).toEqual({
      showTimestamp: false,
      status: 'streaming',
      content: '科研Claw 正在深度思考，请稍候…',
      ms: 1000,
      rerendered: true
    })
  })

  it('adds no stand-in when a thinking block exists, deep thinking is off or the reply has no question', () => {
    probe.state.messageBlocks.entities = { b1: { id: 'b1', type: MessageBlockType.THINKING } }
    probe.state.researchClaw.task.deepThinkEnabled = true
    render(<MessageItem message={message({ askId: 'u1', blocks: ['b1'] })} total={1} route="researchclaw" />)
    const withBlock = last().syntheticThinkingBlock
    cleanup()
    render(<MessageItem message={message({ blocks: [] })} total={1} route="researchclaw" />)
    const noAsk = last().syntheticThinkingBlock
    cleanup()
    probe.state.researchClaw.task.deepThinkEnabled = false
    render(<MessageItem message={message({ askId: 'u1' })} total={1} route="researchclaw" />)
    expect([withBlock, noAsk, last().syntheticThinkingBlock]).toEqual([null, null, null])
  })
})
