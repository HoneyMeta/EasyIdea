/**
 * Tables: insert, read cells, set cell text, replace a cell range.
 *
 * Coordinates: `tableIndex` = document-order index of every w:tbl in the story (outer tables before
 * the tables nested in them), `rowIndex` = row ordinal, `columnIndex` = cell ordinal within the row
 * (NOT the grid column; `gridColumn` is reported separately).
 */
import type { DocxDocument, ParagraphRef } from './document'
import { DocxError } from './errors'
import {
  buildRunContent,
  cloneRunProps,
  createRevisionWrapper,
  createRun,
  revisionDate,
  type TrackedOptions
} from './inline'
import { computeLayout } from './layout'
import type { CellEntry, ParagraphEntry, TableEntry } from './model'
import { getStyleSheet } from './styles'
import { replaceParagraphText, type TextEditOptions } from './text'
import { childW, createW, type Document, type Element, elementChildren, insertAfter, isW, NS, wAttr } from './xml'

export interface CellLocator {
  tableIndex: number
  rowIndex: number
  columnIndex: number
  part?: string
}

export function getTableEntry(doc: DocxDocument, tableIndex: number, part?: string): TableEntry {
  const table = doc.index(part ?? doc.mainPart).tables[tableIndex]
  if (!table) throw new DocxError(`Table ${tableIndex} not found`, 'table-not-found', { tableIndex })
  return table
}

export function getCellEntry(doc: DocxDocument, locator: CellLocator): CellEntry {
  const table = getTableEntry(doc, locator.tableIndex, locator.part)
  const cell = table.rows[locator.rowIndex]?.cells[locator.columnIndex]
  if (!cell) {
    throw new DocxError(
      `Cell (${locator.rowIndex}, ${locator.columnIndex}) not found in table ${locator.tableIndex}`,
      'cell-not-found',
      { rowCount: table.rows.length }
    )
  }
  return cell
}

export function cellText(cell: CellEntry): string {
  return cell.paragraphs.map((entry) => computeLayout(entry.el, entry.fieldsIn).text).join('\n')
}

export function readTable(doc: DocxDocument, tableIndex: number, part?: string): string[][] {
  return getTableEntry(doc, tableIndex, part).rows.map((row) => row.cells.map((cell) => cellText(cell)))
}

/** Text width (twips) of the section containing a paragraph. */
export function textWidthTwips(doc: DocxDocument, entry?: ParagraphEntry): number {
  const sections = doc.index().sections
  const section =
    sections.find((item) => entry && entry.part === doc.mainPart && entry.index <= item.lastParagraphIndex) ??
    sections[sections.length - 1]
  if (!section) return 8306
  const pgSz = childW(section.sectPr, 'pgSz')
  const pgMar = childW(section.sectPr, 'pgMar')
  const width = Number(pgSz ? wAttr(pgSz, 'w') : NaN)
  const left = Number(pgMar ? wAttr(pgMar, 'left') : NaN)
  const right = Number(pgMar ? wAttr(pgMar, 'right') : NaN)
  if (![width, left, right].every(Number.isFinite)) return 8306
  return Math.max(1440, width - left - right)
}

export interface InsertTableOptions {
  /** Insert after this paragraph; omit to append at the end of the body. */
  after?: ParagraphRef
  rows: number
  cols: number
  data?: string[][]
  headerRow?: boolean
  /** Table style id or name; defaults to "Table Grid" when available, else explicit borders. */
  style?: string
  /** Column widths in twips. */
  widths?: number[]
  tracked?: TrackedOptions
}

export interface TableChangeSummary {
  op: string
  tableIndex: number
  paraIds: string[]
  cellVerified?: boolean
}

function paragraphWithText(
  doc: DocxDocument,
  dom: Document | null,
  text: string,
  pPr: Element | null,
  rPr: Element | null,
  tracked?: TrackedOptions
): Element {
  const p = createW(dom, 'p')
  p.setAttributeNS(NS.w14, 'w14:paraId', doc.newParaId())
  const props = pPr ? (pPr.cloneNode(true) as Element) : null
  if (tracked) {
    const markProps = props ?? createW(dom, 'pPr')
    let markRPr = childW(markProps, 'rPr')
    if (!markRPr) {
      markRPr = createW(dom, 'rPr')
      const before = elementChildren(markProps).find((child) => isW(child, 'sectPr') || isW(child, 'pPrChange'))
      markProps.insertBefore(markRPr, before ?? null)
    }
    markRPr.insertBefore(createRevisionWrapper(dom, 'ins', doc.newNumericId(), tracked), markRPr.firstChild)
    p.appendChild(markProps)
  } else if (props) p.appendChild(props)
  if (text) {
    const run = createRun(dom, rPr ? (rPr.cloneNode(true) as Element) : null, buildRunContent(dom, text))
    if (tracked) {
      const ins = createRevisionWrapper(dom, 'ins', doc.newNumericId(), tracked)
      ins.appendChild(run)
      p.appendChild(ins)
    } else p.appendChild(run)
  }
  return p
}

export function insertTable(doc: DocxDocument, options: InsertTableOptions): TableChangeSummary {
  const rows = Math.trunc(options.rows)
  const cols = Math.trunc(options.cols)
  if (!(rows >= 1 && rows <= 1000 && cols >= 1 && cols <= 63)) {
    throw new DocxError('rows must be 1-1000 and cols 1-63', 'invalid-argument')
  }
  const anchor = options.after !== undefined ? doc.resolveParagraph(options.after) : undefined
  const dom = anchor ? anchor.el.ownerDocument : doc.mainDom
  const sheet = getStyleSheet(doc)
  const style = options.style ? sheet.resolve(options.style, 'table') : sheet.resolve('Table Grid', 'table')
  if (options.style && !style) throw new DocxError(`Table style "${options.style}" not found`, 'style-not-found')
  const totalWidth = textWidthTwips(doc, anchor)
  const widths =
    options.widths?.length === cols
      ? options.widths.map((w) => Math.round(w))
      : Array(cols).fill(Math.floor(totalWidth / cols))

  const tbl = createW(dom, 'tbl')
  const tblPr = createW(dom, 'tblPr')
  if (style) tblPr.appendChild(createW(dom, 'tblStyle', { val: style.id }))
  tblPr.appendChild(createW(dom, 'tblW', { w: widths.reduce((a: number, b: number) => a + b, 0), type: 'dxa' }))
  if (!style) {
    const borders = createW(dom, 'tblBorders')
    for (const side of ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']) {
      borders.appendChild(createW(dom, side, { val: 'single', sz: 4, space: 0, color: 'auto' }))
    }
    tblPr.appendChild(borders)
  }
  tblPr.appendChild(createW(dom, 'tblLayout', { type: 'fixed' }))
  tblPr.appendChild(
    createW(dom, 'tblLook', {
      val: '04A0',
      firstRow: options.headerRow ? 1 : 0,
      lastRow: 0,
      firstColumn: 1,
      lastColumn: 0,
      noHBand: 0,
      noVBand: 1
    })
  )
  tbl.appendChild(tblPr)
  const grid = createW(dom, 'tblGrid')
  for (const width of widths) grid.appendChild(createW(dom, 'gridCol', { w: width }))
  tbl.appendChild(grid)
  const paraIds: string[] = []
  for (let r = 0; r < rows; r++) {
    const tr = createW(dom, 'tr')
    const trPr = createW(dom, 'trPr')
    if (r === 0 && options.headerRow) trPr.appendChild(createW(dom, 'tblHeader'))
    if (options.tracked) {
      trPr.appendChild(
        createW(dom, 'ins', {
          id: doc.newNumericId(),
          author: options.tracked.author,
          date: revisionDate(options.tracked)
        })
      )
    }
    if (trPr.firstChild) tr.appendChild(trPr)
    for (let c = 0; c < cols; c++) {
      const tc = createW(dom, 'tc')
      tc.appendChild(createW(dom, 'tcPr', undefined, [createW(dom, 'tcW', { w: widths[c], type: 'dxa' })]))
      const text = options.data?.[r]?.[c] ?? ''
      const rPr = r === 0 && options.headerRow && !style ? createW(dom, 'rPr', undefined, [createW(dom, 'b')]) : null
      const p = paragraphWithText(doc, dom, String(text), null, rPr, options.tracked)
      paraIds.push(p.getAttributeNS(NS.w14, 'paraId') as string)
      tc.appendChild(p)
      tr.appendChild(tc)
    }
    tbl.appendChild(tr)
  }
  const part = anchor ? anchor.part : doc.mainPart
  if (anchor) {
    insertAfter(tbl, anchor.el)
    // a table may not end a table cell: add an empty paragraph after it when needed
    let next = tbl.nextSibling
    while (next && next.nodeType !== 1) next = next.nextSibling
    if (isW(tbl.parentNode, 'tc') && !next) {
      const p = createW(dom, 'p')
      p.setAttributeNS(NS.w14, 'w14:paraId', doc.newParaId())
      insertAfter(p, tbl)
    }
  } else {
    const body = doc.body
    const sectPr = elementChildren(body).find((el) => isW(el, 'sectPr'))
    body.insertBefore(tbl, sectPr ?? null)
  }
  doc.touch(part)
  const tableIndex = doc.index(part).tables.findIndex((entry) => entry.el === tbl)
  return { op: 'insertTable', tableIndex, paraIds }
}

/** Set the text of a cell. Single-paragraph cells are edited format-preservingly (tracked supported). */
export function setCellText(
  doc: DocxDocument,
  locator: CellLocator,
  text: string,
  options: TextEditOptions = {}
): TableChangeSummary {
  const cell = getCellEntry(doc, locator)
  const normalized = text.replace(/\r\n?/g, '\n')
  const paraIds: string[] = []
  if (
    cell.paragraphs.length === 1 &&
    (!normalized.includes('\n') || options.tracked) &&
    cell.nestedTables.length === 0
  ) {
    const summary = replaceParagraphText(
      doc,
      { part: cell.paragraphs[0].part, index: cell.paragraphs[0].index },
      normalized,
      options
    )
    paraIds.push(summary.paraId)
  } else {
    if (options.tracked) {
      throw new DocxError('Tracked replacement of multi-paragraph cells is not supported', 'unsupported-tracked-edit')
    }
    const first = cell.paragraphs[0]
    const dom = cell.el.ownerDocument
    const pPr = first ? childW(first.el, 'pPr') : null
    const firstRun = first ? elementChildren(first.el).find((el) => isW(el, 'r') && childW(el, 't')) : undefined
    const rPr = cloneRunProps(firstRun ? childW(firstRun, 'rPr') : null)
    for (const child of elementChildren(cell.el)) if (!isW(child, 'tcPr')) cell.el.removeChild(child)
    for (const line of normalized.split('\n')) {
      const p = paragraphWithText(doc, dom, line, pPr, rPr)
      paraIds.push(p.getAttributeNS(NS.w14, 'paraId') as string)
      cell.el.appendChild(p)
    }
  }
  const part = locator.part ?? doc.mainPart
  doc.touch(part)
  const verify = getCellEntry(doc, locator)
  const actual = cellText(verify)
  return {
    op: 'setCellText',
    tableIndex: locator.tableIndex,
    paraIds,
    cellVerified: actual === normalized || (!!options.tracked && actual === normalized.replace(/\n/g, '\n'))
  }
}

export interface ReplaceCellRangeOptions extends TextEditOptions {
  tableIndex: number
  startRow?: number
  startColumn?: number
  data: string[][]
  /** Append rows (cloned from the last row) when data has more rows than the table. */
  growRows?: boolean
  part?: string
}

export function replaceCellRange(
  doc: DocxDocument,
  options: ReplaceCellRangeOptions
): TableChangeSummary & { cellsWritten: number } {
  const startRow = options.startRow ?? 0
  const startColumn = options.startColumn ?? 0
  let table = getTableEntry(doc, options.tableIndex, options.part)
  const neededRows = startRow + options.data.length
  if (neededRows > table.rows.length) {
    if (!options.growRows) {
      throw new DocxError(
        `Table ${options.tableIndex} has ${table.rows.length} rows; data needs ${neededRows}`,
        'range-out-of-bounds'
      )
    }
    const lastRow = table.rows[table.rows.length - 1].el
    let ref = lastRow
    for (let i = table.rows.length; i < neededRows; i++) {
      const clone = lastRow.cloneNode(true) as Element
      for (const p of elementChildren(clone).flatMap((tc) =>
        isW(tc, 'tc') ? elementChildren(tc).filter((el) => isW(el, 'p')) : []
      )) {
        for (const child of elementChildren(p)) if (!isW(child, 'pPr')) p.removeChild(child)
        p.setAttributeNS(NS.w14, 'w14:paraId', doc.newParaId())
        if (p.hasAttributeNS(NS.w14, 'textId')) p.removeAttributeNS(NS.w14, 'textId')
      }
      insertAfter(clone, ref)
      ref = clone
    }
    doc.touch(options.part ?? doc.mainPart)
    table = getTableEntry(doc, options.tableIndex, options.part)
  }
  let written = 0
  const paraIds: string[] = []
  let verified = true
  options.data.forEach((rowData, r) => {
    rowData.forEach((value, c) => {
      const locator = {
        tableIndex: options.tableIndex,
        rowIndex: startRow + r,
        columnIndex: startColumn + c,
        part: options.part
      }
      const result = setCellText(doc, locator, String(value ?? ''), options)
      paraIds.push(...result.paraIds)
      verified = verified && result.cellVerified !== false
      written++
    })
  })
  return {
    op: 'replaceCellRange',
    tableIndex: options.tableIndex,
    paraIds,
    cellsWritten: written,
    cellVerified: verified
  }
}
