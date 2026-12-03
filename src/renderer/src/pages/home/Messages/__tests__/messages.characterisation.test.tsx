/**
 * Characterisation of the message body the OpenCode timeline uses (OpenCode parts or blocks, the synthetic thinking block, the review blocks), the error
 * boundary around it and the OpenCode review block. Recorded on the code inherited from the fork; the
 * rewrite must give the same recordings.
 *
 * The block renderer, the OpenCode parts view, the thinking block and the selection assistant are
 * stand-ins.
 */
import type { Message } from '@renderer/types/newMessage'
import { AssistantMessageStatus } from '@renderer/types/newMessage'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { Provider } from 'react-redux'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { rendered } from '../../__tests__/support'

const probe = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  viewed: [] as unknown[][]
}))

vi.mock('react-i18next', async (importOriginal) => {
  const { echoTranslation } = await import('../../__tests__/support')
  return { ...(await importOriginal<object>()), useTranslation: () => echoTranslation() }
})
vi.mock('i18next', async (importOriginal) => {
  const { echoT } = await import('../../__tests__/support')
  const actual = await importOriginal<any>()
  return { ...actual, t: echoT, default: { ...actual.default, t: echoT } }
})
vi.mock('@phosphor-icons/react', async (importOriginal) => {
  const { iconModule } = await import('../../__tests__/support')
  return iconModule(await importOriginal<Record<string, unknown>>())
})
vi.mock('@renderer/store', async () => (await import('../../__tests__/support')).testStoreModule())
vi.mock('@renderer/hooks/useSettings', () => ({ useSettings: () => probe.settings }))
vi.mock('@renderer/services/ModelService', () => ({
  getModelUniqId: (model?: any) => (model?.id ? `uniq:${model.id}` : '')
}))
vi.mock('@renderer/utils/opencodeMessageParts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getMessageOpenCodeParts: (message: any) => message?.providerMetadata?.test?.parts ?? [],
  getMessageOpenCodeReview: (message: any) => message?.providerMetadata?.test?.review
}))
vi.mock('@renderer/utils/opencodeToolMetadata', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  extractOpenCodeReviewFromParts: (parts: any[], options: unknown) => {
    const review = parts.find((part) => part.review)?.review
    return review ? { ...review, options } : undefined
  }
}))
vi.mock('@renderer/components/OpenCodeSession/MessageSelectionAssistant', () => ({
  default: (props: any) => <div data-stand-in="selection-assistant">{props.children}</div>
}))
vi.mock('@renderer/pages/project/shared/OpenCodeMessageParts', () => ({
  default: (props: any) => (
    <div
      data-stand-in="opencode-parts"
      data-content={props.content}
      data-parts={props.parts.map((part: any) => part.id).join(',')}
    />
  )
}))
vi.mock('../Blocks', () => ({
  default: (props: any) => (
    <div data-stand-in="blocks" data-blocks={props.blocks.join(',')} data-message={props.message.id} />
  )
}))
vi.mock('../Blocks/ThinkingBlock', () => ({
  default: (props: any) => (
    <div data-stand-in="thinking" data-block={props.block.id} data-force-collapse={String(props.forceAutoCollapse)} />
  )
}))

import store from '@renderer/store'

import MessageErrorBoundary from '../MessageErrorBoundary'
import OpenCodeAwareMessageBody from '../OpenCodeAwareMessageBody'
import OpenCodeReviewBlock from '../OpenCodeReviewBlock'

/** Short names for the stored enums used throughout the fixtures. */
const Reply = AssistantMessageStatus

function message(overrides: Partial<Message> = {}): Message {
  return {
    id: 'm1',
    role: 'assistant',
    assistantId: 'asst',
    topicId: 'topic',
    createdAt: '2026-03-01T08:05:00.000',
    updatedAt: '2026-03-02T09:07:00.000',
    status: Reply.SUCCESS,
    blocks: ['b1', 'b2'],
    model: { id: 'gpt-x', name: 'GPT X', provider: 'openai', group: 'g' },
    ...overrides
  } as Message
}

beforeEach(() => {
  probe.settings = { messageFont: 'system', fontSize: 14, userName: '', messageStyle: 'plain' }
  probe.viewed = []
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('message body', () => {
  const body = (target: Message, extra: Record<string, unknown> = {}) =>
    rendered(
      render(
        <Provider store={store}>
          <OpenCodeAwareMessageBody message={target} {...extra} />
        </Provider>
      ).container
    )

  it('renders the blocks with mentions, or the OpenCode parts of an assistant reply', () => {
    const mentions = [
      { id: 'a', name: 'Model A', provider: 'p' },
      { id: 'b', name: 'Model B', provider: 'p' }
    ]
    expect(body(message({ mentions } as any))).toMatchSnapshot('blocks')
    cleanup()
    const parts = [{ id: 'p1' }, { id: 'p2' }]
    expect(body(message({ providerMetadata: { test: { parts } } } as any))).toMatchSnapshot('parts')
    cleanup()
    expect(body(message({ role: 'user', providerMetadata: { test: { parts } } } as any))).toMatchSnapshot(
      'user ignores parts'
    )
  })

  it('adds the synthetic thinking block and the review blocks', () => {
    const review = {
      diffs: [{ file: 'a.ts', additions: 1, deletions: 0, status: 'modified', patch: '@@ -1 +1 @@\n-a\n+b' }]
    }
    const parts = [{ id: 'p1', review }]
    const synthetic = { id: 'syn', type: 'thinking', content: 'x' }
    expect(
      body(message({ providerMetadata: { test: { parts, review } } } as any), {
        syntheticThinkingBlock: synthetic,
        forceAutoCollapseThinking: true
      })
    ).toMatchSnapshot()
  })
})

describe('message error boundary', () => {
  it('shows the render error with a retry that renders the content again', () => {
    let fail = true
    const Child = () => {
      if (fail) throw new Error('kaput')
      return <span>fine now</span>
    }
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const view = render(
      <MessageErrorBoundary>
        <Child />
      </MessageErrorBoundary>
    )
    expect(rendered(view.container)).toMatchSnapshot()
    fail = false
    fireEvent.click(view.container.querySelector('button')!)
    expect(view.container.textContent).toBe('fine now')
    cleanup()
    fail = true
    const custom = render(
      <MessageErrorBoundary fallback={<b>custom fallback</b>}>
        <Child />
      </MessageErrorBoundary>
    )
    expect(custom.container.innerHTML).toBe('<b>custom fallback</b>')
    quiet.mockRestore()
  })
})

describe('OpenCode review block', () => {
  const review = {
    diffs: [
      {
        file: 'src/a.ts',
        additions: 2,
        deletions: 1,
        status: 'modified',
        patch: 'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -3,2 +3,3 @@\n ctx\n-old\n+new\n+more'
      },
      { file: 'src/new.ts', additions: 3, deletions: 0, status: 'added', before: '', after: 'one\ntwo\nthree\n' },
      { file: 'src/gone.ts', additions: 0, deletions: 1, status: 'deleted' }
    ]
  } as any

  it('summarises the changes and lists the files with their patches', () => {
    const onViewFile = vi.fn()
    const view = render(
      <OpenCodeReviewBlock review={review} onViewFile={onViewFile} summaryPrefix="全部文件更改" variant="summary" />
    )
    expect(rendered(view.container)).toMatchSnapshot('collapsed')
    fireEvent.click(view.container.querySelector('[aria-expanded]')!)
    const fileButtons = Array.from(view.container.querySelectorAll('button')).slice(1)
    for (const button of fileButtons) fireEvent.click(button)
    expect(rendered(view.container)).toMatchSnapshot('expanded')
    expect(onViewFile.mock.calls).toMatchSnapshot('viewed files')
  })

  it('renders nothing without diffs and an inline variant without the hint', () => {
    expect(render(<OpenCodeReviewBlock review={{ diffs: [] } as any} />).container.innerHTML).toBe('')
    cleanup()
    expect(render(<OpenCodeReviewBlock />).container.innerHTML).toBe('')
    cleanup()
    expect(rendered(render(<OpenCodeReviewBlock review={review} />).container)).toMatchSnapshot()
  })
})
