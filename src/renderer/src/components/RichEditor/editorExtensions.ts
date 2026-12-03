/**
 * The TipTap extensions of the note editor, in the order they are registered (the order decides which
 * keyboard handler and which parse rule comes first, so it is kept stable).
 */
import { MARKDOWN_SOURCE_LINE_ATTR } from '@renderer/components/RichEditor/constants'
import { type AnyExtension, type Editor, Extension, findParentNodeClosestToPos } from '@tiptap/core'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import Mention from '@tiptap/extension-mention'
import Typography from '@tiptap/extension-typography'
import type { Node as PMNode } from '@tiptap/pm/model'
import { NodeSelection } from '@tiptap/pm/state'
import { StarterKit } from '@tiptap/starter-kit'

import { NoteCodeBlock } from './extensions/code-block-shiki/code-block-shiki'
import { NoteImage } from './extensions/enhanced-image'
import { type EnhancedLinkOptions, NoteLink } from './extensions/enhanced-link'
import { NoteMath } from './extensions/enhanced-math'
import { BlockHint } from './extensions/placeholder'
import { NoteTables } from './extensions/tables/noteTables'
import { FrontMatter } from './extensions/yaml-front-matter'
import { commandSuggestion } from './slashCommands'

/** Blocks that keep the markdown source line they were rendered from (`data-source-line`). */
const LINE_TAGGED_BLOCKS = [
  'paragraph',
  'heading',
  'blockquote',
  'bulletList',
  'orderedList',
  'listItem',
  'horizontalRule'
]

const SourceLines = Extension.create({
  name: 'sourceLineAttribute',
  addGlobalAttributes: () => [
    {
      types: LINE_TAGGED_BLOCKS,
      attributes: {
        dataSourceLine: {
          default: null,
          parseHTML: (block) => block.getAttribute(MARKDOWN_SOURCE_LINE_ATTR),
          renderHTML: ({ dataSourceLine }) => (dataSourceLine ? { [MARKDOWN_SOURCE_LINE_ATTR]: dataSourceLine } : {})
        }
      }
    }
  ]
})

const CELL_STRUCTURE = new Set(['tableRow', 'tableCell', 'tableHeader', 'paragraph'])

/** A table whose cells hold nothing but empty paragraphs or whitespace. */
function isBlankTable(table: PMNode): boolean {
  let content = false
  table.descendants((inner) => {
    if (content) return false
    if (inner.isText) content = Boolean(inner.text?.trim())
    else if (!CELL_STRUCTURE.has(inner.type.name)) content = true
    return !content
  })
  return !content
}

/** Removes the selected table, or the one around the caret (with `onlyBlank`, only when it is blank). */
function removeTable(editor: Editor, onlyBlank: boolean): boolean {
  const chosen = editor.state.selection
  if (chosen instanceof NodeSelection && chosen.node.type.name === 'table') {
    return editor.chain().focus().deleteSelection().run()
  }
  const around = findParentNodeClosestToPos(chosen.$from, (node) => node.type.name === 'table')
  if (!around || (onlyBlank && !isBlankTable(around.node))) return false
  return editor.chain().focus().deleteTable().run()
}

/** Backspace/Delete remove a selected or blank table; with Mod or Shift they remove any table. */
const TableRemovalKeys = Extension.create({
  name: 'tableDeletionKeyboardShortcuts',
  priority: 1000,
  addKeyboardShortcuts() {
    const blank = () => removeTable(this.editor, true)
    const any = () => removeTable(this.editor, false)
    const keys = ['Backspace', 'Delete']
    return Object.fromEntries([
      ...keys.map((key) => [key, blank]),
      ...keys.flatMap((key) => [`Mod-${key}`, `Shift-${key}`].map((combo) => [combo, any]))
    ])
  }
})

type MathKind = 'block' | 'inline'
type MathClick = (kind: MathKind) => (node: PMNode, pos: number) => boolean
type TableAction = (type: 'row' | 'column', index: number, position?: { x: number; y: number }) => void

export type NoteEditorExtensionOptions = { placeholder: string; codeTheme: string; editable: boolean } & {
  onLinkHover: NonNullable<EnhancedLinkOptions['onLinkHover']>
  onLinkHoverEnd(): void
  onMathClick: MathClick
  onTableAction: TableAction
}

export function createNoteEditorExtensions(options: NoteEditorExtensionOptions): AnyExtension[] {
  const { onTableAction, onMathClick } = options
  const tables = {
    table: {
      resizable: true,
      allowTableNodeSelection: true,
      onRowActionClick: ({ rowIndex, position }) => onTableAction('row', rowIndex, position),
      onColumnActionClick: ({ colIndex, position }) => onTableAction('column', colIndex, position)
    },
    tableRow: {},
    tableHeader: {},
    tableCell: { allowNestedNodes: false }
  } satisfies Parameters<typeof NoteTables.configure>[0]

  return [
    SourceLines,
    StarterKit.configure({ heading: { levels: [1, 2, 3, 4, 5, 6] }, codeBlock: false, link: false }),
    NoteLink.configure({
      onLinkHover: options.onLinkHover,
      onLinkHoverEnd: options.onLinkHoverEnd,
      editable: options.editable
    }),
    NoteCodeBlock.configure({ theme: options.codeTheme, defaultLanguage: 'text' }),
    NoteMath.configure({
      blockOptions: { onClick: onMathClick('block') },
      inlineOptions: { onClick: onMathClick('inline') }
    }),
    NoteImage,
    // only in editable editors, only in the caret's block, not in nested blocks (the defaults)
    BlockHint.configure({ placeholder: options.placeholder }),
    FrontMatter,
    Mention.configure({ HTMLAttributes: { class: 'mention' }, suggestion: commandSuggestion }),
    Typography,
    NoteTables.configure(tables),
    TableRemovalKeys,
    TaskList,
    TaskItem.configure({ nested: true })
  ]
}
