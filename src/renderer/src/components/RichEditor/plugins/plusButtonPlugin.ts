/**
 * The "+" handle left of the block under the pointer. Clicking it inserts an empty paragraph after that
 * top-level block, puts the caret in it and calls onElementClick (the editor then types "/" to open the
 * slash menu). The handle hides while typing or scrolling, when the pointer leaves the editor and in a
 * read-only editor.
 */
import { computePosition, type ComputePositionConfig } from '@floating-ui/dom'
import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

export const INSERT_HANDLE_KEY = new PluginKey('plusButton')

type Followed = { editor: Editor; node: PMNode | null; pos: number }

export type InsertHandleOptions = { editor: Editor; element: HTMLElement; pluginKey?: PluginKey | string } & {
  /** node inserted after the block (default: an empty paragraph) */
  insertNodeType?: string
  insertNodeAttrs?: Record<string, unknown>
} & {
  onNodeChange?(followed: Followed): void
  onElementClick?(event: MouseEvent): void
  computePositionConfig?: ComputePositionConfig
}

const HIDDEN = { visibility: 'hidden', pointerEvents: 'none' }
const SHOWN = { visibility: '', pointerEvents: 'auto' }

/** The child of the editor's root element that contains `element`. */
function topLevelElement(view: EditorView, element: HTMLElement): HTMLElement {
  let current = element
  while (current?.parentNode && current.parentNode !== view.dom) current = current.parentNode as HTMLElement
  return current
}

/** Position of the top-level node around `pos` (the position itself at the top level). */
function topLevelPos(doc: PMNode, pos: number): number {
  const $pos = doc.resolve(pos)
  return $pos.depth === 0 ? pos : $pos.pos - $pos.parentOffset - 1
}

/** The top-level node around `pos` (the node at `pos` at the top level). */
function topLevelNode(doc: PMNode, pos: number): PMNode | null {
  const $pos = doc.resolve(pos)
  return $pos.depth > 0 ? $pos.node(1) : doc.nodeAt(pos)
}

/**
 * The first editor element at the pointer's height, looking from `x` to the right until one is found
 * (the handle sits left of the text, outside the blocks).
 */
function blockRightOf(editor: Editor, x: number, y: number) {
  for (let column = x; column > 0 && column < window.innerWidth; column += 1) {
    const stack = document.elementsFromPoint(column, y)
    const target = stack.slice(
      0,
      stack.findIndex((element) => element.classList.contains('ProseMirror'))
    )[0]
    if (!target) continue
    const at = editor.view.posAtDOM(target, 0)
    if (at < 0) continue
    const { doc } = editor.state
    return { element: target as HTMLElement, node: doc.nodeAt(Math.max(at - 1, 0)) ?? doc.nodeAt(Math.max(at, 0)) }
  }
  return null
}

export function createInsertHandle(options: InsertHandleOptions) {
  const { editor, element, computePositionConfig, onNodeChange, onElementClick } = options
  const key = options.pluginKey ?? INSERT_HANDLE_KEY
  const layer = document.createElement('div')
  let block: PMNode | null = null
  let blockPos = -1

  const hide = () => void Object.assign(element.style, HIDDEN)
  const show = () => void Object.assign(element.style, editor.isEditable ? SHOWN : HIDDEN)
  const tell = () => onNodeChange?.({ editor, node: block, pos: blockPos })
  const forget = () => {
    hide()
    block = null
    blockPos = -1
    tell()
  }
  const moveNextTo = (target: Element) => {
    const anchor = { getBoundingClientRect: () => target.getBoundingClientRect() }
    void computePosition(anchor, element, computePositionConfig).then(({ strategy, x, y }) => {
      Object.assign(element.style, { position: strategy, left: `${x}px`, top: `${y}px` })
    })
  }
  /** Follows the top-level block of `target`; false when it is the block already followed. */
  const follow = (view: EditorView, target: HTMLElement) => {
    const pos = topLevelPos(editor.state.doc, view.posAtDOM(target, 0))
    const node = topLevelNode(editor.state.doc, pos)
    if (node === block && pos === blockPos) return false
    block = node
    blockPos = pos
    return true
  }

  const insertAfterBlock = (event: MouseEvent) => {
    if (blockPos === -1) return
    const at = blockPos + block!.nodeSize
    const type = editor.schema.nodes[options.insertNodeType ?? 'paragraph']
    const tr = editor.state.tr.insert(at, type.create(options.insertNodeAttrs ?? {}))
    tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1)))
    editor.view.dispatch(tr)
    onElementClick?.(event)
  }

  element.addEventListener('click', insertAfterBlock)
  layer.appendChild(element)
  hide()

  /** After a change: hide, or move to where the followed block is now. */
  const afterUpdate = (view: EditorView, previousDoc: PMNode) => {
    if (!editor.isEditable) return hide()
    // nothing moved under the pointer
    if (view.state.doc.eq(previousDoc) && blockPos !== -1) return
    if (blockPos === -1) {
      hide()
      return onNodeChange?.({ editor, node: null, pos: -1 })
    }
    const shown = view.nodeDOM(blockPos) as HTMLElement | null
    if (!shown) return
    const top = topLevelElement(view, shown)
    if (top === view.dom) {
      hide()
      return onNodeChange?.({ editor, node: null, pos: -1 })
    }
    if (!follow(view, top)) return
    moveNextTo(top)
    show()
  }

  const pointerMoved = (view: EditorView, event: MouseEvent) => {
    if (!editor.isEditable) return false
    const found = blockRightOf(editor, event.clientX, event.clientY)
    if (!found?.node) {
      forget()
      return false
    }
    const top = topLevelElement(view, found.element)
    if (top === view.dom || top?.nodeType !== 1) {
      hide()
      return false
    }
    if (!follow(view, top)) return false
    tell()
    moveNextTo(top)
    show()
    return false
  }

  /** Typing or scrolling in the editor hides the handle. */
  const whileFocused = (view: EditorView) => {
    if (view.hasFocus()) forget()
    return false
  }

  const plugin = new Plugin({
    key: typeof key === 'string' ? new PluginKey(key) : key,
    view: (view) => {
      editor.view.dom.parentElement?.appendChild(layer)
      Object.assign(layer.style, { position: 'absolute', top: '0', left: '0', pointerEvents: 'none' })
      return { update: (_view, previous) => afterUpdate(view, previous.doc), destroy: () => layer.remove() }
    },
    props: {
      handleDOMEvents: {
        mousemove: pointerMoved,
        keydown: whileFocused,
        scroll: whileFocused,
        mouseleave(_view, event) {
          // the pointer went onto the handle itself
          if (!layer.contains(event.relatedTarget as HTMLElement)) forget()
          return false
        }
      }
    }
  })

  return { plugin, unbind: () => element.removeEventListener('click', insertAfterBlock) }
}
