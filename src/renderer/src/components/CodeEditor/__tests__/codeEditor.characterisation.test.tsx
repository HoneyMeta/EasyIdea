/**
 * Characterisation of CodeEditor, the CodeMirror editor of code blocks, the coding and writing pages and a
 * few settings dialogs: the wrapper it renders, how the app settings and the caller's options make up the
 * basic setup, the language and linter it loads for a language name, streaming updates, change, save and
 * height callbacks, the save and search keys, the handle (save, value, focus, view state, selection,
 * search, scroll to a line) and the minimap. Recorded on the code inherited from the fork; the rewrite must
 * give the same recordings.
 */
import { runScopeHandlers } from '@codemirror/view'
import { act, cleanup, render } from '@testing-library/react'
import { EditorView } from '@uiw/react-codemirror'
import { createRef } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const probe = vi.hoisted(() => ({
  settings: {} as any,
  cmTheme: 'light' as any,
  languages: [] as string[],
  jsonLinter: vi.fn(() => () => []),
  scrolled: [] as unknown[]
}))

vi.mock('@renderer/hooks/useSettings', () => ({ useSettings: () => probe.settings }))
vi.mock('@renderer/context/CodeStyleProvider', () => ({ useCodeStyle: () => ({ activeCmTheme: probe.cmTheme }) }))
// the language packages are replaced by markers that show which one was asked for
vi.mock('@uiw/codemirror-extensions-langs', async () => {
  const { EditorView } = await import('@codemirror/view')
  return {
    loadLanguage: (name: string) => {
      probe.languages.push(name)
      return name === 'nolanguage' ? null : EditorView.editorAttributes.of({ 'data-language': name })
    }
  }
})
vi.mock('@viz-js/lang-dot', async () => {
  const { EditorView } = await import('@codemirror/view')
  return { dot: () => EditorView.editorAttributes.of({ 'data-language': 'dot (viz-js)' }) }
})
vi.mock('codemirror-lang-mermaid', async () => {
  const { EditorView } = await import('@codemirror/view')
  return { mermaid: () => EditorView.editorAttributes.of({ 'data-language': 'mermaid (codemirror-lang-mermaid)' }) }
})
vi.mock('@codemirror/lang-json', () => ({ jsonParseLinter: probe.jsonLinter }))
vi.mock('@renderer/components/CodeEditor/CodeEditorMinimap', () => ({
  default: (props: any) => (
    <div data-stub="minimap" data-has-view={String(Boolean(props.editorView))} data-value={props.value} />
  )
}))

import type { CodeEditorHandles } from '@renderer/components/CodeEditor'
import CodeEditor from '@renderer/components/CodeEditor'

beforeAll(() => {
  // jsdom lacks the layout APIs CodeMirror asks for
  const rect = () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) })
  Range.prototype.getBoundingClientRect = rect as any
  Range.prototype.getClientRects = (() => ({
    length: 0,
    item: () => null,
    [Symbol.iterator]: [][Symbol.iterator]
  })) as any
  document.elementFromPoint = () => null
  Element.prototype.scrollIntoView = function (this: Element, options?: unknown) {
    probe.scrolled.push([this.textContent, options])
  }
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains('cm-scroller') ? 20 * this.querySelectorAll('.cm-line').length : 0
    }
  })
})

function settingsWith(codeEditor: Record<string, unknown> = {}, rest: Record<string, unknown> = {}) {
  return {
    fontSize: 14,
    codeEditor: {
      enabled: true,
      highlightActiveLine: false,
      foldGutter: false,
      keymap: false,
      autocompletion: true,
      lineNumbers: true,
      minimap: true,
      wordWrap: true,
      fontSize: 13,
      themeLight: 'auto',
      themeDark: 'auto',
      ...codeEditor
    },
    ...rest
  }
}

beforeEach(() => {
  probe.settings = settingsWith()
  probe.cmTheme = 'light'
  probe.languages = []
  probe.jsonLinter.mockClear()
  probe.scrolled = []
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

/** Lets the language extensions load. */
async function settle() {
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
}

const viewOf = (root: ParentNode) => EditorView.findFromDOM(root.querySelector('.cm-editor') as HTMLElement)!

const classes = (element: Element | null) =>
  element ? (element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean).join(' ') : null

/** The parts of the editor DOM that callers and styles see. */
function summary(root: ParentNode) {
  const wrapper = root.firstElementChild as HTMLElement
  const editor = root.querySelector('.cm-editor') as HTMLElement
  const content = root.querySelector('.cm-content') as HTMLElement
  const computed = window.getComputedStyle(editor)
  return {
    wrapper: { tag: wrapper.tagName.toLowerCase(), class: classes(wrapper), style: wrapper.getAttribute('style') },
    editorShell: classes(wrapper.querySelector('.cm-theme, .cm-theme-light, .cm-theme-dark')),
    language: editor.getAttribute('data-language'),
    editorClasses: Array.from(editor.classList).filter((name) => name.startsWith('cm-') && name !== 'cm-editor'),
    size: { height: computed.height, maxHeight: computed.maxHeight, minHeight: computed.minHeight },
    gutters: Array.from(root.querySelectorAll('.cm-gutter')).map((gutter) =>
      Array.from(gutter.classList).filter((name) => name !== 'cm-gutter')
    ),
    content: {
      editable: content.getAttribute('contenteditable'),
      readonly: content.getAttribute('aria-readonly'),
      wrapping: content.classList.contains('cm-lineWrapping'),
      lines: Array.from(root.querySelectorAll('.cm-line')).map((line) => line.textContent),
      activeLine: Boolean(root.querySelector('.cm-activeLine')),
      placeholder: root.querySelector('.cm-placeholder')?.textContent ?? null
    },
    minimap: root.querySelector('[data-stub="minimap"]')
      ? {
          hasView: root.querySelector('[data-stub="minimap"]')!.getAttribute('data-has-view'),
          value: root.querySelector('[data-stub="minimap"]')!.getAttribute('data-value')
        }
      : null
  }
}

describe('what it renders (recorded)', () => {
  it.each([
    ['a code block', { value: 'print(1)\n\n', language: 'python', maxHeight: '350px', options: { stream: true } }],
    [
      'collapsed with a height',
      { value: 'a\nb', language: 'js', expanded: false, height: '220px', maxHeight: '350px' }
    ],
    ['unwrapped', { value: 'x', language: 'ts', wrapped: false }],
    ['read only with keys', { value: 'k', language: 'json', readOnly: true, options: { keymap: true } }],
    ['not editable', { value: 'k', language: 'json', editable: false }],
    ['placeholder', { value: '', language: 'json', placeholder: '{\n  "Header-Name": "Header-Value"\n}' }],
    [
      'class, style and font size',
      { value: 'x', language: 'latex', className: 'source-view', style: { height: '100%' }, fontSize: 18 }
    ],
    [
      'the caller turns setup options on',
      { value: 'x', language: 'json', options: { lineNumbers: true, foldGutter: true, highlightActiveLine: true } }
    ],
    [
      'minimap, collapsed',
      { value: 'one\ntwo', language: 'ts', minimap: true, expanded: false, height: '100%', style: { height: '100%' } }
    ],
    [
      'minimap, expanded, round corners',
      { value: 'one', language: 'ts', minimap: true, style: { borderRadius: 4 }, maxHeight: '80px' }
    ]
  ])('%s', async (_name, props: any) => {
    const { container } = render(<CodeEditor {...props} />)
    await settle()
    expect(summary(container)).toMatchSnapshot()
  })

  it.each([
    ['no line numbers in the settings', { lineNumbers: false }, {}],
    ['fold gutter and active line in the settings', { foldGutter: true, highlightActiveLine: true }, {}],
    ['settings without font size', { fontSize: undefined }, { fontSize: 16 }],
    ['settings without wrap', { wordWrap: false }, {}],
    ['settings without line numbers value', { lineNumbers: undefined }, {}]
  ])('%s', async (_name, codeEditor, rest) => {
    probe.settings = settingsWith(codeEditor, rest)
    const { container } = render(<CodeEditor value="x" language="ts" />)
    await settle()
    expect(summary(container)).toMatchSnapshot()
  })

  it.each([['dark'], ['none'], [null], [undefined]])('the CodeMirror theme %s', async (theme) => {
    probe.cmTheme = theme
    const { container } = render(<CodeEditor value="x" language="ts" />)
    await settle()
    expect(summary(container).editorShell).toMatchSnapshot()
  })
})

describe('languages and linting', () => {
  it('asks for a language by file extension', async () => {
    const recorded: unknown[] = []
    for (const language of [
      'python',
      'JavaScript',
      'js',
      '.cpp',
      'c#',
      'c++',
      'svg',
      'graphviz',
      'dot',
      'mermaid',
      'vab',
      'latex',
      ' json ',
      'nolanguage',
      ''
    ]) {
      probe.languages = []
      const { container, unmount } = render(<CodeEditor value="x" language={language} />)
      await settle()
      recorded.push([language, probe.languages.slice(), summary(container).language])
      unmount()
    }
    expect(recorded).toMatchSnapshot()
  })

  it('changes the language in place', async () => {
    const view = render(<CodeEditor value="x" language="python" />)
    await settle()
    const editor = viewOf(view.container)
    view.rerender(<CodeEditor value="x" language="rust" />)
    await settle()
    expect([summary(view.container).language, viewOf(view.container) === editor]).toEqual(['rs', true])
  })

  it('lints JSON only, and only when asked', async () => {
    const recorded: unknown[] = []
    for (const [language, lint] of [
      ['json', true],
      ['json', false],
      ['JSON', true],
      ['python', true]
    ] as [string, boolean][]) {
      probe.jsonLinter.mockClear()
      const { unmount } = render(<CodeEditor value="{}" language={language} options={{ lint }} />)
      await settle()
      recorded.push([language, lint, probe.jsonLinter.mock.calls.length])
      unmount()
    }
    expect(recorded).toMatchSnapshot()
  })
})

describe('value updates', () => {
  it('a streamed block grows in place, without trailing whitespace and without onChange', async () => {
    const onChange = vi.fn()
    const view = render(
      <CodeEditor value="def f():" language="python" onChange={onChange} options={{ stream: true }} />
    )
    await settle()
    const editor = viewOf(view.container)
    const docs = [editor.state.doc.toString()]
    for (const next of ['def f():\n  return 1  \n\n', 'def f():\n  return 2\n', 'x']) {
      view.rerender(<CodeEditor value={next} language="python" onChange={onChange} options={{ stream: true }} />)
      docs.push(editor.state.doc.toString())
    }
    expect({ docs, sameView: viewOf(view.container) === editor, onChange: onChange.mock.calls }).toMatchSnapshot()
  })

  it('outside streaming a new value replaces the text without onChange', async () => {
    const onChange = vi.fn()
    const view = render(<CodeEditor value="a  \n" language="text" onChange={onChange} />)
    await settle()
    view.rerender(<CodeEditor value="b\n\n" language="text" onChange={onChange} />)
    expect({ doc: viewOf(view.container).state.doc.toString(), onChange: onChange.mock.calls }).toMatchSnapshot()
  })

  it('reports what the user types', async () => {
    const onChange = vi.fn()
    const { container } = render(<CodeEditor value="ab" language="text" onChange={onChange} />)
    await settle()
    act(() => viewOf(container).dispatch({ changes: { from: 1, insert: 'X' } }))
    act(() => viewOf(container).dispatch({ selection: { anchor: 0 } }))
    expect(onChange.mock.calls).toEqual([['aXb']])
  })

  it('reports the height when created and when the text or the height changes', async () => {
    const onHeightChange = vi.fn()
    const view = render(<CodeEditor value={'1\n2'} language="text" onHeightChange={onHeightChange} />)
    await settle()
    const created = onHeightChange.mock.calls.slice()
    view.rerender(<CodeEditor value={'1\n2\n3\n4'} language="text" onHeightChange={onHeightChange} />)
    expect({ created, all: onHeightChange.mock.calls.slice(0, 3) }).toMatchSnapshot()
  })
})

const keydown = (root: ParentNode, key: string, init: KeyboardEventInit = {}) =>
  runScopeHandlers(viewOf(root), new KeyboardEvent('keydown', { key, ctrlKey: true, ...init }), 'editor')

describe('keys', () => {
  it.each([
    ['keys off', {}, {}],
    ['keys on in the settings', { keymap: true }, {}],
    ['keys on from the caller', {}, { keymap: true }],
    ['keys off from the caller', { keymap: true }, { keymap: false }]
  ])('Ctrl+S saves and Ctrl+F searches: %s', async (_name, codeEditor, options) => {
    probe.settings = settingsWith(codeEditor)
    const onSave = vi.fn()
    const { container } = render(<CodeEditor value="body" language="text" onSave={onSave} options={options} />)
    await settle()
    const saveHandled = keydown(container, 's')
    const findHandled = keydown(container, 'f')
    expect({
      saveHandled,
      saved: onSave.mock.calls,
      findHandled,
      searchPanel: Boolean(container.querySelector('.cm-panels-top [main-field="true"]'))
    }).toMatchSnapshot()
  })

  it('Ctrl+S does nothing without onSave', async () => {
    probe.settings = settingsWith({ keymap: true })
    const { container } = render(<CodeEditor value="body" language="text" />)
    await settle()
    expect(keydown(container, 's')).toBe(false)
  })
})

describe('the handle', () => {
  async function mount(props: Record<string, unknown> = {}) {
    // eslint-disable-next-line @eslint-react/no-create-ref -- the test holds the ref outside any component
    const ref = createRef<CodeEditorHandles>()
    const onSave = vi.fn()
    const view = render(
      <CodeEditor ref={ref as any} value={'one\ntwo\nthree\nfour'} language="text" onSave={onSave} {...props} />
    )
    await settle()
    return { ...view, ref, onSave }
  }

  it('lists its methods', async () => {
    const { ref } = await mount()
    expect(Object.keys(ref.current ?? {}).sort()).toMatchSnapshot()
  })

  it('saves and reads the current text', async () => {
    const { ref, onSave, container } = await mount()
    act(() => viewOf(container).dispatch({ changes: { from: 0, insert: '0\n' } }))
    act(() => ref.current!.save!())
    expect({ saved: onSave.mock.calls, value: ref.current!.getValue!() }).toMatchSnapshot()
  })

  it('focuses the editor', async () => {
    const { ref, container } = await mount()
    act(() => ref.current!.focus!())
    expect(container.querySelector('.cm-content')!.contains(document.activeElement)).toBe(true)
  })

  it('returns the selection with its lines, or null without one', async () => {
    const { ref, container } = await mount()
    const none = ref.current!.getSelection!()
    act(() => viewOf(container).dispatch({ selection: { anchor: 2, head: 10 } }))
    const forward = ref.current!.getSelection!()
    act(() => viewOf(container).dispatch({ selection: { anchor: 10, head: 5 } }))
    expect({ none, forward, backward: ref.current!.getSelection!() }).toMatchSnapshot()
  })

  it('captures and restores the selection and scroll position, kept inside the text', async () => {
    const { ref, container } = await mount()
    act(() => viewOf(container).dispatch({ selection: { anchor: 4, head: 7 } }))
    const scroller = container.querySelector('.cm-scroller') as HTMLElement
    scroller.scrollTop = 33
    scroller.scrollLeft = 5
    const captured = ref.current!.captureViewState!()
    act(() => viewOf(container).dispatch({ selection: { anchor: 0 } }))
    scroller.scrollTop = 0
    scroller.scrollLeft = 0
    await act(async () => {
      ref.current!.restoreViewState!(captured)
      await new Promise((resolve) => requestAnimationFrame(resolve))
    })
    const restored = {
      selection: viewOf(container).state.selection.main.toJSON(),
      top: scroller.scrollTop,
      left: scroller.scrollLeft
    }
    await act(async () => {
      ref.current!.restoreViewState!({ selection: { anchor: 999, head: -5 } })
      await new Promise((resolve) => requestAnimationFrame(resolve))
    })
    const clamped = viewOf(container).state.selection.main.toJSON()
    await act(async () => {
      ref.current!.restoreViewState!({ selection: { anchor: 3 } as any })
      await new Promise((resolve) => requestAnimationFrame(resolve))
    })
    const headFromAnchor = viewOf(container).state.selection.main.toJSON()
    ref.current!.restoreViewState!(null)
    expect({ captured, restored, clamped, headFromAnchor, top: scroller.scrollTop }).toMatchSnapshot()
  })

  it('a restored view state is not reported as a change', async () => {
    const onChange = vi.fn()
    const { ref } = await mount({ onChange })
    await act(async () => ref.current!.restoreViewState!({ selection: { anchor: 1, head: 2 } }))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('opens and closes the search panel', async () => {
    const { ref, container } = await mount()
    await act(async () => {
      ref.current!.openSearch!()
      await new Promise((resolve) => requestAnimationFrame(resolve))
      await new Promise((resolve) => requestAnimationFrame(resolve))
    })
    const opened = {
      panel: Boolean(container.querySelector('.cm-panels-top [main-field="true"]')),
      focused: document.activeElement?.getAttribute('main-field') ?? null
    }
    await act(async () => ref.current!.openSearch!())
    expect({ opened, closed: Boolean(container.querySelector('.cm-panels-top [main-field="true"]')) }).toMatchSnapshot()
  })

  it('scrolls to a line and can flash it', async () => {
    const { ref, container } = await mount()
    act(() => ref.current!.scrollToLine!(3))
    const plain = probe.scrolled.slice()
    await act(async () => {
      ref.current!.scrollToLine!(99, { highlight: true })
      await new Promise((resolve) => requestAnimationFrame(resolve))
    })
    const flashed = Array.from(container.querySelectorAll('.animation-locate-highlight')).map(
      (line) => line.textContent
    )
    const line = container.querySelector('.animation-locate-highlight')!
    line.dispatchEvent(new Event('animationend'))
    await act(async () => {
      ref.current!.scrollToLine!(1, { highlight: true })
      await new Promise((resolve) => requestAnimationFrame(resolve))
    })
    expect({
      plain,
      all: probe.scrolled,
      flashed,
      afterAnimation: line.classList.contains('animation-locate-highlight'),
      now: Array.from(container.querySelectorAll('.animation-locate-highlight')).map((element) => element.textContent)
    }).toMatchSnapshot()
  })
})
