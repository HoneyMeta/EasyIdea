/**
 * Word's autofit for tables rendered with the browser's automatic layout (placeholder grids, see
 * isPlaceholderGrid): when the columns' minimum widths (whole words, pictures) add up to more than
 * the table may take, Word shrinks every column in proportion, drops the cell side margins and lets
 * the content overflow (a wide picture spills into the next cells, long numbers wrap). The browser
 * keeps the minimums instead and runs the table past the margin.
 *
 * Measured once per layout pass, before pagination: the table is laid out unsqueezed, the widths of
 * a row without merged cells are read, and decorations make it a fixed-layout table with the shrunk
 * widths. Display only: nothing is written to the document.
 */
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'

export const autofitKey = new PluginKey<DecorationSet>('docx-autofit')

export function autofitPlugin(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: autofitKey,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, value) {
        const meta = tr.getMeta(autofitKey) as DecorationSet | undefined
        if (meta) return meta
        return tr.docChanged ? value.map(tr.mapping, tr.doc) : value
      }
    },
    props: { decorations: (state) => autofitKey.getState(state) }
  })
}

interface Squeeze {
  pos: number
  node: PMNode
  width: number
  rowPos: number
  row: PMNode
  columns: number[]
}

function px(value: string): number {
  return Number.parseFloat(value) || 0
}

/** Width a table may take: its container's content box, times its pct width. */
function roomFor(el: HTMLElement, node: PMNode): number {
  const parent = el.parentElement
  if (!parent) return 0
  const style = getComputedStyle(parent)
  let room = parent.clientWidth - px(style.paddingLeft) - px(style.paddingRight)
  const pct = node.attrs.props?.widthPct
  if (typeof pct === 'number' && pct > 0) room = (room * pct) / 100
  return room
}

/** A row whose cells each take one grid column, to read and set column widths on. */
function plainRow(table: PMNode, columns: number): { row: PMNode; offset: number } | null {
  let found: { row: PMNode; offset: number } | null = null
  table.forEach((row, offset) => {
    if (found || row.childCount !== columns) return
    let plain = true
    row.forEach((cell) => {
      if ((cell.attrs.colspan ?? 1) !== 1) plain = false
    })
    if (plain) found = { row, offset }
  })
  return found
}

function measure(view: EditorView, node: PMNode, pos: number): Squeeze | null {
  const el = view.nodeDOM(pos)
  if (!(el instanceof HTMLTableElement) || !el.dataset.autofit) return null
  const room = roomFor(el, node)
  if (room <= 0 || el.offsetWidth <= room + 0.5) return null
  const columns = (node.attrs.gridCols as number[] | undefined)?.length ?? 0
  const plain = columns ? plainRow(node, columns) : null
  if (!plain) return null
  const rowPos = pos + 1 + plain.offset
  const content: number[] = []
  plain.row.forEach((_cell, cellOffset) => {
    const td = view.nodeDOM(rowPos + 1 + cellOffset)
    if (!(td instanceof HTMLElement)) return
    const style = getComputedStyle(td)
    content.push(Math.max(0, td.clientWidth - px(style.paddingLeft) - px(style.paddingRight)))
  })
  const total = content.reduce((sum, width) => sum + width, 0)
  if (content.length !== columns || total <= 0) return null
  const factor = room / total
  return { pos, node, width: room, rowPos, row: plain.row, columns: content.map((width) => width * factor) }
}

function decorations(view: EditorView, squeezes: Squeeze[]): DecorationSet {
  const out: Decoration[] = []
  for (const item of squeezes) {
    out.push(
      Decoration.node(item.pos, item.pos + item.node.nodeSize, {
        'data-squeezed': '1',
        style: `table-layout:fixed;width:${item.width.toFixed(2)}px`
      })
    )
    let index = 0
    item.row.forEach((cell, cellOffset) => {
      const from = item.rowPos + 1 + cellOffset
      out.push(Decoration.node(from, from + cell.nodeSize, { style: `width:${item.columns[index++].toFixed(2)}px` }))
    })
  }
  return DecorationSet.create(view.state.doc, out)
}

/** Lay autofit tables out unsqueezed, then squeeze those wider than their room. */
export function fitAutofitTables(view: EditorView): void {
  const current = autofitKey.getState(view.state)
  if (current && current.find().length) {
    view.dispatch(view.state.tr.setMeta(autofitKey, DecorationSet.empty).setMeta('addToHistory', false))
  }
  const squeezes: Squeeze[] = []
  view.state.doc.descendants((node, pos) => {
    if (node.type.name !== 'table') return node.isBlock && !node.isTextblock
    const squeeze = measure(view, node, pos)
    if (squeeze) squeezes.push(squeeze)
    return true
  })
  if (!squeezes.length) return
  view.dispatch(view.state.tr.setMeta(autofitKey, decorations(view, squeezes)).setMeta('addToHistory', false))
}
