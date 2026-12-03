import { useCodeStyle } from '@renderer/context/CodeStyleProvider'
import { useSettings } from '@renderer/hooks/useSettings'
import type { BasicSetupOptions, Extension } from '@uiw/react-codemirror'
import CodeMirror, { EditorView, ExternalChange } from '@uiw/react-codemirror'
import type { CSSProperties, RefObject } from 'react'
import { memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'

import CodeEditorMinimap from './CodeEditorMinimap'
import { changesBetween, flattenExtensions, useHeightReport, useLanguageSupport, useSaveKey } from './editorExtensions'
import type { CodeEditorViewState, EditorSelection } from './editorHandle'
import { captureViewState, Programmatic, restoreViewState, scrollToLine, selectionOf } from './editorHandle'
import { createCodeEditorSearchExtensions, openCodeEditorSearchPanel } from './searchPanel'

export type { CodeEditorViewState } from './editorHandle'

/** What callers can do with the editor through its ref. */
export interface CodeEditorHandles {
  /** Calls onSave with the current text. */
  save?(): void
  scrollToLine?(lineNumber: number, options?: { highlight?: boolean }): void
  captureViewState?(): CodeEditorViewState | null
  restoreViewState?(viewState?: CodeEditorViewState | null): void
  /** The selected text and where it is; null without a selection. */
  getSelection?(): EditorSelection | null
  /** The editor's current text, e.g. to wait until a new value has arrived. */
  getValue?(): string
  focus?(): void
  /** Opens the search panel, or closes it when it is open. */
  openSearch?(): void
}

export interface CodeEditorProps {
  ref?: RefObject<CodeEditorHandles | null>
  /** The text; the editor follows changes of it (controlled). */
  value: string
  /** Shown while the text is empty. */
  placeholder?: string | HTMLElement
  /**
   * Language name, alias or file extension, any case: python, c#, objective-c++, .cpp, js, ...
   */
  language: string
  /** Called with the text on ref.save() and on Ctrl/Cmd+S (when the keys are on). */
  onSave?(text: string): void
  /** Called with the text after each edit by the user (not after changes of `value`). */
  onChange?(text: string): void
  onHeightChange?(scrollHeight: number): void
  /** Fixed height while folded (`expanded` false), within maxHeight. */
  height?: string
  /** Maximum height while folded. */
  maxHeight?: string
  /** Basic setup options; they win over the code editor settings. */
  options?: BasicSetupOptions & {
    /** The value may still be streaming in: it is merged in place, without trailing whitespace. @default false */
    stream?: boolean
    /** Lint where a linter exists (JSON). @default false */
    lint?: boolean
    /** Editor keys: save, search, folding, completion... The setting when left out. */
    keymap?: boolean
  }
  /** Extra CodeMirror extensions, first in the list. */
  extensions?: Extension[]
  /** Overrides the code editor's font size setting. */
  fontSize?: number
  /** Added to the editor's style. */
  style?: CSSProperties
  /** Added to the `code-editor` class. */
  className?: string
  /** @default true */
  editable?: boolean
  /** Read-only text that still reacts to keys (search, copy). @default false */
  readOnly?: boolean
  /** Unfolded editors grow with their text; height and maxHeight apply only when folded. @default true */
  expanded?: boolean
  /** Wrap long lines; the word-wrap setting when left out. */
  wrapped?: boolean
  /** A scroll overview beside the text. @default false */
  minimap?: boolean
}

/** Basic-setup features every editor has. */
const ALWAYS_ON = [
  'dropCursor',
  'allowMultipleSelections',
  'indentOnInput',
  'bracketMatching',
  'closeBrackets',
  'rectangularSelection',
  'crosshairCursor',
  'highlightSelectionMatches'
] as const

/** Basic-setup key bindings that follow the editor-keys switch. */
const KEY_GROUPS = ['closeBracketsKeymap', 'searchKeymap', 'foldKeymap', 'completionKeymap', 'lintKeymap'] as const

/** Code editor settings that are not CodeMirror basic-setup options. */
const NOT_SETUP_OPTIONS = new Set([
  'enabled',
  'fontSize',
  'lineNumbers',
  'minimap',
  'themeDark',
  'themeLight',
  'wordWrap'
])

/** The minimap replaces the editor's own vertical scrollbar. */
const HIDE_SCROLLBAR = `
  .code-editor-with-minimap .cm-scroller::-webkit-scrollbar:vertical {
    width: 0;
  }
`

/**
 * The CodeMirror editor of the app (via @uiw/react-codemirror), set up from the code editor settings: code
 * blocks in edit mode, the coding and writing pages, the HTML artifact popup and a few JSON dialogs.
 */
const CodeEditor = memo(function CodeEditor({
  ref,
  value,
  placeholder,
  language,
  onSave,
  onChange,
  onHeightChange,
  height,
  maxHeight,
  options,
  extensions,
  fontSize,
  style,
  className,
  editable = true,
  readOnly = false,
  expanded = true,
  wrapped,
  minimap = false
}: CodeEditorProps) {
  const settings = useSettings()
  const editorSettings = settings.codeEditor
  const theme = useCodeStyle().activeCmTheme ?? 'light'
  const viewRef = useRef<EditorView | null>(null)
  const [view, setView] = useState<EditorView | null>(null)

  const keysOn = options?.keymap ?? editorSettings.keymap
  const folded = !expanded
  const wraps = wrapped ?? editorSettings.wordWrap ?? true
  const textSize = fontSize ?? editorSettings.fontSize ?? settings.fontSize - 1

  // the settings' basic-setup switches, the caller's options over them
  const setup = useMemo(() => {
    const fromSettings = Object.fromEntries(
      Object.entries(editorSettings).filter(([name]) => !NOT_SETUP_OPTIONS.has(name))
    ) as BasicSetupOptions
    return { lineNumbers: editorSettings.lineNumbers ?? true, ...fromSettings, ...options }
  }, [editorSettings, options])

  const basicSetup = useMemo(
    (): BasicSetupOptions => ({
      ...Object.fromEntries(ALWAYS_ON.map((feature) => [feature, true])),
      highlightActiveLineGutter: false,
      ...Object.fromEntries(KEY_GROUPS.map((group) => [group, keysOn])),
      ...setup
    }),
    [keysOn, setup]
  )

  // a streamed value is merged into the text (below); CodeMirror itself only gets the text it started with
  const streaming = options?.stream === true
  const text = streaming ? (value ?? '').trimEnd() : (value ?? '')
  const startText = useRef(text)
  const startedStreaming = useRef(streaming)
  if (startedStreaming.current !== streaming) {
    startedStreaming.current = streaming
    startText.current = text
  }

  useEffect(() => {
    const current = viewRef.current
    if (!streaming || !current) return
    const changes = changesBetween(current.state.doc.toString(), text)
    if (changes.length > 0) current.dispatch({ changes, annotations: [Programmatic.of(true)] })
  }, [streaming, text])

  const languageSupport = useLanguageSupport(String(language ?? '').trim(), options?.lint)
  // like the other editor keys, saving is on unless the keys are switched off
  const saveKey = useSaveKey(onSave, keysOn !== false)
  const heightReport = useHeightReport(onHeightChange)
  const search = useMemo(() => createCodeEditorSearchExtensions(), [])
  const allExtensions = useMemo(
    () =>
      flattenExtensions(
        extensions,
        languageSupport,
        search,
        wraps ? EditorView.lineWrapping : null,
        saveKey,
        heightReport
      ),
    [extensions, languageSupport, search, wraps, saveKey, heightReport]
  )

  const save = useCallback(() => onSave?.(viewRef.current?.state.doc.toString() ?? ''), [onSave])

  useImperativeHandle(ref, () => {
    const withView = <T,>(apply: (current: EditorView) => T, otherwise: T) =>
      viewRef.current ? apply(viewRef.current) : otherwise
    return {
      save,
      scrollToLine: (lineNumber, how) =>
        withView((current) => scrollToLine(current, lineNumber, how?.highlight), undefined),
      focus: () => withView((current) => current.focus(), undefined),
      openSearch: () => openCodeEditorSearchPanel(viewRef.current),
      captureViewState: () => withView(captureViewState, null),
      restoreViewState: (state) => {
        if (state) withView((current) => restoreViewState(current, state), undefined)
      },
      getSelection: () => withView(selectionOf, null),
      getValue: () => withView((current) => current.state.doc.toString(), '')
    }
  })

  const editor = (
    <CodeMirror
      value={streaming ? startText.current : text}
      placeholder={placeholder}
      width="100%"
      height={folded ? height : undefined}
      maxHeight={folded ? maxHeight : undefined}
      editable={editable}
      readOnly={readOnly}
      // @ts-ignore a theme extension or a theme name, as react-codemirror's own examples pass it
      theme={theme}
      extensions={allExtensions}
      onCreateEditor={(created: EditorView) => {
        viewRef.current = created
        setView(created)
        onHeightChange?.(created.scrollDOM?.scrollHeight ?? 0)
      }}
      onChange={(next, update) => {
        if (!onChange || !update.docChanged) return
        // changes of `value` (react-codemirror's own sync) and streamed text are not edits
        const fromProgram = update.transactions.some(
          (tr) => tr.annotation(Programmatic) || tr.annotation(ExternalChange)
        )
        if (!fromProgram) onChange(next)
      }}
      basicSetup={basicSetup}
      // the order of these style properties is kept: the inline style text does not change
      style={{ fontSize: textSize, marginTop: 0, borderRadius: 'inherit', ...style }}
      className={['code-editor', className ?? ''].join(' ')}
    />
  )

  if (!minimap) return editor

  return (
    <div
      className="code-editor-with-minimap"
      style={{
        display: 'flex',
        width: '100%',
        height: style?.height ?? (expanded ? '100%' : height),
        maxHeight: folded ? maxHeight : undefined,
        overflow: 'hidden',
        borderRadius: style?.borderRadius ?? 'inherit'
      }}>
      <style>{HIDE_SCROLLBAR}</style>
      <div style={{ flex: '1 1 auto', height: '100%', minWidth: 0 }}>{editor}</div>
      <CodeEditorMinimap editorView={view} value={text} />
    </div>
  )
})

export default CodeEditor
