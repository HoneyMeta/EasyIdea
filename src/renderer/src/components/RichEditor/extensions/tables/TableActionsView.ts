/**
 * How a table looks in the note editor: the table inside `div.tableWrapper > div.table-container`, a
 * button below it that adds a row and one beside it that adds a column, and two triggers that appear
 * on the edge of a cell selection and open the row or column menu.
 *
 * The add buttons are disabled and hidden while the editor is read-only (the wrapper then has the
 * `is-readonly` class). Adding keeps the caret in the cell, and at the offset, it was in.
 */
import { updateColumns } from '@tiptap/extension-table'
import type { Node as PMNode } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import { addColumnAfter, addRowAfter, CellSelection, TableMap } from '@tiptap/pm/tables'
import type { EditorView, NodeView, ViewMutationRecord } from '@tiptap/pm/view'

type Point = Record<'x' | 'y', number>
export type RowActionHandler = (args: { rowIndex: number; view: EditorView; position?: Point }) => void
export type ColumnActionHandler = (args: { colIndex: number; view: EditorView; position?: Point }) => void
export type TableActionHandlers = { onRowActionClick?: RowActionHandler; onColumnActionClick?: ColumnActionHandler }
type Line = 'row' | 'column'

/** Delay before adding the row or column, and again before the caret is put back. */
const STEP_DELAY_MS = 10

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag)
  if (className) made.className = className
  return made
}

/** A button of the view; triggers start hidden, absolutely placed and out of the tab order. */
function controlButton(className: string, trigger = false): HTMLButtonElement {
  const button = el('button', className)
  button.type = 'button'
  button.setAttribute('contenteditable', 'false')
  if (trigger) {
    Object.assign(button.style, { position: 'absolute', display: 'none' })
    button.tabIndex = -1
  }
  return button
}

const centreOf = (box: DOMRect): Point => ({ x: box.left + box.width / 2, y: box.top + box.height / 2 })

/** The last row and column a cell selection inside `table` covers, with the table's map and start. */
function selectionCorner(view: EditorView, table: PMNode) {
  const chosen = view.state.selection
  if (!(chosen instanceof CellSelection)) return null
  const $cell = chosen.$anchorCell || chosen.$anchor
  let start = -1
  for (let depth = $cell.depth; depth > 0; depth--) {
    const around = $cell.node(depth)
    if (around.type.name === 'table' || (around.type.spec as { tableRole?: string }).tableRole === 'table') {
      if (around === table) start = $cell.before(depth) + 1
      break
    }
  }
  if (start < 0) return null
  const map = TableMap.get(table)
  let lastRow = -Infinity
  let lastCol = -Infinity
  let cells = 0
  chosen.forEachCell((_node, at) => {
    const { bottom, right } = map.findCell(at - start)
    lastRow = Math.max(lastRow, bottom - 1)
    lastCol = Math.max(lastCol, right - 1)
    cells++
  })
  return cells > 0 ? { map, start, lastRow, lastCol } : null
}

const borderOf = (element: HTMLElement) => {
  const computed = getComputedStyle(element)
  return { top: parseFloat(computed.borderTopWidth), left: parseFloat(computed.borderLeftWidth) }
}

export class TableActionsView implements NodeView {
  node: PMNode
  readonly dom = el('div', 'tableWrapper')
  readonly table = el('table')
  readonly colgroup = el('colgroup')
  readonly contentDOM = el('tbody')
  private readonly addRow = controlButton('add-row-button')
  private readonly addColumn = controlButton('add-column-button')
  private readonly rowTrigger = controlButton('row-action-trigger', true)
  private readonly columnTrigger = controlButton('column-action-trigger', true)
  private frame: number | null = null
  private readonly stopWatching: () => void

  constructor(
    node: PMNode,
    readonly cellMinWidth: number,
    readonly view: EditorView,
    private readonly handlers: TableActionHandlers = {}
  ) {
    this.node = node
    const container = el('div', 'table-container')
    container.append(this.table)
    this.table.append(this.colgroup)
    this.refreshColumns()
    this.table.append(this.contentDOM)
    this.dom.append(container, this.addColumn, this.addRow, this.rowTrigger, this.columnTrigger)
    this.reflectEditable()

    this.onClick(this.addRow, () => this.appendAndReturn('row'))
    this.onClick(this.addColumn, () => this.appendAndReturn('column'))
    for (const trigger of [this.rowTrigger, this.columnTrigger]) {
      trigger.addEventListener('mousedown', (event) => event.preventDefault())
    }
    this.onClick(this.rowTrigger, () => this.openMenu('row'))
    this.onClick(this.columnTrigger, () => this.openMenu('column'))

    const doc = view.dom.ownerDocument || document
    const follow = () => this.placeTriggersSoon()
    doc.addEventListener('selectionchange', follow)
    this.stopWatching = () => doc.removeEventListener('selectionchange', follow)
    this.placeTriggersSoon()
  }

  update(next: PMNode) {
    if (next.type !== this.node.type) return false
    this.node = next
    this.refreshColumns()
    this.reflectEditable()
    this.placeTriggersSoon()
    return true
  }

  ignoreMutation(record: ViewMutationRecord) {
    const target = record.target as Element
    if (record.type === 'attributes' && (target === this.table || this.colgroup.contains(target))) return true
    const classes = target?.classList
    return Boolean(classes?.contains('row-action-trigger') || classes?.contains('column-action-trigger'))
  }

  destroy() {
    for (const control of [this.addRow, this.addColumn, this.rowTrigger, this.columnTrigger]) control.remove()
    this.stopWatching()
    if (this.frame !== null) cancelAnimationFrame(this.frame)
  }

  /** Column widths from the cells' `colwidth`, columns without one at the minimum width. */
  private refreshColumns() {
    updateColumns(this.node, this.colgroup, this.table, this.cellMinWidth)
  }

  private onClick(button: HTMLButtonElement, action: () => void) {
    button.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      action()
    })
  }

  /** Read-only is read from the DOM, which the editor keeps in step with its state. */
  private isEditable() {
    return this.view.dom.getAttribute('contenteditable') !== 'false'
  }

  private reflectEditable() {
    const readOnly = !this.isEditable()
    for (const button of [this.addRow, this.addColumn]) {
      button.toggleAttribute('disabled', readOnly)
      button.style.display = readOnly ? 'none' : ''
    }
    this.dom.classList.toggle('is-readonly', readOnly)
  }

  /** Position of this table in the current document, or -1. */
  private tablePos(): number {
    let found = -1
    this.view.state.doc.descendants((candidate, at) => {
      if (found !== -1) return false
      if (candidate.type.name === 'table' && candidate === this.node) found = at
      return found === -1
    })
    return found
  }

  /** The cell (row, column) the caret is in and the caret's offset from the cell's start. */
  private caretCell(tablePos: number) {
    const { doc, selection } = this.view.state
    const { map, width } = TableMap.get(this.node)
    for (let index = 0; index < map.length; index++) {
      const start = tablePos + 1 + map[index]
      const cell = doc.nodeAt(start)
      if (cell && selection.from >= start && selection.from < start + cell.nodeSize) {
        return { row: Math.floor(index / width), col: index % width, offset: selection.from - start }
      }
    }
    return null
  }

  private putCaret(at: number) {
    const current = this.view.state
    this.view.dispatch(current.tr.setSelection(TextSelection.create(current.doc, at)))
  }

  /** Adds a row at the bottom or a column at the right, then puts the caret back where it was. */
  private appendAndReturn(kind: Line) {
    if (!this.isEditable()) return
    this.view.focus()
    const tablePos = this.tablePos()
    const caret = tablePos >= 0 ? this.caretCell(tablePos) : null
    if (tablePos !== -1) {
      const { map, width, height } = TableMap.get(this.node)
      this.putCaret(tablePos + 1 + map[kind === 'row' ? (height - 1) * width : width - 1])
    }

    setTimeout(() => {
      const add = kind === 'row' ? addRowAfter : addColumnAfter
      if (!add(this.view.state, this.view.dispatch)) return
      setTimeout(() => {
        const table = caret ? this.view.state.doc.nodeAt(tablePos) : null
        if (!caret || table?.type.name !== 'table') return
        const layout = TableMap.get(table)
        const start = tablePos + 1 + layout.map[caret.row * layout.width + caret.col]
        const cell = this.view.state.doc.nodeAt(start)
        if (cell) this.putCaret(Math.min(start + caret.offset, start + cell.nodeSize - 1))
      }, STEP_DELAY_MS)
    }, STEP_DELAY_MS)
  }

  /** Selects the whole last row (or column) of the cell selection and reports where the trigger is. */
  private openMenu(kind: Line) {
    const corner = selectionCorner(this.view, this.node)
    if (!corner) return
    const index = kind === 'row' ? corner.lastRow : corner.lastCol
    this.selectLine(kind, index)
    const at = centreOf((kind === 'row' ? this.rowTrigger : this.columnTrigger).getBoundingClientRect())
    if (kind === 'row') this.handlers.onRowActionClick?.({ rowIndex: index, view: this.view, position: at })
    else this.handlers.onColumnActionClick?.({ colIndex: index, view: this.view, position: at })
    this.placeTriggersSoon()
  }

  private selectLine(kind: Line, index: number) {
    const tablePos = this.tablePos()
    if (tablePos < 0) return
    const { map, width, height } = TableMap.get(this.node)
    const first = kind === 'row' ? map[index * width] : map[index]
    const last = kind === 'row' ? map[index * width + width - 1] : map[(height - 1) * width + index]
    const current = this.view.state
    this.view.dispatch(
      current.tr.setSelection(CellSelection.create(current.doc, tablePos + 1 + first, tablePos + 1 + last))
    )
  }

  private placeTriggersSoon() {
    if (this.frame !== null) cancelAnimationFrame(this.frame)
    this.frame = requestAnimationFrame(() => {
      this.frame = null
      this.placeTriggers()
    })
  }

  /** The row trigger sits on the left edge of the selection's last row, the column trigger on top of its last column. */
  private placeTriggers() {
    const corner = selectionCorner(this.view, this.node)
    const cellBox = (row: number, col: number) => {
      if (!corner) return undefined
      const cell = this.view.nodeDOM(corner.start + corner.map.map[row * corner.map.width + col]) as HTMLElement | null
      return cell?.getBoundingClientRect()
    }
    const origin = cellBox(0, 0)
    const rowCell = corner ? cellBox(corner.lastRow, 0) : undefined
    const columnCell = corner ? cellBox(0, corner.lastCol) : undefined

    const { rowTrigger, columnTrigger } = this
    if (origin && rowCell) {
      rowTrigger.style.display = 'flex'
      const size = rowTrigger.getBoundingClientRect()
      const middle = (rowCell.top + rowCell.bottom) / 2
      rowTrigger.style.left = `${rowCell.left - origin.left - size.width / 2 + borderOf(rowTrigger).left / 2}px`
      rowTrigger.style.top = `${middle - origin.top - size.height / 2}px`
    } else {
      rowTrigger.style.display = 'none'
    }

    if (origin && columnCell) {
      columnTrigger.style.display = 'flex'
      const size = columnTrigger.getBoundingClientRect()
      const middle = columnCell.left + columnCell.width / 2
      columnTrigger.style.left = `${middle - origin.left - size.width / 2}px`
      columnTrigger.style.top = `${columnCell.top - origin.top - size.height / 2 + borderOf(columnTrigger).top / 2}px`
    } else {
      columnTrigger.style.display = 'none'
    }
  }
}
