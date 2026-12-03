/**
 * Characterisation of the diagram previews of a code block (Mermaid, Graphviz, PlantUML, SVG): what each
 * one draws and where, what it hands to its engine (the Mermaid calls, the Graphviz input, the PlantUML
 * server URL and its encoding), errors and loading, the debounce, the pan/zoom toolbar, dragging and wheel
 * zoom, and copy/download/open through the handle the code-block toolbar uses. Recorded on the code
 * inherited from the fork; the rewrite must give the same recordings.
 */
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { createRef, useSyncExternalStore } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { shape } from '../../CodeBlockView/__tests__/support'

const probe = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  const mermaid = {
    parse: vi.fn<(text: string) => Promise<boolean>>(async () => true),
    render: vi.fn<(id: string, text: string, element: HTMLElement) => Promise<{ svg: string }>>(async (_id, text) => ({
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 40" width="120"><g class="node" transform="translate(undefined, NaN)"><text>${text}</text></g></svg>`
    }))
  }
  return {
    listeners,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    theme: 'light',
    mermaid,
    mermaidState: { mermaid, isLoading: false, error: null as string | null, forceRenderKey: 1 },
    renderString: vi.fn<(source: string, options: unknown) => string>(
      (source: string) =>
        `<svg xmlns="http://www.w3.org/2000/svg" width="62pt" height="116pt" viewBox="0 0 62 116"><g id="graph0"><text>${source.replace(/[<>&]/g, '')}</text></g></svg>`
    ),
    fetch: vi.fn(),
    width: 640,
    visible: true,
    svgToPngBlob: vi.fn<(element: SVGElement) => Promise<Blob>>(async () => new Blob(['png'], { type: 'image/png' })),
    svgToSvgBlob: vi.fn<(element: SVGElement) => Blob>(() => new Blob(['svg'], { type: 'image/svg+xml' })),
    download: vi.fn(),
    showImage: vi.fn<(input: unknown, options: unknown) => Promise<void>>(async () => undefined)
  }
})

const notify = () => {
  for (const listener of probe.listeners) listener()
}

vi.mock('react-i18next', async (importOriginal) => {
  const { keyTranslation } = await import('../../CodeBlockView/__tests__/support')
  return { ...(await importOriginal<object>()), useTranslation: () => keyTranslation }
})
vi.mock('@phosphor-icons/react', async (importOriginal) => {
  const { iconStubs, PHOSPHOR_ICONS } = await import('../../CodeBlockView/__tests__/support')
  return { ...(await importOriginal<object>()), ...iconStubs(PHOSPHOR_ICONS) }
})
vi.mock('@renderer/components/Icons', async (importOriginal) => {
  const { iconStubs, APP_ICONS } = await import('../../CodeBlockView/__tests__/support')
  return { ...(await importOriginal<object>()), ...iconStubs(APP_ICONS) }
})
vi.mock('@renderer/context/ThemeProvider', () => ({
  useTheme: () => ({ theme: useSyncExternalStore(probe.subscribe, () => probe.theme) })
}))
vi.mock('@renderer/hooks/useMermaid', () => ({
  useMermaid: () => useSyncExternalStore(probe.subscribe, () => probe.mermaidState)
}))
vi.mock('@viz-js/viz', () => ({ instance: async () => ({ renderString: probe.renderString }) }))
vi.mock('@renderer/utils/image', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  svgToPngBlob: probe.svgToPngBlob,
  svgToSvgBlob: probe.svgToSvgBlob
}))
vi.mock('@renderer/utils/download', () => ({ download: probe.download }))
vi.mock('@renderer/services/ImagePreviewService', () => ({ ImagePreviewService: { show: probe.showImage } }))

import type { DiagramPreviewHandle } from '@renderer/components/Preview'
import { GraphvizPreview, MermaidPreview, PlantUmlPreview, SvgPreview } from '@renderer/components/Preview'

const PREVIEWS = { mermaid: MermaidPreview, graphviz: GraphvizPreview, plantuml: PlantUmlPreview, svg: SvgPreview }
type Kind = keyof typeof PREVIEWS

const SOURCES: Record<Kind, string> = {
  mermaid: 'graph TD\n  A-->B',
  graphviz: 'digraph { a -> b }',
  plantuml: '@startuml\nAlice -> Bob: hi\n@enduml',
  svg: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="red"/></svg>'
}

const toast = { success: vi.fn(), error: vi.fn() }
const clipboardWrite = vi.fn<(items: unknown[]) => Promise<void>>(async () => undefined)
const objectUrls: string[] = []

class ClipboardItemStandIn {
  constructor(readonly items: Record<string, Blob>) {}
}

/** jsdom has no DOMMatrix; the browser's one reads the translation of `translate(Xpx, Ypx) scale(S)` like this. */
class DOMMatrixStandIn {
  m41 = 0
  m42 = 0
  constructor(transform = '') {
    const found = /translate\(\s*(-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(transform)
    if (found) {
      this.m41 = Number(found[1])
      this.m42 = Number(found[2])
    }
  }
}

beforeAll(() => {
  // jsdom has no layout: the previews measure their container and check that it is shown
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
    configurable: true,
    get() {
      return probe.visible ? document.body : null
    }
  })
  for (const name of ['offsetWidth', 'offsetHeight']) {
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get() {
        return probe.visible ? 100 : 0
      }
    })
  }
  Element.prototype.getBoundingClientRect = function () {
    const width = probe.width
    return { x: 0, y: 0, top: 0, left: 0, right: width, bottom: 200, width, height: 200, toJSON: () => ({}) } as DOMRect
  }
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-28T08:00:00Z'))
  probe.theme = 'light'
  probe.width = 640
  probe.visible = true
  probe.mermaidState = { mermaid: probe.mermaid, isLoading: false, error: null, forceRenderKey: 1 }
  probe.mermaid.parse.mockClear()
  probe.mermaid.render.mockClear()
  probe.renderString.mockClear()
  probe.svgToPngBlob.mockClear()
  probe.svgToSvgBlob.mockClear()
  probe.download.mockClear()
  probe.showImage.mockClear()
  probe.fetch.mockReset()
  probe.fetch.mockImplementation(async (url: string) => ({
    ok: true,
    status: 200,
    statusText: 'OK',
    text: async () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 30"><text>${url.length}</text></svg>`
  }))
  vi.stubGlobal('fetch', probe.fetch)
  vi.stubGlobal('ClipboardItem', ClipboardItemStandIn)
  vi.stubGlobal('DOMMatrix', DOMMatrixStandIn)
  objectUrls.length = 0
  URL.createObjectURL = vi.fn((blob: Blob) => {
    const url = `blob:test/${objectUrls.length + 1}-${blob.type}`
    objectUrls.push(url)
    return url
  })
  URL.revokeObjectURL = vi.fn()
  toast.success.mockClear()
  toast.error.mockClear()
  clipboardWrite.mockClear()
  ;(window as any).toast = toast
  Object.defineProperty(navigator, 'clipboard', { value: { write: clipboardWrite }, configurable: true })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  document.body.innerHTML = ''
})

/** Lets the debounce run out and the render promises settle. */
async function settle(ms = 300) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}

function mount(kind: Kind, source = SOURCES[kind], enableToolbar = false) {
  const Preview = PREVIEWS[kind]
  // eslint-disable-next-line @eslint-react/no-create-ref -- the test holds the ref outside any component
  const ref = createRef<DiagramPreviewHandle>()
  const view = render(
    <Preview ref={ref as any} enableToolbar={enableToolbar}>
      {source}
    </Preview>
  )
  const rerender = (next: string, nextToolbar = enableToolbar) =>
    view.rerender(
      <Preview ref={ref as any} enableToolbar={nextToolbar}>
        {next}
      </Preview>
    )
  return { ...view, ref, rerender }
}

const host = (root: ParentNode) => root.querySelector('.special-preview') as HTMLElement
const drawn = (root: ParentNode) => host(root)?.shadowRoot?.querySelector('svg') as SVGElement | null
const transformOf = (root: ParentNode) => drawn(root)?.style.transform ?? null
const isSpinning = (root: ParentNode) => Boolean(root.querySelector('.ant-spin-spinning'))
const errorText = (root: ParentNode) =>
  Array.from(root.querySelectorAll('.image-preview-layout > div'))
    .map((element) => element.textContent)
    .find((text) => text && text.length > 0) ?? null

function toolButtons(root: ParentNode) {
  return Array.from(root.querySelectorAll('.preview-toolbar button')).map(
    (button) =>
      `${button.getAttribute('aria-label')} | ${button.querySelector('[data-icon]')?.getAttribute('data-icon')}`
  )
}

function clickTool(root: ParentNode, label: string) {
  const button = Array.from(root.querySelectorAll('.preview-toolbar button')).find(
    (element) => element.getAttribute('aria-label') === label
  )
  if (!button) throw new Error(`no preview tool ${label}`)
  act(() => void fireEvent.click(button))
}

describe('what each preview draws (recorded)', () => {
  it.each([
    ['mermaid', false],
    ['mermaid', true],
    ['graphviz', false],
    ['graphviz', true],
    ['plantuml', false],
    ['plantuml', true],
    ['svg', false],
    ['svg', true]
  ] as [Kind, boolean][])('%s, toolbar %s', async (kind, enableToolbar) => {
    const { container } = mount(kind, SOURCES[kind], enableToolbar)
    const beforeDebounce = { spinning: isSpinning(container), drawn: Boolean(drawn(container)) }
    await settle()
    expect({ beforeDebounce, dom: shape(container, { shadow: true }) }).toMatchSnapshot()
  })

  it('mermaid draws with the accessible styles inside the shadow root', async () => {
    const { container } = mount('mermaid')
    await settle()
    const style = host(container).shadowRoot?.querySelector('svg style')
    expect(style?.getAttribute('data-easyidea-mermaid-accessible')).toBe('true')
    expect(style?.textContent).toContain('.node rect')
  })
})

describe('mermaid', () => {
  it('checks the syntax, then renders in a hidden element as wide as the preview', async () => {
    let measured: Record<string, string | boolean> = {}
    probe.mermaid.render.mockImplementationOnce(async (_id, text, element) => {
      measured = {
        inBody: element.parentElement === document.body,
        position: element.style.position,
        left: element.style.left,
        top: element.style.top,
        width: element.style.width
      }
      return { svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><text>${text}</text></svg>` }
    })
    const { container } = mount('mermaid')
    await settle()
    const [id, text, element] = probe.mermaid.render.mock.calls[0]
    expect({
      parse: probe.mermaid.parse.mock.calls,
      idLooksRight: /^mermaid-[A-Za-z0-9_-]{6}$/.test(id),
      text,
      measured,
      measureElementRemoved: !document.body.contains(element),
      drawn: shape(host(container).shadowRoot)
    }).toMatchSnapshot()
  })

  it('keeps one diagram id and draws again when the source or the mermaid setup changes', async () => {
    const view = mount('mermaid')
    await settle()
    view.rerender('graph LR\n  X-->Y')
    await settle()
    act(() => {
      probe.mermaidState = { ...probe.mermaidState, forceRenderKey: 2 }
      notify()
    })
    await settle()
    const ids = new Set(probe.mermaid.render.mock.calls.map(([id]) => id))
    expect({ renders: probe.mermaid.render.mock.calls.map(([, text]) => text), ids: ids.size }).toMatchSnapshot()
  })

  it('does not draw into a zero-width preview', async () => {
    probe.width = 0
    const { container } = mount('mermaid')
    await settle()
    expect({
      parsed: probe.mermaid.parse.mock.calls.length,
      rendered: probe.mermaid.render.mock.calls.length,
      spinning: isSpinning(container),
      drawn: Boolean(drawn(container))
    }).toMatchSnapshot()
  })

  it('waits until a folded message is shown', async () => {
    probe.visible = false
    const fold = document.createElement('div')
    fold.className = 'message fold'
    const middle = document.createElement('div')
    fold.appendChild(middle)
    document.body.appendChild(fold)
    const { container } = render(<MermaidPreview>{SOURCES.mermaid}</MermaidPreview>, { container: middle })
    await settle()
    const whileHidden = probe.mermaid.render.mock.calls.length
    probe.visible = true
    act(() => void fold.setAttribute('class', 'message fold shown'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    await settle()
    expect({
      whileHidden,
      afterShown: probe.mermaid.render.mock.calls.length,
      drawn: Boolean(drawn(container))
    }).toEqual({
      whileHidden: 0,
      afterShown: 1,
      drawn: true
    })
  })

  it.each([
    ['loading mermaid', { isLoading: true }],
    ['mermaid failed to load', { error: 'Failed to initialize Mermaid' }],
    ['loading and failed', { isLoading: true, error: 'boom' }]
  ])('shows the state of the mermaid module: %s', async (_name, state) => {
    probe.mermaidState = { ...probe.mermaidState, ...state }
    const { container } = mount('mermaid', SOURCES.mermaid, true)
    await settle()
    expect({
      spinning: isSpinning(container),
      error: errorText(container),
      toolbar: toolButtons(container),
      rendered: probe.mermaid.render.mock.calls.length
    }).toMatchSnapshot()
  })

  it('shows a syntax error and hides the toolbar', async () => {
    probe.mermaid.parse.mockRejectedValueOnce(new Error('Parse error on line 2'))
    const { container } = mount('mermaid', 'graph TD\n  A-->', true)
    await settle()
    expect({ error: errorText(container), toolbar: toolButtons(container), dom: shape(container) }).toMatchSnapshot()
  })

  it('opens the diagram large on click, Enter or Space once it is drawn', async () => {
    const { container } = mount('mermaid')
    const layout = container.querySelector('.image-preview-layout') as HTMLElement
    const beforeDrawn = { role: layout.getAttribute('role'), style: layout.getAttribute('style') }
    await settle()
    const afterDrawn = {
      role: layout.getAttribute('role'),
      tabindex: layout.getAttribute('tabindex'),
      style: layout.getAttribute('style')
    }
    await act(async () => void fireEvent.click(layout))
    await act(async () => void fireEvent.keyDown(layout, { key: 'Enter' }))
    await act(async () => void fireEvent.keyDown(layout, { key: ' ' }))
    await act(async () => void fireEvent.keyDown(layout, { key: 'a' }))
    expect({
      beforeDrawn,
      afterDrawn,
      opened: probe.showImage.mock.calls.map(([input, options]) => [(input as Element).outerHTML, options])
    }).toMatchSnapshot()
  })

  it('opens the diagram on the background of the page around it, or of the theme', async () => {
    const backgrounds: unknown[] = []
    for (const [theme, background] of [
      ['light', ''],
      ['dark', ''],
      ['light', 'rgb(1, 2, 3)']
    ]) {
      probe.theme = theme
      const outer = document.createElement('div')
      outer.style.backgroundColor = background
      document.body.appendChild(outer)
      const { container, unmount } = render(<MermaidPreview>{SOURCES.mermaid}</MermaidPreview>, { container: outer })
      await settle()
      probe.showImage.mockClear()
      await act(async () => void fireEvent.click(container.querySelector('.image-preview-layout')!))
      backgrounds.push([theme, background, (probe.showImage.mock.calls[0]?.[1] as any)?.backgroundColor])
      unmount()
      outer.remove()
    }
    expect(backgrounds).toMatchSnapshot()
  })

  it('other previews do not open on click', async () => {
    const recorded: unknown[] = []
    for (const kind of ['graphviz', 'plantuml', 'svg'] as Kind[]) {
      const { container, unmount } = mount(kind)
      await settle()
      const layout = container.querySelector('.image-preview-layout') as HTMLElement
      await act(async () => void fireEvent.click(layout))
      recorded.push([
        kind,
        layout.getAttribute('role'),
        layout.getAttribute('tabindex'),
        probe.showImage.mock.calls.length
      ])
      unmount()
    }
    expect(recorded).toMatchSnapshot()
  })

  it('a failing large view says so', async () => {
    probe.showImage.mockRejectedValueOnce(new Error('no'))
    const { container } = mount('mermaid')
    await settle()
    await act(async () => void fireEvent.click(container.querySelector('.image-preview-layout')!))
    expect(toast.error.mock.calls).toEqual([['message.dialog.failed']])
  })
})

describe('graphviz', () => {
  it('renders the DOT source to SVG with viz.js', async () => {
    mount('graphviz', 'digraph G {\n  "中" -> b\n}')
    await settle()
    expect(probe.renderString.mock.calls).toMatchSnapshot()
  })

  it('shows what viz.js throws', async () => {
    probe.renderString.mockImplementationOnce(() => {
      throw new Error('syntax error in line 1 near ->')
    })
    const { container } = mount('graphviz', 'digraph {', true)
    await settle()
    expect({
      error: errorText(container),
      toolbar: toolButtons(container),
      spinning: isSpinning(container)
    }).toMatchSnapshot()
  })
})

describe('plantuml', () => {
  it.each([
    ['a sequence', '@startuml\nAlice -> Bob: hi\n@enduml'],
    ['one byte short of a group', 'ab'],
    ['two bytes short of a group', 'abcd'],
    ['a whole group', 'abc'],
    ['unicode', '@startuml\n用户 -> 系统: 登录 ✓\n@enduml'],
    [
      'a longer diagram',
      `@startuml\n${Array.from({ length: 40 }, (_, i) => `A${i} -> B${i}: step ${i}`).join('\n')}\n@enduml`
    ]
  ])('asks the PlantUML server for an SVG: %s', async (_name, source) => {
    mount('plantuml', source)
    await settle()
    expect(probe.fetch.mock.calls.map(([url]) => url)).toMatchSnapshot()
  })

  it.each([
    ['a syntax error', { ok: false, status: 400, statusText: 'Bad Request' }],
    ['a server error', { ok: false, status: 503, statusText: 'Service Unavailable' }],
    ['another error', { ok: false, status: 404, statusText: 'Not Found' }]
  ])('explains %s', async (_name, response) => {
    probe.fetch.mockResolvedValueOnce({ ...response, text: async () => '' })
    const { container } = mount('plantuml', SOURCES.plantuml, true)
    await settle()
    expect({ error: errorText(container), toolbar: toolButtons(container) }).toMatchSnapshot()
  })

  it('shows a network failure as it is', async () => {
    probe.fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const { container } = mount('plantuml')
    await settle()
    expect(errorText(container)).toBe('Failed to fetch')
  })
})

describe('svg', () => {
  it.each([
    ['an svg without namespace', '<svg width="10" height="10"><circle r="4"/></svg>'],
    [
      'an svg with a script',
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="1" height="1"/></svg>'
    ],
    [
      'an svg with foreignObject',
      '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject width="10" height="10"><div>hi</div></foreignObject></svg>'
    ],
    [
      'an svg with animate and use',
      '<svg xmlns="http://www.w3.org/2000/svg"><rect id="r" width="1" height="1"><animate attributeName="x" from="0" to="5"/></rect><use href="#r"/></svg>'
    ],
    ['broken xml', '<svg xmlns="http://www.w3.org/2000/svg"><rect></svg>'],
    ['not svg', '<div>hello</div>'],
    ['xml that is not svg', '<?xml version="1.0"?><note><to>x</to></note>'],
    ['only whitespace', '   ']
  ])('%s', async (_name, source) => {
    const { container } = mount('svg', source)
    await settle()
    expect({ error: errorText(container), shadow: shape(host(container).shadowRoot) }).toMatchSnapshot()
  })
})

describe('debounced drawing', () => {
  it('draws once the source has been still for 300 ms', async () => {
    const view = mount('graphviz', 'digraph { a }')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
    view.rerender('digraph { a -> b }')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(299)
    })
    const early = probe.renderString.mock.calls.length
    await settle(1)
    expect({ early, calls: probe.renderString.mock.calls.map(([source]) => source) }).toMatchSnapshot()
  })

  it('an emptied source stops a pending drawing and clears the error', async () => {
    probe.renderString.mockImplementationOnce(() => {
      throw new Error('bad')
    })
    const view = mount('graphviz', 'digraph {')
    await settle()
    const failed = { error: errorText(view.container), spinning: isSpinning(view.container) }
    view.rerender('digraph { x }')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
    })
    const pending = { spinning: isSpinning(view.container), error: errorText(view.container) }
    view.rerender('')
    await settle()
    expect({
      failed,
      pending,
      emptied: { spinning: isSpinning(view.container), error: errorText(view.container) },
      calls: probe.renderString.mock.calls.map(([source]) => source)
    }).toMatchSnapshot()
  })

  it('an empty source draws nothing', async () => {
    const { container } = mount('svg', '')
    await settle()
    expect({ spinning: isSpinning(container), shadow: Boolean(host(container).shadowRoot) }).toMatchSnapshot()
  })

  it('a successful drawing clears an earlier error', async () => {
    probe.renderString.mockImplementationOnce(() => {
      throw new Error('bad')
    })
    const view = mount('graphviz', 'digraph {', true)
    await settle()
    const failed = errorText(view.container)
    view.rerender('digraph { ok }')
    await settle()
    expect({ failed, after: errorText(view.container), toolbar: toolButtons(view.container) }).toMatchSnapshot()
  })
})

describe('pan and zoom', () => {
  it('the toolbar moves and scales the drawing', async () => {
    const { container } = mount('svg', SOURCES.svg, true)
    await settle()
    const steps: [string, string | null][] = [['start', transformOf(container)]]
    for (const label of [
      'preview.pan_up',
      'preview.pan_left',
      'preview.pan_right',
      'preview.pan_right',
      'preview.pan_down',
      'preview.zoom_in',
      'preview.zoom_in',
      'preview.zoom_out',
      'preview.reset'
    ]) {
      clickTool(container, label)
      steps.push([label, transformOf(container)])
    }
    expect({
      buttons: toolButtons(container),
      steps,
      origin: drawn(container)?.style.transformOrigin
    }).toMatchSnapshot()
  })

  it('zoom stays between 0.1 and 3', async () => {
    const { container } = mount('svg', SOURCES.svg, true)
    await settle()
    for (let i = 0; i < 40; i++) clickTool(container, 'preview.zoom_in')
    const most = transformOf(container)
    for (let i = 0; i < 60; i++) clickTool(container, 'preview.zoom_out')
    expect({ most, least: transformOf(container) }).toMatchSnapshot()
  })

  it('the open button opens the drawing large', async () => {
    const { container } = mount('graphviz', SOURCES.graphviz, true)
    await settle()
    clickTool(container, 'preview.zoom_in')
    await act(async () => clickTool(container, 'preview.dialog'))
    expect(
      probe.showImage.mock.calls.map(([input, options]) => [(input as Element).outerHTML, options])
    ).toMatchSnapshot()
  })

  it('dragging with the left button moves the drawing', async () => {
    const { container } = mount('svg', SOURCES.svg)
    await settle()
    const layoutHost = host(container)
    const steps: unknown[] = []
    act(() => void fireEvent.mouseDown(layoutHost, { button: 2, clientX: 0, clientY: 0 }))
    steps.push(['right button', transformOf(container), layoutHost.style.cursor])
    act(() => void fireEvent.mouseDown(layoutHost, { button: 0, clientX: 10, clientY: 10 }))
    steps.push(['down', transformOf(container), layoutHost.style.cursor])
    act(() => void fireEvent.mouseMove(document, { clientX: 40, clientY: 30 }))
    steps.push(['move', transformOf(container), layoutHost.style.cursor])
    act(() => void fireEvent.mouseMove(document, { clientX: 50, clientY: 50 }))
    act(() => void fireEvent.mouseUp(document, { clientX: 50, clientY: 50 }))
    steps.push(['up', transformOf(container), layoutHost.style.cursor])
    act(() => void fireEvent.mouseMove(document, { clientX: 500, clientY: 500 }))
    steps.push(['move after up', transformOf(container)])
    act(() => void fireEvent.mouseDown(layoutHost, { button: 0, clientX: 0, clientY: 0 }))
    act(() => void fireEvent.mouseUp(document, { clientX: -15, clientY: 5 }))
    steps.push(['second drag', transformOf(container)])
    expect(steps).toMatchSnapshot()
  })

  it('ctrl or cmd and the wheel zoom; the wheel alone does nothing', async () => {
    const { container } = mount('svg', SOURCES.svg)
    await settle()
    const layoutHost = host(container)
    const steps: unknown[] = []
    for (const [name, init] of [
      ['wheel up', { deltaY: -100 }],
      ['ctrl wheel up', { deltaY: -100, ctrlKey: true }],
      ['ctrl wheel up', { deltaY: -100, ctrlKey: true }],
      ['meta wheel down', { deltaY: 100, metaKey: true }],
      ['ctrl wheel zero', { deltaY: 0, ctrlKey: true }]
    ] as [string, WheelEventInit][]) {
      act(() => void fireEvent.wheel(layoutHost, init))
      steps.push([name, transformOf(container)])
    }
    expect(steps).toMatchSnapshot()
  })

  it('a theme change puts the drawing back', async () => {
    const { container } = mount('svg', SOURCES.svg, true)
    await settle()
    clickTool(container, 'preview.zoom_in')
    clickTool(container, 'preview.pan_left')
    const moved = transformOf(container)
    act(() => {
      probe.theme = 'dark'
      notify()
    })
    expect({ moved, afterThemeChange: transformOf(container) }).toMatchSnapshot()
  })
})

describe('the handle the code-block toolbar uses', () => {
  it('offers copy and download', async () => {
    const { ref } = mount('svg')
    await settle()
    expect(Object.keys(ref.current ?? {}).sort()).toEqual(['copy', 'download'])
  })

  it('copies the drawing as PNG without the pan and zoom', async () => {
    const { container, ref } = mount('graphviz', SOURCES.graphviz, true)
    await settle()
    clickTool(container, 'preview.zoom_in')
    await act(async () => ref.current!.copy())
    const [items] = clipboardWrite.mock.calls[0] as [ClipboardItemStandIn[]]
    expect({
      converted: probe.svgToPngBlob.mock.calls.map(([element]) => (element as Element).outerHTML),
      clipboard: items.map((item) => Object.keys(item.items)),
      toasts: toast.success.mock.calls,
      onScreen: transformOf(container)
    }).toMatchSnapshot()
  })

  it.each(['mermaid', 'graphviz', 'plantuml', 'svg'] as Kind[])('downloads %s as SVG and PNG', async (kind) => {
    const { ref } = mount(kind)
    await settle()
    await act(async () => ref.current!.download('svg'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500)
    })
    await act(async () => ref.current!.download('png'))
    expect({
      downloads: probe.download.mock.calls,
      revoked: (URL.revokeObjectURL as any).mock.calls,
      svgFrom: probe.svgToSvgBlob.mock.calls.map(([element]) => (element as Element).tagName),
      pngFrom: probe.svgToPngBlob.mock.calls.map(([element]) => (element as Element).tagName)
    }).toMatchSnapshot()
  })

  it('reports failures', async () => {
    const { ref } = mount('svg')
    await settle()
    probe.svgToPngBlob.mockRejectedValueOnce(new Error('canvas'))
    await act(async () => ref.current!.copy())
    probe.svgToSvgBlob.mockImplementationOnce(() => {
      throw new Error('serialise')
    })
    await act(async () => ref.current!.download('svg'))
    probe.svgToPngBlob.mockRejectedValueOnce(new Error('canvas'))
    await act(async () => ref.current!.download('png'))
    expect({ errors: toast.error.mock.calls, downloads: probe.download.mock.calls.length }).toMatchSnapshot()
  })

  it('does nothing before anything is drawn', async () => {
    const { ref } = mount('svg', '')
    await settle()
    await act(async () => ref.current!.copy())
    await act(async () => ref.current!.download('png'))
    expect({
      png: probe.svgToPngBlob.mock.calls.length,
      downloads: probe.download.mock.calls.length,
      toasts: [toast.success.mock.calls.length, toast.error.mock.calls.length]
    }).toEqual({ png: 0, downloads: 0, toasts: [0, 0] })
  })
})
