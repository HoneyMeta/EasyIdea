/**
 * Editor bridge — additional native operations used by the editor UI: drawing resize, section
 * breaks, paragraph insertion at arbitrary block positions, whole-table replacement from the
 * editor model, numbering definitions, field insertion, and cheap targeted getters.
 */
import { listComments } from '../comments'
import type { DocxDocument, ParagraphRef } from '../document'
import { DocxError } from '../errors'
import {
  boundaryPosition,
  cloneRunProps,
  createRevisionWrapper,
  isolateOffsets,
  runProps,
  type TrackedOptions
} from '../inline'
import { computeLayout } from '../layout'
import type { ParagraphEntry } from '../model'
import { CONTENT_TYPES, REL_TYPES } from '../package'
import { fieldRuns, listSections, SECTPR_ORDER } from '../sections'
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
  walkElements,
  wAttr,
  WORD_NAMESPACE_DECLS
} from '../xml'
import { applyParagraphEdit } from './apply'
import {
  type EditorBlock,
  type EditorInlineItem,
  EditorModelWalker,
  type EditorNote,
  type EditorParagraph,
  type EditorTable,
  handleFor,
  resolveHandle
} from './model'
import { patchParagraphProps } from './props'

// ---------------------------------------------------------------------------
// Drawings
// ---------------------------------------------------------------------------

export interface ResizeDrawingOptions {
  /** Width in EMU. */
  cx?: number
  /** Height in EMU. */
  cy?: number
  /** When only one dimension is given, scale the other proportionally (default true). */
  keepAspect?: boolean
  altText?: string
  title?: string
}

/** Resize a drawing (and/or set its alt text) addressed by an editor atom handle. */
export function resizeDrawing(
  doc: DocxDocument,
  handle: string,
  options: ResizeDrawingOptions
): { op: 'resizeDrawing'; cx: number; cy: number } {
  const node = resolveHandle(doc, handle)?.[0] as Element | undefined
  if (!node || node.nodeType !== 1) throw new DocxError(`Drawing handle ${handle} not found`, 'stale-handle')
  let extent: Element | null = null
  walkElements(node, (el) => {
    if (!extent && el.localName === 'extent' && el.namespaceURI === NS.wp) extent = el
  })
  const current = extent as Element | null
  const oldCx = current ? Number(current.getAttribute('cx')) : 0
  const oldCy = current ? Number(current.getAttribute('cy')) : 0
  let cx = options.cx ?? oldCx
  let cy = options.cy ?? oldCy
  if (options.keepAspect !== false && oldCx > 0 && oldCy > 0) {
    if (options.cx !== undefined && options.cy === undefined) cy = Math.round((cx * oldCy) / oldCx)
    if (options.cy !== undefined && options.cx === undefined) cx = Math.round((cy * oldCx) / oldCy)
  }
  if (!(cx > 0 && cy > 0)) throw new DocxError('Drawing size must be positive', 'invalid-argument')
  const sizeChanged = cx !== oldCx || cy !== oldCy
  walkElements(node, (el) => {
    if (sizeChanged && el.localName === 'extent' && el.namespaceURI === NS.wp) {
      el.setAttribute('cx', String(cx))
      el.setAttribute('cy', String(cy))
    } else if (sizeChanged && el.localName === 'ext' && el.namespaceURI === NS.a && el.hasAttribute('cx')) {
      // only the shape's own transform (pic:spPr / wps:spPr), not group child extents
      const xfrm = el.parentNode as Element
      const spPr = xfrm?.parentNode as Element
      if (xfrm?.localName === 'xfrm' && spPr?.localName === 'spPr') {
        el.setAttribute('cx', String(cx))
        el.setAttribute('cy', String(cy))
      }
    } else if (
      sizeChanged &&
      el.namespaceURI === NS.v &&
      el.hasAttribute('style') &&
      /width|height/.test(el.getAttribute('style') || '')
    ) {
      const style = (el.getAttribute('style') || '')
        .replace(/width:[^;]*/, `width:${(cx / 12700).toFixed(2)}pt`)
        .replace(/height:[^;]*/, `height:${(cy / 12700).toFixed(2)}pt`)
      el.setAttribute('style', style)
    } else if (el.localName === 'docPr' && el.namespaceURI === NS.wp) {
      if (options.altText !== undefined) el.setAttribute('descr', options.altText)
      if (options.title !== undefined) el.setAttribute('title', options.title)
    }
  })
  markOwner(doc, node)
  return { op: 'resizeDrawing', cx, cy }
}

function partOf(doc: DocxDocument, node: Node): string {
  for (const story of doc.stories()) {
    if (doc.pkg.isParsed(story.part) && doc.pkg.getXml(story.part) === node.ownerDocument) return story.part
  }
  return doc.mainPart
}

function markOwner(doc: DocxDocument, node: Node): void {
  doc.pkg.markDirty(partOf(doc, node))
}

// ---------------------------------------------------------------------------
// Section breaks
// ---------------------------------------------------------------------------

export type SectionBreakType = 'nextPage' | 'continuous' | 'evenPage' | 'oddPage' | 'nextColumn'

/**
 * Insert a section break after a paragraph: the paragraph gets a copy of its section's
 * properties (page setup, header/footer references, columns...), and the following section
 * starts with `type`.
 */
export function insertSectionBreak(
  doc: DocxDocument,
  ref: ParagraphRef,
  type: SectionBreakType = 'nextPage'
): { op: 'insertSectionBreak'; sectionIndex: number; paraId: string } {
  const entry = doc.resolveParagraph(ref)
  if (entry.part.toLowerCase() !== doc.mainPart.toLowerCase() || entry.cell) {
    throw new DocxError(
      'Section breaks can only be inserted at body paragraphs of the main document',
      'unsupported-break'
    )
  }
  const existing = childW(entry.el, 'pPr')
  if (existing && childW(existing, 'sectPr'))
    throw new DocxError('The paragraph already ends a section', 'already-section-break')
  const section = doc.index().sections.find((item) => entry.index <= item.lastParagraphIndex)
  if (!section) throw new DocxError('No section found for the paragraph', 'section-not-found')
  const copy = section.sectPr.cloneNode(true) as Element
  for (const child of elementChildren(copy)) if (isW(child, 'sectPrChange')) copy.removeChild(child)
  // rsid attributes describe editing sessions of the original element; keep the copy neutral
  for (const attr of ['rsidR', 'rsidRPr', 'rsidDel', 'rsidSect']) copy.removeAttributeNS(NS.w, attr)
  const pPr =
    existing ?? (entry.el.insertBefore(createW(entry.el.ownerDocument, 'pPr'), entry.el.firstChild) as Element)
  setOrderedChild(pPr, copy, PPR_ORDER)
  setOrderedChild(section.sectPr, createW(section.sectPr.ownerDocument, 'type', { val: type }), SECTPR_ORDER)
  const paraId = doc.ensureParaId(entry)
  doc.touch(doc.mainPart)
  const sectionIndex = doc.index().sections.findIndex((item) => item.sectPr === copy)
  return { op: 'insertSectionBreak', sectionIndex, paraId }
}

// ---------------------------------------------------------------------------
// Paragraph insertion at block positions
// ---------------------------------------------------------------------------

export type TableRef = string | { tableIndex: number; part?: string }

export type BlockPosition =
  | { after: ParagraphRef }
  | { before: ParagraphRef }
  | { afterTable: TableRef }
  | { beforeTable: TableRef }
  /** 'body' or a story part name (header/footer). */
  | { atStartOf: string }
  | { atEndOf: string }

export function resolveTable(doc: DocxDocument, ref: TableRef): { el: Element; part: string } {
  if (typeof ref === 'string') {
    const node = resolveHandle(doc, ref)?.[0] as Element | undefined
    if (!node || !isW(node, 'tbl')) throw new DocxError(`Table handle ${ref} not found`, 'table-not-found')
    return { el: node, part: partOf(doc, node) }
  }
  const table = getTableEntry(doc, ref.tableIndex, ref.part)
  return { el: table.el, part: table.part }
}

function insertAtPosition(doc: DocxDocument, position: BlockPosition, el: Element): { part: string; node: Element } {
  let parent: Element
  let before: Node | null
  let part: string
  if ('after' in position || 'before' in position) {
    const entry = doc.resolveParagraph('after' in position ? position.after : position.before)
    parent = entry.el.parentNode as Element
    before = 'after' in position ? entry.el.nextSibling : entry.el
    part = entry.part
  } else if ('afterTable' in position || 'beforeTable' in position) {
    const table = resolveTable(doc, 'afterTable' in position ? position.afterTable : position.beforeTable)
    parent = table.el.parentNode as Element
    before = 'afterTable' in position ? table.el.nextSibling : table.el
    part = table.part
  } else {
    const target = 'atStartOf' in position ? position.atStartOf : position.atEndOf
    part = target === 'body' ? doc.mainPart : doc.pkg.partName(target)
    parent = target === 'body' ? doc.body : (doc.pkg.getXml(part).documentElement as Element)
    const blocks = elementChildren(parent).filter((child) => !isW(child, 'sectPr'))
    if ('atStartOf' in position) before = blocks[0] ?? childW(parent, 'sectPr')
    else before = childW(parent, 'sectPr')
  }
  const owner = parent.ownerDocument
  const node = el.ownerDocument === owner ? el : (owner?.importNode(el, true) as Element)
  parent.insertBefore(node, before)
  doc.touch(part)
  return { part, node }
}

export interface InsertParagraphAtOptions {
  /** Editor items for the content (text, marks, atoms by handle). */
  items?: EditorInlineItem[]
  text?: string
  styleId?: string
  tracked?: TrackedOptions
}

/** Insert a paragraph at a block position (after a table, at the start of a story, ...). */
export function insertParagraphAt(
  doc: DocxDocument,
  position: BlockPosition,
  options: InsertParagraphAtOptions = {}
): { op: 'insertParagraphAt'; paraId: string; part: string } {
  const p = createW(doc.mainDom, 'p')
  const paraId = doc.newParaId()
  p.setAttributeNS(NS.w14, 'w14:paraId', paraId)
  const { part } = insertAtPosition(doc, position, p)
  const entry = doc.resolveParagraph(paraId)
  if (options.styleId) patchParagraphProps(entry.el, { styleId: options.styleId })
  if (options.tracked) {
    const pPr =
      childW(entry.el, 'pPr') ??
      (entry.el.insertBefore(createW(entry.el.ownerDocument, 'pPr'), entry.el.firstChild) as Element)
    const rPr = childW(pPr, 'rPr') ?? setOrderedChild(pPr, createW(entry.el.ownerDocument, 'rPr'), PPR_ORDER)
    rPr.insertBefore(
      createRevisionWrapper(entry.el.ownerDocument, 'ins', doc.newNumericId(), options.tracked),
      rPr.firstChild
    )
  }
  const items = options.items ?? (options.text ? [{ type: 'text' as const, text: options.text, marks: {} }] : [])
  if (items.length) applyParagraphEdit(doc, paraId, items, { tracked: options.tracked })
  doc.pkg.markDirty(part)
  return { op: 'insertParagraphAt', paraId, part }
}

// ---------------------------------------------------------------------------
// Whole-table replacement from the editor model
// ---------------------------------------------------------------------------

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
const TRPR_ORDER = [
  'cnfStyle',
  'divId',
  'gridBefore',
  'gridAfter',
  'wBefore',
  'wAfter',
  'cantSplit',
  'trHeight',
  'tblHeader',
  'tblCellSpacing',
  'jc',
  'hidden',
  'ins',
  'del',
  'trPrChange'
] as const

function ownedBy(node: Node | undefined, ancestor: Element): boolean {
  for (let cur = node?.parentNode ?? null; cur; cur = cur.parentNode) if (cur === ancestor) return true
  return false
}

function applyCellProps(tc: Element, cell: EditorTable['rows'][number]['cells'][number]): void {
  const dom = tc.ownerDocument
  let tcPr = childW(tc, 'tcPr')
  if (!tcPr) {
    tcPr = createW(dom, 'tcPr')
    tc.insertBefore(tcPr, tc.firstChild)
  }
  const set = (local: string, attrs: Record<string, string | number> | null) => {
    const existing = childW(tcPr as Element, local)
    if (attrs === null) {
      if (existing) tcPr?.removeChild(existing)
      return
    }
    setOrderedChild(tcPr as Element, createW(dom, local, attrs), TCPR_ORDER)
  }
  set('gridSpan', cell.gridSpan > 1 ? { val: cell.gridSpan } : null)
  if (cell.vMerge === null) set('vMerge', null)
  else
    setOrderedChild(
      tcPr,
      createW(dom, 'vMerge', cell.vMerge === 'restart' ? { val: 'restart' } : undefined),
      TCPR_ORDER
    )
  if (cell.width !== null && cell.width !== undefined) set('tcW', { w: cell.width, type: 'dxa' })
  if (cell.shading !== undefined) set('shd', cell.shading ? { val: 'clear', color: 'auto', fill: cell.shading } : null)
  if (cell.vAlign !== undefined) set('vAlign', cell.vAlign ? { val: cell.vAlign } : null)
}

interface PendingParagraph {
  paraId: string
  block: EditorParagraph
  isNew: boolean
}

function buildCellContent(
  doc: DocxDocument,
  tc: Element,
  blocks: EditorBlock[],
  pending: PendingParagraph[],
  tableEl: Element,
  options: { tracked?: TrackedOptions }
): void {
  const dom = tc.ownerDocument
  const wanted: Element[] = []
  for (const block of blocks) {
    if (block.type === 'paragraph') {
      let p: Element | null = null
      let isNew = false
      if (block.paraId) {
        try {
          const entry = doc.resolveParagraph(block.paraId)
          if (entry.el.ownerDocument === dom) p = entry.el
        } catch {
          p = null
        }
      }
      if (!p) {
        p = createW(dom, 'p')
        isNew = true
        p.setAttributeNS(
          NS.w14,
          'w14:paraId',
          block.paraId && /^[0-7][0-9A-F]{7}$/i.test(block.paraId) && !paraIdTaken(doc, block.paraId)
            ? block.paraId.toUpperCase()
            : doc.newParaId()
        )
      }
      wanted.push(p)
      pending.push({ paraId: p.getAttributeNS(NS.w14, 'paraId') as string, block, isNew })
    } else if (block.type === 'table') {
      const existing = block.handle ? (resolveHandle(doc, block.handle)?.[0] as Element | undefined) : undefined
      const nested = existing && isW(existing, 'tbl') && existing.ownerDocument === dom ? existing : createW(dom, 'tbl')
      rebuildTable(doc, nested, block, pending, options)
      wanted.push(nested)
    } else if (block.type === 'opaqueBlock') {
      const node = resolveHandle(doc, block.handle)?.[0] as Element | undefined
      if (node && node.ownerDocument === dom) wanted.push(node)
    }
  }
  const last = wanted[wanted.length - 1]
  if (!last || !isW(last, 'p')) {
    const p = createW(dom, 'p')
    p.setAttributeNS(NS.w14, 'w14:paraId', doc.newParaId())
    wanted.push(p)
  }
  for (const child of elementChildren(tc)) if (!isW(child, 'tcPr')) tc.removeChild(child)
  for (const el of wanted) tc.appendChild(el)
  void tableEl
}

function paraIdTaken(doc: DocxDocument, paraId: string): boolean {
  try {
    doc.resolveParagraph(paraId)
    return true
  } catch {
    return false
  }
}

function rebuildTable(
  doc: DocxDocument,
  tbl: Element,
  model: EditorTable,
  pending: PendingParagraph[],
  options: { tracked?: TrackedOptions }
): void {
  const dom = tbl.ownerDocument
  let tblPr = childW(tbl, 'tblPr')
  if (!tblPr) {
    tblPr = createW(dom, 'tblPr')
    tbl.insertBefore(tblPr, tbl.firstChild)
  }
  const style = childW(tblPr, 'tblStyle')
  if (model.styleId) {
    if (style) setWAttr(style, 'val', model.styleId)
    else tblPr.insertBefore(createW(dom, 'tblStyle', { val: model.styleId }), tblPr.firstChild)
  } else if (style && model.styleId === null) tblPr.removeChild(style)
  if (!childW(tblPr, 'tblW')) tblPr.appendChild(createW(dom, 'tblW', { w: 0, type: 'auto' }))
  let grid = childW(tbl, 'tblGrid')
  if (model.gridColumns.length) {
    const fresh = createW(dom, 'tblGrid')
    for (const width of model.gridColumns) fresh.appendChild(createW(dom, 'gridCol', { w: Math.round(width) }))
    if (grid) tbl.replaceChild(fresh, grid)
    else insertAfter(fresh, tblPr)
    grid = fresh
  } else if (!grid) {
    grid = createW(dom, 'tblGrid')
    insertAfter(grid, tblPr)
  }
  const rows: Element[] = []
  for (const rowModel of model.rows) {
    const existing = resolveHandle(doc, rowModel.handle)?.[0] as Element | undefined
    const tr =
      existing && isW(existing, 'tr') && (existing.parentNode === tbl || ownedBy(existing, tbl))
        ? existing
        : createW(dom, 'tr')
    const trPr = childW(tr, 'trPr')
    if (rowModel.header) {
      const props = trPr ?? (tr.insertBefore(createW(dom, 'trPr'), tr.firstChild) as Element)
      if (!childW(props, 'tblHeader')) setOrderedChild(props, createW(dom, 'tblHeader'), TRPR_ORDER)
    } else if (trPr && childW(trPr, 'tblHeader')) trPr.removeChild(childW(trPr, 'tblHeader') as Element)
    if (options.tracked && tr !== existing) {
      const props = childW(tr, 'trPr') ?? (tr.insertBefore(createW(dom, 'trPr'), tr.firstChild) as Element)
      setOrderedChild(props, createRevisionWrapper(dom, 'ins', doc.newNumericId(), options.tracked), TRPR_ORDER)
    }
    const cells: Element[] = []
    for (const cellModel of rowModel.cells) {
      const found = resolveHandle(doc, cellModel.handle)?.[0] as Element | undefined
      const tc = found && isW(found, 'tc') && ownedBy(found, tbl) ? found : createW(dom, 'tc')
      applyCellProps(tc, cellModel)
      buildCellContent(doc, tc, cellModel.blocks, pending, tbl, options)
      cells.push(tc)
    }
    for (const child of elementChildren(tr))
      if (isW(child, 'tc') || isW(child, 'sdt') || isW(child, 'customXml')) tr.removeChild(child)
    for (const tc of cells) tr.appendChild(tc)
    rows.push(tr)
  }
  for (const child of elementChildren(tbl))
    if (isW(child, 'tr') || isW(child, 'sdt') || isW(child, 'customXml')) tbl.removeChild(child)
  for (const tr of rows) tbl.appendChild(tr)
}

/**
 * Replace a whole table (structure, cell properties and cell content) from an editor-model
 * table. Rows, cells and paragraphs keep their original elements when their handles / paraIds are
 * reused, so unknown properties survive; paragraph content goes through applyParagraphEdit.
 */
export function replaceTableFromModel(
  doc: DocxDocument,
  ref: TableRef | null,
  model: EditorTable,
  options: { tracked?: TrackedOptions; insertAt?: BlockPosition } = {}
): { op: 'replaceTable'; handle: string; tableIndex: number; paraIds: string[] } {
  let tbl: Element
  let part: string
  if (ref !== null) {
    const found = resolveTable(doc, ref)
    tbl = found.el
    part = found.part
  } else {
    if (!options.insertAt) throw new DocxError('insertAt is required for a new table', 'invalid-argument')
    const inserted = insertAtPosition(doc, options.insertAt, createW(doc.mainDom, 'tbl'))
    tbl = inserted.node
    part = inserted.part
  }
  if (!model.rows.length) throw new DocxError('A table needs at least one row', 'invalid-argument')
  const pending: PendingParagraph[] = []
  rebuildTable(doc, tbl, model, pending, options)
  doc.touch(part)
  for (const item of pending) {
    const entry = doc.resolveParagraph(item.paraId)
    if (item.isNew) {
      const props = item.block.props
      if (props)
        patchParagraphProps(entry.el, { styleId: props.styleId ?? undefined, alignment: props.alignment ?? undefined })
    }
    applyParagraphEdit(doc, item.paraId, item.block.items, { tracked: options.tracked })
  }
  const tableIndex = doc.index(part).tables.findIndex((entry) => entry.el === tbl)
  return { op: 'replaceTable', handle: handleFor(doc, [tbl]), tableIndex, paraIds: pending.map((item) => item.paraId) }
}

// ---------------------------------------------------------------------------
// Numbering definitions
// ---------------------------------------------------------------------------

export type NumberingKind = 'bullet' | 'decimal' | 'multilevel' | 'chinese'

const BULLETS = ['•', '◦', '▪']

function levelDefs(kind: NumberingKind): Array<{ fmt: string; text: string }> {
  return Array.from({ length: 9 }, (_, i) => {
    if (kind === 'bullet') return { fmt: 'bullet', text: BULLETS[i % 3] }
    if (kind === 'decimal') return { fmt: 'decimal', text: `%${i + 1}.` }
    if (kind === 'multilevel') {
      return {
        fmt: 'decimal',
        text: `${Array.from({ length: i + 1 }, (_, k) => `%${k + 1}`).join('.')}${i === 0 ? '.' : ''}`
      }
    }
    if (i === 0) return { fmt: 'chineseCounting', text: '%1、' }
    if (i === 1) return { fmt: 'chineseCounting', text: '（%2）' }
    if (i === 2) return { fmt: 'decimal', text: '%3.' }
    if (i === 3) return { fmt: 'decimal', text: '（%4）' }
    return { fmt: 'lowerLetter', text: `%${i + 1}.` }
  })
}

/** Ensure a numbering definition (abstractNum + num) of the given kind exists; returns its numId. */
export function ensureNumbering(
  doc: DocxDocument,
  kind: NumberingKind,
  options: { reuse?: boolean } = {}
): { op: 'ensureNumbering'; numId: string; abstractNumId: string; created: boolean } {
  let part = doc.relatedPart(REL_TYPES.numbering)
  if (!part) {
    part = doc.pkg.hasPart('word/numbering.xml')
      ? doc.pkg.uniquePartName('word/numbering', 'xml', 2)
      : 'word/numbering.xml'
    const decls = Object.entries(WORD_NAMESPACE_DECLS)
      .filter(([prefix]) => ['w', 'r', 'mc', 'w14'].includes(prefix))
      .map(([prefix, uri]) => `xmlns:${prefix}="${uri}"`)
      .join(' ')
    doc.pkg.addRelatedPart(
      doc.mainPart,
      part,
      REL_TYPES.numbering,
      CONTENT_TYPES.numbering,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:numbering ${decls} mc:Ignorable="w14"></w:numbering>`
    )
  }
  const dom = doc.pkg.getXml(part)
  const root = dom.documentElement as Element
  const name = `EasyIdea ${kind}`
  const abstracts = elementChildren(root).filter((el) => isW(el, 'abstractNum'))
  const nums = elementChildren(root).filter((el) => isW(el, 'num'))
  if (options.reuse !== false) {
    const existing = abstracts.find((el) => {
      const nameEl = childW(el, 'name')
      return nameEl && wAttr(nameEl, 'val') === name
    })
    if (existing) {
      const id = wAttr(existing, 'abstractNumId') as string
      const num = nums.find((el) => {
        const ref = childW(el, 'abstractNumId')
        return ref && wAttr(ref, 'val') === id && !childW(el, 'lvlOverride')
      })
      if (num) return { op: 'ensureNumbering', numId: wAttr(num, 'numId') as string, abstractNumId: id, created: false }
    }
  }
  const abstractNumId = String(Math.max(-1, ...abstracts.map((el) => Number(wAttr(el, 'abstractNumId')) || 0)) + 1)
  const numId = String(Math.max(0, ...nums.map((el) => Number(wAttr(el, 'numId')) || 0)) + 1)
  const abstractNum = createW(dom, 'abstractNum', { abstractNumId })
  abstractNum.appendChild(
    createW(dom, 'multiLevelType', { val: kind === 'multilevel' ? 'multilevel' : 'hybridMultilevel' })
  )
  abstractNum.appendChild(createW(dom, 'name', { val: name }))
  levelDefs(kind).forEach((def, ilvl) => {
    const indent = kind === 'multilevel' ? 425 * (ilvl + 1) : 420 * (ilvl + 1)
    const hanging = kind === 'multilevel' ? 425 + ilvl * 142 : 420
    const lvl = createW(dom, 'lvl', { ilvl }, [
      createW(dom, 'start', { val: 1 }),
      createW(dom, 'numFmt', { val: def.fmt }),
      createW(dom, 'lvlText', { val: def.text }),
      createW(dom, 'lvlJc', { val: 'left' }),
      createW(dom, 'pPr', undefined, [createW(dom, 'ind', { left: indent, hanging })])
    ])
    abstractNum.appendChild(lvl)
  })
  root.insertBefore(abstractNum, nums[0] ?? childW(root, 'numIdMacAtCleanup'))
  const num = createW(dom, 'num', { numId }, [createW(dom, 'abstractNumId', { val: abstractNumId })])
  root.insertBefore(num, childW(root, 'numIdMacAtCleanup'))
  doc.touch(part)
  return { op: 'ensureNumbering', numId, abstractNumId, created: true }
}

// ---------------------------------------------------------------------------
// Fields
// ---------------------------------------------------------------------------

export type FieldSpec =
  | { kind: 'PAGE' | 'NUMPAGES' | 'SECTIONPAGES' }
  | { kind: 'REF' | 'PAGEREF'; bookmark: string; hyperlink?: boolean }
  | { kind: 'SEQ'; identifier: string; format?: string }
  | { kind: 'custom'; instr: string; result?: string }

function bookmarkText(doc: DocxDocument, name: string): string | null {
  for (const entry of doc.index().paragraphs) {
    const layout = computeLayout(entry.el, entry.fieldsIn)
    const start = layout.markers.find((marker) => marker.kind === 'bookmarkStart' && marker.name === name)
    if (!start) continue
    const end = layout.markers.find((marker) => marker.kind === 'bookmarkEnd' && marker.id === start.id)
    return layout.text.slice(start.offset, end ? end.offset : layout.text.length)
  }
  return null
}

function seqCountBefore(doc: DocxDocument, identifier: string, target: ParagraphEntry, offset: number): number {
  let count = 0
  const re = new RegExp(`^SEQ\\s+${identifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`, 'i')
  for (const entry of doc.index(target.part).paragraphs) {
    const layout = computeLayout(entry.el, entry.fieldsIn)
    for (const field of layout.fields) {
      if (!re.test(field.instr)) continue
      if (entry.index < target.index || (entry === target && field.start < offset)) count++
    }
    if (entry.index > target.index) break
  }
  return count
}

/** Insert a field (PAGE, NUMPAGES, REF, SEQ for captions, or a custom instruction) at an offset. */
export function insertField(
  doc: DocxDocument,
  at: { paragraph: ParagraphRef; offset?: number },
  spec: FieldSpec
): { op: 'insertField'; paraId: string; instr: string; result: string } {
  const entry = doc.resolveParagraph(at.paragraph)
  const base = computeLayout(entry.el, entry.fieldsIn)
  const offset = at.offset ?? base.text.length
  let instr: string
  let result: string
  switch (spec.kind) {
    case 'PAGE':
    case 'NUMPAGES':
    case 'SECTIONPAGES':
      instr = spec.kind
      result = '1'
      break
    case 'REF':
    case 'PAGEREF':
      instr = `${spec.kind} ${spec.bookmark}${spec.hyperlink === false ? '' : ' \\h'}`
      result = spec.kind === 'REF' ? (bookmarkText(doc, spec.bookmark) ?? 'Error! Reference source not found.') : '1'
      break
    case 'SEQ':
      instr = `SEQ ${spec.identifier} \\* ${spec.format ?? 'ARABIC'}`
      result = String(seqCountBefore(doc, spec.identifier, entry, offset) + 1)
      break
    default:
      instr = spec.instr
      result = spec.result ?? ''
  }
  const layout = isolateOffsets(entry.el, entry.fieldsIn, [offset])
  const position = boundaryPosition(layout, offset, 'left')
  const rPr = position.formatRun ? cloneRunProps(runProps(position.formatRun), { dropVertAlign: true }) : null
  const runs = fieldRuns(entry.el.ownerDocument, instr, result, rPr && rPr.firstChild ? rPr : null)
  for (const run of runs) position.parent.insertBefore(run, position.before)
  const paraId = doc.ensureParaId(entry)
  doc.pkg.markDirty(entry.part)
  return { op: 'insertField', paraId, instr, result }
}

// ---------------------------------------------------------------------------
// Cheap targeted getters
// ---------------------------------------------------------------------------

/** One paragraph block (props with numbering label, items) without building the whole model. */
export function getParagraphBlock(doc: DocxDocument, ref: ParagraphRef): EditorParagraph {
  const entry = doc.resolveParagraph(ref)
  return new EditorModelWalker(doc, entry.part).paragraphBlock(entry)
}

/** One table block. */
export function getTableBlock(doc: DocxDocument, ref: TableRef): EditorTable {
  const table = resolveTable(doc, ref)
  return new EditorModelWalker(doc, table.part).tableBlock(table.el)
}

/** Footnote or endnote stories. */
export function getNoteStories(doc: DocxDocument, kind: 'footnote' | 'endnote' = 'footnote'): EditorNote[] {
  const part = doc.relatedPart(kind === 'footnote' ? REL_TYPES.footnotes : REL_TYPES.endnotes)
  if (!part) return []
  return new EditorModelWalker(doc, part).notes()
}

/** Blocks of a header/footer (or other non-note) story part. */
export function getStoryBlocks(doc: DocxDocument, part: string): EditorBlock[] {
  const walker = new EditorModelWalker(doc, part)
  const blocks: EditorBlock[] = []
  walker.walk(doc.pkg.getXml(part).documentElement as Element, blocks)
  return blocks
}

/** Section summaries without header/footer text extraction. */
export function getSectionSummaries(doc: DocxDocument) {
  return listSections(doc, { includeText: false })
}

/** Comments (with anchors) — same as listComments, exported here for the editor API surface. */
export function getComments(doc: DocxDocument) {
  return listComments(doc)
}
