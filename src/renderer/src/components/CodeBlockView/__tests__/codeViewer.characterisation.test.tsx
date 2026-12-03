/**
 * Characterisation of CodeViewer, the read-only highlighted view of a code block (and of the error details
 * and the agent's write tool): the theme classes and styles it takes from Shiki, the rows it renders through
 * the virtual list, line numbers, the tokens with the unhighlighted tail, the debounced highlighting requests,
 * the reported height, copying a selection that spans rows and asking to unfold on a multi-line selection.
 * Recorded on the code inherited from the fork; the rewrite must give the same recordings.
 */
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { shape } from './support'

const probe = vi.hoisted(() => ({
  settings: { codeShowLineNumbers: false, fontSize: 14 },
  dark: false,
  tokenLines: [] as any[][],
  highlightLines: vi.fn<(count?: number) => Promise<void>>(async () => undefined),
  highlightOptions: [] as any[],
  preProperties: vi.fn(async (language: string) => ({
    class: `shiki one-light lang-${language}`,
    style: 'background-color:#fafafa;color:#24292e',
    tabindex: 0
  })),
  scrollHeight: 120
}))

vi.mock('@renderer/hooks/useSettings', () => ({ useSettings: () => probe.settings }))
vi.mock('@renderer/context/CodeStyleProvider', () => ({
  useCodeStyle: () => ({ getShikiPreProperties: probe.preProperties, isShikiThemeDark: probe.dark })
}))
vi.mock('@renderer/hooks/useCodeHighlight', () => ({
  useCodeHighlight: (options: any) => {
    probe.highlightOptions.push(options)
    return { tokenLines: probe.tokenLines, highlightLines: probe.highlightLines }
  }
}))

import CodeViewer from '@renderer/components/CodeViewer'

const ROW_HEIGHT = 21

beforeAll(() => {
  // jsdom has no layout: the scroller is 400px high and every row as high as the estimate
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const height = this.hasAttribute('data-index') ? ROW_HEIGHT : 400
    return {
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 600,
      bottom: height,
      width: 600,
      height,
      toJSON: () => ({})
    } as DOMRect
  }
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute('data-index') ? ROW_HEIGHT : 400
    }
  })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 600 })
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains('shiki-scroller') ? probe.scrollHeight : 0
    }
  })
})

beforeEach(() => {
  vi.useFakeTimers()
  probe.settings = { codeShowLineNumbers: false, fontSize: 14 }
  probe.dark = false
  probe.tokenLines = []
  probe.highlightLines.mockClear()
  probe.highlightOptions = []
  probe.preProperties.mockClear()
  probe.scrollHeight = 120
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  window.getSelection()?.removeAllRanges()
  document.body.innerHTML = ''
})

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

const token = (content: string, offset: number, color: string, fontStyle = 0) => ({ content, offset, color, fontStyle })

const lines = (count: number) => Array.from({ length: count }, (_, i) => `line ${i + 1}`).join('\n')

const rows = (root: ParentNode) =>
  Array.from(root.querySelectorAll('[data-index]')).map((row) => Number(row.getAttribute('data-index')))

describe('what it renders (recorded)', () => {
  it.each([
    ['plain', { value: 'const a = 1\n\nconsole.log(a)\n\n\n', language: 'javascript' }, {}],
    ['line numbers from the settings', { value: lines(12), language: 'text' }, { codeShowLineNumbers: true }],
    ['line numbers from the caller', { value: lines(3), language: 'text', options: { lineNumbers: true } }, {}],
    [
      'no line numbers from the caller',
      { value: lines(3), language: 'text', options: { lineNumbers: false } },
      { codeShowLineNumbers: true }
    ],
    [
      'collapsed with a maximum height',
      { value: lines(5), language: 'python', expanded: false, maxHeight: '350px' },
      {}
    ],
    [
      'collapsed, unwrapped, numeric maximum',
      { value: lines(2), language: 'json', expanded: false, wrapped: false, maxHeight: 240 },
      {}
    ],
    ['a class name', { value: 'x', language: 'go', className: 'source-view' }, { fontSize: 16 }],
    ['empty', { value: '', language: 'text' }, {}]
  ])('%s', async (_name, props: any, settings) => {
    probe.settings = { ...probe.settings, ...settings }
    const { container } = render(<CodeViewer {...props} />)
    await flush()
    expect(shape(container)).toMatchSnapshot()
  })

  it('a dark Shiki theme marks the view dark', async () => {
    probe.dark = true
    const { container } = render(<CodeViewer value="x" language="rust" />)
    await flush()
    expect(container.firstElementChild?.getAttribute('class')).toMatchSnapshot()
  })

  it('takes the class and style of the Shiki pre element for the language', async () => {
    const view = render(<CodeViewer value="x" language="rust" />)
    await flush()
    view.rerender(<CodeViewer value="x" language="python" className="source-view" />)
    await flush()
    expect({
      asked: probe.preProperties.mock.calls,
      className: view.container.firstElementChild?.getAttribute('class'),
      style: view.container.firstElementChild?.getAttribute('style')
    }).toMatchSnapshot()
  })
})

describe('tokens', () => {
  it('renders the highlighted tokens and the rest of each row unhighlighted', async () => {
    probe.tokenLines = [
      [token('const', 0, '#d73a49'), token(' a', 5, '#24292e'), token(' = 1', 7, '#005cc5', 1)],
      [token('cons', 0, '#d73a49')],
      [],
      [token('ignored', 0, '#000000')]
    ]
    const { container } = render(<CodeViewer value={'const a = 1\nconsole.log(a)\n\n'} language="javascript" />)
    await flush()
    expect(shape(container.querySelector('.shiki-list'))).toMatchSnapshot()
  })

  it('asks for highlighting up to the last rendered row once the rows are still for 300 ms', async () => {
    const view = render(<CodeViewer value={lines(100)} language="text" />)
    await flush(299)
    const early = probe.highlightLines.mock.calls.length
    await flush(1)
    const first = probe.highlightLines.mock.calls.slice()
    view.rerender(<CodeViewer value={lines(101)} language="text" />)
    await flush(300)
    const options = probe.highlightOptions.at(-1)
    expect({
      early,
      first,
      all: probe.highlightLines.mock.calls,
      rendered: [rows(view.container)[0], rows(view.container).at(-1)],
      language: options.language,
      lineCount: options.rawLines.length,
      callerId: /^\d+-test-uuid-\d+$/.test(options.callerId),
      sameCaller: new Set(probe.highlightOptions.map((o) => o.callerId)).size
    }).toMatchSnapshot()
  })

  it('renders the rows near the scroll position only', async () => {
    const { container } = render(<CodeViewer value={lines(300)} language="text" expanded={false} maxHeight="350px" />)
    await flush()
    const top = rows(container)
    const scroller = container.querySelector('.shiki-scroller') as HTMLElement
    scroller.scrollTop = 150 * ROW_HEIGHT
    await act(async () => void fireEvent.scroll(scroller))
    await flush()
    const middle = rows(container)
    expect({
      top: [top[0], top.at(-1), top.length],
      middle: [middle[0], middle.at(-1), middle.length],
      list: (container.querySelector('.shiki-list') as HTMLElement).style.height,
      offset: (container.querySelector('.shiki-list > div') as HTMLElement).style.transform
    }).toMatchSnapshot()
  })
})

describe('height', () => {
  it('reports the scroll height when it mounts and when the number of lines changes', async () => {
    const onHeightChange = vi.fn()
    const view = render(<CodeViewer value={lines(2)} language="text" onHeightChange={onHeightChange} />)
    probe.scrollHeight = 300
    view.rerender(<CodeViewer value={`${lines(2)} more`} language="text" onHeightChange={onHeightChange} />)
    probe.scrollHeight = 500
    view.rerender(<CodeViewer value={lines(9)} language="text" onHeightChange={onHeightChange} />)
    await flush()
    expect(onHeightChange.mock.calls).toMatchSnapshot()
  })
})

/** Selects from (row, offset) to (row, offset) inside the rendered rows' text. */
function select(root: ParentNode, from: [number, number], to: [number, number]) {
  const textOf = (row: number) => {
    const content = root.querySelector(`[data-index="${row}"] .line-content`) as HTMLElement
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT)
    return walker.nextNode() as Text
  }
  const range = document.createRange()
  range.setStart(textOf(from[0]), from[1])
  range.setEnd(textOf(to[0]), to[1])
  const selection = window.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
}

function copy(target: Element) {
  const data: Record<string, string> = {}
  const event = new Event('copy', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', {
    value: { setData: (type: string, text: string) => (data[type] = text) }
  })
  target.dispatchEvent(event)
  return { data, prevented: event.defaultPrevented }
}

describe('copy', () => {
  it('a folded view copies the selected text of the rows itself', async () => {
    const { container } = render(<CodeViewer value={lines(6)} language="text" expanded={false} maxHeight="350px" />)
    await flush()
    select(container, [1, 2], [3, 4])
    const scroller = container.querySelector('.shiki-scroller')!
    expect({
      acrossRows: copy(scroller),
      oneRow: (select(container, [2, 1], [2, 5]), copy(scroller))
    }).toMatchSnapshot()
  })

  it('a folded view with line numbers copies the code only', async () => {
    const { container } = render(
      <CodeViewer value={lines(4)} language="text" expanded={false} options={{ lineNumbers: true }} />
    )
    await flush()
    select(container, [0, 0], [2, 3])
    expect(copy(container.querySelector('.shiki-scroller')!)).toMatchSnapshot()
  })

  it('an unfolded view leaves copying to the browser', async () => {
    const { container } = render(<CodeViewer value={lines(6)} language="text" />)
    await flush()
    select(container, [1, 2], [3, 4])
    expect(copy(container.querySelector('.shiki-scroller')!)).toEqual({ data: {}, prevented: false })
  })

  it('ignores a selection outside the view', async () => {
    const outside = document.createElement('p')
    outside.textContent = 'elsewhere'
    document.body.appendChild(outside)
    const { container } = render(<CodeViewer value={lines(6)} language="text" expanded={false} />)
    await flush()
    const range = document.createRange()
    range.selectNodeContents(outside)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
    expect(copy(container.querySelector('.shiki-scroller')!)).toEqual({ data: {}, prevented: false })
  })

  it('uses the selection saved while scrolling', async () => {
    const { container } = render(<CodeViewer value={lines(6)} language="text" expanded={false} />)
    await flush()
    const scroller = container.querySelector('.shiki-scroller')!
    select(container, [0, 0], [1, 6])
    await act(async () => void fireEvent.scroll(scroller))
    // the selection changes later without a scroll, but the copy keeps what was saved
    select(container, [4, 0], [5, 6])
    expect(copy(scroller)).toMatchSnapshot()
  })
})

describe('asking to unfold', () => {
  const selectionChanged = async () => {
    await act(async () => void document.dispatchEvent(new Event('selectionchange')))
    await flush(100)
  }

  it('a folded view asks to unfold when a selection spans rows', async () => {
    const onRequestExpand = vi.fn()
    const { container } = render(
      <CodeViewer value={lines(6)} language="text" expanded={false} onRequestExpand={onRequestExpand} />
    )
    await flush()
    select(container, [2, 0], [2, 4])
    await selectionChanged()
    const oneRow = onRequestExpand.mock.calls.length
    select(container, [2, 0], [3, 4])
    await selectionChanged()
    expect({ oneRow, twoRows: onRequestExpand.mock.calls.length }).toEqual({ oneRow: 0, twoRows: 1 })
  })

  it('an unfolded view does not ask', async () => {
    const onRequestExpand = vi.fn()
    const { container } = render(<CodeViewer value={lines(6)} language="text" onRequestExpand={onRequestExpand} />)
    await flush()
    select(container, [0, 0], [4, 4])
    await selectionChanged()
    expect(onRequestExpand).not.toHaveBeenCalled()
  })

  it('a collapsed selection clears what was saved for copying', async () => {
    const { container } = render(<CodeViewer value={lines(6)} language="text" expanded={false} />)
    await flush()
    const scroller = container.querySelector('.shiki-scroller')!
    select(container, [0, 0], [1, 6])
    await act(async () => void fireEvent.scroll(scroller))
    window.getSelection()!.removeAllRanges()
    await selectionChanged()
    select(container, [4, 0], [5, 6])
    expect(copy(scroller).data).toMatchSnapshot()
  })
})
