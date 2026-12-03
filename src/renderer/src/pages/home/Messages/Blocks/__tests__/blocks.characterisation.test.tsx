/**
 * Characterisation of the message block renderer and every block it can meet in stored or live
 * messages: main text (assistant and user, with citations), thinking, images (single, grouped, pending,
 * generated), files, errors (each way of naming the error, paused, closing, the detail modal), citations
 * (web, Gemini, memories, searching), translations, videos (grouping, local file, unknown kinds), tool
 * blocks, the loading placeholder, unknown and code blocks. Also the tool group card the module chat
 * builds and the store actions and `window.api` calls the blocks make. Recorded on the code inherited
 * from the fork; the rewrite must give the same recordings.
 *
 * Markdown, the tool cards, the thinking header, the image viewer, the player and the attachment strip
 * are stand-ins that show what they are given; they have suites of their own.
 */
import type { Message, MessageBlock } from '@renderer/types/newMessage'
import { AssistantMessageStatus, MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { message as antdMessage } from 'antd'
import type { ReactNode } from 'react'
import { Provider } from 'react-redux'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { clickSettled, rendered } from '../../../__tests__/support'

const probe = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  known: new Set<string>(),
  thunks: [] as unknown[][],
  previews: [] as unknown[][],
  fetched: [] as string[],
  players: [] as Array<{ currentTime: number }>
}))

vi.mock('react-i18next', async (importOriginal) => {
  const { echoTranslation } = await import('../../../__tests__/support')
  const { cloneElement } = await import('react')
  return {
    ...(await importOriginal<object>()),
    useTranslation: () => echoTranslation(probe.known),
    Trans: ({ i18nKey, values, components }: any) => (
      <span data-trans={i18nKey} data-values={JSON.stringify(values)}>
        {components?.provider ? cloneElement(components.provider, undefined, values.provider) : null}
      </span>
    )
  }
})
vi.mock('i18next', async (importOriginal) => {
  const { echoT } = await import('../../../__tests__/support')
  const actual = await importOriginal<any>()
  return { ...actual, t: echoT, default: { ...actual.default, t: echoT } }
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
vi.mock('@renderer/store/thunk/messageThunk', () => ({
  removeBlocksThunk: (...args: unknown[]) => {
    probe.thunks.push(['removeBlocksThunk', ...args])
    return { type: 'test/removeBlocks' }
  }
}))
vi.mock('@renderer/hooks/useSettings', () => ({ useSettings: () => probe.settings }))
vi.mock('@renderer/hooks/useAttachment', () => ({
  useAttachment: () => ({ preview: (...args: unknown[]) => probe.previews.push(args) })
}))
vi.mock('@renderer/services/FileManager', () => ({
  default: {
    getSafePath: (file: any) => (file.path === 'unsafe' ? '' : `/safe/${file.id}${file.ext}`),
    getFilePath: (file: any) => `/raw/${file.id}${file.ext}`,
    formatFileName: (file: any) => `name:${file.origin_name}`
  }
}))
vi.mock('@renderer/i18n/label', () => ({
  getProviderLabel: (id: string) => `provider-label:${id}`,
  getHttpMessageLabel: (code: string) => `http-label:${code}`
}))
vi.mock('@renderer/services/ProviderService', () => ({ getProviderById: (id: string) => ({ id }) }))
vi.mock('@renderer/utils/fetch', () => ({
  fetchWebContent: async (url: string) => {
    probe.fetched.push(url)
    return { content: `Content of ${url} `.repeat(10) }
  }
}))

vi.mock('../../../Markdown/Markdown', () => ({
  default: (props: any) => (
    <div
      data-stand-in="markdown"
      data-block={props.block.id}
      data-sanitize={String(!!props.sanitizeProtocolText)}
      data-status={props.block.status}>
      {props.postProcess ? props.postProcess(props.block.content) : props.block.content}
    </div>
  )
}))
vi.mock('../../Tools/MessageTools', () => ({
  default: (props: any) => (
    <div
      data-stand-in="message-tools"
      data-block={props.block.id}
      data-status={props.block.metadata?.rawMcpToolResponse?.status}
    />
  )
}))
vi.mock('@renderer/components/ThinkingEffect', () => ({
  default: (props: any) => (
    <div
      data-stand-in="thinking-effect"
      data-thinking={String(props.isThinking)}
      data-expanded={String(props.expanded)}>
      <span data-part="time">{props.thinkingTimeText}</span>
      <span data-part="content">{props.content}</span>
    </div>
  )
}))
vi.mock('@renderer/components/ImageViewer', () => ({
  default: (props: any) => <img data-stand-in="image-viewer" src={props.src} style={props.style} />
}))
vi.mock('@renderer/components/OpenCodeSession/OpenCodeUserAttachments', () => ({
  default: (props: any) => (
    <div
      data-stand-in="attachments"
      data-variant={props.variant}
      data-images={JSON.stringify(props.images)}
      className={props.className}
    />
  )
}))
vi.mock('@renderer/components/ErrorDetailModal', () => ({
  ErrorDetailModal: (props: any) =>
    props.open ? (
      <div data-stand-in="error-detail" data-error={JSON.stringify(props.error)}>
        <button type="button" data-action="close-detail" onClick={props.onClose} />
      </div>
    ) : null
}))
vi.mock('@renderer/components/Spinner', () => ({
  default: (props: any) => <div data-stand-in="spinner">{props.text}</div>
}))
vi.mock('react-spinners', () => ({
  BeatLoader: (props: any) => (
    <div
      data-stand-in="beat-loader"
      data-color={props.color}
      data-size={props.size}
      data-speed={props.speedMultiplier}
    />
  )
}))
vi.mock('react-player', () => ({
  default: (props: any) => {
    const element = { currentTime: 0 }
    return (
      <video
        data-stand-in="player"
        src={props.src}
        data-controls={String(!!props.controls)}
        style={props.style}
        onClick={() => {
          if (typeof props.ref === 'object' && props.ref) props.ref.current = element
          probe.players.push(element)
          props.onReady?.()
        }}
      />
    )
  }
}))

import store from '@renderer/store'
import { upsertManyBlocks } from '@renderer/store/messageBlock'

import MessageBlockRenderer from '..'
import ThinkingBlock from '../ThinkingBlock'
import ToolBlockGroup from '../ToolBlockGroup'

/** Short names for the stored enums used throughout the fixtures. */
const Kind = MessageBlockType
const State = MessageBlockStatus
const Reply = AssistantMessageStatus

const AT = '2026-03-01T08:00:00.000Z'

function message(blockIds: string[], overrides: Partial<Message> = {}): Message {
  return {
    id: 'msg',
    role: 'assistant',
    assistantId: 'asst',
    topicId: 'topic',
    createdAt: AT,
    status: Reply.SUCCESS,
    blocks: blockIds,
    ...overrides
  } as Message
}

function blocks(...list: Array<Partial<MessageBlock> & { id: string; type: MessageBlockType }>): MessageBlock[] {
  const full = list.map(
    (entry) => ({ messageId: 'msg', createdAt: AT, status: State.SUCCESS, ...entry }) as MessageBlock
  )
  store.dispatch(upsertManyBlocks(full))
  return full
}

function show(blockList: MessageBlock[], overrides: Partial<Message> = {}, wrap?: (node: ReactNode) => ReactNode) {
  const node = (
    <MessageBlockRenderer
      blocks={blockList.map((entry) => entry.id)}
      message={message(
        blockList.map((entry) => entry.id),
        overrides
      )}
    />
  )
  const view = render(
    <Provider store={store}>
      <MemoryRouter>{wrap ? wrap(node) : node}</MemoryRouter>
    </Provider>
  )
  return { view, text: () => rendered(view.container, { style: true }) }
}

const file = (id: string, ext: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: `${id}${ext}`,
  origin_name: `origin-${id}${ext}`,
  path: `/files/${id}${ext}`,
  size: 2048,
  ext,
  type: ext === '.png' ? 'image' : 'document',
  created_at: AT,
  count: 1,
  ...extra
})

beforeEach(() => {
  probe.settings = {
    messageFont: 'system',
    fontSize: 14,
    thoughtAutoCollapse: false,
    renderInputMessageAsMarkdown: false
  }
  probe.known = new Set()
  probe.thunks = []
  probe.previews = []
  probe.fetched = []
  probe.players = []
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('main text blocks', () => {
  it('renders assistant text as sanitised markdown, and user text as plain text unless the setting says otherwise', () => {
    const list = blocks({ id: 'm1', type: Kind.MAIN_TEXT, content: 'Hello **there**\nsecond line' })
    expect(show(list).text()).toMatchSnapshot('assistant')
    cleanup()
    expect(show(list, { role: 'user' }).text()).toMatchSnapshot('user plain')
    cleanup()
    probe.settings.renderInputMessageAsMarkdown = true
    expect(show(list, { role: 'user' }).text()).toMatchSnapshot('user markdown')
  })

  it('renders code blocks the same way as main text', () => {
    const list = blocks({ id: 'c1', type: Kind.CODE, content: '```js\n1\n```', language: 'js' } as any)
    expect(show(list).text()).toMatchSnapshot()
  })

  it('turns citation marks into citation tags when the text refers to a citation block', () => {
    const list = blocks(
      {
        id: 'cite',
        type: Kind.CITATION,
        response: {
          source: 'websearch',
          results: {
            results: [
              { url: 'https://a.example.com/x', title: 'A', content: 'Alpha **content**' },
              { url: 'https://b.example.com/y', title: 'B', content: 'Beta' }
            ]
          }
        }
      } as any,
      {
        id: 'txt',
        type: Kind.MAIN_TEXT,
        content: 'One [1] two [2] three [3] `[1]`',
        citationReferences: [{ citationBlockId: 'cite', citationBlockSource: 'websearch' }]
      } as any,
      {
        id: 'nocite',
        type: Kind.MAIN_TEXT,
        content: 'Plain [1]',
        citationReferences: [{ citationBlockId: 'missing' }]
      } as any
    )
    expect(show([list[1], list[2]]).text()).toMatchSnapshot()
  })
})

describe('thinking blocks', () => {
  const thinking = (overrides: Record<string, unknown> = {}) =>
    blocks({
      id: 'th',
      type: Kind.THINKING,
      content: 'step one\nstep two',
      thinking_millsec: 2300,
      ...overrides
    } as any)

  it('shows finished thoughts expanded with a copy button and the thinking time', () => {
    expect(show(thinking()).text()).toMatchSnapshot()
  })

  it('collapses finished thoughts when auto-collapse is on, or when the caller forces it', () => {
    probe.settings.thoughtAutoCollapse = true
    expect(show(thinking()).text()).toMatchSnapshot('auto collapse')
    cleanup()
    probe.settings.thoughtAutoCollapse = false
    const [entry] = thinking()
    const view = render(<ThinkingBlock block={entry as any} forceAutoCollapse />)
    expect(view.container.querySelector('[data-stand-in="thinking-effect"]')!.getAttribute('data-expanded')).toBe(
      'false'
    )
  })

  it('stays open while streaming, counts the time up, then settles on the stored time', () => {
    vi.useFakeTimers()
    probe.settings.thoughtAutoCollapse = true
    const [streaming] = thinking({ status: State.STREAMING, thinking_millsec: 0 })
    const view = render(<ThinkingBlock block={streaming as any} />)
    const time = () => view.container.querySelector('[data-part="time"]')!.textContent
    const expanded = () =>
      view.container.querySelector('[data-stand-in="thinking-effect"]')!.getAttribute('data-expanded')
    expect([time(), expanded()]).toEqual(['chat.thinking{"seconds":"0.1"}', 'true'])
    expect(view.container.querySelector('[aria-label="common.copy"]')).toBeNull()
    act(() => void vi.advanceTimersByTime(1500))
    expect(time()).toBe('chat.thinking{"seconds":"1.5"}')
    view.rerender(<ThinkingBlock block={{ ...streaming, status: State.SUCCESS, thinking_millsec: 4200 } as any} />)
    expect([time(), expanded()]).toEqual(['chat.deeply_thought{"seconds":"4.2"}', 'false'])
    view.rerender(
      <ThinkingBlock block={{ ...streaming, status: State.SUCCESS, thinking_millsec: Number.NaN } as any} />
    )
    expect(time()).toBe('chat.deeply_thought{"seconds":"0.1"}')
    view.rerender(<ThinkingBlock block={{ ...streaming, status: State.SUCCESS, thinking_millsec: 999 } as any} />)
    expect(time()).toBe('chat.deeply_thought{"seconds":"0.1"}')
    view.rerender(<ThinkingBlock block={{ ...streaming, status: State.SUCCESS, thinking_millsec: 3_600_000 } as any} />)
    expect(time()).toBe('chat.deeply_thought{"seconds":"3600.0"}')
  })

  it('draws the copy icon with lucide at 14px in the button colour', () => {
    // Before: <i class="iconfont icon-copy"></i>, a 14px glyph of the icon font inherited from the fork.
    // After: lucide's Copy, 14px, stroked in currentColor (the button's muted text colour).
    const view = render(<ThinkingBlock block={thinking()[0] as any} />)
    const button = view.container.querySelector('[aria-label="common.copy"]')!
    const icon = button.querySelector('svg.lucide-copy')!
    expect(['width', 'height', 'stroke'].map((name) => icon.getAttribute(name))).toEqual(['14', '14', 'currentColor'])
    expect(button.querySelector('.iconfont')).toBeNull()
  })

  it('toggles open and closed from the header', () => {
    const view = render(<ThinkingBlock block={thinking()[0] as any} />)
    const expanded = () =>
      view.container.querySelector('[data-stand-in="thinking-effect"]')!.getAttribute('data-expanded')
    fireEvent.click(view.container.querySelector('.ant-collapse-header')!)
    expect(expanded()).toBe('false')
    fireEvent.click(view.container.querySelector('.ant-collapse-header')!)
    expect(expanded()).toBe('true')
  })

  it('copies the visible thought text and shows a check for two seconds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const writes: string[] = []
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => void writes.push(text) }
    })
    const success = vi.spyOn(antdMessage, 'success').mockImplementation(() => undefined as any)
    const outer = vi.fn()
    const [entry] = thinking({ content: 'keep <tool_use>drop</tool_use> this' })
    const view = render(
      <div onClick={outer}>
        <ThinkingBlock block={entry as any} />
      </div>
    )
    await clickSettled(view.container.querySelector('[aria-label="common.copy"]')!)
    expect(writes).toEqual(['keep  this'])
    expect(success).toHaveBeenCalledWith({ content: 'message.copied', key: 'copy-message' })
    expect(view.container.querySelector('[data-icon="Check"]')).not.toBeNull()
    expect(outer).not.toHaveBeenCalled()
    act(() => void vi.advanceTimersByTime(2000))
    expect(view.container.querySelector('[data-icon="Check"]')).toBeNull()
    success.mockRestore()
  })

  it('reports a failed copy', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async () => Promise.reject(new Error('no')) }
    })
    const failure = vi.spyOn(antdMessage, 'error').mockImplementation(() => undefined as any)
    const view = render(<ThinkingBlock block={thinking()[0] as any} />)
    await clickSettled(view.container.querySelector('[aria-label="common.copy"]')!)
    expect(failure).toHaveBeenCalledWith({ content: 'message.copy.failed', key: 'copy-message-error' })
    failure.mockRestore()
  })

  it('renders nothing for an empty finished thought', () => {
    const view = render(<ThinkingBlock block={thinking({ content: '' })[0] as any} />)
    expect(view.container.innerHTML).toBe('')
  })
})

describe('image blocks', () => {
  it('shows one image, a group of images, pending and failed images', () => {
    const list = blocks(
      { id: 'i1', type: Kind.IMAGE, file: file('pic', '.png') } as any,
      { id: 't', type: Kind.MAIN_TEXT, content: 'between' },
      {
        id: 'i2',
        type: Kind.IMAGE,
        metadata: { generateImageResponse: { type: 'url', images: ['https://g/1.png', 'https://g/2.png'] } }
      } as any,
      {
        id: 'i3',
        type: Kind.IMAGE,
        file: file('unsafe-pic', '.png', { path: 'unsafe' }),
        status: State.STREAMING
      } as any,
      { id: 'i4', type: Kind.IMAGE, status: State.PENDING } as any,
      { id: 'i5', type: Kind.IMAGE, status: State.ERROR, file: file('x', '.png') } as any,
      { id: 'i6', type: Kind.IMAGE } as any
    )
    expect(show(list).text()).toMatchSnapshot()
  })
})

describe('file blocks', () => {
  it('lists the file and opens its preview', () => {
    const list = blocks(
      { id: 'f1', type: Kind.FILE, file: file('doc', '.pdf', { type: 'document' }) } as any,
      { id: 'f2', type: Kind.FILE, file: file('notes', '.txt', { type: 'text' }) } as any,
      { id: 'f3', type: Kind.FILE } as any
    )
    const { view, text } = show(list)
    expect(text()).toMatchSnapshot()
    const links = view.container.querySelectorAll<HTMLElement>('.ant-upload-list-item-name')
    fireEvent.click(links[0])
    fireEvent.click(links[1])
    expect(probe.previews).toEqual([
      ['/safe/doc.pdf', 'name:origin-doc.pdf', 'document', '.pdf'],
      ['/safe/notes.txt', 'name:origin-notes.txt', 'text', '.txt']
    ])
  })

  it('reports a file type it cannot preview', () => {
    const modal = { error: vi.fn() }
    Object.defineProperty(window, 'modal', { configurable: true, value: modal })
    const list = blocks({ id: 'f4', type: Kind.FILE, file: file('odd', '.xyz', { type: 'weird' }) } as any)
    const { view } = show(list)
    fireEvent.click(view.container.querySelector('.ant-upload-list-item-name')!)
    expect(modal.error).toHaveBeenCalledWith({ content: 'files.preview.error', centered: true })
    expect(probe.previews).toEqual([])
  })
})

describe('error blocks', () => {
  const error = (id: string, err: Record<string, unknown>, status = State.SUCCESS) =>
    blocks({ id, type: Kind.ERROR, error: err, status } as any)

  it('names the error by its i18n key, its message key, its HTTP status or its message', () => {
    probe.known = new Set(['error.quota_exceeded', 'error.chat.response', 'error.no_api_key'])
    const list = [
      ...error('e1', { name: 'X', message: 'whatever', i18nKey: 'no_api_key', providerId: 'openai' }),
      ...error('e2', { name: 'X', message: 'quota_exceeded' }),
      ...error('e3', { name: 'X', message: 'Too many requests', status: 429 }),
      ...error('e4', { name: 'X', message: 'Bad gateway', statusCode: 502 }),
      ...error('e5', { name: 'X', message: 'Teapot', status: 418 }),
      ...error('e6', { name: 'X', message: 'Something odd' }),
      ...error('e7', { name: 'X', message: 'whatever', i18nKey: 'no_api_key' }),
      ...error('e8', { name: 'X', message: 'chat.response', i18nKey: 'unknown_key', providerId: 'openai' })
    ]
    expect(show(list).text()).toMatchSnapshot()
  })

  it('opens the details from the alert and from its button, and hides them for paused replies', () => {
    const { view } = show(error('e9', { name: 'X', message: 'boom', stack: 'trace' }))
    fireEvent.click(view.container.querySelector('.ant-alert')!)
    expect(view.container.querySelector('[data-stand-in="error-detail"]')!.getAttribute('data-error')).toBe(
      JSON.stringify({ name: 'X', message: 'boom', stack: 'trace' })
    )
    fireEvent.click(view.container.querySelector('[data-action="close-detail"]')!)
    expect(view.container.querySelector('[data-stand-in="error-detail"]')).toBeNull()
    fireEvent.click(view.container.querySelector('.ant-alert-action button')!)
    expect(view.container.querySelector('[data-stand-in="error-detail"]')).not.toBeNull()
    cleanup()
    const paused = show(error('e10', { name: 'X', message: 'paused' }, State.PAUSED))
    expect(paused.text()).toMatchSnapshot('paused')
    fireEvent.click(paused.view.container.querySelector('.ant-alert')!)
    expect(paused.view.container.querySelector('[data-stand-in="error-detail"]')).toBeNull()
    cleanup()
    probe.settings.enableDeveloperMode = true
    const developer = show(error('e11', { name: 'X', message: 'paused' }, State.PAUSED))
    expect(developer.view.container.querySelector('.ant-alert-action button')).not.toBeNull()
  })

  it('removes the block a moment after the alert is closed', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { view } = show(error('e12', { name: 'X', message: 'gone' }))
    fireEvent.click(view.container.querySelector('.ant-alert-close-icon')!)
    expect(probe.thunks).toEqual([])
    act(() => void vi.advanceTimersByTime(350))
    expect(probe.thunks).toEqual([['removeBlocksThunk', 'topic', 'msg', ['e12']]])
  })
})

describe('citation blocks', () => {
  it('shows searching, web citations, Gemini grounding and memories', async () => {
    const list = blocks(
      { id: 'cs', type: Kind.CITATION, status: State.PROCESSING } as any,
      {
        id: 'cw',
        type: Kind.CITATION,
        response: {
          source: 'websearch',
          results: {
            results: [
              { url: 'https://one.example.com/a', title: 'One', content: 'c1' },
              { url: 'https://two.example.com/b', title: '', content: 'c2' },
              { url: 'https://one.example.com/a', title: 'Dup', content: 'c3' },
              { url: 'https://three.example.com/c', title: 'Three' },
              { url: 'https://four.example.com/d', title: 'Four' }
            ]
          }
        }
      } as any,
      {
        id: 'cg',
        type: Kind.CITATION,
        response: {
          source: 'gemini',
          results: {
            groundingChunks: [{ web: { uri: 'https://gem.example.com', title: 'Gem' } }],
            searchEntryPoint: {
              renderedContent:
                '<style>@media (prefers-color-scheme: light) { .a { background-color: #fff; border: 1px solid red; } } .chip {\nborder-color: blue; } .gradient { background: red; color: x; }</style><div class="carousel"><a class="chip">q</a></div>'
            }
          }
        }
      } as any,
      {
        id: 'cm',
        type: Kind.CITATION,
        memories: [{ id: 'm', memory: 'remembered fact', hash: 'abcdef123456' }]
      } as any,
      { id: 'cn', type: Kind.CITATION } as any,
      {
        id: 'cp',
        type: Kind.CITATION,
        status: State.PAUSED,
        memories: [{ id: 'm', memory: 'x' }]
      } as any
    )
    const { view, text } = show(list)
    expect(text()).toMatchSnapshot('blocks')
    const styleText = view.container.querySelector('style')?.textContent
    expect(styleText).toMatchSnapshot('gemini styles')
    await act(async () => {
      fireEvent.click(view.container.querySelectorAll('button')[0])
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    // the page texts are fetched for the cards; wait until every card has its text
    await waitFor(() => expect(document.querySelector('.ant-popover .ant-skeleton')).toBeNull(), { timeout: 3000 })
    expect(rendered(document.querySelector('.ant-popover')!)).toMatchSnapshot('web popover')
    expect(probe.fetched).toEqual([
      'https://one.example.com/a',
      'https://two.example.com/b',
      'https://three.example.com/c',
      'https://four.example.com/d'
    ])
  })

  it('opens citation links in the browser or as local files', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    const openPath = vi.fn()
    Object.defineProperty(window, 'api', { configurable: true, value: { ...(window as any).api, file: { openPath } } })
    const list = blocks(
      {
        id: 'cw2',
        type: Kind.CITATION,
        response: { source: 'websearch', results: { results: [{ url: 'https://web.example.com', title: 'Web' }] } }
      } as any,
      { id: 'cm2', type: Kind.CITATION, memories: [{ id: 'm', memory: 'fact', hash: 'h' }] } as any
    )
    const { view } = show(list)
    const buttons = view.container.querySelectorAll('button')
    await act(async () => {
      fireEvent.click(buttons[0])
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    fireEvent.click(document.querySelector('.ant-popover a')!)
    expect(open).toHaveBeenCalledWith('https://web.example.com', '_blank', 'noopener,noreferrer')
    await act(async () => {
      fireEvent.click(buttons[1])
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    const memoryPopover = Array.from(document.querySelectorAll('.ant-popover')).at(-1)!
    expect(rendered(memoryPopover)).toMatchSnapshot('memory popover')
    fireEvent.click(memoryPopover.querySelector('a')!)
    expect(openPath).toHaveBeenCalledWith('')
    open.mockRestore()
  })
})

describe('translation blocks', () => {
  it('shows a loader until the translation arrives, then the markdown', () => {
    const list = blocks(
      { id: 'tr1', type: Kind.TRANSLATION, content: '', targetLanguage: 'en' } as any,
      { id: 'tr2', type: Kind.TRANSLATION, content: 'translate.processing', targetLanguage: 'en' } as any,
      { id: 'tr3', type: Kind.TRANSLATION, content: 'Translated text', targetLanguage: 'en' } as any
    )
    expect(show(list).text()).toMatchSnapshot()
  })
})

describe('video blocks', () => {
  it('plays local videos from their start time, groups blocks of the same file and reports what it cannot play', () => {
    const list = blocks(
      {
        id: 'v1',
        type: Kind.VIDEO,
        filePath: '/v/a.mp4',
        metadata: { type: 'video', video: { path: '/v/a.mp4' }, startTime: 12.7 }
      } as any,
      { id: 'tx', type: Kind.MAIN_TEXT, content: 'text' },
      {
        id: 'v2',
        type: Kind.VIDEO,
        filePath: '/v/a.mp4',
        metadata: { type: 'video', video: { path: '/v/a.mp4' }, startTime: 99 }
      } as any,
      {
        id: 'v3',
        type: Kind.VIDEO,
        filePath: '/v/b.mp4',
        metadata: { type: 'clip', video: { path: '/v/b.mp4' } }
      } as any,
      { id: 'v4', type: Kind.VIDEO, url: 'https://v.example.com/c.mp4', metadata: { type: 'clip' } } as any,
      {
        id: 'v5',
        type: Kind.VIDEO,
        url: 'https://v.example.com/d.mp4',
        metadata: { type: 'video' }
      } as any,
      { id: 'v6', type: Kind.VIDEO } as any
    )
    const { view, text } = show(list)
    expect(text()).toMatchSnapshot()
    fireEvent.click(view.container.querySelector('[data-stand-in="player"]')!)
    expect(probe.players).toEqual([{ currentTime: 12 }])
  })
})

describe('tool, placeholder and other blocks', () => {
  it('renders each tool block on its own with the images it generated', () => {
    const list = blocks(
      {
        id: 'tool1',
        type: Kind.TOOL,
        toolId: 'tool1',
        metadata: {
          rawMcpToolResponse: {
            id: 'c1',
            tool: { id: 'x', name: 'Bash', type: 'provider' },
            status: 'done',
            response: 'ok'
          }
        }
      } as any,
      {
        id: 'tool2',
        type: Kind.TOOL,
        toolId: 'tool2',
        metadata: {
          rawMcpToolResponse: {
            id: 'c2',
            tool: { id: 'y', name: 'image_gen', type: 'provider' },
            status: 'done',
            response: { displayImageUrl: 'https://img.example.com/out.png' }
          }
        }
      } as any
    )
    expect(show(list).text()).toMatchSnapshot()
  })

  it('shows the loading placeholder while the reply is processing, and nothing for unknown blocks', () => {
    const list = blocks(
      { id: 'u1', type: Kind.UNKNOWN, status: State.PROCESSING },
      { id: 'cmp', type: 'compact' as MessageBlockType, content: 'summary' } as any,
      { id: 'weird', type: 'weird' as MessageBlockType } as any
    )
    for (const status of [Reply.PENDING, Reply.PROCESSING, Reply.SEARCHING, Reply.SUCCESS, Reply.PAUSED, Reply.ERROR]) {
      expect(show(list, { status }).text()).toMatchSnapshot(status)
      cleanup()
    }
  })

  it('skips block ids that are not in the store', () => {
    const list = blocks({ id: 'there', type: Kind.MAIN_TEXT, content: 'present' })
    const view = render(
      <Provider store={store}>
        <MessageBlockRenderer blocks={['missing', 'there']} message={message(['missing', 'there'])} />
      </Provider>
    )
    expect(view.container.querySelectorAll('.block-wrapper').length).toBe(1)
    expect(list.length).toBe(1)
  })
})

describe('tool block group', () => {
  const tool = (id: string, status: string, extra: Record<string, unknown> = {}) =>
    ({
      id,
      messageId: 'msg',
      type: Kind.TOOL,
      toolId: id,
      createdAt: '2026-03-01T08:00:00.000Z',
      updatedAt: '2026-03-01T08:00:02.500Z',
      status: State.SUCCESS,
      metadata: { rawMcpToolResponse: { id, tool: { id, name: 'Read', type: 'builtin' }, status, ...extra } }
    }) as any

  it('summarises the group: count, elapsed time of the first unfinished call and its status', () => {
    vi.useFakeTimers({ now: new Date('2026-03-01T08:00:05.000Z') })
    const scrolled: string[] = []
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.getAttribute('data-block-id') ?? '')
    }
    const view = render(<ToolBlockGroup blocks={[tool('a', 'done'), tool('b', 'invoking'), tool('c', 'pending')]} />)
    expect(rendered(view.container)).toMatchSnapshot('running')
    expect(scrolled).toEqual(['b'])
    act(() => void vi.advanceTimersByTime(1000))
    expect(view.container.querySelector('.ant-collapse-header')!.textContent).toContain('已耗时 6.0s')
    view.rerender(<ToolBlockGroup blocks={[tool('a', 'done'), tool('b', 'error'), tool('c', 'cancelled')]} />)
    expect(rendered(view.container)).toMatchSnapshot('finished with errors')
    fireEvent.click(view.container.querySelector('.ant-collapse-header')!)
    expect(view.container.querySelector('.ant-collapse-item-active')).toBeNull()
  })

  it('shows the images the tools generated under the group', () => {
    const generated = tool('g', 'done', { response: { displayImages: ['https://img.example.com/1.png'] } })
    const view = render(<ToolBlockGroup blocks={[generated]} />)
    expect(view.container.querySelector('[data-stand-in="attachments"]')!.getAttribute('data-images')).toBe(
      JSON.stringify(['https://img.example.com/1.png'])
    )
  })
})
