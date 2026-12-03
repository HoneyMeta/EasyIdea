import { Annotation, EditorView } from '@uiw/react-codemirror'

/** Marks transactions the editor makes itself (streamed text, restored state): they are not user edits. */
export const Programmatic = Annotation.define<boolean>()

/** Selection and scroll position of an editor, to put back later (e.g. when switching files). */
export interface CodeEditorViewState {
  selection?: {
    anchor: number
    head: number
  }
  scrollLeft?: number
  scrollTop?: number
}

/** The selected text with where it starts and ends (character positions and 1-based line numbers). */
export interface EditorSelection {
  from: number
  fromLine: number
  selectedText: string
  to: number
  toLine: number
}

export function captureViewState(view: EditorView): CodeEditorViewState {
  const { anchor, head } = view.state.selection.main
  return {
    selection: { anchor, head },
    scrollLeft: view.scrollDOM?.scrollLeft ?? 0,
    scrollTop: view.scrollDOM?.scrollTop ?? 0
  }
}

/**
 * Puts a captured state back: the selection, kept inside the current text, right away; the scroll position on
 * the next frame, after CodeMirror has scrolled the selection into view.
 */
export function restoreViewState(view: EditorView, state: CodeEditorViewState) {
  const length = view.state.doc.length
  const within = (position: number) => Math.min(Math.max(position, 0), length)
  const anchor = within(state.selection?.anchor ?? 0)
  const head = within(state.selection?.head ?? anchor)
  view.dispatch({ selection: { anchor, head }, scrollIntoView: true, annotations: [Programmatic.of(true)] })
  requestAnimationFrame(() => {
    const scroller = view.scrollDOM
    if (!scroller) return
    scroller.scrollTop = state.scrollTop ?? scroller.scrollTop
    scroller.scrollLeft = state.scrollLeft ?? scroller.scrollLeft
  })
}

export function selectionOf(view: EditorView): EditorSelection | null {
  const { from, to } = view.state.selection.main
  if (from === to) return null
  const { doc } = view.state
  return {
    from,
    fromLine: doc.lineAt(from).number,
    selectedText: view.state.sliceDoc(from, to),
    to,
    toLine: doc.lineAt(to).number
  }
}

const FLASH = 'animation-locate-highlight'
const RETRY_MS = 120
const RETRIES = 5

/** The rendered .cm-line element at a document position, if that line is in the DOM. */
function lineElementAt(view: EditorView, position: number): HTMLElement | null {
  let node: Node | null = view.domAtPos(position).node
  if (node.nodeType === Node.TEXT_NODE) node = node.parentElement
  for (; node; node = node.parentElement) {
    if (node instanceof HTMLElement && node.classList.contains('cm-line')) return node
  }
  return null
}

/** Plays the locate animation on a line (the stylesheet defines it), restarting it if it already runs. */
function flash(view: EditorView, line: HTMLElement) {
  view.dom.querySelector(`.${FLASH}`)?.classList.remove(FLASH)
  line.classList.remove(FLASH)
  void line.offsetWidth
  line.classList.add(FLASH)
  const done = () => {
    line.classList.remove(FLASH)
    line.removeEventListener('animationend', done)
  }
  line.addEventListener('animationend', done)
}

/**
 * Scrolls a line (1-based, at most the last line) to the middle of the view, optionally flashing it. A line
 * outside the rendered part is scrolled to first; the flash then waits until CodeMirror has drawn it.
 */
export function scrollToLine(view: EditorView, lineNumber: number, highlight?: boolean) {
  const target = view.state.doc.line(Math.min(lineNumber, view.state.doc.lines))
  const shown = lineElementAt(view, target.from)
  if (shown) {
    shown.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' })
    if (highlight) requestAnimationFrame(() => flash(view, shown))
    return
  }

  view.dispatch({ effects: EditorView.scrollIntoView(target.from, { y: 'start' }) })
  if (!highlight) return
  const attempt = (left: number) => {
    const drawn = lineElementAt(view, target.from)
    if (drawn) flash(view, drawn)
    else if (left > 0) window.setTimeout(() => attempt(left - 1), RETRY_MS)
  }
  window.setTimeout(() => attempt(RETRIES), RETRY_MS)
}
