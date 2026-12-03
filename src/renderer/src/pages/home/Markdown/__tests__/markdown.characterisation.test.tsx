/**
 * Characterisation of the chat Markdown renderer: the DOM it produces for a corpus of answers (headings
 * and their ids, lists, tables, every kind of code block, inline and display math with KaTeX and MathJax,
 * footnotes, citations, links, raw HTML and what the safety plan does with it, indented code, SVG), how
 * it drives the smooth-stream hook while a block streams, the LaTeX copy buttons, the table toolbar, the
 * code-block save event and the SVG preview. Recorded on the code inherited from the fork; the rewrite
 * must give the same recordings.
 *
 * The code block view, the image viewer, link cards, favicons and the shadow-DOM style host are
 * stand-ins that show the props they get; they have suites of their own.
 */
import type { MainTextMessageBlock } from '@renderer/types/newMessage'
import { MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { clickSettled, hoverSettled, outline, rendered, settle } from '../../__tests__/support'

const probe = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  stream: [] as unknown[][],
  events: [] as unknown[][],
  previews: [] as unknown[][],
  excel: { result: true as boolean | Error, calls: [] as string[] }
}))

vi.mock('react-i18next', async (importOriginal) => {
  const { echoTranslation } = await import('../../__tests__/support')
  return { ...(await importOriginal<object>()), useTranslation: () => echoTranslation() }
})
vi.mock('@phosphor-icons/react', async (importOriginal) => {
  const { iconModule } = await import('../../__tests__/support')
  return iconModule(await importOriginal<Record<string, unknown>>())
})
vi.mock('@renderer/components/Icons', async (importOriginal) => {
  const { iconModule } = await import('../../__tests__/support')
  return iconModule(await importOriginal<Record<string, unknown>>())
})
vi.mock('@renderer/store', async () => (await import('../../__tests__/support')).testStoreModule())
vi.mock('@renderer/hooks/useSettings', () => ({ useSettings: () => probe.settings }))

// The real hook reveals text on animation frames; this one shows every chunk at once and records the calls.
vi.mock('@renderer/hooks/useSmoothStream', async () => {
  const { useRef } = await import('react')
  return {
    useSmoothStream: (options: { onUpdate: (text: string) => void; streamDone: boolean; initialText?: string }) => {
      const shown = useRef(options.initialText ?? '')
      const latest = useRef(options)
      latest.current = options
      probe.stream.push(['render', { streamDone: options.streamDone, initialText: options.initialText }])
      const handle = useRef({
        addChunk: (chunk: string) => {
          probe.stream.push(['addChunk', chunk])
          shown.current += chunk
          latest.current.onUpdate(shown.current)
        },
        reset: (text = '') => {
          probe.stream.push(['reset', text])
          shown.current = text
          latest.current.onUpdate(text)
        }
      })
      return handle.current
    }
  }
})

vi.mock('@renderer/services/EventService', async (importOriginal) => {
  const actual = await importOriginal<Record<string, any>>()
  return {
    ...actual,
    EventEmitter: { ...actual.EventEmitter, emit: (...args: unknown[]) => probe.events.push(args) }
  }
})
vi.mock('@renderer/services/ImagePreviewService', () => ({
  ImagePreviewService: { show: (...args: unknown[]) => probe.previews.push(args) }
}))
vi.mock('@renderer/utils/exportExcel', () => ({
  exportTableToExcel: async (source: string) => {
    probe.excel.calls.push(source)
    if (probe.excel.result instanceof Error) throw probe.excel.result
    return probe.excel.result
  }
}))
vi.mock('@renderer/components/CodeBlockView', () => ({
  CodeBlockView: (props: any) => (
    <div
      data-stand-in="code-block-view"
      data-language={props.language}
      data-force-image-tools={String(props.forceCodeImageTools)}>
      <button type="button" data-action="save" onClick={() => props.onSave?.('edited code')} />
      {props.children}
    </div>
  ),
  HtmlArtifactsCard: (props: any) => (
    <div data-stand-in="html-artifacts" data-streaming={String(props.isStreaming)}>
      <button type="button" data-action="save" onClick={() => props.onSave?.('<p>edited</p>')} />
      {props.html}
    </div>
  )
}))
vi.mock('@renderer/components/ImageViewer', () => ({
  default: (props: any) => (
    <img data-stand-in="image-viewer" src={props.src} alt={props.alt} title={props.title} style={props.style} />
  )
}))
vi.mock('@renderer/components/OGCard', () => ({
  OGCard: (props: any) => <div data-stand-in="og-card" data-link={props.link} data-show={String(props.show)} />
}))
vi.mock('@renderer/components/Icons/FallbackFavicon', () => ({
  default: (props: any) => <i data-stand-in="favicon" data-hostname={props.hostname} data-alt={props.alt} />
}))
vi.mock('@renderer/components/MarkdownShadowDOMRenderer', () => ({
  default: (props: any) => <div data-stand-in="shadow-dom">{props.children}</div>
}))

import store from '@renderer/store'
import { upsertOneBlock } from '@renderer/store/messageBlock'

import Markdown from '../Markdown'

/** Short names for the stored enums used throughout the fixtures. */
const Kind = MessageBlockType
const State = MessageBlockStatus

const KATEX = { mathEngine: 'KaTeX', mathEnableSingleDollar: true, codeFancyBlock: true }

function block(content: string, overrides: Partial<MainTextMessageBlock> = {}): MainTextMessageBlock {
  return {
    id: 'blk',
    messageId: 'msg',
    type: Kind.MAIN_TEXT,
    status: State.SUCCESS,
    createdAt: '2026-01-01T00:00:00.000Z',
    content,
    ...overrides
  }
}

function show(content: string, props: Record<string, unknown> = {}) {
  const view = render(<Markdown block={block(content)} {...props} />)
  return rendered(view.container, { style: true })
}

/** jsdom's Blob has no text(). */
const blobText = (blob: Blob) =>
  new Promise<string>((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.readAsText(blob)
  })

beforeEach(() => {
  Object.defineProperty(window, 'ClipboardItem', { configurable: true, value: undefined })
  probe.settings = { ...KATEX }
  probe.stream = []
  probe.events = []
  probe.previews = []
  probe.excel = { result: true, calls: [] }
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const CORPUS: Record<string, string> = {
  headings:
    '# Title\n\n## Section One\n\n## Section One\n\n### 中文 标题!\n\n#### `code` and **bold**\n\n##### ​zero-width\n\n###### ',
  lists: '- a\n- b\n  - nested\n\n1. one\n2. two\n\n3. three\n\n- [ ] todo\n- [x] done',
  emphasis: '*em* **strong** ~~strike~~ ~single~ `code` <kbd>Ctrl</kbd>\nline two  \nhard break',
  table: '| A | B |\n|:--|--:|\n| 1 | **2** |\n| x | `y` |',
  codeBlocks:
    '```ts\nconst a = 1\n```\n\n```mermaid\ngraph TD; A-->B\n```\n\n```svg\n<svg width="10" height="10"></svg>\n```\n\n```\nplain fence\nsecond line\n```\n\n```html\n<p>hi</p>\n```\n\n```\none line\n```',
  inlineCode: 'Use `npm install` here',
  indentedCode: 'Paragraph\n\n    indented code stays text\n\nend',
  mathInline: 'Euler $e^{i\\pi}+1=0$ and \\(a^2\\) inline',
  mathBlock: '$$\n\\int_0^1 x\\,dx\n$$\n\nand \\[ b^2 \\] display',
  mathSingleDollarPrices: 'It costs $5 and $10 today',
  footnotes: 'Claim[^1] and another[^note].\n\n[^1]: First note.\n[^note]: Second note.',
  links:
    '[site](https://example.com/a%20b) <https://auto.example.org> [anchor](#part) [mail](mailto:x@y.z) [bad](javascript:alert(1))',
  citations:
    'Fact [<sup data-citation=\'{"id":1,"url":"https://news.example.com/a","title":"News","content":"Body text"}\'>1</sup>](https://news.example.com/a) and [<sup>2</sup>](https://other.example.com)',
  images:
    '![alt text](https://img.example.com/a.png "Title")\n\n![](  )\n\ntext ![inline](data:image/png;base64,AAAA) more\n\n![jpeg](data:image/jpeg;base64,BBBB) ![gif](data:image/gif;base64,CCCC)',
  alerts: '> [!NOTE]\n> Useful info\n\n> [!WARNING]\n> Careful\n\n> plain quote',
  rawHtml:
    '<details><summary>More</summary>\n\nHidden **text**\n\n</details>\n\n<div align="center"><b>bold</b> <span data-x="1">span</span></div>\n\n<sub>low</sub><sup>high</sup>',
  disallowed: '<p>ok</p><script>alert(1)</script><iframe src="https://evil.example"></iframe>after',
  unknownHtmlOnly: 'text with <custom-tag>inside</custom-tag> and <img src="x.png">',
  svg: '<svg width="100" height="50"><rect width="10" height="10"/></svg>\n\n<svg viewBox="0 0 10 10" width="20pt" height="10pt"></svg>\n\n<svg width="3em" height="2em" style="color: red;"></svg>',
  styleTag: '<style>.x{color:red}</style><p class="x">styled</p>',
  cjk: '中文**加粗**文字，以及*斜体*。',
  hr: 'above\n\n---\n\nbelow',
  protocol: 'Answer\n<tool_use>secret</tool_use>\nto=functions.x: hidden\nfinal channel stuff\nvisible end'
}

describe('Markdown corpus with KaTeX', () => {
  for (const [name, content] of Object.entries(CORPUS)) {
    it(`renders ${name}`, () => {
      expect(show(content)).toMatchSnapshot()
    })
  }
})

describe('Markdown math settings', () => {
  const math = CORPUS.mathInline + '\n\n' + CORPUS.mathBlock + '\n\n' + CORPUS.mathSingleDollarPrices

  it('renders no math when the engine is none', () => {
    probe.settings = { ...KATEX, mathEngine: 'none' }
    expect(show(math)).toMatchSnapshot()
  })

  it('ignores single dollars when the setting is off', () => {
    probe.settings = { ...KATEX, mathEnableSingleDollar: false }
    expect(show(math)).toMatchSnapshot()
  })

  it('renders MathJax output', () => {
    probe.settings = { ...KATEX, mathEngine: 'MathJax' }
    const view = render(<Markdown block={block('$$x^2$$ and $y$')} />)
    const containers = Array.from(view.container.querySelectorAll('mjx-container'))
    const attributes = containers.map((node) => Array.from(node.attributes, (a) => `${a.name}=${a.value}`).sort())
    expect(attributes).toMatchSnapshot()
    expect(view.container.querySelector('.katex')).toBeNull()
  })

  it('lets the caller force math rendering, the engine and single dollars', () => {
    probe.settings = { ...KATEX, mathEngine: 'none', mathEnableSingleDollar: false }
    const forced = show('$a$ and $$b$$', {
      forceMathRendering: true,
      forceMathEngine: 'KaTeX',
      forceMathSingleDollar: true
    })
    expect(forced).toMatchSnapshot()
  })

  it('uses the forced engine over the settings engine', () => {
    probe.settings = { ...KATEX, mathEngine: 'KaTeX' }
    const view = render(<Markdown block={block('$$z$$')} forceMathEngine="MathJax" />)
    expect(view.container.querySelector('mjx-container')).not.toBeNull()
    expect(view.container.querySelector('.katex')).toBeNull()
  })
})

describe('Markdown safety plan', () => {
  it('shows a notice and keeps rendering markdown in reduced mode (long content)', () => {
    const long = '## Head\n\n' + 'word '.repeat(10_000) + '\n\n$$\nx\n$$\n\n<b>raw</b>'
    const view = render(<Markdown block={block(long)} />)
    const root = view.container.firstElementChild!
    expect(root.className).toBe('markdown')
    expect(root.children[0].textContent).toBe('内容较重，已关闭高开销渲染以保证窗口稳定。')
    expect(root.querySelector('h2')?.id).toBe('heading-blk--head-0')
    expect(root.querySelector('.katex')).not.toBeNull()
    expect(root.querySelector('b')).toBeNull()
  })

  it('reduces a style tag instead of handing it to the shadow DOM host', () => {
    const view = render(<Markdown block={block(CORPUS.styleTag)} />)
    expect(view.container.querySelector('[data-stand-in="shadow-dom"]')).toBeNull()
    expect(view.container.textContent).toContain('内容较重')
  })

  it('switches to plain text for dangerous inline styles', () => {
    expect(show('<div style="position: fixed; top: 0">overlay</div>\n\n**not bold**')).toMatchSnapshot()
  })

  it('switches to plain text for too many raw tags and truncates very long content', () => {
    const tags = '<b>x</b>'.repeat(30)
    expect(show(tags)).toMatchSnapshot()
    const huge = 'a'.repeat(210_000)
    const view = render(<Markdown block={block(huge)} />)
    const pre = view.container.querySelector('pre')!
    expect(pre.textContent!.length).toBe(120_000 + '\n\n[内容过长，已切换安全模式并截断显示]'.length)
    expect(view.container.querySelector('.markdown')!.children[0].textContent).toBe(
      '内容包含高风险 HTML/CSS，已切换为安全文本模式。'
    )
  })

  it('switches to plain text for very heavy LaTeX', () => {
    const view = render(<Markdown block={block('$$a$$ '.repeat(130))} />)
    expect(view.container.querySelector('.markdown')!.children[0].textContent).toBe(
      '内容过长或结构过重，已切换为安全文本模式。'
    )
    expect(view.container.querySelector('.katex')).toBeNull()
    expect(view.container.querySelector('.easyidea-latex-copy-btn')).toBeNull()
  })
})

describe('Markdown text pipeline', () => {
  it('sanitises protocol text only when asked', () => {
    const plain = render(<Markdown block={block(CORPUS.protocol)} />)
    expect(plain.container.textContent).toContain('secret')
    cleanup()
    const cleaned = render(<Markdown block={block(CORPUS.protocol)} sanitizeProtocolText />)
    expect(cleaned.container.textContent).not.toContain('secret')
    expect(cleaned.container.textContent).not.toContain('hidden')
    expect(cleaned.container.textContent).toContain('visible end')
  })

  it('runs postProcess on the visible text', () => {
    const view = render(
      <Markdown
        block={block('hello <tool_use>x</tool_use>')}
        sanitizeProtocolText
        postProcess={(text) => `${text}!!`}
      />
    )
    expect(view.container.textContent).toBe('hello!!')
  })

  it('shows the paused text for an empty paused block, and real content otherwise', () => {
    expect(show('', {})).toMatchSnapshot()
    cleanup()
    const paused = render(<Markdown block={block('', { status: State.PAUSED })} />)
    expect(paused.container.textContent).toBe('message.chat.completion.paused')
    cleanup()
    const pausedWithText = render(<Markdown block={block('partial', { status: State.PAUSED })} />)
    expect(pausedWithText.container.textContent).toBe('partial')
  })

  it('feeds appended text as chunks, resets on a new block or rewritten text, and reports stream state', () => {
    const streaming = (content: string, id = 'blk') => block(content, { id, status: State.STREAMING })
    const view = render(<Markdown block={streaming('Hel')} />)
    view.rerender(<Markdown block={streaming('Hello')} />)
    view.rerender(<Markdown block={streaming('Hello world')} />)
    view.rerender(<Markdown block={streaming('Hello world')} />)
    view.rerender(<Markdown block={streaming('Rewritten')} />)
    view.rerender(<Markdown block={streaming('Other', 'blk2')} />)
    view.rerender(<Markdown block={block('Other done', { id: 'blk2' })} />)
    expect(view.container.textContent).toBe('Other done')
    expect(probe.stream).toMatchSnapshot()
  })

  it('starts with the done state of the first block', () => {
    render(<Markdown block={block('x', { status: State.STREAMING })} />)
    expect(probe.stream[0]).toEqual(['render', { streamDone: false, initialText: 'x' }])
    cleanup()
    probe.stream = []
    render(<Markdown block={block('y')} />)
    expect(probe.stream[0]).toEqual(['render', { streamDone: true, initialText: 'y' }])
  })
})

describe('Markdown LaTeX copy buttons', () => {
  it('adds one copy button per formula and copies its TeX source', async () => {
    vi.useFakeTimers()
    const writes: string[] = []
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => void writes.push(text) }
    })
    const view = render(<Markdown block={block('Inline $a+b$ and\n\n$$\nc^2\n$$')} />)
    const buttons = Array.from(view.container.querySelectorAll<HTMLButtonElement>('.easyidea-latex-copy-btn'))
    expect(
      buttons.map((button) => [button.parentElement!.className, button.textContent, button.title])
    ).toMatchSnapshot()
    expect(buttons[0].getAttribute('aria-label')).toBe('common.copy')
    await clickSettled(buttons[1])
    expect(writes).toEqual(['c^2'])
    expect([buttons[1].textContent, buttons[1].classList.contains('copied')]).toEqual(['✓', true])
    act(() => void vi.advanceTimersByTime(1200))
    expect([buttons[1].textContent, buttons[1].classList.contains('copied')]).toEqual(['⎘', false])
    view.rerender(<Markdown block={block('Inline $a+b$ and\n\n$$\nc^2\n$$\n\nmore')} />)
    expect(view.container.querySelectorAll('.easyidea-latex-copy-btn').length).toBe(2)
  })

  it('falls back to a hidden textarea when the clipboard API is missing', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
    const exec = vi.fn(() => true)
    Object.defineProperty(document, 'execCommand', { configurable: true, value: exec })
    const view = render(<Markdown block={block('$$q$$')} />)
    await clickSettled(view.container.querySelector('.easyidea-latex-copy-btn')!)
    expect(exec).toHaveBeenCalledWith('copy')
    expect(view.container.querySelector('.easyidea-latex-copy-btn')!.textContent).toBe('✓')
    expect(document.querySelector('textarea')).toBeNull()
  })

  it('adds no buttons without math rendering', () => {
    probe.settings = { ...KATEX, mathEngine: 'none' }
    const view = render(<Markdown block={block('$$q$$')} />)
    expect(view.container.querySelector('.easyidea-latex-copy-btn')).toBeNull()
  })
})

describe('Markdown code blocks', () => {
  // until R4 a save announced EDIT_CODE_BLOCK, which nothing listened to; now no save handler is given
  it('passes the language and the image-tools flag, but no save handler', () => {
    const view = render(<Markdown block={block('```py\nprint(1)\n```')} forceCodeImageTools />)
    expect(rendered(view.container)).toMatchSnapshot()
    fireEvent.click(view.container.querySelector('[data-action="save"]')!)
    expect(probe.events).toEqual([])
  })

  it('shows HTML as an artifact card only with fancy code blocks, streaming while its fence is open', () => {
    store.dispatch(upsertOneBlock(block('```html\n<p>x</p>', { id: 'html', status: State.STREAMING })))
    const open = render(<Markdown block={block('```html\n<p>x</p>', { id: 'html', status: State.STREAMING })} />)
    expect(open.container.querySelector('[data-stand-in="html-artifacts"]')!.getAttribute('data-streaming')).toBe(
      'true'
    )
    fireEvent.click(open.container.querySelector('[data-action="save"]')!)
    expect(probe.events).toEqual([])
    cleanup()
    const closed = render(<Markdown block={block('```html\n<p>x</p>\n```', { id: 'html', status: State.STREAMING })} />)
    expect(closed.container.querySelector('[data-stand-in="html-artifacts"]')!.getAttribute('data-streaming')).toBe(
      'false'
    )
    cleanup()
    probe.settings = { ...KATEX, codeFancyBlock: false }
    const plain = render(<Markdown block={block('```html\n<p>x</p>\n```')} />)
    expect(plain.container.querySelector('[data-stand-in="code-block-view"]')!.getAttribute('data-language')).toBe(
      'html'
    )
  })
})

describe('Markdown tables', () => {
  const tableSource = 'intro\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\noutro'

  it('copies the table source as text and HTML', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    store.dispatch(upsertOneBlock(block(tableSource)))
    const written: unknown[] = []
    class FakeClipboardItem {
      constructor(readonly parts: Record<string, Blob>) {}
    }
    Object.defineProperty(window, 'ClipboardItem', { configurable: true, value: FakeClipboardItem })
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { write: async (items: FakeClipboardItem[]) => void written.push(items), writeText: vi.fn() }
    })
    const view = render(<Markdown block={block(tableSource)} />)
    expect(outline(view.container.querySelector('.table-toolbar'))).toMatchSnapshot()
    await clickSettled(view.container.querySelector('[aria-label="common.copy"]')!)
    const [[item]] = written as FakeClipboardItem[][]
    expect(await blobText(item.parts['text/plain'])).toBe('| A | B |\n|---|---|\n| 1 | 2 |')
    expect(await blobText(item.parts['text/html'])).toMatchSnapshot()
    expect(view.container.querySelector('[data-icon="Check"]')).not.toBeNull()
    act(() => void vi.advanceTimersByTime(2000))
    expect(view.container.querySelector('[data-icon="Check"]')).toBeNull()
  })

  it('falls back to plain text, and reports blocks it cannot read', async () => {
    store.dispatch(upsertOneBlock(block(tableSource)))
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const toast = { error: vi.fn(), success: vi.fn() }
    Object.defineProperty(window, 'toast', { configurable: true, value: toast })
    const view = render(<Markdown block={block(tableSource)} />)
    await clickSettled(view.container.querySelector('[aria-label="common.copy"]')!)
    expect(writeText).toHaveBeenCalledWith('| A | B |\n|---|---|\n| 1 | 2 |')
    cleanup()
    const missing = render(<Markdown block={block(tableSource, { id: 'not-in-store' })} />)
    await clickSettled(missing.container.querySelector('[aria-label="common.copy"]')!)
    await clickSettled(missing.container.querySelector('[aria-label="common.export.excel"]')!)
    expect(toast.error.mock.calls).toEqual([['message.error.table.invalid'], ['message.error.table.invalid']])
    cleanup()
    writeText.mockRejectedValueOnce(new Error('denied'))
    const failing = render(<Markdown block={block(tableSource)} />)
    await clickSettled(failing.container.querySelector('[aria-label="common.copy"]')!)
    expect(toast.error.mock.calls.at(-1)).toEqual(['message.copy.failed'])
  })

  it('exports the table to Excel and reports the outcome', async () => {
    store.dispatch(upsertOneBlock(block(tableSource)))
    const toast = { error: vi.fn(), success: vi.fn() }
    Object.defineProperty(window, 'toast', { configurable: true, value: toast })
    const view = render(<Markdown block={block(tableSource)} />)
    const exportButton = () => view.container.querySelector('[aria-label="common.export.excel"]')!
    await clickSettled(exportButton())
    probe.excel.result = false
    await clickSettled(exportButton())
    probe.excel.result = new Error('disk full')
    await clickSettled(exportButton())
    expect(probe.excel.calls).toEqual(Array(3).fill('| A | B |\n|---|---|\n| 1 | 2 |'))
    expect(toast.success.mock.calls).toEqual([['message.success.excel.export']])
    expect(toast.error.mock.calls).toEqual([['message.error.excel.export']])
  })

  it('keeps every row of a long table', () => {
    const rows = Array.from({ length: 80 }, (_, index) => `| r${index} | ${index * 2} |`).join('\n')
    const view = render(<Markdown block={block(`| k | v |\n|---|---|\n${rows}`)} />)
    expect(view.container.querySelectorAll('.table-wrapper tbody tr').length).toBe(80)
    expect(view.container.querySelectorAll('.table-wrapper').length).toBe(1)
  })
})

describe('Markdown links and citations', () => {
  it('opens a link card on hover for normal links, decoding the address', async () => {
    const view = render(<Markdown block={block('[site](https://example.com/a%20b)')} />)
    await hoverSettled(view.container.querySelector('a')!)
    const card = document.querySelector('[data-stand-in="og-card"]')!
    expect([card.getAttribute('data-link'), card.getAttribute('data-show')]).toEqual([
      'https://example.com/a b',
      'true'
    ])
  })

  it('stops clicks on links from reaching the message', () => {
    const outer = vi.fn()
    const view = render(
      <div onClick={outer}>
        <Markdown block={block('[site](https://example.com) [x](#anchor)')} />
      </div>
    )
    fireEvent.click(view.container.querySelector('a')!)
    expect(outer).not.toHaveBeenCalled()
  })

  it('shows the citation card and opens the source from its header and footer', async () => {
    const opened: unknown[][] = []
    const open = vi.spyOn(window, 'open').mockImplementation((...args: unknown[]) => {
      opened.push(args)
      return null
    })
    const view = render(<Markdown block={block(CORPUS.citations)} />)
    await hoverSettled(view.container.querySelector('sup')!.parentElement!)
    const card = document.querySelector('[role="heading"]')!.closest('div[style]')!
    expect(outline(card)).toMatchSnapshot()
    fireEvent.click(document.querySelector('[aria-label="Open News in new tab"]')!)
    fireEvent.click(document.querySelector('[aria-label="Visit news.example.com"]')!)
    fireEvent.click(document.querySelector('[role="article"]')!)
    expect(opened).toEqual([
      ['https://news.example.com/a', '_blank', 'noopener,noreferrer'],
      ['https://news.example.com/a', '_blank', 'noopener,noreferrer']
    ])
    open.mockRestore()
  })
})

describe('Markdown SVG', () => {
  it('offers a PNG preview of an inline SVG from its context menu', async () => {
    document.body.setAttribute('theme-mode', 'dark')
    const view = render(<Markdown block={block('<svg width="10" height="10"><circle r="2"/></svg>')} />)
    const svg = view.container.querySelector('svg')!
    fireEvent.contextMenu(svg)
    await settle(50)
    const item = Array.from(document.querySelectorAll('.ant-dropdown-menu-item')).find(
      (node) => node.textContent === 'common.preview'
    )!
    expect(item.querySelector('[data-icon="Eye"]')!.getAttribute('data-size')).toBe('1rem')
    fireEvent.click(item)
    expect(probe.previews).toEqual([[svg, { format: 'png', scale: 4, backgroundColor: 'rgb(15, 23, 42)' }]])
    document.body.removeAttribute('theme-mode')
  })

  it('makes an SVG with unit sizes adaptive once it is mounted', () => {
    const view = render(<Markdown block={block('<svg width="20pt" height="10pt"><rect/></svg>')} />)
    const svg = view.container.querySelector('svg')!
    expect(svg.getAttribute('data-needs-measurement')).toBeNull()
    expect(outline(svg, { style: true })).toMatchSnapshot()
    view.rerender(<Markdown block={block('<svg width="20pt" height="10pt"><rect/></svg>', { id: 'blk' })} />)
    expect(outline(view.container.querySelector('svg'), { style: true })).toMatchSnapshot()
  })
})
