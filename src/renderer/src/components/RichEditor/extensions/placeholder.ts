/**
 * Hint text in empty blocks: an empty block gets the `placeholder` class (plus `has-focus` where the
 * caret is) and the hint in `data-placeholder`, which the stylesheet shows. By default only the block
 * with the caret, only in an editable editor, never in code blocks and not while dragging.
 */
import { type Editor, Extension } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { type EditorState, Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

type HintFor = (props: { editor: Editor; node: PMNode; pos: number; hasAnchor: boolean }) => string

/** The hint, and where it shows: only in editable editors, only in the caret's block, in nested blocks too. */
export type PlaceholderOptions = { placeholder: HintFor | string | undefined } & Record<
  'showOnlyWhenEditable' | 'showOnlyCurrent' | 'includeChildren',
  boolean
>

/** Editable editors only, the caret's block only, not inside nested blocks. */
const WHERE_BY_DEFAULT = { showOnlyWhenEditable: true, showOnlyCurrent: true, includeChildren: false }

export const BlockHint = Extension.create<PlaceholderOptions>({
  name: 'placeholder',

  addOptions: () => ({ placeholder: 'Write something...', ...WHERE_BY_DEFAULT }),

  addProseMirrorPlugins() {
    const { editor, options } = this
    const hint = (node: PMNode, pos: number, hasAnchor: boolean) =>
      typeof options.placeholder === 'function'
        ? options.placeholder({ editor, node, pos, hasAnchor })
        : options.placeholder

    const hints = ({ doc, selection }: EditorState) => {
      if (options.showOnlyWhenEditable && !editor.isEditable) return DecorationSet.empty
      const dragging = editor.view.dragging
      const found: Decoration[] = []
      doc.descendants((block, at) => {
        if (dragging || block.type.name === 'codeBlock') return false
        const hasAnchor = selection.anchor >= at && selection.anchor <= at + block.nodeSize
        if (!block.isLeaf && block.childCount === 0 && (hasAnchor || !options.showOnlyCurrent)) {
          const attrs = {
            class: hasAnchor ? 'placeholder has-focus' : 'placeholder',
            'data-placeholder': hint(block, at, hasAnchor)
          }
          found.push(Decoration.node(at, at + block.nodeSize, attrs))
        }
        return options.includeChildren
      })
      return DecorationSet.create(doc, found)
    }

    return [new Plugin({ key: new PluginKey('placeholder'), props: { decorations: hints } })]
  }
})
