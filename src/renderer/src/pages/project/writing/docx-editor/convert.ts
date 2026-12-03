/**
 * Engine editor model ⇄ ProseMirror.
 *
 * modelToDoc / blockToPm build PM nodes from engine blocks. pmParagraphToModel / pmTableToModel
 * turn PM nodes back into the engine's write-back shapes. Conversions are designed so that
 * model → PM → model is the identity for everything the editor understands; anything else stays
 * inside the engine behind a handle.
 */
import { Mark, type Node as PMNode, type Schema } from '@tiptap/pm/model'

import type {
  AtomItem,
  EditorBlock,
  EditorOpaqueBlock,
  EditorParagraph,
  EditorTable,
  EditorTableCell,
  EditorTableRow,
  InlineItem,
  LinkInfo,
  ParagraphProps,
  RevisionInfo,
  RunMarks,
  TextItem
} from './engine/types'
import { atomNodeTypeName } from './schema'

// ---------------------------------------------------------------------------- marks

type MarkMapping = {
  name: string
  read: (marks: RunMarks) => Record<string, unknown> | null
  write: (attrs: Record<string, any>, out: RunMarks) => void
}

const boolMark = (name: string, prop: keyof RunMarks): MarkMapping => ({
  name,
  read: (marks) => (marks[prop] === undefined ? null : { value: marks[prop] }),
  write: (attrs, out) => {
    ;(out as Record<string, unknown>)[prop] = attrs.value
  }
})

const valueMark = (name: string, prop: keyof RunMarks): MarkMapping => ({
  name,
  read: (marks) => (marks[prop] === undefined || marks[prop] === null ? null : { value: marks[prop] }),
  write: (attrs, out) => {
    ;(out as Record<string, unknown>)[prop] = attrs.value
  }
})

export const MARK_MAPPINGS: readonly MarkMapping[] = [
  valueMark('charStyle', 'styleId'),
  {
    name: 'font',
    read: (marks) =>
      marks.fontAscii === undefined &&
      marks.fontHAnsi === undefined &&
      marks.fontEastAsia === undefined &&
      marks.fontCs === undefined
        ? null
        : {
            ascii: marks.fontAscii ?? null,
            hAnsi: marks.fontHAnsi ?? null,
            eastAsia: marks.fontEastAsia ?? null,
            cs: marks.fontCs ?? null
          },
    write: (attrs, out) => {
      if (attrs.ascii) out.fontAscii = attrs.ascii
      if (attrs.hAnsi) out.fontHAnsi = attrs.hAnsi
      if (attrs.eastAsia) out.fontEastAsia = attrs.eastAsia
      if (attrs.cs) out.fontCs = attrs.cs
    }
  },
  valueMark('size', 'size'),
  boolMark('bold', 'bold'),
  boolMark('italic', 'italic'),
  valueMark('underline', 'underline'),
  boolMark('strike', 'strike'),
  boolMark('dstrike', 'doubleStrike'),
  valueMark('vertAlign', 'vertAlign'),
  valueMark('color', 'color'),
  valueMark('highlight', 'highlight'),
  valueMark('shading', 'shading'),
  boolMark('caps', 'caps'),
  boolMark('smallCaps', 'smallCaps'),
  valueMark('spacing', 'characterSpacing'),
  boolMark('hidden', 'hidden')
]

const MARK_BY_NAME = new Map(MARK_MAPPINGS.map((mapping) => [mapping.name, mapping]))

/** Extra RunMarks keys the editor does not model as marks are dropped deliberately (none today). */
export function runMarksToPm(schema: Schema, marks: RunMarks | undefined): Mark[] {
  if (!marks) return []
  const out: Mark[] = []
  for (const mapping of MARK_MAPPINGS) {
    const attrs = mapping.read(marks)
    if (attrs) out.push(schema.marks[mapping.name].create(attrs))
  }
  return out
}

export function pmMarksToRun(marks: readonly Mark[]): RunMarks | undefined {
  let out: RunMarks | undefined
  for (const mark of marks) {
    const mapping = MARK_BY_NAME.get(mark.type.name)
    if (!mapping) continue
    out ??= {}
    mapping.write(mark.attrs, out)
  }
  return out
}

function revisionAttrs(info: RevisionInfo | undefined): Record<string, unknown> | null {
  if (!info) return null
  return { id: info.id ?? null, author: info.author ?? null, date: info.date ?? null }
}

function revisionFromAttrs(attrs: Record<string, any>): RevisionInfo {
  const out: RevisionInfo = {}
  if (attrs.id) out.id = attrs.id
  if (attrs.author) out.author = attrs.author
  if (attrs.date) out.date = attrs.date
  return out
}

function itemMarks(schema: Schema, item: TextItem | AtomItem): Mark[] {
  const marks: Mark[] = []
  if (item.link) {
    marks.push(
      schema.marks.link.create({
        href: item.link.href ?? null,
        anchor: item.link.anchor ?? null,
        tooltip: item.link.tooltip ?? null,
        handle: item.link.handle ?? null
      })
    )
  }
  if (item.insertion) marks.push(schema.marks.insertion.create(revisionAttrs(item.insertion)))
  if (item.deletion) marks.push(schema.marks.deletion.create(revisionAttrs(item.deletion)))
  if (item.type === 'text' && item.formatChange) {
    marks.push(
      schema.marks.formatChange.create({
        ...revisionAttrs(item.formatChange),
        previous: item.formatChange.previous ?? null
      })
    )
  }
  marks.push(...runMarksToPm(schema, item.marks))
  return sortMarks(marks)
}

function sortMarks(marks: Mark[]): Mark[] {
  return Mark.setFrom(marks).slice()
}

function applySpanMarks(item: TextItem | AtomItem, marks: readonly Mark[]): void {
  for (const mark of marks) {
    switch (mark.type.name) {
      case 'link': {
        const link: LinkInfo = {}
        if (mark.attrs.href) link.href = mark.attrs.href
        if (mark.attrs.anchor) link.anchor = mark.attrs.anchor
        if (mark.attrs.tooltip) link.tooltip = mark.attrs.tooltip
        if (mark.attrs.handle) link.handle = mark.attrs.handle
        item.link = link
        break
      }
      case 'insertion':
        item.insertion = revisionFromAttrs(mark.attrs)
        break
      case 'deletion':
        item.deletion = revisionFromAttrs(mark.attrs)
        break
      case 'formatChange':
        if (item.type === 'text') {
          item.formatChange = revisionFromAttrs(mark.attrs)
          if (mark.attrs.previous) item.formatChange.previous = mark.attrs.previous
        }
        break
      default:
        break
    }
  }
  const run = pmMarksToRun(marks)
  if (run) item.marks = run
}

// ---------------------------------------------------------------------------- model → PM

export function inlineItemsToPm(schema: Schema, items: readonly InlineItem[]): PMNode[] {
  const out: PMNode[] = []
  for (const item of items) {
    if (item.type === 'text') {
      if (!item.text) continue
      out.push(schema.text(item.text, itemMarks(schema, item)))
      continue
    }
    const typeName = atomNodeTypeName(item.kind, item.data)
    out.push(
      schema.nodes[typeName].create(
        { kind: item.kind, handle: item.handle, data: item.data ?? {} },
        null,
        itemMarks(schema, item)
      )
    )
  }
  return out
}

export function paragraphToPm(schema: Schema, paragraph: EditorParagraph): PMNode {
  return schema.nodes.paragraph.create(
    {
      paraId: paragraph.paraId || null,
      props: paragraph.props ?? {},
      sectionIndex: paragraph.sectionIndex ?? null,
      markInsertion: paragraph.markInsertion ?? null,
      markDeletion: paragraph.markDeletion ?? null,
      propsChange: paragraph.propsChange ?? null
    },
    inlineItemsToPm(schema, paragraph.items)
  )
}

interface MergedCell {
  rowOffset: number
  cell: EditorTableCell
}

/** Grid columns occupied by each cell of each row. */
function cellGridColumns(table: EditorTable): number[][] {
  return table.rows.map((row) => {
    let column = row.props.gridBefore ?? 0
    return row.cells.map((cell) => {
      const start = column
      column += Math.max(1, cell.props.gridSpan ?? 1)
      return start
    })
  })
}

export function tableToPm(schema: Schema, table: EditorTable): PMNode {
  const columns = cellGridColumns(table)
  // vMerge continuation cells are folded into the rowspan of their restart cell
  const consumed = new Set<string>()
  const key = (row: number, cell: number): string => `${row}:${cell}`
  const rows: PMNode[] = []
  table.rows.forEach((row, rowIndex) => {
    const cells: PMNode[] = []
    row.cells.forEach((cell, cellIndex) => {
      if (consumed.has(key(rowIndex, cellIndex))) return
      let rowspan = 1
      const merged: MergedCell[] = []
      if (cell.props.vMerge === 'restart') {
        const gridColumn = columns[rowIndex][cellIndex]
        for (let next = rowIndex + 1; next < table.rows.length; next++) {
          const nextIndex = columns[next].indexOf(gridColumn)
          const nextCell = nextIndex >= 0 ? table.rows[next].cells[nextIndex] : undefined
          if (!nextCell || nextCell.props.vMerge !== 'continue') break
          if ((nextCell.props.gridSpan ?? 1) !== (cell.props.gridSpan ?? 1)) break
          consumed.add(key(next, nextIndex))
          merged.push({ rowOffset: next - rowIndex, cell: nextCell })
          rowspan++
        }
      }
      const colwidth = gridWidths(table, columns[rowIndex][cellIndex], cell.props.gridSpan ?? 1)
      cells.push(
        schema.nodes.table_cell.create(
          {
            colspan: Math.max(1, cell.props.gridSpan ?? 1),
            rowspan,
            colwidth,
            cellHandle: cell.cellHandle ?? null,
            props: cell.props,
            merged: merged.length ? merged : null,
            tableBorders: table.props.borders ?? null
          },
          blocksToPm(schema, cell.blocks.length ? cell.blocks : [emptyParagraphModel()])
        )
      )
    })
    rows.push(
      schema.nodes.table_row.create(
        {
          rowHandle: row.rowHandle ?? null,
          props: row.props ?? {},
          insertion: row.insertion ?? null,
          deletion: row.deletion ?? null
        },
        cells
      )
    )
  })
  return schema.nodes.table.create(
    { tableId: table.tableId || null, props: table.props ?? {}, gridCols: table.gridCols },
    rows
  )
}

function gridWidths(table: EditorTable, start: number, span: number): number[] | null {
  const widths = table.gridCols.slice(start, start + Math.max(1, span))
  if (widths.length !== Math.max(1, span)) return null
  return widths.map((twips) => Math.round(twips / 15))
}

export function emptyParagraphModel(paraId = ''): EditorParagraph {
  return { type: 'paragraph', paraId, props: {}, items: [] }
}

export function opaqueToPm(schema: Schema, block: EditorOpaqueBlock): PMNode {
  return schema.nodes.opaque_block.create({ handle: block.handle, label: block.label, text: block.text ?? '' })
}

export function blockToPm(schema: Schema, block: EditorBlock): PMNode {
  switch (block.type) {
    case 'paragraph':
      return paragraphToPm(schema, block)
    case 'table':
      return tableToPm(schema, block)
    default:
      return opaqueToPm(schema, block)
  }
}

export function blocksToPm(schema: Schema, blocks: readonly EditorBlock[]): PMNode[] {
  return blocks.map((block) => blockToPm(schema, block))
}

export function modelToDoc(schema: Schema, blocks: readonly EditorBlock[]): PMNode {
  const content = blocksToPm(schema, blocks.length ? blocks : [emptyParagraphModel()])
  return schema.nodes.doc.create(null, content)
}

// ---------------------------------------------------------------------------- PM → model

export function pmInlineToItems(paragraph: PMNode): InlineItem[] {
  const items: InlineItem[] = []
  paragraph.forEach((child) => {
    if (child.isText) {
      const item: TextItem = { type: 'text', text: child.text ?? '' }
      applySpanMarks(item, child.marks)
      const prev = items[items.length - 1]
      // PM merges equal-mark text nodes already; this guards against split nodes created by plugins
      if (prev && prev.type === 'text' && sameSpan(prev, item)) prev.text += item.text
      else items.push(item)
      return
    }
    const atom: AtomItem = {
      type: 'atom',
      kind: child.attrs.kind,
      handle: child.attrs.handle ?? null,
      data: child.attrs.data ?? {}
    }
    applySpanMarks(atom, child.marks)
    items.push(atom)
  })
  return items
}

function sameSpan(a: TextItem, b: TextItem): boolean {
  return (
    JSON.stringify([a.marks, a.link, a.insertion, a.deletion, a.formatChange]) ===
    JSON.stringify([b.marks, b.link, b.insertion, b.deletion, b.formatChange])
  )
}

export function pmParagraphToModel(node: PMNode): EditorParagraph {
  const out: EditorParagraph = {
    type: 'paragraph',
    paraId: node.attrs.paraId ?? '',
    props: (node.attrs.props as ParagraphProps) ?? {},
    items: pmInlineToItems(node)
  }
  if (node.attrs.sectionIndex !== null && node.attrs.sectionIndex !== undefined)
    out.sectionIndex = node.attrs.sectionIndex
  if (node.attrs.markInsertion) out.markInsertion = node.attrs.markInsertion
  if (node.attrs.markDeletion) out.markDeletion = node.attrs.markDeletion
  if (node.attrs.propsChange) out.propsChange = node.attrs.propsChange
  return out
}

/** PM table → engine table, re-expanding rowspans into vMerge restart/continue cells. */
export function pmTableToModel(node: PMNode): EditorTable {
  const gridCols = ((node.attrs.gridCols as number[]) ?? []).slice()
  type Pending = { rowIndex: number; gridColumn: number; cell: EditorTableCell }
  const pending: Pending[] = []
  const rows: EditorTableRow[] = []
  /** Grid start column of every cell, parallel to row.cells. */
  const starts: number[][] = []
  const occupied: Array<Map<number, number>> = []
  node.forEach((rowNode, _offset, rowIndex) => {
    const row: EditorTableRow = {
      props: rowNode.attrs.props ?? {},
      cells: []
    }
    if (rowNode.attrs.rowHandle) row.rowHandle = rowNode.attrs.rowHandle
    if (rowNode.attrs.insertion) row.insertion = rowNode.attrs.insertion
    if (rowNode.attrs.deletion) row.deletion = rowNode.attrs.deletion
    const taken = occupied[rowIndex] ?? new Map<number, number>()
    occupied[rowIndex] = taken
    const rowStarts: number[] = []
    starts[rowIndex] = rowStarts
    let gridColumn = row.props.gridBefore ?? 0
    rowNode.forEach((cellNode) => {
      while (taken.has(gridColumn)) gridColumn += taken.get(gridColumn) as number
      const colspan = Math.max(1, cellNode.attrs.colspan ?? 1)
      const rowspan = Math.max(1, cellNode.attrs.rowspan ?? 1)
      const props = { ...cellNode.attrs.props }
      if (colspan > 1) props.gridSpan = colspan
      else delete props.gridSpan
      // a lone 'restart' (no continuation) is kept as in the source: Word treats it as a plain cell
      if (rowspan > 1) props.vMerge = 'restart'
      if (props.vMerge === 'continue' && rowspan === 1) {
        // an unpaired continuation cell from the source document; keep as is
      }
      const cell: EditorTableCell = { props, blocks: pmBlocksToModel(cellNode) }
      if (cellNode.attrs.cellHandle) cell.cellHandle = cellNode.attrs.cellHandle
      row.cells.push(cell)
      rowStarts.push(gridColumn)
      if (rowspan > 1) {
        const merged = (cellNode.attrs.merged as MergedCell[] | null) ?? []
        for (let offset = 1; offset < rowspan; offset++) {
          const kept = merged.find((entry) => entry.rowOffset === offset)?.cell
          const continuation: EditorTableCell = kept
            ? { ...kept, props: { ...kept.props, vMerge: 'continue', gridSpan: colspan > 1 ? colspan : undefined } }
            : {
                props: { vMerge: 'continue', ...(colspan > 1 ? { gridSpan: colspan } : {}) },
                blocks: [emptyParagraphModel()]
              }
          if (!continuation.props.gridSpan) delete continuation.props.gridSpan
          if (props.widthTwips && !continuation.props.widthTwips) continuation.props.widthTwips = props.widthTwips
          pending.push({ rowIndex: rowIndex + offset, gridColumn, cell: continuation })
          const below = occupied[rowIndex + offset] ?? new Map<number, number>()
          below.set(gridColumn, colspan)
          occupied[rowIndex + offset] = below
        }
      }
      gridColumn += colspan
    })
    rows.push(row)
  })
  // insert continuation cells at their grid position
  for (const entry of pending) {
    const row = rows[entry.rowIndex]
    if (!row) continue
    // before the first cell that starts to the right of the continuation's grid column
    const rowStarts = starts[entry.rowIndex]
    let insertAt = rowStarts.findIndex((start) => start > entry.gridColumn)
    if (insertAt < 0) insertAt = row.cells.length
    row.cells.splice(insertAt, 0, entry.cell)
    rowStarts.splice(insertAt, 0, entry.gridColumn)
  }
  const table: EditorTable = {
    type: 'table',
    tableId: node.attrs.tableId ?? '',
    props: node.attrs.props ?? {},
    gridCols,
    rows
  }
  // make sure the grid covers every row
  const widest = Math.max(
    0,
    ...rows.map((row) =>
      row.cells.reduce((sum, cell) => sum + Math.max(1, cell.props.gridSpan ?? 1), row.props.gridBefore ?? 0)
    )
  )
  if (gridCols.length < widest) {
    const fallback = gridCols.length ? gridCols[gridCols.length - 1] : 1440
    while (table.gridCols.length < widest) table.gridCols.push(fallback)
  }
  // new cells (row/column commands) carry no width: take it from the grid; source cells stay as is
  rows.forEach((row) => {
    let column = row.props.gridBefore ?? 0
    for (const cell of row.cells) {
      const span = Math.max(1, cell.props.gridSpan ?? 1)
      if (!cell.props.widthTwips && !cell.cellHandle) {
        const width = table.gridCols.slice(column, column + span).reduce((sum, value) => sum + value, 0)
        if (width > 0) cell.props = { ...cell.props, widthTwips: width }
      }
      column += span
    }
  })
  return table
}

export function pmBlockToModel(node: PMNode): EditorBlock {
  if (node.type.name === 'paragraph') return pmParagraphToModel(node)
  if (node.type.name === 'table') return pmTableToModel(node)
  return {
    type: 'opaque',
    handle: node.attrs.handle ?? '',
    label: node.attrs.label ?? '',
    text: node.attrs.text || undefined
  }
}

export function pmBlocksToModel(container: PMNode): EditorBlock[] {
  const blocks: EditorBlock[] = []
  container.forEach((child) => blocks.push(pmBlockToModel(child)))
  return blocks
}

// ---------------------------------------------------------------------------- signatures

/** Content signature of a paragraph (what the engine would be asked to write). */
export function paragraphSignature(node: PMNode): string {
  return JSON.stringify([
    node.attrs.props,
    node.attrs.sectionIndex,
    node.attrs.markInsertion,
    node.attrs.markDeletion,
    pmInlineToItems(node)
  ])
}

/** Structure signature of a table: everything except the content of paragraphs (ids only). */
export function tableStructureSignature(node: PMNode): string {
  const rows: unknown[] = []
  node.forEach((row) => {
    const cells: unknown[] = []
    row.forEach((cell) => {
      cells.push([
        cell.attrs.cellHandle,
        cell.attrs.props,
        cell.attrs.colspan,
        cell.attrs.rowspan,
        cell.attrs.merged
          ? (cell.attrs.merged as MergedCell[]).map((entry) => entry.cell.cellHandle ?? entry.rowOffset)
          : null,
        blockIdList(cell)
      ])
    })
    rows.push([row.attrs.rowHandle, row.attrs.props, row.attrs.insertion, row.attrs.deletion, cells])
  })
  return JSON.stringify([node.attrs.tableId, node.attrs.props, node.attrs.gridCols, rows])
}

/** Ids of the child blocks of a container (paraIds / table ids / opaque handles). */
export function blockIdList(container: PMNode): string[] {
  const ids: string[] = []
  container.forEach((child) => {
    if (child.type.name === 'paragraph') ids.push(`p:${child.attrs.paraId ?? ''}`)
    else if (child.type.name === 'table') ids.push(`t:${child.attrs.tableId ?? ''}:${tableStructureSignature(child)}`)
    else ids.push(`o:${child.attrs.handle ?? ''}`)
  })
  return ids
}

/** Plain text of a paragraph as the engine's layout sees it (atoms by their display text). */
export function paragraphPlainText(node: PMNode, includeDeleted = false): string {
  let text = ''
  node.forEach((child) => {
    if (!includeDeleted && child.marks.some((mark) => mark.type.name === 'deletion')) return
    if (child.isText) text += child.text ?? ''
    else text += child.type.spec.leafText ? child.type.spec.leafText(child) : ''
  })
  return text
}
