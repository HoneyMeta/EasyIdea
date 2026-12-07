/**
 * Characterisation of the input-bar pieces the project chat and the ResearchClaw window reuse: the
 * attachment strip (icon per file type, name, tooltip preview, removing, the "paste as text" question on
 * right click), the attach button (file dialog filters, unsupported files), the pinned to-do panel (the
 * OpenCode session list or the TodoWrite blocks of a topic, collapsed and expanded, closing), the paste
 * hook and the "update available" button of the tab bar. Recorded on the code inherited from the fork;
 * the rewrite must give the same recordings.
 */
import { MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react'
import { Provider } from 'react-redux'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { clickSettled, hoverSettled, outline, rendered } from '../../__tests__/support'

const probe = vi.hoisted(() => ({
  previews: [] as unknown[][],
  thunks: [] as unknown[][],
  pastes: [] as unknown[][],
  supported: (files: any[]) => files,
  runtime: { update: {} as Record<string, unknown> },
  settings: { autoCheckUpdate: true } as Record<string, unknown>,
  updateDialogs: [] as unknown[]
}))

vi.mock('react-i18next', async (importOriginal) => {
  const { echoTranslation } = await import('../../__tests__/support')
  return { ...(await importOriginal<object>()), useTranslation: () => echoTranslation() }
})
vi.mock('@phosphor-icons/react', async (importOriginal) => {
  const { iconModule } = await import('../../__tests__/support')
  return iconModule(await importOriginal<Record<string, unknown>>())
})
vi.mock('@renderer/store', async () => (await import('../../__tests__/support')).testStoreModule())
vi.mock('@renderer/store/thunk/messageThunk', () => ({
  removeBlocksThunk: (...args: unknown[]) => {
    probe.thunks.push(args)
    return async () => undefined
  }
}))
vi.mock('@renderer/hooks/useAttachment', () => ({
  useAttachment: () => ({ preview: (...args: unknown[]) => probe.previews.push(args) })
}))
vi.mock('@renderer/services/FileManager', () => ({
  default: {
    getSafePath: (file: any) => `/safe/${file.id}${file.ext}`,
    formatFileName: (file: any) => `name:${file.origin_name}`
  }
}))
vi.mock('@renderer/utils/file', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  filterSupportedFiles: async (files: any[], extensions: string[]) => {
    probe.pastes.push(['filter', files.map((file) => file.id), extensions.length])
    return probe.supported(files)
  }
}))
vi.mock('@renderer/services/PasteService', () => ({
  handleChatPaste: async (event: unknown, target: any) => {
    probe.pastes.push(['paste', event, Object.keys(target).sort()])
    target.afterLongText()
    return true
  }
}))
vi.mock('@renderer/hooks/useRuntime', () => ({ useRuntime: () => probe.runtime }))
vi.mock('@renderer/hooks/useSettings', () => ({ useSettings: () => probe.settings }))
vi.mock('@renderer/components/Popups/UpdateDialogPopup', () => ({
  default: { show: (options: unknown) => probe.updateDialogs.push(options) }
}))

import UpdateAppButton from '@renderer/pages/home/components/UpdateAppButton'
import store from '@renderer/store'
import { upsertManyBlocks } from '@renderer/store/messageBlock'
import { newMessagesActions } from '@renderer/store/newMessage'
import { openCodeSessionRequestsActions } from '@renderer/store/openCodeSessionRequests'

import AttachmentPreview from '../AttachmentPreview'
import { PinnedTodoPanel, PinnedTodoPanelView } from '../components/PinnedTodoPanel'
import { usePasteHandler } from '../hooks/usePasteHandler'
import AttachmentButton from '../tools/components/AttachmentButton'

/** Short names for the stored enums used throughout the fixtures. */
const Kind = MessageBlockType
const State = MessageBlockStatus

const file = (id: string, ext: string, extra: Record<string, unknown> = {}) =>
  ({
    id,
    name: `${id}${ext}`,
    origin_name: `${id}-original-name-that-is-long${ext}`,
    path: `/files/${id}${ext}`,
    size: 123456,
    ext,
    type: 'document',
    created_at: '',
    count: 1,
    ...extra
  }) as any

const inStore = (node: React.ReactNode) => render(<Provider store={store}>{node}</Provider>)

beforeEach(() => {
  probe.previews = []
  probe.thunks = []
  probe.pastes = []
  probe.supported = (files) => files
  probe.runtime = { update: {} }
  probe.settings = { autoCheckUpdate: true }
  probe.updateDialogs = []
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('attachment preview', () => {
  const EXTENSIONS = [
    '.png',
    '.JPG',
    '.webp',
    '.docx',
    '.xls',
    '.pptx',
    '.pdf',
    '.md',
    '.zip',
    '.7z',
    '.json',
    '.gd',
    '.url',
    '.sitemap',
    '.folder',
    '.exe',
    ''
  ]

  it('shows a tag per file with an icon for its type and a shortened name', () => {
    const files = EXTENSIONS.map((ext, index) => file(`f${index}`, ext))
    const view = render(
      <AttachmentPreview
        files={files}
        setFiles={() => undefined}
        color="#22a76a"
        tagSize={13}
        tagStyle={{ borderRadius: 999 }}
        className="extra"
      />
    )
    expect(rendered(view.container, { style: true })).toMatchSnapshot()
  })

  it('shows a small picture for an image, and the image icon when the picture cannot be loaded', () => {
    const view = render(<AttachmentPreview files={[file('shot', '.PNG')]} setFiles={() => undefined} />)
    const picture = view.container.querySelector('img')!
    expect(picture.getAttribute('src')).toBe('file:///safe/shot.PNG')
    expect(view.container.querySelector('[data-icon="FileImage"]')).toBeNull()
    fireEvent.error(picture)
    expect(view.container.querySelector('img')).toBeNull()
    expect(view.container.querySelector('[data-icon="FileImage"]')).not.toBeNull()
  })

  it('renders nothing without files', () => {
    expect(render(<AttachmentPreview files={[]} setFiles={() => undefined} />).container.innerHTML).toBe('')
  })

  it('removes a file with its close button and previews files on click', () => {
    const setFiles = vi.fn()
    const files = [file('a', '.pdf'), file('b', '.png'), file('c', '.txt', { type: 'text' })]
    const view = render(<AttachmentPreview files={files} setFiles={setFiles} />)
    fireEvent.click(view.container.querySelectorAll('[data-icon="X"]')[1])
    const names = view.container.querySelectorAll('span[title]')
    fireEvent.click(names[0])
    fireEvent.click(names[2])
    fireEvent.click(names[1])
    expect(probe.previews).toEqual([
      ['/safe/a.pdf', 'name:a-original-name-that-is-long.pdf', 'document', '.pdf'],
      ['/safe/c.txt', 'name:c-original-name-that-is-long.txt', 'text', '.txt']
    ])
    expect(setFiles.mock.calls.map(([next]) => next.map((entry: any) => entry.id))).toMatchSnapshot()
  })

  it('shows the full name, an image preview and the size in the tooltip', async () => {
    const view = render(<AttachmentPreview files={[file('img', '.PNG')]} setFiles={() => undefined} />)
    await hoverSettled(view.container.querySelector('span[title]')!)
    expect(rendered(document.querySelector('.ant-tooltip')!, { style: true })).toMatchSnapshot()
  })

  it('asks before pasting a text attachment as text, and only for text files', async () => {
    const isTextFile = vi.fn(async (path: string) => path.endsWith('.txt'))
    Object.defineProperty(window, 'api', { configurable: true, value: { file: { isTextFile } } })
    const onMenu = vi.fn()
    const files = [file('t', '.txt'), file('p', '.pdf')]
    const view = render(<AttachmentPreview files={files} setFiles={() => undefined} onAttachmentContextMenu={onMenu} />)
    const tags = Array.from(view.container.querySelectorAll('span[title]')).map((name) => name.closest('div')!)
    await act(async () => void fireEvent.contextMenu(tags[1]))
    expect(document.body.textContent).not.toContain('chat.input.paste_text_file_confirm')
    await act(async () => void fireEvent.contextMenu(tags[0]))
    expect(isTextFile.mock.calls).toEqual([['/files/p.pdf'], ['/files/t.txt']])
    expect(document.body.textContent).toContain('chat.input.paste_text_file_confirm')
    const buttons = Array.from(document.querySelectorAll('.ant-btn-circle'))
    fireEvent.click(buttons[1])
    expect(onMenu).toHaveBeenCalledTimes(1)
    expect(onMenu.mock.calls[0][0].id).toBe('t')
    expect(document.body.textContent).not.toContain('chat.input.paste_text_file_confirm')
    await act(async () => void fireEvent.contextMenu(tags[0]))
    fireEvent.click(Array.from(document.querySelectorAll('.ant-btn-circle'))[0])
    expect(onMenu).toHaveBeenCalledTimes(1)
    isTextFile.mockRejectedValueOnce(new Error('io'))
    await act(async () => void fireEvent.contextMenu(tags[0]))
    expect(document.body.textContent).not.toContain('chat.input.paste_text_file_confirm')
  })
})

describe('attach button', () => {
  it('opens the file dialog with the accepted extensions and adds the chosen files', async () => {
    const select = vi.fn(async () => [file('n', '.pdf')])
    Object.defineProperty(window, 'api', { configurable: true, value: { file: { select } } })
    const setFiles = vi.fn()
    const view = render(
      <AttachmentButton
        couldAddImageFile={false}
        extensions={['.pdf', '.md']}
        files={[file('old', '.md')]}
        setFiles={setFiles}
      />
    )
    expect(rendered(view.container)).toMatchSnapshot()
    await clickSettled(view.container.querySelector('button')!)
    expect(select.mock.calls).toEqual([
      [{ properties: ['openFile', 'multiSelections'], filters: [{ name: 'Files', extensions: ['pdf', 'md'] }] }]
    ])
    expect(setFiles.mock.calls[0][0].map((entry: any) => entry.id)).toEqual(['old', 'n'])
  })

  it('lets the dialog show every file for long extension lists, then drops unsupported files', async () => {
    const chosen = [file('a', '.pdf'), file('b', '.exe'), file('c', '.md')]
    const select = vi.fn(async () => chosen)
    Object.defineProperty(window, 'api', { configurable: true, value: { file: { select } } })
    const toast = { info: vi.fn() }
    Object.defineProperty(window, 'toast', { configurable: true, value: toast })
    probe.supported = (files) => files.filter((entry: any) => entry.ext !== '.exe')
    const extensions = Array.from({ length: 21 }, (_, index) => `.e${index}`)
    const setFiles = vi.fn()
    const view = render(
      <AttachmentButton couldAddImageFile extensions={extensions} files={[]} setFiles={setFiles} disabled={false} />
    )
    expect(view.container.querySelector('button')!.getAttribute('aria-label')).toBe(
      'chat.input.upload.image_or_document'
    )
    await clickSettled(view.container.querySelector('button')!)
    expect((select.mock.calls[0] as any)[0].filters).toEqual([{ name: 'Files', extensions: ['*'] }])
    expect(probe.pastes).toEqual([['filter', ['a', 'b', 'c'], 21]])
    expect(setFiles.mock.calls[0][0].map((entry: any) => entry.id)).toEqual(['a', 'c'])
    expect(toast.info).toHaveBeenCalledWith('chat.input.file_not_supported_count{"count":1}')
    probe.supported = () => []
    await clickSettled(view.container.querySelector('button')!)
    expect(setFiles).toHaveBeenCalledTimes(1)
    expect(toast.info).toHaveBeenLastCalledWith('chat.input.file_not_supported_count{"count":3}')
  })

  it('ignores clicks while the dialog is open and a cancelled dialog', async () => {
    let finish: (files: unknown) => void = () => undefined
    const select = vi.fn(() => new Promise((resolve) => (finish = resolve)))
    Object.defineProperty(window, 'api', { configurable: true, value: { file: { select } } })
    const setFiles = vi.fn()
    const view = render(<AttachmentButton couldAddImageFile extensions={['.pdf']} files={[]} setFiles={setFiles} />)
    await clickSettled(view.container.querySelector('button')!)
    await clickSettled(view.container.querySelector('button')!)
    expect(select).toHaveBeenCalledTimes(1)
    await act(async () => finish(undefined))
    expect(setFiles).not.toHaveBeenCalled()
  })

  it('shows the active and disabled states', () => {
    const view = render(
      <AttachmentButton
        couldAddImageFile
        extensions={[]}
        files={[file('x', '.pdf')]}
        setFiles={() => undefined}
        disabled
      />
    )
    expect(rendered(view.container)).toMatchSnapshot()
  })
})

describe('pinned to-do panel', () => {
  const todos = [
    { content: 'Write tests', activeForm: 'Writing tests', status: 'completed' },
    { content: 'Rewrite code', activeForm: 'Rewriting code', status: 'in_progress' },
    { content: 'Ship it', activeForm: '', status: 'pending' }
  ] as any

  it('shows the active item when collapsed and every item when expanded', () => {
    const info = { todos, activeTodo: todos[1], completedCount: 1, totalCount: 3 }
    const onClose = vi.fn()
    const view = render(<PinnedTodoPanelView activeTodoInfo={info} onClose={onClose} />)
    expect(rendered(view.container, { style: true })).toMatchSnapshot('collapsed')
    fireEvent.click(view.container.querySelector('[role="button"]')!.parentElement!)
    expect(rendered(view.container, { style: true })).toMatchSnapshot('expanded')
    fireEvent.click(view.container.querySelector('[aria-label="home.pinned_todo.close"]')!)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('falls back on the other text of an item, then on the fallback text, and hides when the run is over', () => {
    const odd = [
      { content: '', activeForm: 'Only active', status: 'pending' },
      { content: '  ', activeForm: '  ', status: 'in_progress' }
    ] as any
    const view = render(
      <PinnedTodoPanelView activeTodoInfo={{ todos: odd, activeTodo: odd[1], completedCount: 0, totalCount: 2 }} />
    )
    fireEvent.click(view.container.querySelector('[role="button"]')!.parentElement!)
    expect(Array.from(view.container.querySelectorAll('span')).map((span) => span.textContent)).toMatchSnapshot()
    cleanup()
    const ended = render(
      <PinnedTodoPanelView
        activeTodoInfo={{ todos, activeTodo: todos[1], completedCount: 1, totalCount: 3 }}
        runActive={false}
      />
    )
    expect(ended.container.innerHTML).toBe('')
    cleanup()
    expect(render(<PinnedTodoPanelView activeTodoInfo={undefined} />).container.innerHTML).toBe('')
  })

  it("prefers the OpenCode session's list and clears it on close", () => {
    store.dispatch(openCodeSessionRequestsActions.todosUpdated({ sessionId: 'sess', todos }))
    const view = inStore(<PinnedTodoPanel topicId="topic" surfaceSessionKey="sess" />)
    expect(view.container.textContent).toContain('Rewriting code')
    fireEvent.click(view.container.querySelector('[aria-label="home.pinned_todo.close"]')!)
    expect(view.container.innerHTML).toBe('')
    expect(probe.thunks).toEqual([])
  })

  it('falls back on the latest TodoWrite block of the topic and removes all of them on close', async () => {
    const todoBlock = (id: string, messageId: string, list: unknown[]) => ({
      id,
      messageId,
      type: Kind.TOOL,
      toolId: id,
      createdAt: '',
      status: State.SUCCESS,
      metadata: {
        rawMcpToolResponse: {
          id,
          tool: { id, name: 'TodoWrite', type: 'provider' },
          arguments: { todos: list },
          status: 'done'
        }
      }
    })
    const finished = [{ content: 'Old', activeForm: 'Olding', status: 'completed' }]
    store.dispatch(
      upsertManyBlocks([
        todoBlock('t1', 'm1', todos),
        todoBlock('t2', 'm2', finished),
        todoBlock('t3', 'm2', todos.slice(1))
      ] as any)
    )
    for (const [id, blocks] of [
      ['m1', ['t1']],
      ['m2', ['t2', 't3']]
    ] as const) {
      store.dispatch(
        newMessagesActions.addMessage({
          topicId: 'topic2',
          message: {
            id,
            role: 'assistant',
            topicId: 'topic2',
            assistantId: 'a',
            createdAt: '',
            status: 'success',
            blocks: [...blocks]
          } as any
        })
      )
    }
    const view = inStore(<PinnedTodoPanel topicId="topic2" surfaceSessionKey="empty-session" />)
    expect(rendered(view.container)).toMatchSnapshot()
    await clickSettled(view.container.querySelector('[aria-label="home.pinned_todo.close"]')!)
    expect(probe.thunks).toEqual([
      ['topic2', 'm1', ['t1']],
      ['topic2', 'm2', ['t2', 't3']]
    ])
    cleanup()
    expect(inStore(<PinnedTodoPanel topicId="no-such-topic" />).container.innerHTML).toBe('')
  })
})

describe('paste hook', () => {
  it('hands the paste to the paste service and re-measures the input after a long text', async () => {
    vi.useFakeTimers()
    const setDraft = vi.fn()
    const onResize = vi.fn()
    const addFiles = vi.fn()
    const { result } = renderHook(() =>
      usePasteHandler({
        draft: 'typed',
        setDraft,
        onResize,
        accepts: ['.txt'],
        addFiles,
        longTextAsFile: true,
        longTextThreshold: 10,
        translate: (key: string) => key
      })
    )
    const event = { type: 'paste' } as unknown as ClipboardEvent
    await expect(result.current.handlePaste(event)).resolves.toBe(true)
    expect(probe.pastes).toEqual([
      ['paste', event, ['accepts', 'addFiles', 'afterLongText', 'longTextAsFile', 'longTextThreshold', 'translate']]
    ])
    expect(setDraft).toHaveBeenCalledWith('typed')
    expect(onResize).not.toHaveBeenCalled()
    vi.advanceTimersByTime(50)
    expect(onResize).toHaveBeenCalledTimes(1)
  })
})

describe('update button', () => {
  it('shows only for a downloaded update with automatic checks on, not ignored, and opens the update dialog', () => {
    const states = [
      [{ update: undefined }, true],
      [{ update: { downloaded: false } }, true],
      [{ update: { downloaded: true } }, false],
      [{ update: { downloaded: true, ignore: true } }, true],
      [{ update: { downloaded: true, info: { version: '9.9.9' } } }, true]
    ] as const
    const seen: string[] = []
    for (const [runtime, autoCheckUpdate] of states) {
      probe.runtime = runtime as any
      probe.settings = { autoCheckUpdate }
      const view = render(<UpdateAppButton />)
      seen.push(outline(view.container.firstElementChild))
      view.container.querySelector('button')?.click()
      cleanup()
    }
    expect(seen).toMatchSnapshot()
    expect(probe.updateDialogs).toEqual([{ releaseInfo: { version: '9.9.9' } }])
  })

  it('passes null release info when there is none', () => {
    probe.runtime = { update: { downloaded: true } }
    probe.settings = { autoCheckUpdate: true }
    const view = render(<UpdateAppButton />)
    fireEvent.click(view.container.querySelector('button')!)
    expect(probe.updateDialogs).toEqual([{ releaseInfo: null }])
  })
})
