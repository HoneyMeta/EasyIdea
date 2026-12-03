/**
 * Tables for the note editor, built on the official @tiptap/extension-table. What the notes add:
 *
 * - every table is drawn by TableActionsView (add-row / add-column buttons, row and column menu
 *   triggers), read-only editors included;
 * - cells hold paragraphs and images only, header cells paragraphs only, so a list, quote or code block
 *   in a saved cell is moved out of the table when the note loads (as before);
 * - tables are inserted at the top level only, unless the cell option `allowNestedNodes` is on;
 * - the cells of a cell selection get `selectedCell` and `selection-top|bottom|left|right` classes on
 *   the outer edges, for the selection outline in richtext.css.
 */
import { type AnyExtension, Extension } from '@tiptap/core'
import {
  Table,
  TableCell,
  type TableCellOptions,
  TableHeader,
  type TableHeaderOptions,
  type TableOptions,
  TableRow,
  type TableRowOptions
} from '@tiptap/extension-table'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { type EditorState, Plugin, PluginKey } from '@tiptap/pm/state'
import { CellSelection, TableMap } from '@tiptap/pm/tables'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

import { type TableActionHandlers, TableActionsView } from './TableActionsView'

export type NoteTableOptions = TableOptions & TableActionHandlers
export type NoteTableCellOptions = TableCellOptions & { allowNestedNodes: boolean }

const isTableNode = (node: ProseMirrorNode) =>
  node.type.name === 'table' || (node.type.spec as { tableRole?: string }).tableRole === 'table'

const NoteTable = Table.extend<NoteTableOptions>({
  addOptions() {
    return { ...this.parent!(), View: TableActionsView, onRowActionClick: undefined, onColumnActionClick: undefined }
  },

  addCommands() {
    const inherited = this.parent!()
    return {
      ...inherited,
      insertTable: (options) => (props) => {
        const cells = this.editor.extensionManager.extensions.find((extension) => extension.name === 'tableCell')
        const nestingAllowed = Boolean((cells?.options as Partial<NoteTableCellOptions> | undefined)?.allowNestedNodes)
        if (!nestingAllowed && props.tr.selection.$from.depth > 1) return false
        return inherited.insertTable!(options)(props)
      }
    }
  },

  addNodeView() {
    const { cellMinWidth, onRowActionClick, onColumnActionClick } = this.options
    return ({ node, view }) => new TableActionsView(node, cellMinWidth, view, { onRowActionClick, onColumnActionClick })
  }
})

type CellBox = { pos: number; size: number; rect: { top: number; bottom: number; left: number; right: number } }

/** Classes for the cells of a cell selection: all selected, and which outer edges they lie on. */
function selectionOutline(state: EditorState): DecorationSet {
  const { doc, selection } = state
  if (!(selection instanceof CellSelection)) return DecorationSet.empty
  const $cell = selection.$anchorCell || selection.$anchor
  let table: ProseMirrorNode | undefined
  let start = 0
  for (let depth = $cell.depth; depth > 0 && !table; depth--) {
    if (!isTableNode($cell.node(depth))) continue
    table = $cell.node(depth)
    start = $cell.before(depth) + 1
  }
  if (!table) return DecorationSet.empty

  const map = TableMap.get(table)
  const cells: CellBox[] = []
  selection.forEachCell((cell, pos) => cells.push({ pos, size: cell.nodeSize, rect: map.findCell(pos - start) }))
  const top = Math.min(...cells.map((cell) => cell.rect.top))
  const bottom = Math.max(...cells.map((cell) => cell.rect.bottom))
  const left = Math.min(...cells.map((cell) => cell.rect.left))
  const right = Math.max(...cells.map((cell) => cell.rect.right))

  const outlined = cells.map(({ pos, size, rect }) => {
    const edges = [
      rect.top === top && 'selection-top',
      rect.bottom === bottom && 'selection-bottom',
      rect.left === left && 'selection-left',
      rect.right === right && 'selection-right'
    ].filter(Boolean)
    return Decoration.node(pos, pos + size, { class: ['selectedCell', ...edges].join(' ') })
  })
  return DecorationSet.create(doc, outlined)
}

const NoteTableCell = TableCell.extend<NoteTableCellOptions>({
  content: '(paragraph | image)+',

  addOptions() {
    return { ...this.parent!(), allowNestedNodes: false }
  },

  addProseMirrorPlugins() {
    const outline = new Plugin({ key: new PluginKey('cellSelectionStyling'), props: { decorations: selectionOutline } })
    return [...(this.parent?.() ?? []), outline]
  }
})

const NoteTableHeader = TableHeader.extend({ content: 'paragraph+' })

/** Options of a part, or false to leave the part out. */
type Part<T> = Partial<T> | false

export type NoteTablesOptions = { table: Part<NoteTableOptions>; tableCell: Part<NoteTableCellOptions> } & {
  tableHeader: Part<TableHeaderOptions>
  tableRow: Part<TableRowOptions>
}

/** The four table nodes, in this order, each configurable or switched off with `false`. */
export const NoteTables = Extension.create<NoteTablesOptions>({
  name: 'tableKit',

  addOptions() {
    return { table: {}, tableCell: {}, tableHeader: {}, tableRow: {} }
  },

  addExtensions() {
    const { table, tableCell, tableHeader, tableRow } = this.options
    const parts: AnyExtension[] = []
    if (table !== false) parts.push(NoteTable.configure(table))
    if (tableCell !== false) parts.push(NoteTableCell.configure(tableCell))
    if (tableHeader !== false) parts.push(NoteTableHeader.configure(tableHeader))
    if (tableRow !== false) parts.push(TableRow.configure(tableRow))
    return parts
  }
})
