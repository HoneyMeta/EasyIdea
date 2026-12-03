/**
 * Typed, DOM-backed view of WordprocessingML stories.
 *
 * Nothing here copies document content: every view object holds the xmldom element it describes
 * and computes properties on demand, so edits made through the DOM are always reflected and
 * everything the engine does not understand stays in place untouched.
 *
 * Paragraph numbering (`paragraphIndex`): all `w:p` elements reachable through *block containers*
 * of a story — the body itself, table cells (row-major, cell order, nested tables in place),
 * block-level content controls (`w:sdt/w:sdtContent`) and block-level `w:customXml` — counted in
 * document order starting at 0. Paragraphs inside text boxes / shapes (`w:txbxContent`) are part
 * of their anchoring run's opaque drawing and are NOT counted.
 */
import { childW, type Element, elementChildren, isM, isW, NS, nsAttr, wAttr } from './xml'

export type StoryKind = 'document' | 'header' | 'footer' | 'footnotes' | 'endnotes' | 'comments'

/** Field state carried across paragraph boundaries (complex fields may span paragraphs). */
export interface FieldFrameState {
  phase: 'instr' | 'result'
  instr: string
}

export interface CellCoord {
  tableIndex: number
  rowIndex: number
  columnIndex: number
}

export interface ParagraphEntry {
  el: Element
  part: string
  /** Index among the paragraphs of the story (see module doc). */
  index: number
  cell?: CellCoord
  /** Section index (main document only). */
  sectionIndex: number
  /** Open complex fields at paragraph start. */
  fieldsIn: FieldFrameState[]
  /** For footnote/endnote/comment stories: the owning note/comment id. */
  ownerId?: string
}

export interface CellEntry {
  el: Element
  rowIndex: number
  columnIndex: number
  gridColumn: number
  gridSpan: number
  vMerge?: 'restart' | 'continue'
  paragraphs: ParagraphEntry[]
  /** Tables nested directly in this cell. */
  nestedTables: number[]
}

export interface RowEntry {
  el: Element
  cells: CellEntry[]
}

export interface TableEntry {
  el: Element
  part: string
  tableIndex: number
  depth: number
  parent?: CellCoord
  rows: RowEntry[]
  gridColumns: number
  /** paragraphIndex of the paragraph preceding the table in document order (-1 if none). */
  precedingParagraphIndex: number
}

export interface SectionEntry {
  sectPr: Element
  sectionIndex: number
  /** Paragraph carrying the sectPr in its pPr; undefined for the final body-level sectPr. */
  paragraph?: ParagraphEntry
  firstParagraphIndex: number
  lastParagraphIndex: number
}

export interface StoryIndex {
  part: string
  kind: StoryKind
  paragraphs: ParagraphEntry[]
  byElement: Map<Element, ParagraphEntry>
  tables: TableEntry[]
  sections: SectionEntry[]
}

const WRAPPER_RUN_CONTAINERS = new Set([
  'hyperlink',
  'smartTag',
  'customXml',
  'dir',
  'bdo',
  'sdt',
  'sdtContent',
  'fldSimple',
  'ins',
  'moveTo',
  'del',
  'moveFrom'
])

/** Advance a field stack across one paragraph (fldChar events in document order). */
export function advanceFieldState(paragraph: Element, stack: FieldFrameState[]): FieldFrameState[] {
  const out = stack.map((frame) => ({ ...frame }))
  const visit = (node: Element): void => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (!isW(child)) continue
      const local = child.localName as string
      if (local === 'r') {
        for (let item = child.firstChild; item; item = item.nextSibling) {
          if (!isW(item)) continue
          if (item.localName === 'fldChar') {
            const type = wAttr(item, 'fldCharType')
            if (type === 'begin') out.push({ phase: 'instr', instr: '' })
            else if (type === 'separate' && out.length) out[out.length - 1].phase = 'result'
            else if (type === 'end' && out.length) out.pop()
          } else if ((item.localName === 'instrText' || item.localName === 'delInstrText') && out.length) {
            out[out.length - 1].instr += item.textContent || ''
          }
        }
      } else if (WRAPPER_RUN_CONTAINERS.has(local)) {
        visit(child)
      }
    }
  }
  visit(paragraph)
  return out
}

function gridSpanOf(tc: Element): number {
  const tcPr = childW(tc, 'tcPr')
  const span = tcPr ? childW(tcPr, 'gridSpan') : null
  const value = span ? Number(wAttr(span, 'val')) : 1
  return Number.isFinite(value) && value > 0 ? value : 1
}

function vMergeOf(tc: Element): 'restart' | 'continue' | undefined {
  const tcPr = childW(tc, 'tcPr')
  const vMerge = tcPr ? childW(tcPr, 'vMerge') : null
  if (!vMerge) return undefined
  return wAttr(vMerge, 'val') === 'restart' ? 'restart' : 'continue'
}

function gridBeforeOf(tr: Element): number {
  const trPr = childW(tr, 'trPr')
  const before = trPr ? childW(trPr, 'gridBefore') : null
  const value = before ? Number(wAttr(before, 'val')) : 0
  return Number.isFinite(value) && value > 0 ? value : 0
}

/** Rows of a table, looking through row-level content controls / customXml. */
export function tableRows(tbl: Element): Element[] {
  const rows: Element[] = []
  const visit = (node: Element): void => {
    for (const child of elementChildren(node)) {
      if (isW(child, 'tr')) rows.push(child)
      else if (isW(child, 'sdt')) {
        const content = childW(child, 'sdtContent')
        if (content) visit(content)
      } else if (isW(child, 'customXml')) visit(child)
    }
  }
  visit(tbl)
  return rows
}

/** Cells of a row, looking through cell-level content controls / customXml. */
export function rowCells(tr: Element): Element[] {
  const cells: Element[] = []
  const visit = (node: Element): void => {
    for (const child of elementChildren(node)) {
      if (isW(child, 'tc')) cells.push(child)
      else if (isW(child, 'sdt')) {
        const content = childW(child, 'sdtContent')
        if (content) visit(content)
      } else if (isW(child, 'customXml')) visit(child)
    }
  }
  visit(tr)
  return cells
}

/**
 * Build the paragraph/table/section index of a story. `roots` are the block containers
 * (w:body, w:hdr, each w:footnote, ...).
 */
export function buildStoryIndex(
  part: string,
  kind: StoryKind,
  roots: Array<{ el: Element; ownerId?: string }>
): StoryIndex {
  const index: StoryIndex = { part, kind, paragraphs: [], byElement: new Map(), tables: [], sections: [] }
  let fieldStack: FieldFrameState[] = []
  let sectionIndex = 0
  let sectionFirstParagraph = 0

  const addParagraph = (el: Element, cell: CellCoord | undefined, ownerId: string | undefined): void => {
    const entry: ParagraphEntry = {
      el,
      part,
      index: index.paragraphs.length,
      cell,
      sectionIndex,
      fieldsIn: fieldStack.length ? fieldStack.map((frame) => ({ ...frame })) : [],
      ownerId
    }
    index.paragraphs.push(entry)
    index.byElement.set(el, entry)
    if (el.firstChild) {
      fieldStack = hasFieldChars(el) ? advanceFieldState(el, fieldStack) : fieldStack
    }
    if (kind === 'document') {
      const pPr = childW(el, 'pPr')
      const sectPr = pPr ? childW(pPr, 'sectPr') : null
      if (sectPr) {
        index.sections.push({
          sectPr,
          sectionIndex,
          paragraph: entry,
          firstParagraphIndex: sectionFirstParagraph,
          lastParagraphIndex: entry.index
        })
        sectionIndex++
        sectionFirstParagraph = entry.index + 1
      }
    }
  }

  const walkBlocks = (container: Element, cell: CellCoord | undefined, depth: number, ownerId?: string): void => {
    for (let child = container.firstChild; child; child = child.nextSibling) {
      if (!isW(child)) continue
      switch (child.localName) {
        case 'p':
          addParagraph(child, cell, ownerId)
          break
        case 'tbl':
          walkTable(child, cell, depth, ownerId)
          break
        case 'sdt': {
          const content = childW(child, 'sdtContent')
          if (content) walkBlocks(content, cell, depth, ownerId)
          break
        }
        case 'customXml':
          walkBlocks(child, cell, depth, ownerId)
          break
        case 'sectPr':
          if (kind === 'document' && depth === 0) {
            index.sections.push({
              sectPr: child,
              sectionIndex,
              firstParagraphIndex: sectionFirstParagraph,
              lastParagraphIndex: index.paragraphs.length - 1
            })
          }
          break
        default:
          break
      }
    }
  }

  const walkTable = (tbl: Element, parent: CellCoord | undefined, depth: number, ownerId?: string): void => {
    const entry: TableEntry = {
      el: tbl,
      part,
      tableIndex: index.tables.length,
      depth,
      parent,
      rows: [],
      gridColumns: 0,
      precedingParagraphIndex: index.paragraphs.length - 1
    }
    index.tables.push(entry)
    if (parent) {
      const parentTable = index.tables[parent.tableIndex]
      parentTable?.rows[parent.rowIndex]?.cells[parent.columnIndex]?.nestedTables.push(entry.tableIndex)
    }
    const grid = childW(tbl, 'tblGrid')
    entry.gridColumns = grid ? elementChildren(grid).filter((el) => isW(el, 'gridCol')).length : 0
    tableRows(tbl).forEach((tr, rowIndex) => {
      const row: RowEntry = { el: tr, cells: [] }
      entry.rows.push(row)
      let gridColumn = gridBeforeOf(tr)
      rowCells(tr).forEach((tc, columnIndex) => {
        const gridSpan = gridSpanOf(tc)
        const cellEntry: CellEntry = {
          el: tc,
          rowIndex,
          columnIndex,
          gridColumn,
          gridSpan,
          vMerge: vMergeOf(tc),
          paragraphs: [],
          nestedTables: []
        }
        row.cells.push(cellEntry)
        gridColumn += gridSpan
        const coord: CellCoord = { tableIndex: entry.tableIndex, rowIndex, columnIndex }
        const before = index.paragraphs.length
        walkBlocks(tc, coord, depth + 1, ownerId)
        for (let i = before; i < index.paragraphs.length; i++) {
          const paragraph = index.paragraphs[i]
          if (paragraph.cell === coord) cellEntry.paragraphs.push(paragraph)
        }
      })
      entry.gridColumns = Math.max(entry.gridColumns, gridColumn)
    })
  }

  for (const root of roots) walkBlocks(root.el, undefined, 0, root.ownerId)
  return index
}

function hasFieldChars(p: Element): boolean {
  // fast pre-check: most paragraphs have no fields at all
  const stack: Element[] = [p]
  while (stack.length) {
    const node = stack.pop() as Element
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType !== 1) continue
      const el = child as Element
      if (isW(el, 'fldChar')) return true
      if (isW(el, 'r') || (isW(el) && WRAPPER_RUN_CONTAINERS.has(el.localName as string))) stack.push(el)
    }
  }
  return false
}

// ---------------------------------------------------------------------------
// Typed inline view
// ---------------------------------------------------------------------------

export type InlineNode =
  | { kind: 'run'; el: Element; content: RunContent[] }
  | { kind: 'hyperlink'; el: Element; relId: string | null; anchor: string | null; children: InlineNode[] }
  | { kind: 'fieldSimple'; el: Element; instr: string; children: InlineNode[] }
  | {
      kind: 'revision'
      el: Element
      type: 'ins' | 'del' | 'moveFrom' | 'moveTo'
      id: string | null
      author: string | null
      date: string | null
      children: InlineNode[]
    }
  | { kind: 'sdt'; el: Element; tag: string | null; alias: string | null; children: InlineNode[] }
  | { kind: 'container'; el: Element; name: string; children: InlineNode[] }
  | { kind: 'math'; el: Element; display: boolean }
  | { kind: 'commentRangeStart' | 'commentRangeEnd'; el: Element; id: string | null }
  | { kind: 'bookmarkStart'; el: Element; id: string | null; name: string | null }
  | { kind: 'bookmarkEnd'; el: Element; id: string | null }
  | { kind: 'opaque'; el: Element; name: string }

export type RunContent =
  | { kind: 'text'; el: Element; text: string; deleted: boolean }
  | { kind: 'tab' | 'break' | 'cr' | 'noBreakHyphen' | 'softHyphen'; el: Element; breakType?: string | null }
  | { kind: 'sym'; el: Element; font: string | null; char: string | null }
  | { kind: 'fieldChar'; el: Element; type: string | null }
  | { kind: 'instrText'; el: Element; text: string; deleted: boolean }
  | { kind: 'drawing'; el: Element; imageRelIds: string[]; extent: { cx: number; cy: number } | null; inline: boolean }
  | { kind: 'footnoteReference' | 'endnoteReference' | 'commentReference'; el: Element; id: string | null }
  | { kind: 'opaque'; el: Element; name: string }

const DRAWING_RUN_CHILDREN = new Set(['drawing', 'pict', 'object', 'embeddedObject', 'control'])

/** Image relationship ids referenced by a drawing-like element (DrawingML blips + VML imagedata). */
export function imageRelIdsOf(el: Element): string[] {
  const ids: string[] = []
  const stack: Element[] = [el]
  while (stack.length) {
    const node = stack.pop() as Element
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType !== 1) continue
      const childEl = child as Element
      if (childEl.localName === 'blip' || childEl.localName === 'svgBlip') {
        const embed = nsAttr(childEl, NS.r, 'embed') ?? nsAttr(childEl, NS.r, 'link')
        if (embed && !ids.includes(embed)) ids.push(embed)
      } else if (childEl.localName === 'imagedata') {
        const id = nsAttr(childEl, NS.r, 'id')
        if (id && !ids.includes(id)) ids.push(id)
      }
      stack.push(childEl)
    }
  }
  return ids
}

/** wp:extent of a w:drawing (EMU). */
export function drawingExtentOf(el: Element): { cx: number; cy: number } | null {
  const stack: Element[] = [el]
  while (stack.length) {
    const node = stack.pop() as Element
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType !== 1) continue
      const childEl = child as Element
      if (childEl.localName === 'extent' && childEl.namespaceURI === NS.wp) {
        return { cx: Number(childEl.getAttribute('cx')) || 0, cy: Number(childEl.getAttribute('cy')) || 0 }
      }
      if (childEl.localName === 'inline' || childEl.localName === 'anchor' || childEl.localName === 'drawing') {
        stack.push(childEl)
      } else if (
        childEl.localName === 'AlternateContent' ||
        childEl.localName === 'Choice' ||
        childEl.localName === 'Fallback'
      ) {
        stack.push(childEl)
      }
    }
  }
  return null
}

export function isDrawingLike(el: Element): boolean {
  if (isW(el) && DRAWING_RUN_CHILDREN.has(el.localName as string)) return true
  return el.namespaceURI === NS.mc && el.localName === 'AlternateContent'
}

function runContentOf(run: Element, deleted: boolean): RunContent[] {
  const out: RunContent[] = []
  for (const child of elementChildren(run)) {
    if (isW(child)) {
      switch (child.localName) {
        case 'rPr':
          continue
        case 't':
        case 'delText':
          out.push({
            kind: 'text',
            el: child,
            text: child.textContent || '',
            deleted: deleted || child.localName === 'delText'
          })
          continue
        case 'tab':
        case 'ptab':
          out.push({ kind: 'tab', el: child })
          continue
        case 'br':
          out.push({ kind: 'break', el: child, breakType: wAttr(child, 'type') })
          continue
        case 'cr':
          out.push({ kind: 'cr', el: child })
          continue
        case 'noBreakHyphen':
          out.push({ kind: 'noBreakHyphen', el: child })
          continue
        case 'softHyphen':
          out.push({ kind: 'softHyphen', el: child })
          continue
        case 'sym':
          out.push({ kind: 'sym', el: child, font: wAttr(child, 'font'), char: wAttr(child, 'char') })
          continue
        case 'fldChar':
          out.push({ kind: 'fieldChar', el: child, type: wAttr(child, 'fldCharType') })
          continue
        case 'instrText':
        case 'delInstrText':
          out.push({
            kind: 'instrText',
            el: child,
            text: child.textContent || '',
            deleted: deleted || child.localName === 'delInstrText'
          })
          continue
        case 'footnoteReference':
        case 'endnoteReference':
        case 'commentReference':
          out.push({ kind: child.localName, el: child, id: wAttr(child, 'id') })
          continue
        default:
          break
      }
    }
    if (isDrawingLike(child)) {
      out.push({
        kind: 'drawing',
        el: child,
        imageRelIds: imageRelIdsOf(child),
        extent: drawingExtentOf(child),
        inline: !hasDescendantLocal(child, 'anchor')
      })
      continue
    }
    out.push({ kind: 'opaque', el: child, name: child.nodeName })
  }
  return out
}

function hasDescendantLocal(el: Element, local: string): boolean {
  const stack: Element[] = [el]
  while (stack.length) {
    const node = stack.pop() as Element
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType !== 1) continue
      if ((child as Element).localName === local) return true
      stack.push(child as Element)
    }
  }
  return false
}

/** Typed inline tree of a paragraph (or any inline container). */
export function inlineNodesOf(container: Element, deleted = false): InlineNode[] {
  const out: InlineNode[] = []
  for (const child of elementChildren(container)) {
    if (isM(child, 'oMath') || isM(child, 'oMathPara')) {
      out.push({ kind: 'math', el: child, display: child.localName === 'oMathPara' })
      continue
    }
    if (!isW(child)) {
      out.push({ kind: 'opaque', el: child, name: child.nodeName })
      continue
    }
    switch (child.localName) {
      case 'pPr':
      case 'rPr':
      case 'sdtPr':
      case 'sdtEndPr':
      case 'smartTagPr':
      case 'customXmlPr':
        break
      case 'r':
        out.push({ kind: 'run', el: child, content: runContentOf(child, deleted) })
        break
      case 'hyperlink':
        out.push({
          kind: 'hyperlink',
          el: child,
          relId: nsAttr(child, NS.r, 'id'),
          anchor: wAttr(child, 'anchor'),
          children: inlineNodesOf(child, deleted)
        })
        break
      case 'fldSimple':
        out.push({
          kind: 'fieldSimple',
          el: child,
          instr: wAttr(child, 'instr') || '',
          children: inlineNodesOf(child, deleted)
        })
        break
      case 'ins':
      case 'del':
      case 'moveFrom':
      case 'moveTo':
        out.push({
          kind: 'revision',
          el: child,
          type: child.localName,
          id: wAttr(child, 'id'),
          author: wAttr(child, 'author'),
          date: wAttr(child, 'date'),
          children: inlineNodesOf(child, deleted || child.localName === 'del' || child.localName === 'moveFrom')
        })
        break
      case 'sdt': {
        const sdtPr = childW(child, 'sdtPr')
        const content = childW(child, 'sdtContent')
        out.push({
          kind: 'sdt',
          el: child,
          tag: sdtPr ? (childW(sdtPr, 'tag') ? wAttr(childW(sdtPr, 'tag') as Element, 'val') : null) : null,
          alias: sdtPr ? (childW(sdtPr, 'alias') ? wAttr(childW(sdtPr, 'alias') as Element, 'val') : null) : null,
          children: content ? inlineNodesOf(content, deleted) : []
        })
        break
      }
      case 'smartTag':
      case 'customXml':
      case 'dir':
      case 'bdo':
        out.push({ kind: 'container', el: child, name: child.localName, children: inlineNodesOf(child, deleted) })
        break
      case 'commentRangeStart':
      case 'commentRangeEnd':
        out.push({ kind: child.localName, el: child, id: wAttr(child, 'id') })
        break
      case 'bookmarkStart':
        out.push({ kind: 'bookmarkStart', el: child, id: wAttr(child, 'id'), name: wAttr(child, 'name') })
        break
      case 'bookmarkEnd':
        out.push({ kind: 'bookmarkEnd', el: child, id: wAttr(child, 'id') })
        break
      default:
        out.push({ kind: 'opaque', el: child, name: child.nodeName })
        break
    }
  }
  return out
}

/** Typed block tree of a container (body / cell / header ...). */
export type BlockNode =
  | { kind: 'paragraph'; el: Element; inlines: () => InlineNode[] }
  | {
      kind: 'table'
      el: Element
      rows: () => Array<{ el: Element; cells: Array<{ el: Element; blocks: () => BlockNode[] }> }>
    }
  | { kind: 'sdt'; el: Element; blocks: () => BlockNode[] }
  | { kind: 'sectionProperties'; el: Element }
  | { kind: 'opaque'; el: Element; name: string }

export function blockNodesOf(container: Element): BlockNode[] {
  const out: BlockNode[] = []
  for (const child of elementChildren(container)) {
    if (isW(child, 'p')) out.push({ kind: 'paragraph', el: child, inlines: () => inlineNodesOf(child) })
    else if (isW(child, 'tbl')) {
      out.push({
        kind: 'table',
        el: child,
        rows: () =>
          tableRows(child).map((tr) => ({
            el: tr,
            cells: rowCells(tr).map((tc) => ({ el: tc, blocks: () => blockNodesOf(tc) }))
          }))
      })
    } else if (isW(child, 'sdt')) {
      const content = childW(child, 'sdtContent')
      out.push({ kind: 'sdt', el: child, blocks: () => (content ? blockNodesOf(content) : []) })
    } else if (isW(child, 'sectPr')) out.push({ kind: 'sectionProperties', el: child })
    else if (isW(child, 'customXml')) out.push(...blockNodesOf(child))
    else if (isW(child, 'tblPr') || isW(child, 'tcPr')) continue
    else out.push({ kind: 'opaque', el: child, name: child.nodeName })
  }
  return out
}
