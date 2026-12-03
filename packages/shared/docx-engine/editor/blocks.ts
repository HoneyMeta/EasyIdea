/**
 * Editor bridge — structural operations: paragraph properties, split/merge, insert/delete/move
 * blocks, and table structure (rows, columns, merges, cell properties). Unknown XML inside the
 * touched elements is preserved (elements are moved or shallow-cloned, never rebuilt).
 */
import type { DocxDocument, ParagraphRef } from '../document'
import { DocxError } from '../errors'
import {
  boundaryPosition,
  convertToDeleted,
  createRevisionWrapper,
  isolateOffsets,
  revisionDate,
  splitWrapperBefore,
  type TrackedOptions
} from '../inline'
import { computeLayout } from '../layout'
import type { ParagraphEntry, TableEntry } from '../model'
import { insertParagraph } from '../paragraphs'
import { PPR_ORDER } from '../styles'
import { getTableEntry } from '../tables'
import {
  childW,
  createW,
  type Element,
  elementChildren,
  insertAfter,
  isW,
  type Node,
  NS,
  setOrderedChild,
  setWAttr,
  wAttr
} from '../xml'
import { type ParagraphPropsPatch, patchParagraphProps } from './props'

export type { ParagraphPropsPatch }

export function setParagraphProps(
  doc: DocxDocument,
  ref: ParagraphRef,
  patch: ParagraphPropsPatch
): { op: 'setParagraphProps'; paraId: string } {
  const entry = doc.resolveParagraph(ref)
  patchParagraphProps(entry.el, patch)
  const paraId = doc.ensureParaId(entry)
  doc.pkg.markDirty(entry.part)
  return { op: 'setParagraphProps', paraId }
}

function markParagraphMark(doc: DocxDocument, p: Element, type: 'ins' | 'del', tracked: TrackedOptions): number {
  let pPr = childW(p, 'pPr')
  if (!pPr) {
    pPr = createW(p.ownerDocument, 'pPr')
    p.insertBefore(pPr, p.firstChild)
  }
  const rPr = childW(pPr, 'rPr') ?? setOrderedChild(pPr, createW(p.ownerDocument, 'rPr'), PPR_ORDER)
  const id = doc.newNumericId()
  rPr.insertBefore(createRevisionWrapper(p.ownerDocument, type, id, tracked), rPr.firstChild)
  return id
}

/**
 * Split a paragraph at a visible-text offset. The first part keeps the paraId; the second part
 * gets a new paragraph with the same properties (a section break moves to the second part).
 */
export function splitParagraph(
  doc: DocxDocument,
  ref: ParagraphRef,
  offset: number,
  options: { tracked?: TrackedOptions } = {}
): { op: 'splitParagraph'; paraId: string; newParaId: string; revisionIds: number[] } {
  const entry = doc.resolveParagraph(ref)
  const p = entry.el
  const layout = isolateOffsets(p, entry.fieldsIn, [offset])
  if (offset < 0 || offset > layout.text.length) throw new DocxError('Split offset out of range', 'range-out-of-bounds')
  let position: { parent: Node; before: Node | null } = boundaryPosition(layout, offset, 'left')
  while (position.parent !== p) {
    const wrapper = position.parent as Element
    if (isW(wrapper, 'sdtContent'))
      throw new DocxError('Cannot split inside an inline content control', 'unsupported-split')
    position = splitWrapperBefore(wrapper, position.before, () => doc.newNumericId())
  }
  const second = p.cloneNode(false) as Element
  const newParaId = doc.newParaId()
  second.setAttributeNS(NS.w14, 'w14:paraId', newParaId)
  if (second.hasAttributeNS(NS.w14, 'textId')) second.removeAttributeNS(NS.w14, 'textId')
  const pPr = childW(p, 'pPr')
  if (pPr) {
    const clone = pPr.cloneNode(true) as Element
    second.appendChild(clone)
    const sectPr = childW(pPr, 'sectPr')
    if (sectPr) pPr.removeChild(sectPr)
    for (const change of elementChildren(clone).filter((el) => isW(el, 'pPrChange'))) clone.removeChild(change)
  }
  let cur = position.before
  while (cur) {
    const next: Node | null = cur.nextSibling
    second.appendChild(cur)
    cur = next
  }
  insertAfter(second, p)
  const revisionIds: number[] = []
  if (options.tracked) revisionIds.push(markParagraphMark(doc, p, 'ins', options.tracked))
  const paraId = doc.ensureParaId(entry)
  doc.touch(entry.part)
  return { op: 'splitParagraph', paraId, newParaId, revisionIds }
}

/** Merge paragraph B (must directly follow A) into A. Tracked: marks A's paragraph mark as deleted instead. */
export function mergeParagraphs(
  doc: DocxDocument,
  first: ParagraphRef,
  second: ParagraphRef,
  options: { tracked?: TrackedOptions } = {}
): { op: 'mergeParagraphs'; paraId: string; revisionIds: number[] } {
  const a = doc.resolveParagraph(first)
  const b = doc.resolveParagraph(second)
  let next = a.el.nextSibling
  while (next && next.nodeType !== 1) next = next.nextSibling
  if (next !== b.el) throw new DocxError('Paragraphs to merge must be adjacent siblings', 'not-adjacent')
  const revisionIds: number[] = []
  if (options.tracked) {
    revisionIds.push(markParagraphMark(doc, a.el, 'del', options.tracked))
  } else {
    for (const child of [...childrenOf(b.el)]) if (!isW(child, 'pPr')) a.el.appendChild(child)
    const bSect = childW(childW(b.el, 'pPr') ?? b.el, 'sectPr')
    const aPPr = childW(a.el, 'pPr')
    if (bSect && !(aPPr && childW(aPPr, 'sectPr'))) {
      const pPr = aPPr ?? (a.el.insertBefore(createW(a.el.ownerDocument, 'pPr'), a.el.firstChild) as Element)
      setOrderedChild(pPr, bSect, PPR_ORDER)
    }
    b.el.parentNode?.removeChild(b.el)
  }
  const paraId = doc.ensureParaId(a)
  doc.touch(a.part)
  return { op: 'mergeParagraphs', paraId, revisionIds }
}

export function insertParagraphAfter(
  doc: DocxDocument,
  ref: ParagraphRef,
  options: Parameters<typeof insertParagraph>[3] = {}
) {
  return insertParagraph(doc, ref, 'after', { inheritProperties: true, ...options })
}

export function insertParagraphBefore(
  doc: DocxDocument,
  ref: ParagraphRef,
  options: Parameters<typeof insertParagraph>[3] = {}
) {
  return insertParagraph(doc, ref, 'before', { inheritProperties: true, ...options })
}

export type BlockRef = ParagraphRef | { tableIndex: number; part?: string }

function resolveBlock(
  doc: DocxDocument,
  ref: BlockRef
): { el: Element; part: string; entry?: ParagraphEntry; table?: TableEntry } {
  if (typeof ref === 'object' && 'tableIndex' in ref) {
    const table = getTableEntry(doc, ref.tableIndex, ref.part)
    return { el: table.el, part: table.part, table }
  }
  const entry = doc.resolveParagraph(ref as ParagraphRef)
  return { el: entry.el, part: entry.part, entry }
}

function childrenOf(el: Element): Node[] {
  const out: Node[] = []
  for (let child = el.firstChild; child; child = child.nextSibling) out.push(child)
  return out
}

function ensureContainerHasParagraph(doc: DocxDocument, container: Element): void {
  const blocks = elementChildren(container).filter((el) => isW(el, 'p') || isW(el, 'tbl') || isW(el, 'sdt'))
  const last = blocks[blocks.length - 1]
  if (isW(container, 'tc') && (!last || !isW(last, 'p'))) {
    const p = createW(container.ownerDocument, 'p')
    p.setAttributeNS(NS.w14, 'w14:paraId', doc.newParaId())
    container.appendChild(p)
  }
  if (isW(container, 'body') && blocks.length === 0) {
    const p = createW(container.ownerDocument, 'p')
    p.setAttributeNS(NS.w14, 'w14:paraId', doc.newParaId())
    const sectPr = childW(container, 'sectPr')
    container.insertBefore(p, sectPr)
  }
}

function trackDeleteParagraph(doc: DocxDocument, p: Element, tracked: TrackedOptions, ids: number[]): void {
  const runs: Element[] = []
  const visit = (node: Element) => {
    for (const child of elementChildren(node)) {
      if (isW(child, 'r')) runs.push(child)
      else if (isW(child, 'del') || isW(child, 'moveFrom')) continue
      else if (!isW(child, 'pPr')) visit(child)
    }
  }
  visit(p)
  for (const run of runs) {
    const parent = run.parentNode as Element
    if (isW(parent, 'ins') && wAttr(parent, 'author') === tracked.author) {
      parent.removeChild(run)
      continue
    }
    convertToDeleted(run)
    const id = doc.newNumericId()
    const del = createRevisionWrapper(p.ownerDocument, 'del', id, tracked)
    parent.insertBefore(del, run)
    del.appendChild(run)
    ids.push(id)
  }
  ids.push(markParagraphMark(doc, p, 'del', tracked))
}

/** Delete paragraphs/tables. Tracked: content wrapped in w:del, paragraph marks / rows marked deleted. */
export function deleteBlocks(
  doc: DocxDocument,
  refs: BlockRef[],
  options: { tracked?: TrackedOptions } = {}
): { op: 'deleteBlocks'; deleted: number; revisionIds: number[] } {
  const targets = refs.map((ref) => resolveBlock(doc, ref))
  const ids: number[] = []
  const parts = new Set<string>()
  for (const target of targets) {
    parts.add(target.part)
    const container = target.el.parentNode as Element
    if (options.tracked) {
      if (target.entry) trackDeleteParagraph(doc, target.el, options.tracked, ids)
      else {
        for (const tr of elementChildren(target.el).filter((el) => isW(el, 'tr'))) {
          const trPr =
            childW(tr, 'trPr') ?? (tr.insertBefore(createW(tr.ownerDocument, 'trPr'), firstNonPr(tr)) as Element)
          const id = doc.newNumericId()
          trPr.appendChild(
            createW(tr.ownerDocument, 'del', {
              id,
              author: options.tracked.author,
              date: revisionDate(options.tracked)
            })
          )
          ids.push(id)
          for (const tc of elementChildren(tr).filter((el) => isW(el, 'tc'))) {
            for (const p of elementChildren(tc).filter((el) => isW(el, 'p')))
              trackDeleteParagraph(doc, p, options.tracked, ids)
          }
        }
      }
      continue
    }
    const pPr = target.entry ? childW(target.el, 'pPr') : null
    const sectPr = pPr ? childW(pPr, 'sectPr') : null
    if (sectPr) {
      // keep the section break: move it to the previous paragraph when possible
      let prev = target.el.previousSibling
      while (prev && !isW(prev, 'p')) prev = prev.previousSibling
      if (!prev) throw new DocxError('Cannot delete a paragraph carrying the first section break', 'unsupported-delete')
      const prevPPr =
        childW(prev as Element, 'pPr') ??
        ((prev as Element).insertBefore(createW(prev.ownerDocument, 'pPr'), prev.firstChild) as Element)
      if (childW(prevPPr, 'sectPr'))
        throw new DocxError('Deleting this paragraph would merge two sections', 'unsupported-delete')
      setOrderedChild(prevPPr, sectPr, PPR_ORDER)
    }
    container.removeChild(target.el)
    ensureContainerHasParagraph(doc, container)
  }
  for (const part of parts) doc.touch(part)
  return { op: 'deleteBlocks', deleted: targets.length, revisionIds: ids }
}

function firstNonPr(tr: Element): Node | null {
  for (let child = tr.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === 1 && !isW(child, 'tblPrEx')) return child
  }
  return null
}

/** Move blocks (in the given order) after or before a reference block. Untracked. */
export function moveBlocks(
  doc: DocxDocument,
  refs: BlockRef[],
  target: { after?: BlockRef; before?: BlockRef }
): { op: 'moveBlocks'; moved: number } {
  const blocks = refs.map((ref) => resolveBlock(doc, ref))
  const anchorRef = target.after ?? target.before
  if (!anchorRef) throw new DocxError('moveBlocks needs after or before', 'invalid-argument')
  const anchor = resolveBlock(doc, anchorRef)
  if (blocks.some((block) => block.el === anchor.el))
    throw new DocxError('Cannot move a block relative to itself', 'invalid-argument')
  const sources = blocks.map((block) => block.el.parentNode as Element)
  for (const block of blocks) {
    const pPr = block.entry ? childW(block.el, 'pPr') : null
    if (pPr && childW(pPr, 'sectPr'))
      throw new DocxError('Cannot move a paragraph carrying a section break', 'unsupported-move')
  }
  let ref: Node = anchor.el
  for (const block of blocks) {
    if (target.after) {
      insertAfter(block.el, ref)
      ref = block.el
    } else (anchor.el.parentNode as Element).insertBefore(block.el, anchor.el)
  }
  for (const source of sources) ensureContainerHasParagraph(doc, source)
  for (const part of new Set([anchor.part, ...blocks.map((block) => block.part)])) doc.touch(part)
  return { op: 'moveBlocks', moved: blocks.length }
}

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

function emptyParagraphLike(doc: DocxDocument, source: Element | null): Element {
  const p = createW(source?.ownerDocument ?? doc.mainDom, 'p')
  p.setAttributeNS(NS.w14, 'w14:paraId', doc.newParaId())
  const pPr = source ? childW(source, 'pPr') : null
  if (pPr) {
    const clone = pPr.cloneNode(true) as Element
    for (const child of elementChildren(clone))
      if (isW(child, 'sectPr') || isW(child, 'pPrChange')) clone.removeChild(child)
    p.appendChild(clone)
  }
  return p
}

function blankCellFrom(doc: DocxDocument, tc: Element): Element {
  const cell = tc.cloneNode(false) as Element
  const tcPr = childW(tc, 'tcPr')
  if (tcPr) {
    const clone = tcPr.cloneNode(true) as Element
    for (const child of elementChildren(clone))
      if (isW(child, 'vMerge') || isW(child, 'tcPrChange')) clone.removeChild(child)
    cell.appendChild(clone)
  }
  cell.appendChild(emptyParagraphLike(doc, elementChildren(tc).find((el) => isW(el, 'p')) ?? null))
  return cell
}

export function insertTableRow(
  doc: DocxDocument,
  tableIndex: number,
  rowIndex: number,
  position: 'above' | 'below' = 'below',
  options: { tracked?: TrackedOptions; part?: string } = {}
): { op: 'insertTableRow'; rowIndex: number } {
  const table = getTableEntry(doc, tableIndex, options.part)
  const row = table.rows[rowIndex]
  if (!row) throw new DocxError(`Row ${rowIndex} not found`, 'row-not-found')
  const tr = row.el.cloneNode(false) as Element
  for (const child of elementChildren(row.el)) {
    if (isW(child, 'trPr') || isW(child, 'tblPrEx')) {
      const clone = child.cloneNode(true) as Element
      for (const marker of elementChildren(clone))
        if (isW(marker, 'ins') || isW(marker, 'del') || isW(marker, 'trPrChange') || isW(marker, 'tblHeader'))
          clone.removeChild(marker)
      tr.appendChild(clone)
    }
  }
  for (const cell of row.cells) tr.appendChild(blankCellFrom(doc, cell.el))
  if (options.tracked) {
    const trPr = childW(tr, 'trPr') ?? (tr.insertBefore(createW(tr.ownerDocument, 'trPr'), firstNonPr(tr)) as Element)
    trPr.appendChild(
      createW(tr.ownerDocument, 'ins', {
        id: doc.newNumericId(),
        author: options.tracked.author,
        date: revisionDate(options.tracked)
      })
    )
  }
  if (position === 'below') insertAfter(tr, row.el)
  else row.el.parentNode?.insertBefore(tr, row.el)
  doc.touch(table.part)
  return { op: 'insertTableRow', rowIndex: position === 'below' ? rowIndex + 1 : rowIndex }
}

export function deleteTableRow(
  doc: DocxDocument,
  tableIndex: number,
  rowIndex: number,
  options: { tracked?: TrackedOptions; part?: string } = {}
) {
  const table = getTableEntry(doc, tableIndex, options.part)
  const row = table.rows[rowIndex]
  if (!row) throw new DocxError(`Row ${rowIndex} not found`, 'row-not-found')
  if (options.tracked) {
    const tr = row.el
    const trPr = childW(tr, 'trPr') ?? (tr.insertBefore(createW(tr.ownerDocument, 'trPr'), firstNonPr(tr)) as Element)
    trPr.appendChild(
      createW(tr.ownerDocument, 'del', {
        id: doc.newNumericId(),
        author: options.tracked.author,
        date: revisionDate(options.tracked)
      })
    )
    const ids: number[] = []
    for (const cell of row.cells)
      for (const entry of cell.paragraphs) trackDeleteParagraph(doc, entry.el, options.tracked, ids)
  } else {
    if (table.rows.length === 1) return deleteBlocks(doc, [{ tableIndex, part: options.part }])
    row.el.parentNode?.removeChild(row.el)
  }
  doc.touch(table.part)
  return { op: 'deleteTableRow', rowIndex }
}

function gridCols(tbl: Element): Element[] {
  const grid = childW(tbl, 'tblGrid')
  return grid ? elementChildren(grid).filter((el) => isW(el, 'gridCol')) : []
}

/** Insert a grid column (all rows) at grid position `gridColumn` (before it), or append when = column count. */
export function insertTableColumn(
  doc: DocxDocument,
  tableIndex: number,
  gridColumn: number,
  options: { width?: number; part?: string } = {}
) {
  const table = getTableEntry(doc, tableIndex, options.part)
  const cols = gridCols(table.el)
  const width =
    options.width ??
    (cols.length ? Math.round(cols.reduce((sum, col) => sum + (Number(wAttr(col, 'w')) || 0), 0) / cols.length) : 1500)
  const grid = childW(table.el, 'tblGrid') as Element
  const newCol = createW(table.el.ownerDocument, 'gridCol', { w: width })
  grid.insertBefore(newCol, cols[gridColumn] ?? null)
  for (const row of table.rows) {
    const after = row.cells.find((cell) => cell.gridColumn >= gridColumn)
    const template = after ?? row.cells[row.cells.length - 1]
    if (!template) continue
    const cell = blankCellFrom(doc, template.el)
    const tcPr = childW(cell, 'tcPr')
    const tcW = tcPr ? childW(tcPr, 'tcW') : null
    if (tcW) {
      setWAttr(tcW, 'w', width)
      setWAttr(tcW, 'type', 'dxa')
    }
    const span = tcPr ? childW(tcPr, 'gridSpan') : null
    if (span) tcPr?.removeChild(span)
    if (after) after.el.parentNode?.insertBefore(cell, after.el)
    else insertAfter(cell, template.el)
  }
  doc.touch(table.part)
  return { op: 'insertTableColumn', gridColumn }
}

/** Delete grid column `gridColumn`: cells starting there are removed; spanning cells shrink. */
export function deleteTableColumn(
  doc: DocxDocument,
  tableIndex: number,
  gridColumn: number,
  options: { part?: string } = {}
) {
  const table = getTableEntry(doc, tableIndex, options.part)
  const cols = gridCols(table.el)
  if (!cols[gridColumn]) throw new DocxError(`Grid column ${gridColumn} not found`, 'column-not-found')
  if (cols.length === 1) return deleteBlocks(doc, [{ tableIndex, part: options.part }])
  cols[gridColumn].parentNode?.removeChild(cols[gridColumn])
  for (const row of table.rows) {
    const cell = row.cells.find((item) => item.gridColumn <= gridColumn && gridColumn < item.gridColumn + item.gridSpan)
    if (!cell) continue
    if (cell.gridSpan > 1) {
      const span = childW(childW(cell.el, 'tcPr') as Element, 'gridSpan') as Element
      if (cell.gridSpan - 1 === 1) span.parentNode?.removeChild(span)
      else setWAttr(span, 'val', cell.gridSpan - 1)
    } else {
      cell.el.parentNode?.removeChild(cell.el)
      if (row.cells.length === 1) row.el.parentNode?.removeChild(row.el)
    }
  }
  doc.touch(table.part)
  return { op: 'deleteTableColumn', gridColumn }
}

function tcPrOf(tc: Element): Element {
  let tcPr = childW(tc, 'tcPr')
  if (!tcPr) {
    tcPr = createW(tc.ownerDocument, 'tcPr')
    tc.insertBefore(tcPr, tc.firstChild)
  }
  return tcPr
}

const TCPR_ORDER = [
  'cnfStyle',
  'tcW',
  'gridSpan',
  'hMerge',
  'vMerge',
  'tcBorders',
  'shd',
  'noWrap',
  'tcMar',
  'textDirection',
  'tcFitText',
  'vAlign',
  'hideMark',
  'headers',
  'cellIns',
  'cellDel',
  'cellMerge',
  'tcPrChange'
] as const

/** Merge a rectangular range of cells (by row index + cell ordinal of the top-left cell). Content is concatenated into the first cell. */
export function mergeTableCells(
  doc: DocxDocument,
  tableIndex: number,
  rowIndex: number,
  columnIndex: number,
  rowSpan: number,
  colSpan: number,
  options: { part?: string } = {}
) {
  const table = getTableEntry(doc, tableIndex, options.part)
  const topLeft = table.rows[rowIndex]?.cells[columnIndex]
  if (!topLeft) throw new DocxError('Cell not found', 'cell-not-found')
  const startGrid = topLeft.gridColumn
  for (let r = rowIndex; r < rowIndex + rowSpan; r++) {
    const row = table.rows[r]
    if (!row) throw new DocxError(`Row ${r} not found`, 'row-not-found')
    const first = row.cells.find((cell) => cell.gridColumn === startGrid)
    if (!first) throw new DocxError(`Row ${r} has no cell starting at grid column ${startGrid}`, 'unsupported-merge')
    const firstIndex = row.cells.indexOf(first)
    const span = row.cells.slice(firstIndex, firstIndex + colSpan)
    if (span.length < colSpan) throw new DocxError('Merge range exceeds the row', 'unsupported-merge')
    const totalSpan = span.reduce((sum, cell) => sum + cell.gridSpan, 0)
    // horizontal merge: move content into the first cell, remove the others
    for (const cell of span.slice(1)) {
      for (const child of elementChildren(cell.el)) if (!isW(child, 'tcPr')) first.el.appendChild(child)
      cell.el.parentNode?.removeChild(cell.el)
    }
    const tcPr = tcPrOf(first.el)
    if (totalSpan > 1)
      setOrderedChild(tcPr, createW(first.el.ownerDocument, 'gridSpan', { val: totalSpan }), TCPR_ORDER)
    if (rowSpan > 1) {
      setOrderedChild(
        tcPr,
        createW(first.el.ownerDocument, 'vMerge', r === rowIndex ? { val: 'restart' } : undefined),
        TCPR_ORDER
      )
      if (r > rowIndex) {
        // content of continued cells moves to the top-left cell
        const top = topLeft.el
        for (const child of elementChildren(first.el)) if (!isW(child, 'tcPr')) top.appendChild(child)
        first.el.appendChild(emptyParagraphLike(doc, null))
      }
    }
    ensureContainerHasParagraph(doc, first.el)
  }
  // drop empty paragraphs accumulated in the merged cell (keep at least one)
  const paragraphs = elementChildren(topLeft.el).filter((el) => isW(el, 'p'))
  for (const p of paragraphs.slice(1))
    if (!computeLayout(p).text && elementChildren(p).every((child) => isW(child, 'pPr'))) topLeft.el.removeChild(p)
  ensureContainerHasParagraph(doc, topLeft.el)
  doc.touch(table.part)
  return { op: 'mergeTableCells', tableIndex, rowIndex, columnIndex }
}

/** Undo merges on a cell: gridSpan → separate cells, vMerge restart → independent cells. */
export function splitTableCell(
  doc: DocxDocument,
  tableIndex: number,
  rowIndex: number,
  columnIndex: number,
  options: { part?: string } = {}
) {
  const table = getTableEntry(doc, tableIndex, options.part)
  const cell = table.rows[rowIndex]?.cells[columnIndex]
  if (!cell) throw new DocxError('Cell not found', 'cell-not-found')
  const tcPr = childW(cell.el, 'tcPr')
  if (cell.gridSpan > 1 && tcPr) {
    const span = childW(tcPr, 'gridSpan') as Element
    tcPr.removeChild(span)
    let ref: Element = cell.el
    for (let i = 1; i < cell.gridSpan; i++) {
      const blank = blankCellFrom(doc, cell.el)
      insertAfter(blank, ref)
      ref = blank
    }
  }
  if (cell.vMerge === 'restart' && tcPr) {
    const vMerge = childW(tcPr, 'vMerge') as Element
    tcPr.removeChild(vMerge)
    for (let r = rowIndex + 1; r < table.rows.length; r++) {
      const below = table.rows[r].cells.find((item) => item.gridColumn === cell.gridColumn)
      if (!below || below.vMerge !== 'continue') break
      const belowPr = childW(below.el, 'tcPr') as Element
      belowPr.removeChild(childW(belowPr, 'vMerge') as Element)
    }
  }
  doc.touch(table.part)
  return { op: 'splitTableCell', tableIndex, rowIndex, columnIndex }
}

export interface CellPropsPatch {
  width?: number | null
  shading?: string | null
  vAlign?: 'top' | 'center' | 'bottom' | null
}

export function setTableCellProps(
  doc: DocxDocument,
  tableIndex: number,
  rowIndex: number,
  columnIndex: number,
  patch: CellPropsPatch,
  options: { part?: string } = {}
) {
  const table = getTableEntry(doc, tableIndex, options.part)
  const cell = table.rows[rowIndex]?.cells[columnIndex]
  if (!cell) throw new DocxError('Cell not found', 'cell-not-found')
  const tcPr = tcPrOf(cell.el)
  const dom = cell.el.ownerDocument
  const remove = (local: string) => {
    const el = childW(tcPr, local)
    if (el) tcPr.removeChild(el)
  }
  if (patch.width !== undefined) {
    if (patch.width === null) remove('tcW')
    else setOrderedChild(tcPr, createW(dom, 'tcW', { w: Math.round(patch.width), type: 'dxa' }), TCPR_ORDER)
  }
  if (patch.shading !== undefined) {
    if (patch.shading === null) remove('shd')
    else setOrderedChild(tcPr, createW(dom, 'shd', { val: 'clear', color: 'auto', fill: patch.shading }), TCPR_ORDER)
  }
  if (patch.vAlign !== undefined) {
    if (patch.vAlign === null) remove('vAlign')
    else setOrderedChild(tcPr, createW(dom, 'vAlign', { val: patch.vAlign }), TCPR_ORDER)
  }
  doc.touch(table.part)
  return { op: 'setTableCellProps', tableIndex, rowIndex, columnIndex }
}
