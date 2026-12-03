/**
 * Characterisation of a code block in a chat answer (CodeBlockView with its toolbar) as the markdown renderer
 * uses it: the header, the toolbar buttons for each language and setting, what every button does, the view
 * modes, what the preview and the source view are given, and the run output. Recorded on the code inherited
 * from the fork; the rewrite must give the same recordings.
 *
 * The source views (CodeEditor/CodeViewer), the previews and the image viewer are stand-ins that show the
 * props they get; the previews have their own suite.
 */
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { useEffect, useImperativeHandle } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { shape } from './support'

const probe = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  return {
    settings: {} as any,
    listeners,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    sourceHeight: 0,
    calls: [] as string[],
    runScript: vi.fn(),
    editorProps: [] as any[]
  }
})

vi.mock('react-i18next', async (importOriginal) => {
  const { keyTranslation } = await import('./support')
  return { ...(await importOriginal<object>()), useTranslation: () => keyTranslation }
})
vi.mock('@phosphor-icons/react', async (importOriginal) => {
  const { iconStubs, PHOSPHOR_ICONS } = await import('./support')
  return { ...(await importOriginal<object>()), ...iconStubs(PHOSPHOR_ICONS) }
})
vi.mock('@renderer/components/Icons', async (importOriginal) => {
  const { iconStubs, APP_ICONS } = await import('./support')
  return { ...(await importOriginal<object>()), ...iconStubs(APP_ICONS) }
})
// the settings come from the store in the app: a change re-renders the block
vi.mock('@renderer/hooks/useSettings', async () => {
  const { useSyncExternalStore } = await import('react')
  return { useSettings: () => useSyncExternalStore(probe.subscribe, () => probe.settings) }
})
vi.mock('@renderer/services/PyodideService', () => ({ pyodideService: { runScript: probe.runScript } }))

vi.mock('@renderer/components/CodeEditor', () => ({
  default: function CodeEditorStandIn(props: any) {
    probe.editorProps.push(props)
    useEffect(() => {
      props.onHeightChange?.(probe.sourceHeight)
    }, [props.onHeightChange])
    return (
      <div
        data-stub="code-editor"
        className={props.className}
        data-language={props.language}
        data-expanded={String(props.expanded)}
        data-wrapped={String(props.wrapped)}
        data-max-height={props.maxHeight}
        data-options={JSON.stringify(props.options)}
        data-on-save={props.onSave ? 'yes' : 'no'}>
        {props.value}
      </div>
    )
  }
}))
vi.mock('@renderer/components/CodeViewer', () => ({
  default: function CodeViewerStandIn(props: any) {
    useEffect(() => {
      props.onHeightChange?.(probe.sourceHeight)
    }, [props.onHeightChange])
    return (
      <div
        data-stub="code-viewer"
        className={props.className}
        data-language={props.language}
        data-expanded={String(props.expanded)}
        data-wrapped={String(props.wrapped)}
        data-max-height={props.maxHeight}
        data-request-expand={props.onRequestExpand ? 'yes' : 'no'}
        onClick={() => props.onRequestExpand?.()}>
        {props.value}
      </div>
    )
  }
}))
vi.mock('@renderer/components/ImageViewer', () => ({
  default: (props: any) => <img data-stub="image-viewer" src={props.src} alt={props.alt} style={props.style} />
}))
vi.mock('@renderer/components/Preview', () => {
  const standIn = (kind: string) =>
    function PreviewStandIn(props: any) {
      useImperativeHandle(props.ref, () => ({
        copy: async () => void probe.calls.push(`${kind}.copy()`),
        download: async (format: string) => void probe.calls.push(`${kind}.download(${format})`)
      }))
      return (
        <div data-stub="preview" data-kind={kind} data-enable-toolbar={String(props.enableToolbar)}>
          {props.children}
        </div>
      )
    }
  return {
    MermaidPreview: standIn('mermaid'),
    PlantUmlPreview: standIn('plantuml'),
    SvgPreview: standIn('svg'),
    GraphvizPreview: standIn('graphviz')
  }
})

import { CodeBlockView } from '@renderer/components/CodeBlockView'

const writeText = vi.fn(async () => undefined)
const toast = { success: vi.fn(), error: vi.fn() }

function settingsWith(overrides: Record<string, any> = {}) {
  const base = {
    fontSize: 14,
    codeEditor: {
      enabled: false,
      highlightActiveLine: false,
      foldGutter: false,
      keymap: false,
      autocompletion: true,
      lineNumbers: true,
      minimap: true,
      wordWrap: true,
      fontSize: 13,
      themeLight: 'auto',
      themeDark: 'auto'
    },
    codeExecution: { enabled: false, timeoutMinutes: 1 },
    codeImageTools: false,
    codeCollapsible: false,
    codeWrappable: false
  }
  return {
    ...base,
    ...overrides,
    codeEditor: { ...base.codeEditor, ...overrides.codeEditor },
    codeExecution: { ...base.codeExecution, ...overrides.codeExecution }
  }
}

const CONTEXTS: Record<string, Record<string, any>> = {
  defaults: {},
  'everything on': {
    codeEditor: { enabled: true },
    codeExecution: { enabled: true, timeoutMinutes: 2 },
    codeImageTools: true,
    codeCollapsible: true,
    codeWrappable: true
  },
  'viewer, run, fold, wrap': {
    codeExecution: { enabled: true },
    codeCollapsible: true,
    codeWrappable: true
  }
}

const SAMPLES: Record<string, string> = {
  python: 'import math\nprint(math.pi)\n\n',
  javascript: 'const answer = 42\nconsole.log(answer)',
  html: '<html><head><title>My Page!</title></head><body><p>hi</p></body></html>',
  text: 'just some text',
  mermaid: 'graph TD\n  A-->B',
  plantuml: '@startuml\nAlice -> Bob: hi\n@enduml',
  svg: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>',
  dot: 'digraph { a -> b }',
  graphviz: 'graph { a -- b }'
}

function mount(language: string, code = SAMPLES[language], props: { forceCodeImageTools?: boolean } = {}) {
  const view = render(
    <CodeBlockView language={language} {...props}>
      {code}
    </CodeBlockView>
  )
  const rerender = (nextCode = code, nextProps = props) =>
    view.rerender(
      <CodeBlockView language={language} {...nextProps}>
        {nextCode}
      </CodeBlockView>
    )
  return { ...view, rerender }
}

function changeSettings(overrides: Record<string, any>) {
  act(() => {
    probe.settings = settingsWith(overrides)
    for (const listener of probe.listeners) listener()
  })
}

/** The toolbar with the "more" group opened (and closed again afterwards). */
function fullToolbar(root: ParentNode): string[] | null {
  const more = find('code_block.more')
  if (!more || more.getAttribute('aria-expanded') === 'true') return toolbar(root)
  act(() => void fireEvent.click(more))
  const recorded = toolbar(root)
  act(() => void fireEvent.click(more))
  return recorded
}

function toolbar(root: ParentNode = document.body): string[] | null {
  const bar = root.querySelector('.code-toolbar')
  if (!bar) return null
  return Array.from(bar.querySelectorAll('[role="button"]')).map((button) => {
    const icon = button.querySelector('[data-icon]')
    const parts = [button.getAttribute('aria-label') ?? '(no label)', icon?.getAttribute('data-icon') ?? '(no icon)']
    if (icon?.getAttribute('data-color')) parts.push(`color=${icon.getAttribute('data-color')}`)
    if (icon?.getAttribute('class')) parts.push(`icon.${icon.getAttribute('class')}`)
    if (button.classList.contains('active')) parts.push('active')
    if (button.hasAttribute('aria-expanded')) parts.push(`aria-expanded=${button.getAttribute('aria-expanded')}`)
    if (button.classList.contains('ant-dropdown-trigger')) parts.push('opens-menu')
    if (button.getAttribute('tabindex') !== '0') parts.push(`tabindex=${button.getAttribute('tabindex')}`)
    return parts.join(' | ')
  })
}

// a preview's download button has no label: '(no label)' finds it
const find = (label: string) =>
  Array.from(document.querySelectorAll<HTMLElement>('.code-toolbar [role="button"]')).find(
    (element) => (element.getAttribute('aria-label') ?? '(no label)') === label
  )

function button(label: string): HTMLElement {
  const found = find(label)
  if (!found) throw new Error(`no toolbar button "${label}" in ${JSON.stringify(toolbar())}`)
  return found
}

/** Clicks a toolbar button, first opening the "more" group when the button is hidden in it. */
function press(label: string) {
  const more = find('code_block.more')
  if (!find(label) && more?.getAttribute('aria-expanded') === 'false') act(() => void fireEvent.click(more))
  act(() => void fireEvent.click(button(label)))
}
const header = (root: ParentNode) => root.querySelector('.code-block')?.firstElementChild?.textContent ?? null

/** What the block shows below the toolbar: the views in order, with the props they were given. */
function views(root: ParentNode): string[] {
  const wrapper = root.querySelector('.split-view-wrapper')
  if (!wrapper) return []
  return Array.from(wrapper.children).map((child) => {
    const data = Object.fromEntries(
      Array.from(child.attributes)
        .filter((attribute) => attribute.name.startsWith('data-') && attribute.name !== 'data-stub')
        .map((attribute) => [attribute.name.slice(5), attribute.value])
    )
    return `${child.getAttribute('data-stub')}${child.getAttribute('class') ? `.${child.getAttribute('class')}` : ''} ${JSON.stringify(data)}`
  })
}

function openMenu(label: string): string[] {
  act(() => void fireEvent.click(button(label)))
  return Array.from(document.querySelectorAll('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu-item')).map(
    (item) =>
      `${item.textContent} | ${item.querySelector('[data-icon]')?.getAttribute('data-icon')} | size=${item
        .querySelector('[data-icon]')
        ?.getAttribute('data-size')} | ${item.querySelector('[data-icon]')?.getAttribute('class')}`
  )
}

function menuItem(text: string): HTMLElement {
  const found = Array.from(
    document.querySelectorAll('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu-item')
  ).find((item) => item.textContent === text)
  if (!found) throw new Error(`no menu item ${text}`)
  return found as HTMLElement
}

beforeEach(() => {
  probe.settings = settingsWith()
  probe.sourceHeight = 0
  probe.calls = []
  probe.runScript.mockReset()
  writeText.mockClear()
  toast.success.mockClear()
  toast.error.mockClear()
  ;(window as any).toast = toast
  ;(window as any).api = { file: { save: vi.fn(async () => undefined) } }
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('toolbar per language and settings (recorded)', () => {
  it.each(Object.keys(CONTEXTS))('%s', (context) => {
    const recorded: Record<string, unknown> = {}
    for (const language of Object.keys(SAMPLES)) {
      probe.settings = settingsWith(CONTEXTS[context])
      probe.sourceHeight = 500
      const { container, unmount } = mount(language)
      recorded[language] = {
        header: header(container),
        toolbar: toolbar(container),
        withMore: fullToolbar(container),
        views: views(container)
      }
      unmount()
    }
    expect(recorded).toMatchSnapshot()
  })

  it('a short block offers no fold button even when folding is on', () => {
    probe.settings = settingsWith({ codeCollapsible: true })
    probe.sourceHeight = 350
    const { container } = mount('python')
    expect(toolbar(container)).toMatchSnapshot()
  })

  it('a long block can be unfolded only when folding is on', () => {
    probe.sourceHeight = 351
    probe.settings = settingsWith({ codeCollapsible: false })
    const off = mount('python')
    const withoutFolding = toolbar(off.container)
    off.unmount()
    probe.settings = settingsWith({ codeCollapsible: true })
    const on = mount('python')
    expect({ withoutFolding, withFolding: toolbar(on.container), views: views(on.container) }).toMatchSnapshot()
  })
})

describe('layout (recorded)', () => {
  it.each([
    ['python source', 'python', {}],
    ['mermaid preview', 'mermaid', {}],
    ['svg with the editor on', 'svg', { codeEditor: { enabled: true }, codeImageTools: true }]
  ])('%s', (_name, language, settings) => {
    probe.settings = settingsWith(settings)
    const { container } = mount(language as string)
    expect(shape(container)).toMatchSnapshot()
  })
})

describe('quick tools', () => {
  it('several quick tools hide behind the "more" button', () => {
    probe.settings = settingsWith({ codeExecution: { enabled: true }, codeWrappable: true })
    const { container } = mount('python')
    const folded = toolbar(container)
    press('code_block.more')
    const unfolded = toolbar(container)
    press('code_block.more')
    expect({ folded, unfolded, foldedAgain: toolbar(container) }).toMatchSnapshot()
  })

  it('the "more" button also answers Enter and Space', () => {
    probe.settings = settingsWith({ codeExecution: { enabled: true }, codeWrappable: true })
    const { container } = mount('python')
    act(() => void fireEvent.keyDown(button('code_block.more'), { key: 'Enter' }))
    const afterEnter = toolbar(container)
    act(() => void fireEvent.keyDown(button('code_block.more'), { key: ' ' }))
    const afterSpace = toolbar(container)
    act(() => void fireEvent.keyDown(button('code_block.more'), { key: 'a' }))
    expect({ afterEnter, afterSpace, afterOtherKey: toolbar(container) }).toMatchSnapshot()
  })

  it('a tool button answers Enter and Space like a click', () => {
    const { container } = mount('javascript')
    act(() => void fireEvent.keyDown(button('code_block.copy.source'), { key: 'Enter' }))
    act(() => void fireEvent.keyDown(button('code_block.download.source'), { key: ' ' }))
    act(() => void fireEvent.keyDown(button('code_block.download.source'), { key: 'x' }))
    expect(writeText).toHaveBeenCalledTimes(1)
    expect((window as any).api.file.save).toHaveBeenCalledTimes(1)
    expect(toolbar(container)).toMatchSnapshot()
  })
})

describe('view modes', () => {
  it.each([
    ['viewer', {}],
    ['editor', { codeEditor: { enabled: true } }]
  ])('special -> source -> split -> restore -> special (%s)', (_name, settings) => {
    probe.settings = settingsWith(settings)
    const { container } = mount('mermaid')
    const steps: Record<string, unknown> = {}
    const record = (step: string) =>
      (steps[step] = { header: header(container), toolbar: toolbar(container), views: views(container) })
    record('1 start')
    press('preview.source')
    record('2 source')
    press('code_block.split.label')
    record('3 split')
    press('code_block.split.restore')
    record('4 restored')
    press('preview.label')
    record('5 special again')
    press('code_block.split.label')
    record('6 split from special')
    press('code_block.split.restore')
    record('7 restored to special')
    expect(steps).toMatchSnapshot()
  })

  it('folding and wrapping are offered in the source view of a preview language only', () => {
    probe.settings = settingsWith({ codeCollapsible: true, codeWrappable: true })
    probe.sourceHeight = 900
    const { container } = mount('plantuml')
    const special = toolbar(container)
    press('preview.source')
    press('code_block.more')
    expect({ special, source: toolbar(container) }).toMatchSnapshot()
  })
})

describe('copy', () => {
  it('copies the source without trailing whitespace and flashes a check for two seconds', () => {
    vi.useFakeTimers()
    const { container } = mount('python')
    press('code_block.copy.source')
    const flashed = toolbar(container)
    act(() => void vi.advanceTimersByTime(1999))
    const stillFlashed = toolbar(container)
    act(() => void vi.advanceTimersByTime(1))
    expect({
      clipboard: writeText.mock.calls,
      toasts: toast.success.mock.calls,
      flashed,
      stillFlashed,
      after: toolbar(container)
    }).toMatchSnapshot()
  })

  it('copies the preview image from a preview', () => {
    const { container } = mount('svg')
    press('code_block.more')
    press('preview.copy.image')
    expect({ calls: probe.calls, toolbar: toolbar(container), clipboard: writeText.mock.calls }).toMatchSnapshot()
  })

  it('offers no image copy in the source view', () => {
    const { container } = mount('svg')
    press('preview.source')
    expect(toolbar(container)).toMatchSnapshot()
  })
})

describe('download', () => {
  it.each([
    ['python', SAMPLES.python],
    ['javascript', SAMPLES.javascript],
    ['text', SAMPLES.text],
    ['html', SAMPLES.html],
    ['html', '<html><body>untitled</body></html>'],
    ['html', '<title>  Spaced   Title </title><p>x</p>'],
    ['rust', 'fn main() {}'],
    ['c++', 'int main() {}'],
    ['unknownlang', 'zzz']
  ])('saves %s source under a name from the title or the time', (language, code) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 10, 28, 9, 5, 30))
    mount(language, code)
    press('code_block.download.source')
    expect((window as any).api.file.save.mock.calls).toMatchSnapshot()
  })

  it('a preview language offers source, SVG and PNG in a menu', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 0, 2, 3, 4))
    const { container } = mount('mermaid')
    const bar = toolbar(container)
    const items = openMenu('(no label)')
    act(() => void fireEvent.click(menuItem('code_block.download.svg')))
    act(() => void fireEvent.click(button('(no label)')))
    act(() => void fireEvent.click(menuItem('code_block.download.png')))
    act(() => void fireEvent.click(button('(no label)')))
    act(() => void fireEvent.click(menuItem('code_block.download.source')))
    expect({ bar, items, calls: probe.calls, saved: (window as any).api.file.save.mock.calls }).toMatchSnapshot()
  })
})

describe('run', () => {
  it('runs python with the timeout from the settings and shows text and plot', async () => {
    probe.settings = settingsWith({ codeExecution: { enabled: true, timeoutMinutes: 3 } })
    let finish: (value: unknown) => void = () => undefined
    probe.runScript.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    const { container } = mount('python')
    const before = toolbar(container)
    press('code_block.run')
    const running = toolbar(container)
    press('code_block.run')
    await act(async () => finish({ text: 'pi is 3.14\n', image: 'data:image/png;base64,QUJD' }))
    expect({
      before,
      running,
      after: toolbar(container),
      runs: probe.runScript.mock.calls,
      output: shape(container.querySelector('.split-view-wrapper')?.nextElementSibling)
    }).toMatchSnapshot()
  })

  it.each([
    ['an error', new Error('boom')],
    ['an error without message', new Error('')],
    ['something else', 'nope']
  ])('shows an unexpected failure (%s)', async (_name, failure) => {
    probe.settings = settingsWith({ codeExecution: { enabled: true } })
    probe.runScript.mockRejectedValue(failure)
    const { container } = mount('python')
    await act(async () => void fireEvent.click(button('code_block.run')))
    expect(shape(container.querySelector('.split-view-wrapper')?.nextElementSibling)).toMatchSnapshot()
  })

  it('a new run clears the last output and output hides when running is switched off', async () => {
    probe.settings = settingsWith({ codeExecution: { enabled: true } })
    probe.runScript.mockResolvedValueOnce({ text: 'first' })
    const view = mount('python')
    await act(async () => void fireEvent.click(button('code_block.run')))
    const first = view.container.querySelector('.split-view-wrapper')?.nextElementSibling?.textContent
    let finish: (value: unknown) => void = () => undefined
    probe.runScript.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    press('code_block.run')
    const whileRunning = view.container.querySelector('.split-view-wrapper')?.nextElementSibling?.textContent ?? null
    await act(async () => finish({ text: 'second' }))
    const second = view.container.querySelector('.split-view-wrapper')?.nextElementSibling?.textContent
    changeSettings({ codeExecution: { enabled: false } })
    const switchedOff = view.container.querySelector('.split-view-wrapper')?.nextElementSibling?.textContent ?? null
    expect({ first, whileRunning, second, switchedOff, toolbar: toolbar(view.container) }).toMatchSnapshot()
  })

  it('only python runs', () => {
    probe.settings = settingsWith({ codeExecution: { enabled: true } })
    const recorded = ['python', 'Python', 'py', 'javascript'].map((language) => {
      const view = mount(language, 'x = 1')
      const bar = toolbar(view.container)
      view.unmount()
      return [language, bar]
    })
    expect(recorded).toMatchSnapshot()
  })
})

// a chat answer gives the block no way to keep an edit: the source is read-only, with neither edit nor save
describe('read-only source', () => {
  it('offers neither edit nor save, and the editor gets no save handler', () => {
    probe.settings = settingsWith({ codeEditor: { enabled: true } })
    const plain = mount('python')
    const plainTools = fullToolbar(plain.container)!.join(' / ')
    const editor = probe.editorProps.at(-1)
    cleanup()
    const graph = mount('graphviz')
    const special = toolbar(graph.container)!.join(' / ')
    press('preview.source')
    const source = fullToolbar(graph.container)!.join(' / ')
    expect({ readOnly: editor.readOnly, onSave: editor.onSave }).toEqual({ readOnly: true, onSave: undefined })
    // no edit or save button (their labels lived under code_block.edit)
    for (const tools of [plainTools, special, source]) expect(tools).not.toMatch(/code_block\.edit/)
    expect(special).toContain('preview.source')
    expect(source).toContain('preview.label')
  })
})

describe('fold and wrap', () => {
  it('unfolds and folds a long block', () => {
    probe.settings = settingsWith({ codeCollapsible: true })
    probe.sourceHeight = 800
    const { container } = mount('javascript')
    const folded = { toolbar: toolbar(container), views: views(container) }
    press('code_block.expand')
    const unfolded = { toolbar: toolbar(container), views: views(container) }
    press('code_block.collapse')
    expect({ folded, unfolded, foldedAgain: views(container) }).toMatchSnapshot()
  })

  it('the viewer can ask to unfold', () => {
    probe.settings = settingsWith({ codeCollapsible: true })
    probe.sourceHeight = 800
    const { container } = mount('javascript')
    act(() => void fireEvent.click(container.querySelector('[data-stub="code-viewer"]')!))
    expect({ toolbar: toolbar(container), views: views(container) }).toMatchSnapshot()
  })

  it('turns wrapping off and on', () => {
    probe.settings = settingsWith({ codeWrappable: true })
    const { container } = mount('javascript')
    const start = { toolbar: toolbar(container), views: views(container) }
    press('code_block.wrap.off')
    const off = { toolbar: toolbar(container), views: views(container) }
    press('code_block.wrap.on')
    expect({ start, off, on: views(container) }).toMatchSnapshot()
  })

  it('a settings change resets what the user toggled', () => {
    probe.settings = settingsWith({ codeWrappable: true, codeCollapsible: true })
    probe.sourceHeight = 800
    const view = mount('javascript')
    press('code_block.wrap.off')
    press('code_block.expand')
    const toggled = views(view.container)
    changeSettings({ codeWrappable: false, codeCollapsible: false })
    const settingsOff = { toolbar: toolbar(view.container), views: views(view.container) }
    changeSettings({ codeWrappable: true, codeCollapsible: true })
    expect({
      toggled,
      settingsOff,
      settingsOn: { toolbar: toolbar(view.container), views: views(view.container) }
    }).toMatchSnapshot()
  })
})

describe('what the preview gets', () => {
  it('turns the image tools on from the settings or the caller', () => {
    const recorded: string[][] = []
    for (const codeImageTools of [false, true]) {
      for (const forceCodeImageTools of [false, true, undefined]) {
        probe.settings = settingsWith({ codeImageTools })
        const view = mount('svg', SAMPLES.svg, forceCodeImageTools === undefined ? {} : { forceCodeImageTools })
        recorded.push([`setting=${codeImageTools} force=${forceCodeImageTools}`, ...views(view.container)])
        view.unmount()
      }
    }
    expect(recorded).toMatchSnapshot()
  })

  it.each([
    ['a flowchart', 'graph TD\n  A-->B'],
    ['a bare mind map root', 'root((Main (topic) "x" “y”))\n  child\n    leaf'],
    ['a mind map with the type', '  mindmap\n  root((A [b]))\n'],
    ['a root inside a flowchart', 'flowchart LR\n  root((a{b}))'],
    ['a sequence diagram', 'sequenceDiagram\n  Alice->>Bob: Hi'],
    ['unknown first line', 'hello\nroot((x))'],
    ['upper-case type', 'GANTT\n  title x'],
    ['only spaces', '   \n  '],
    ['two roots', 'root((a))\nroot((b (c)))'],
    ['xychart', 'xychart-beta\n  x-axis [a, b]']
  ])('mermaid source: %s', (_name, code) => {
    const { container } = mount('mermaid', code)
    expect(container.querySelector('[data-stub="preview"]')?.textContent).toMatchSnapshot()
  })

  it('other preview languages get the source unchanged', () => {
    const recorded = ['plantuml', 'svg', 'dot', 'graphviz'].map((language) => {
      const code = `  ${SAMPLES[language]}\n\n`
      const view = mount(language, code)
      const text = view.container.querySelector('[data-stub="preview"]')?.textContent
      view.unmount()
      return [language, text === code]
    })
    expect(recorded).toEqual([
      ['plantuml', true],
      ['svg', true],
      ['dot', true],
      ['graphviz', true]
    ])
  })

  it('the source view gets the source unchanged and follows updates', () => {
    probe.settings = settingsWith({ codeEditor: { enabled: true } })
    const view = mount('python', 'a = 1\n\n')
    const first = view.container.querySelector('[data-stub="code-editor"]')?.textContent
    view.rerender('a = 1\nb = 2\n')
    expect([first, view.container.querySelector('[data-stub="code-editor"]')?.textContent]).toEqual([
      'a = 1\n\n',
      'a = 1\nb = 2\n'
    ])
  })
})
