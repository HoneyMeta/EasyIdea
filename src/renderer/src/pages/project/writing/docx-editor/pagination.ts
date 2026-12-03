/**
 * Approximate print-layout pagination.
 *
 * The document is one ProseMirror column. Page boxes are drawn behind it; page gaps are widget
 * decorations whose height pushes the following content onto the next page box:
 *  - between blocks (break before a block),
 *  - inside a long paragraph, at the start of the first line that does not fit (display:block span),
 *  - inside the cells of a table row that crosses the page bottom: each cell continues on the next
 *    page (between its blocks, or at a line of a paragraph), with w:tblHeader rows repeated; a
 *    "cantSplit" row moves as a whole.
 * Content that cannot be split at all makes its page taller instead of adding empty pages.
 * Measurement removes all gap widgets, reads block geometry in one layout pass, computes the breaks
 * (honouring page breaks, section breaks, page-break-before and keep-with-next) and installs the new
 * widgets in one transaction. Between passes the old widgets are mapped through edits.
 */
import type { Node as PMNode } from '@tiptap/pm/model'
import { type EditorState, Plugin, PluginKey, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'

import type { HeaderFooterVariant, SectionModel } from './engine/types'
import { formatPageNumber, twipsToPx } from './units'

export const PAGE_GAP = 18

export interface PageBreak {
  /** Document position of the widget. */
  pos: number
  height: number
  kind: 'block' | 'inline' | 'cell'
  /** Index of the page that starts after this break. */
  pageIndex: number
  /** Table header rows repeated at the top of the continued cell (static copy, HTML). */
  header?: string
  headerHeight?: number
}

export interface PageBox {
  index: number
  sectionIndex: number
  /** Stage coordinates (unscaled px). */
  top: number
  width: number
  height: number
  marginTop: number
  marginBottom: number
  marginLeft: number
  marginRight: number
  headerDistance: number
  footerDistance: number
  /** Number shown by PAGE fields. */
  pageNumber: number
  pageNumberText: string
  /** First page of its section. */
  firstOfSection: boolean
  variant: HeaderFooterVariant
  headerStory?: string
  footerStory?: string
  /** Separator lines between columns (w:cols w:sep), page-local px. */
  columnRules?: Array<{ x: number; top: number; bottom: number }>
  /** Doc position range of the content on this page (approximate). */
  from: number
  to: number
  footnotes: string[]
}

export interface PaginationResult {
  pages: PageBox[]
  breaks: PageBreak[]
  /** Stage size (unscaled px). */
  width: number
  height: number
  /** Content column: left offset inside the stage and width. */
  contentLeft: number
  contentWidth: number
  /** Extra right padding for blocks of narrower sections. */
  sectionPadding: Map<number, number>
  ms: number
}

export interface SectionGeometry {
  index: number
  width: number
  height: number
  marginTop: number
  marginBottom: number
  marginLeft: number
  marginRight: number
  headerDistance: number
  footerDistance: number
  textWidth: number
  contentHeight: number
  breakType: SectionModel['breakType']
  model: SectionModel
}

export function sectionGeometry(section: SectionModel): SectionGeometry {
  const width = twipsToPx(section.pageWidth)
  const height = twipsToPx(section.pageHeight)
  const marginTop = twipsToPx(Math.abs(section.margins.top))
  const marginBottom = twipsToPx(Math.abs(section.margins.bottom))
  const marginLeft = twipsToPx(section.margins.left + (section.margins.gutter ?? 0))
  const marginRight = twipsToPx(section.margins.right)
  return {
    index: section.index,
    width,
    height,
    marginTop,
    marginBottom,
    marginLeft,
    marginRight,
    headerDistance: twipsToPx(section.margins.header),
    footerDistance: twipsToPx(section.margins.footer),
    textWidth: Math.max(80, width - marginLeft - marginRight),
    contentHeight: Math.max(80, height - marginTop - marginBottom),
    breakType: section.breakType,
    model: section
  }
}

/** Column layout shared by the page layer and the editor host. */
export function columnLayout(geometries: SectionGeometry[]): {
  contentLeft: number
  contentWidth: number
  width: number
} {
  const contentLeft = Math.max(...geometries.map((g) => g.marginLeft))
  const contentWidth = Math.max(...geometries.map((g) => g.textWidth))
  const width = Math.max(...geometries.map((g) => contentLeft - g.marginLeft + g.width), contentLeft + contentWidth)
  return { contentLeft, contentWidth, width }
}

// ---------------------------------------------------------------------------- plugin

interface PaginationState {
  decorations: DecorationSet
  breaks: PageBreak[]
  sectionPadding: Map<number, number>
  placements: BlockPlacement[]
}

/** A block of a multi-column section moved into column k > 1 and/or up to the column top. */
export interface BlockPlacement {
  pos: number
  left?: number
  marginTop?: number
}

interface ColumnGeometry {
  count: number
  /** Left edge and width of each column, px from the text column's left. */
  lefts: number[]
  widths: number[]
  separator: boolean
}

interface ColumnState {
  section: number
  geo: ColumnGeometry
  col: number
  /** Stage y where the columns start on the current page. */
  top: number
  /** Index of the first block of this column set on the current page. */
  start: number
  /** Bottom of each filled column. */
  bottoms: number[]
  /** Something already moved to a later column on this page. */
  jumped: boolean
}

function columnGeometryOf(geometry: SectionGeometry): ColumnGeometry | null {
  const columns = geometry.model.columns
  if (!columns || columns.count < 2) return null
  const lefts: number[] = []
  const widths: number[] = []
  if (columns.widths?.length && columns.widths.every((col) => col.width > 0)) {
    let x = 0
    for (const col of columns.widths) {
      lefts.push(x)
      widths.push(twipsToPx(col.width))
      x += twipsToPx(col.width) + twipsToPx(col.space ?? 0)
    }
  } else {
    const space = twipsToPx(columns.space ?? 720)
    const width = Math.max(40, (geometry.textWidth - space * (columns.count - 1)) / columns.count)
    for (let k = 0; k < columns.count; k++) {
      lefts.push(k * (width + space))
      widths.push(width)
    }
  }
  return { count: lefts.length, lefts, widths, separator: Boolean(columns.separator) }
}

export const paginationKey = new PluginKey<PaginationState>('docx-pagination')

function gapWidget(item: PageBreak): HTMLElement {
  const el = document.createElement(item.kind === 'inline' ? 'span' : 'div')
  el.className = `docx-page-gap docx-page-gap-${item.kind}`
  el.contentEditable = 'false'
  el.style.height = `${item.height.toFixed(2)}px`
  el.dataset.pageIndex = String(item.pageIndex)
  if (item.header && item.headerHeight) {
    // repeated table header at the bottom of the gap, i.e. at the top of the next page
    const header = document.createElement('div')
    header.className = 'docx-header-repeat'
    header.style.height = `${item.headerHeight.toFixed(2)}px`
    header.innerHTML = item.header
    el.appendChild(header)
  }
  return el
}

function buildDecorations(
  doc: PMNode,
  breaks: PageBreak[],
  sectionPadding: Map<number, number>,
  placements: BlockPlacement[]
): DecorationSet {
  const decorations: Decoration[] = breaks.map((item) =>
    Decoration.widget(item.pos, () => gapWidget(item), {
      side: -1,
      key: `gap-${item.kind}-${item.pos}-${item.height.toFixed(1)}${item.header ? '-h' : ''}`,
      ignoreSelection: true,
      marks: []
    })
  )
  // column placement of blocks (moved to column k / pulled up to the column top)
  const placed = new Map<number, { left?: number; marginTop: number }>()
  for (const item of placements) {
    const entry = placed.get(item.pos) ?? { marginTop: 0 }
    if (item.left !== undefined) entry.left = item.left
    if (item.marginTop) entry.marginTop += item.marginTop
    placed.set(item.pos, entry)
  }
  if (sectionPadding.size || placed.size) {
    let section = 0
    doc.forEach((node, offset) => {
      const styles: string[] = []
      const padding = sectionPadding.get(section)
      if (padding) {
        styles.push(node.type.name === 'table' ? `max-width:calc(100% - ${padding}px)` : `padding-right:${padding}px`)
      }
      const place = placed.get(offset)
      if (place?.left) styles.push('position:relative', `left:${place.left.toFixed(2)}px`)
      if (place?.marginTop) styles.push(`margin-top:${place.marginTop.toFixed(2)}px`)
      if (styles.length) decorations.push(Decoration.node(offset, offset + node.nodeSize, { style: styles.join(';') }))
      if (node.type.name === 'paragraph' && node.attrs.sectionIndex !== null && node.attrs.sectionIndex !== undefined) {
        section = node.attrs.sectionIndex + 1
      }
    })
  }
  return DecorationSet.create(doc, decorations)
}

interface PaginationMeta {
  breaks: PageBreak[]
  sectionPadding: Map<number, number>
  placements?: BlockPlacement[]
}

export function paginationPlugin(): Plugin<PaginationState> {
  return new Plugin<PaginationState>({
    key: paginationKey,
    state: {
      init: () => ({ decorations: DecorationSet.empty, breaks: [], sectionPadding: new Map(), placements: [] }),
      apply(tr: Transaction, value: PaginationState, _old: EditorState, state: EditorState): PaginationState {
        const meta = tr.getMeta(paginationKey) as PaginationMeta | undefined
        if (meta) {
          const placements = meta.placements ?? []
          return {
            breaks: meta.breaks,
            sectionPadding: meta.sectionPadding,
            placements,
            decorations: buildDecorations(state.doc, meta.breaks, meta.sectionPadding, placements)
          }
        }
        if (!tr.docChanged) return value
        return { ...value, decorations: value.decorations.map(tr.mapping, tr.doc) }
      }
    },
    props: {
      decorations: (state) => paginationKey.getState(state)?.decorations
    }
  })
}
// ---------------------------------------------------------------------------- measuring

interface BlockInfo {
  node: PMNode
  pos: number
  el: HTMLElement
  top: number
  bottom: number
  section: number
  keepNext: boolean
  pageBreakBefore: boolean
  /** Section-end paragraph: the section's break type applies after it. */
  endsSection: number | null
}

export interface PaginateInput {
  view: EditorView
  sections: SectionGeometry[]
  evenAndOddHeaders: boolean
  /** Resolved keep-with-next per paragraph (style chain). */
  keepNext(node: PMNode): boolean
  pageBreakBefore(node: PMNode): boolean
  /** Estimated footnote area height for the note ids referenced inside a block. */
  footnoteHeight?(noteIds: string[]): number
}

function blockFootnotes(node: PMNode): string[] {
  const ids: string[] = []
  node.descendants((child) => {
    if (child.type.name === 'docx_atom' && child.attrs.kind === 'footnoteRef' && child.attrs.data?.noteId) {
      ids.push(child.attrs.data.noteId)
    }
    return true
  })
  return ids
}

function pageBreakAtoms(node: PMNode, pos: number): number[] {
  const out: number[] = []
  if (node.type.name !== 'paragraph') return out
  node.forEach((child, offset) => {
    if (child.type.name === 'docx_inline' && child.attrs.kind === 'break' && child.attrs.data?.breakType === 'page') {
      out.push(pos + 1 + offset + child.nodeSize)
    }
  })
  return out
}

/** Clear gap widgets so the next measurement sees the unpaginated flow. */
export function clearPagination(view: EditorView, sectionPadding?: Map<number, number>): void {
  const current = paginationKey.getState(view.state)
  const padding = sectionPadding ?? current?.sectionPadding ?? new Map<number, number>()
  const samePadding =
    !!current &&
    current.sectionPadding.size === padding.size &&
    [...padding].every(([key, value]) => current.sectionPadding.get(key) === value)
  if (current && !current.breaks.length && !current.placements.length && samePadding) return
  view.dispatch(
    view.state.tr
      .setMeta(paginationKey, { breaks: [], sectionPadding: padding, placements: [] })
      .setMeta('addToHistory', false)
  )
}

export function paginate(input: PaginateInput): PaginationResult {
  const started = performance.now()
  const { view, sections } = input
  const column = columnLayout(sections)
  const sectionPadding = new Map<number, number>()
  const columnGeometry = sections.map(columnGeometryOf)
  sections.forEach((geometry, index) => {
    // narrower sections, and multi-column sections measured at their column width
    const columns = columnGeometry[index]
    const padding = column.contentWidth - geometry.textWidth + (columns ? geometry.textWidth - columns.widths[0] : 0)
    if (padding > 1) sectionPadding.set(geometry.index, Math.round(padding))
  })
  clearPagination(view, sectionPadding)

  const dom = view.dom as HTMLElement
  const domRect = dom.getBoundingClientRect()
  const scale = dom.offsetHeight ? domRect.height / dom.offsetHeight : 1
  const firstSection = sections[0]
  // the editor column starts at the first page's top margin
  const flowOrigin = firstSection.marginTop

  const blocks: BlockInfo[] = []
  let sectionIndex = 0
  view.state.doc.forEach((node, offset) => {
    const el = view.nodeDOM(offset) as HTMLElement | null
    if (!el || !(el instanceof HTMLElement)) return
    const top = flowOrigin + el.offsetTop
    const endsSection =
      node.type.name === 'paragraph' && node.attrs.sectionIndex !== null ? (node.attrs.sectionIndex as number) : null
    blocks.push({
      node,
      pos: offset,
      el,
      top,
      bottom: top + el.offsetHeight,
      section: Math.min(sectionIndex, sections.length - 1),
      keepNext: input.keepNext(node),
      pageBreakBefore: input.pageBreakBefore(node),
      endsSection
    })
    if (endsSection !== null) sectionIndex = endsSection + 1
  })

  const pages: PageBox[] = []
  const breaks: PageBreak[] = []
  let shift = 0
  let geometry = sections[blocks[0]?.section ?? 0] ?? firstSection
  let pageTop = 0
  let contentBottom = pageTop + geometry.marginTop + geometry.contentHeight
  let pageFirstBlock = 0
  let pageFootnotes: string[] = []
  let footnoteReserve = 0

  const openPage = (sectionGeometry: SectionGeometry, from: number): void => {
    pages.push({
      index: pages.length,
      sectionIndex: sectionGeometry.index,
      top: pageTop,
      width: sectionGeometry.width,
      height: sectionGeometry.height,
      marginTop: sectionGeometry.marginTop,
      marginBottom: sectionGeometry.marginBottom,
      marginLeft: sectionGeometry.marginLeft,
      marginRight: sectionGeometry.marginRight,
      headerDistance: sectionGeometry.headerDistance,
      footerDistance: sectionGeometry.footerDistance,
      pageNumber: 0,
      pageNumberText: '',
      firstOfSection: false,
      variant: 'default',
      from,
      to: from,
      footnotes: []
    })
  }
  openPage(geometry, 0)

  /** Close the current page and open the next one; returns where the new page's content starts. */
  const turnPage = (nextGeometry: SectionGeometry, from: number): { contentTop: number; minGap: number } => {
    const current = pages[pages.length - 1]
    current.to = from
    current.footnotes = pageFootnotes
    const minGap = current.marginBottom + PAGE_GAP + nextGeometry.marginTop
    pageTop = current.top + current.height + PAGE_GAP
    geometry = nextGeometry
    contentBottom = pageTop + geometry.marginTop + geometry.contentHeight
    pageFootnotes = []
    footnoteReserve = 0
    openPage(geometry, from)
    return { contentTop: pageTop + geometry.marginTop, minGap }
  }

  /**
   * Gap widget height that moves content at `usedBottom` to the top of the next page. `slack`: margins
   * next to the widget that may sit in the page's bottom / top margin (paragraph spacing).
   */
  const gapTo = (turn: { contentTop: number; minGap: number }, usedBottom: number, slack = 0): number =>
    Math.max(turn.contentTop - usedBottom, turn.minGap - slack)

  /** The margins that meet above a block: the previous sibling's margin-bottom and its own margin-top. */
  const marginsAbove = (el: HTMLElement): { above: number; own: number } => {
    const own = parseFloat(getComputedStyle(el).marginTop) || 0
    const prevEl = el.previousElementSibling
    const above = prevEl instanceof HTMLElement ? parseFloat(getComputedStyle(prevEl).marginBottom) || 0 : 0
    return { above, own }
  }

  /**
   * Where to measure a page gap from when the gap widget goes right before `el` (border-box top
   * `top`). Paragraph spacing is collapsing margins and the widget separates them, so everything from
   * `el` on moves by the gap height + `extra` (= min(above, own)). After a natural break Word drops the
   * block's space before at the top of the new page; after a forced one (page/section break) it keeps it.
   */
  const gapFrom = (
    el: HTMLElement,
    top: number,
    keepSpaceBefore = false
  ): { y: number; extra: number; slack: number } => {
    const { above, own } = marginsAbove(el)
    const extra = Math.min(above, own)
    // the space after the last block may run into the bottom margin; a dropped space before too
    return { y: top + extra - (keepSpaceBefore ? own : 0), extra, slack: above + (keepSpaceBefore ? 0 : own) }
  }

  /**
   * margin-top that moves a block up by `jump` (negative) to a column top: it replaces the block's own
   * margin-top, which collapsed with the margin above it.
   */
  const jumpMargin = (el: HTMLElement, jump: number): number => {
    const { above, own } = marginsAbove(el)
    return jump + Math.max(0, own - above)
  }

  /** Close the current page and open the next one; returns the gap widget height. */
  const nextPage = (usedBottom: number, nextGeometry: SectionGeometry, from: number, slack = 0): number =>
    gapTo(turnPage(nextGeometry, from), usedBottom, slack)

  /** Content that cannot be split runs past the page bottom: make that page taller, not more pages. */
  const extendPage = (bottom: number): void => {
    const extra = bottom - contentBottom
    if (extra <= 0) return
    pages[pages.length - 1].height += extra
    contentBottom += extra
  }

  const reserveFootnotes = (ids: string[]): void => {
    if (!ids.length || !input.footnoteHeight) return
    const extra = input.footnoteHeight(ids)
    pageFootnotes.push(...ids)
    footnoteReserve += extra
    contentBottom -= extra
  }

  /**
   * Box of the content at `pos`: the glyph box for text; for an inline atom the box of what it shows
   * (an equation's MathML box, a picture), not its wrapper, whose line box follows the wrapper's font
   * (Cambria Math's is several lines tall).
   */
  const contentRect = (pos: number): { top: number; bottom: number; left: number } => {
    const after = view.state.doc.resolve(pos).nodeAfter
    if (after && !after.isText && after.isInline) {
      const dom = view.nodeDOM(pos)
      if (dom instanceof HTMLElement) {
        const inner = dom.querySelector('math, img') ?? dom
        const rect = inner.getBoundingClientRect()
        if (rect.height > 0) return { top: rect.top, bottom: rect.bottom, left: rect.left }
      }
    }
    return view.coordsAtPos(pos, 1)
  }

  const lineStartAt = (y: number, clientX = domRect.left + 2 * scale): { pos: number; lineTop: number } | null => {
    // y in flow coordinates (no widgets in the DOM while measuring)
    const clientY = domRect.top + (y - flowOrigin) * scale
    try {
      const hit = view.posAtCoords({ left: clientX, top: clientY })
      if (!hit) return null
      let pos = hit.pos
      let coords = contentRect(pos)
      // walk back to the start of the visual line (same line: the boxes overlap vertically)
      for (let guard = 0; guard < 400 && pos > 0; guard++) {
        const prev = contentRect(pos - 1)
        const sameLine = prev.bottom > coords.top + 2 * scale && prev.top < coords.bottom - 2 * scale
        if (!sameLine || prev.left > coords.left) break
        pos--
        coords = prev
      }
      return { pos, lineTop: flowOrigin + (coords.top - domRect.top) / scale }
    } catch {
      return null // nothing to hit-test (no layout): break between blocks instead
    }
  }

  const toFlow = (clientY: number): number => flowOrigin + (clientY - domRect.top) / scale
  const tableCache = new Map<number, RowMeasure[]>()
  const measureTable = (block: BlockInfo): RowMeasure[] => {
    let rows = tableCache.get(block.pos)
    if (rows) return rows
    rows = []
    const measured = rows
    block.node.forEach((rowNode, rowOffset) => {
      const rowPos = block.pos + 1 + rowOffset
      const rowEl = view.nodeDOM(rowPos) as HTMLElement | null
      if (!rowEl || !(rowEl instanceof HTMLElement)) return
      const rect = rowEl.getBoundingClientRect()
      const cells: CellMeasure[] = []
      rowNode.forEach((cellNode, cellOffset) => {
        const cellPos = rowPos + 1 + cellOffset
        const td = view.nodeDOM(cellPos) as HTMLElement | null
        if (!td || !(td instanceof HTMLElement)) return
        const children: CellChild[] = []
        cellNode.forEach((child, childOffset) => {
          const childPos = cellPos + 1 + childOffset
          const el = view.nodeDOM(childPos) as HTMLElement | null
          if (!el || !(el instanceof HTMLElement)) return
          const childRect = el.getBoundingClientRect()
          children.push({
            node: child,
            pos: childPos,
            el,
            topU: toFlow(childRect.top),
            bottomU: toFlow(childRect.bottom)
          })
        })
        cells.push({ td, colspan: cellNode.attrs.colspan ?? 1, children })
      })
      measured.push({
        node: rowNode,
        el: rowEl,
        topU: toFlow(rect.top),
        bottomU: toFlow(rect.bottom),
        cells,
        header: Boolean(rowNode.attrs.props?.header)
      })
    })
    tableCache.set(block.pos, measured)
    return measured
  }

  /**
   * Break the first table row that crosses the page bottom: every cell continues on the next page
   * (Word splits rows unless "cantSplit"); repeated header rows (w:tblHeader) are drawn at the top
   * of the continuation. Returns the new flow shift for what follows the row, or null.
   */
  const breakTableRow = (block: BlockInfo): number | null => {
    const rows = measureTable(block)
    const rowIndex = rows.findIndex((row) => row.bottomU + shift > contentBottom + 0.5)
    if (rowIndex < 0) return null
    const row = rows[rowIndex]
    if (!row.cells.length) return null
    const contentTop = (): number => pageTop + geometry.marginTop
    const rowTop = row.topU + shift
    const header = repeatedHeader(rows, rowIndex)
    let moveWhole =
      rowIndex > 0 &&
      rowTop > contentTop() + 2 &&
      Boolean(row.node.attrs.props?.cantSplit) &&
      row.bottomU - row.topU <= geometry.contentHeight
    const cellShift = row.cells.map(() => shift)
    const firstOnPage = row.cells.map(() => 0)
    const rowPadding = Math.max(
      0,
      row.bottomU - Math.max(...row.cells.map((cell) => cell.children[cell.children.length - 1]?.bottomU ?? row.topU))
    )
    let progressed = false
    for (let guard = 0; guard < 300; guard++) {
      const candidates: Array<{
        cell: number
        pos: number
        y: number
        extra?: number
        slack?: number
        child: number
        kind: PageBreak['kind']
      }> = []
      row.cells.forEach((cell, cellIndex) => {
        const cellOffset = cellShift[cellIndex]
        if (moveWhole) {
          const first = cell.children[0]
          if (first)
            candidates.push({ cell: cellIndex, pos: first.pos, y: first.topU + cellOffset, child: 0, kind: 'cell' })
          return
        }
        const childIndex = cell.children.findIndex(
          (child, index) => index >= firstOnPage[cellIndex] && child.bottomU + cellOffset > contentBottom + 0.5
        )
        if (childIndex < 0) return
        const child = cell.children[childIndex]
        const top = child.topU + cellOffset
        if (child.node.type.name === 'paragraph' && child.node.childCount && top < contentBottom - 2) {
          const tdRect = cell.td.getBoundingClientRect()
          const line = lineStartAt(contentBottom - cellOffset, tdRect.left + (tdRect.width > 12 ? 6 : 1) * scale)
          if (
            line &&
            line.pos > child.pos + 1 &&
            line.pos < child.pos + child.node.nodeSize &&
            line.lineTop + cellOffset > top + 1
          ) {
            candidates.push({
              cell: cellIndex,
              pos: line.pos,
              y: line.lineTop + cellOffset,
              child: childIndex,
              kind: 'inline'
            })
            return
          }
        }
        const atPageTop = childIndex === firstOnPage[cellIndex] && top <= contentTop() + 2
        if (!atPageTop) {
          const from = gapFrom(child.el, top)
          candidates.push({
            cell: cellIndex,
            pos: child.pos,
            y: from.y,
            extra: from.extra,
            slack: from.slack,
            child: childIndex,
            kind: 'cell'
          })
        }
      })
      if (!candidates.length) {
        if (!progressed && rowIndex > 0 && rowTop > contentTop() + 2 && !moveWhole) {
          // nothing in the row can be split: start the whole row on the next page
          moveWhole = true
          continue
        }
        break
      }
      const turn = turnPage(geometry, Math.min(...candidates.map((item) => item.pos)))
      const headerHeight = header ? header.height : 0
      for (const candidate of candidates) {
        const height = gapTo(turn, candidate.y, candidate.slack) + headerHeight
        breaks.push({
          pos: candidate.pos,
          height,
          kind: candidate.kind,
          pageIndex: pages.length - 1,
          header: header?.cells[candidate.cell],
          headerHeight: header ? headerHeight : undefined
        })
        cellShift[candidate.cell] += height + (candidate.extra ?? 0)
        firstOnPage[candidate.cell] = candidate.child
      }
      progressed = true
      moveWhole = false
      const rowBottom =
        Math.max(
          ...row.cells.map(
            (cell, cellIndex) => (cell.children[cell.children.length - 1]?.bottomU ?? row.topU) + cellShift[cellIndex]
          )
        ) + rowPadding
      if (rowBottom <= contentBottom + 0.5) break
    }
    if (!progressed) return null
    const rowBottom =
      Math.max(
        ...row.cells.map(
          (cell, cellIndex) => (cell.children[cell.children.length - 1]?.bottomU ?? row.topU) + cellShift[cellIndex]
        )
      ) + rowPadding
    // a cell that still overflows (content that cannot be split): that page grows
    if (rowBottom > contentBottom + 0.5) extendPage(rowBottom)
    return rowBottom - row.bottomU
  }

  // ---- multi-column sections (w:cols): blocks flow column 1 → column 2 → next page
  const placements: BlockPlacement[] = []
  // assigned from closures too: keep the declared type (no narrowing to null)
  let cols = null as ColumnState | null

  /** Close the column set on this page: record separator rules; returns the tallest column bottom. */
  const closeColumns = (state: ColumnState, flowBottom: number): number => {
    const bottom = Math.max(flowBottom, ...state.bottoms.filter((value) => Number.isFinite(value)))
    const used = state.col + 1
    if (state.geo.separator && used > 1) {
      const page = pages[pages.length - 1]
      page.columnRules ??= []
      for (let k = 1; k < used; k++) {
        const x = state.geo.lefts[k] - (state.geo.lefts[k] - (state.geo.lefts[k - 1] + state.geo.widths[k - 1])) / 2
        page.columnRules.push({ x: page.marginLeft + x, top: state.top - page.top, bottom: bottom - page.top })
      }
    }
    return bottom
  }

  /**
   * Balance the columns of a section that ends on this page with a continuous break (Word fills
   * them evenly) — only when nothing moved to another column yet.
   */
  const balanceColumns = (state: ColumnState, end: number): void => {
    const count = state.geo.count
    if (state.jumped || end - state.start < 2 || count < 2) return
    const first = blocks[state.start]
    const topY = first.top + shift
    const total = blocks[end - 1].bottom + shift - topY
    let tallest = 0
    for (let i = state.start; i < end; i++) tallest = Math.max(tallest, blocks[i].bottom - blocks[i].top)
    const limit = topY + Math.max(total / count, tallest) + 1
    let delta = 0
    for (let i = state.start; i < end; i++) {
      const item = blocks[i]
      const top = item.top + shift + delta
      const bottom = item.bottom + shift + delta
      if (bottom > limit && state.col < count - 1 && top > topY + 0.5) {
        state.bottoms[state.col] = top
        const jump = topY - top
        placements.push({ pos: item.pos, marginTop: jumpMargin(item.el, jump) })
        delta += jump
        state.col++
        state.jumped = true
      }
      if (state.col > 0) placements.push({ pos: item.pos, left: state.geo.lefts[state.col] })
    }
    shift += delta
  }

  /** The section of `index` is not this column set's: finish it (balance, room for the tallest). */
  const finishColumns = (index: number): void => {
    const state = cols
    if (!state) return
    cols = null
    const next = blocks[index]
    const continuous = next && (sections[next.section]?.breakType ?? 'nextPage') === 'continuous'
    if (!continuous) return
    balanceColumns(state, index)
    const flowBottom = blocks[index - 1].bottom + shift
    const bottom = closeColumns(state, flowBottom)
    if (bottom > flowBottom + 0.5) {
      const { above, own } = marginsAbove(next.el)
      const height = Math.max(0, bottom - flowBottom - Math.min(above, own))
      breaks.push({ pos: next.pos, height, kind: 'block', pageIndex: pages.length - 1 })
      shift += bottom - flowBottom
    }
  }

  const startColumns = (index: number): void => {
    const block = blocks[index]
    const geo = columnGeometry[block.section]
    cols = geo
      ? { section: block.section, geo, col: 0, top: block.top + shift, start: index, bottoms: [], jumped: false }
      : null
  }

  /** A page turned inside a column set: column 1 of the new page (close the old page first). */
  const restartColumns = (index: number): void => {
    if (!cols) return
    cols.col = 0
    cols.top = blocks[index].top + shift
    cols.start = index
    cols.bottoms = []
    cols.jumped = false
  }

  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index]
    const prev = blocks[index - 1]
    if (cols && cols.section !== block.section) finishColumns(index)
    // forced breaks before this block
    const sectionChanged = prev && prev.endsSection !== null
    const prevSection = prev ? sections[prev.section] : null
    const forced =
      index > 0 &&
      (block.pageBreakBefore ||
        (sectionChanged && (sections[block.section]?.breakType ?? 'nextPage') !== 'continuous' && prevSection !== null))
    if (forced) {
      if (cols) closeColumns(cols, block.top + shift)
      const from = gapFrom(block.el, block.top + shift, true)
      const height = nextPage(from.y, sections[block.section] ?? geometry, block.pos, from.slack)
      breaks.push({ pos: block.pos, height, kind: 'block', pageIndex: pages.length - 1 })
      shift += height + from.extra
      pageFirstBlock = index
      if (cols) restartColumns(index)
    } else if (sectionChanged) {
      geometry = sections[block.section] ?? geometry
    }
    if (!cols && columnGeometry[block.section]) startColumns(index)

    // inline page breaks inside the block
    for (const breakPos of pageBreakAtoms(block.node, block.pos)) {
      const coords = view.coordsAtPos(breakPos, -1)
      const y = flowOrigin + (coords.bottom - domRect.top) / scale + shift
      const height = nextPage(y, geometry, breakPos)
      breaks.push({ pos: breakPos, height, kind: 'inline', pageIndex: pages.length - 1 })
      shift += height
    }

    reserveFootnotes(blockFootnotes(block.node))
    // a drop cap floats into the next paragraph: it moves with that paragraph, never on its own
    if (block.node.attrs.props?.dropCap && blocks[index + 1]) {
      const state = cols as ColumnState | null
      if (state && state.col > 0) placements.push({ pos: block.pos, left: state.geo.lefts[state.col] })
      continue
    }
    const anchor = prev?.node.attrs.props?.dropCap ? prev : block
    let top = block.top + shift
    let bottom = block.bottom + shift
    let guard = 0
    while (bottom > contentBottom + 0.5 && guard++ < 500) {
      const state = cols as ColumnState | null
      if (state) {
        // in columns: whole blocks move to the next column, then to the next page (a block split
        // across columns cannot be drawn by one paragraph box)
        const firstInColumn = top <= state.top + 0.5
        if (!firstInColumn && state.col < state.geo.count - 1) {
          state.bottoms[state.col] = top
          const jump = state.top - top
          placements.push({ pos: anchor.pos, marginTop: jumpMargin(anchor.el, jump) })
          state.col++
          state.jumped = true
          if (anchor !== block) placements.push({ pos: anchor.pos, left: state.geo.lefts[state.col] })
          shift += jump
          top += jump
          bottom += jump
          continue
        }
        if (firstInColumn) {
          if (state.col === 0) extendPage(bottom)
          break // taller than a column: it overflows
        }
        closeColumns(state, top)
        const from = gapFrom(anchor.el, top)
        const height = nextPage(from.y, geometry, anchor.pos, from.slack)
        breaks.push({ pos: anchor.pos, height, kind: 'block', pageIndex: pages.length - 1 })
        shift += height + from.extra
        top += height + from.extra
        bottom += height + from.extra
        pageFirstBlock = index
        restartColumns(index)
        continue
      }
      const isFirstOnPage = index === pageFirstBlock && top <= pageTop + geometry.marginTop + 2
      if (block.node.type.name === 'paragraph' && block.node.childCount) {
        const line = lineStartAt(contentBottom - shift)
        if (line && line.lineTop + shift > top + 1 && line.pos > block.pos + 1) {
          const height = nextPage(line.lineTop + shift, geometry, line.pos)
          breaks.push({ pos: line.pos, height, kind: 'inline', pageIndex: pages.length - 1 })
          shift += height
          top = line.lineTop + shift
          bottom = block.bottom + shift
          pageFirstBlock = index
          continue
        }
      }
      if (block.node.type.name === 'table' && block.el.querySelector('tr')) {
        const rowShift = breakTableRow(block)
        if (rowShift !== null) {
          shift = rowShift
          bottom = block.bottom + shift
          pageFirstBlock = index
          continue
        }
      }
      if (isFirstOnPage) {
        // taller than a page and cannot be split: that page grows instead of spawning empty pages
        extendPage(bottom)
        break
      }
      // move the whole block (and a keep-with-next predecessor) to the next page
      let breakIndex = index
      if (
        prev &&
        (prev.keepNext || prev.node.attrs.props?.dropCap) &&
        index - 1 > pageFirstBlock &&
        prev.node.type.name === 'paragraph'
      )
        breakIndex = index - 1
      const target = blocks[breakIndex]
      const from = gapFrom(target.el, target.top + shift)
      const height = nextPage(from.y, geometry, target.pos, from.slack)
      breaks.push({ pos: target.pos, height, kind: 'block', pageIndex: pages.length - 1 })
      shift += height + from.extra
      top = block.top + shift
      bottom = block.bottom + shift
      pageFirstBlock = breakIndex
    }
    const state = cols as ColumnState | null
    if (state && state.col > 0) placements.push({ pos: block.pos, left: state.geo.lefts[state.col] })
  }
  if (cols) closeColumns(cols, (blocks[blocks.length - 1]?.bottom ?? 0) + shift)
  const last = pages[pages.length - 1]
  last.to = view.state.doc.content.size
  last.footnotes = pageFootnotes

  numberPages(pages, sections, input.evenAndOddHeaders)
  const height = last.top + last.height
  view.dispatch(
    view.state.tr.setMeta(paginationKey, { breaks, sectionPadding, placements }).setMeta('addToHistory', false)
  )
  return {
    pages,
    breaks,
    width: column.width,
    height,
    contentLeft: column.contentLeft,
    contentWidth: column.contentWidth,
    sectionPadding,
    ms: performance.now() - started
  }
}

interface CellChild {
  node: PMNode
  pos: number
  el: HTMLElement
  /** Flow coordinates without page gaps. */
  topU: number
  bottomU: number
}

interface CellMeasure {
  td: HTMLElement
  colspan: number
  children: CellChild[]
}

interface RowMeasure {
  node: PMNode
  el: HTMLElement
  topU: number
  bottomU: number
  cells: CellMeasure[]
  header: boolean
}

/**
 * Header rows (w:tblHeader) to repeat above a row continued on a new page: one static copy per
 * column of the broken row. Only when the header rows have the same cell layout as that row.
 */
function repeatedHeader(rows: RowMeasure[], rowIndex: number): { height: number; cells: string[] } | null {
  let count = 0
  while (count < rows.length && rows[count].header) count++
  if (!count || rowIndex < count) return null
  const target = rows[rowIndex]
  const headerRows = rows.slice(0, count)
  const sameLayout = headerRows.every(
    (row) =>
      row.cells.length === target.cells.length &&
      row.cells.every((cell, index) => cell.colspan === target.cells[index].colspan)
  )
  if (!sameLayout) return null
  const height = headerRows[headerRows.length - 1].bottomU - headerRows[0].topU
  if (height <= 0) return null
  const cells = target.cells.map((targetCell, cellIndex) => {
    const own = getComputedStyle(targetCell.td)
    return headerRows
      .map((row) => {
        const td = row.cells[cellIndex].td
        const style = getComputedStyle(td)
        const css = [
          `height:${(row.bottomU - row.topU).toFixed(2)}px`,
          `margin:0 -${own.paddingRight} 0 -${own.paddingLeft}`,
          `padding:${style.paddingTop} ${style.paddingRight} ${style.paddingBottom} ${style.paddingLeft}`,
          `background:${style.backgroundColor}`,
          `border-top:${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`,
          `border-bottom:${style.borderBottomWidth} ${style.borderBottomStyle} ${style.borderBottomColor}`,
          `text-align:${style.textAlign}`
        ]
        return `<div class="docx-header-repeat-cell" style="${css.join(';')}">${td.innerHTML}</div>`
      })
      .join('')
  })
  return { height, cells }
}
function numberPages(pages: PageBox[], sections: SectionGeometry[], evenAndOdd: boolean): void {
  let counter = 0
  let previousSection = -1
  for (const page of pages) {
    const section = sections[page.sectionIndex]?.model
    page.firstOfSection = page.sectionIndex !== previousSection
    if (page.firstOfSection && section?.pageNumberStart !== undefined) counter = section.pageNumberStart
    else counter++
    previousSection = page.sectionIndex
    page.pageNumber = counter
    page.pageNumberText = formatPageNumber(counter, section?.pageNumberFormat)
    let variant: HeaderFooterVariant = 'default'
    if (page.firstOfSection && section?.titlePage) variant = 'first'
    else if (evenAndOdd && counter % 2 === 0) variant = 'even'
    page.variant = variant
    if (section) {
      page.headerStory = variant === 'default' ? section.headers.default : section.headers[variant]
      page.footerStory = variant === 'default' ? section.footers.default : section.footers[variant]
    }
  }
}

/** Page index containing a stage y coordinate. */
export function pageAtY(pages: readonly PageBox[], y: number): number {
  let lo = 0
  let hi = pages.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (pages[mid].top <= y) lo = mid
    else hi = mid - 1
  }
  return Math.max(0, lo)
}

/** Page index containing a document position (by the page ranges). */
export function pageAtPos(pages: readonly PageBox[], pos: number): number {
  for (let index = pages.length - 1; index >= 0; index--) {
    if (pages[index].from <= pos) return index
  }
  return 0
}
