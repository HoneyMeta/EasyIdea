/**
 * Read APIs: plain text with a paragraph → range map, and a structural summary of the document.
 */
import { type CommentInfo, listComments } from './comments'
import type { DocxDocument } from './document'
import { type EquationInfo, listEquations } from './equations'
import { type ImageListItem, listImages } from './images'
import { computeLayout, hashText, OBJECT_CHAR, type ParagraphLayout } from './layout'
import type { ParagraphEntry, StoryKind } from './model'
import { listRevisions, type RevisionInfo } from './revisions'
import { listSections, type SectionInfo } from './sections'
import { getStyleSheet, Numbering, paragraphHeadingLevel, paragraphNumPr, paragraphStyleId } from './styles'

export interface PlainTextOptions {
  /** Include table paragraphs (default true). Cells are separated by "\t"? No: each cell paragraph is its own line. */
  includeTables?: boolean
  /** Append footnotes/endnotes after the body (default false). */
  includeNotes?: boolean
  /** Prepend/append header and footer text (default false). */
  includeHeadersFooters?: boolean
  /** Prefix list labels ("1.2 ") to numbered paragraphs (default false; offsets then refer to the label-free text). */
  includeListLabels?: boolean
  /** Replacement for inline objects (default U+FFFC, keeping offsets identical to edit offsets). */
  objectPlaceholder?: string
  /** Paragraph separator (default "\n"). */
  separator?: string
}

export interface ParagraphRange {
  part: string
  story: StoryKind
  paragraphIndex: number
  paraId: string | null
  /** Range of the paragraph text inside the returned string. */
  start: number
  end: number
}

export interface PlainTextResult {
  text: string
  paragraphs: ParagraphRange[]
}

export function getPlainText(doc: DocxDocument, options: PlainTextOptions = {}): PlainTextResult {
  const separator = options.separator ?? '\n'
  const placeholder = options.objectPlaceholder ?? OBJECT_CHAR
  const pieces: string[] = []
  const ranges: ParagraphRange[] = []
  let offset = 0
  const sheet = options.includeListLabels ? getStyleSheet(doc) : null
  const numbering = options.includeListLabels ? new Numbering(doc.numberingDom()) : null
  const emitStory = (part: string, kind: StoryKind) => {
    for (const entry of doc.index(part).paragraphs) {
      if (entry.cell && options.includeTables === false) continue
      const layout = computeLayout(entry.el, entry.fieldsIn)
      let text = placeholder === OBJECT_CHAR ? layout.text : layout.text.split(OBJECT_CHAR).join(placeholder)
      if (sheet && numbering && kind === 'document') {
        const numPr = paragraphNumPr(sheet, entry.el)
        const label = numPr ? numbering.next(numPr.numId, numPr.ilvl) : null
        if (label) text = `${label} ${text}`
      }
      if (pieces.length) {
        pieces.push(separator)
        offset += separator.length
      }
      ranges.push({
        part,
        story: kind,
        paragraphIndex: entry.index,
        paraId: doc.paraIdOf(entry.el),
        start: offset,
        end: offset + text.length
      })
      pieces.push(text)
      offset += text.length
    }
  }
  const stories = doc.stories()
  if (options.includeHeadersFooters)
    for (const story of stories) if (story.kind === 'header') emitStory(story.part, story.kind)
  emitStory(doc.mainPart, 'document')
  if (options.includeNotes) {
    for (const story of stories)
      if (story.kind === 'footnotes' || story.kind === 'endnotes') emitStory(story.part, story.kind)
  }
  if (options.includeHeadersFooters)
    for (const story of stories) if (story.kind === 'footer') emitStory(story.part, story.kind)
  return { text: pieces.join(''), paragraphs: ranges }
}

export interface ParagraphSummary {
  paraId: string | null
  paragraphIndex: number
  styleId: string | null
  styleName: string | null
  headingLevel: number | null
  numbering: { numId: string; ilvl: number; label: string | null } | null
  text: string
  hash: string
  sectionIndex: number
  cell?: { tableIndex: number; rowIndex: number; columnIndex: number }
  hasMath: boolean
  hasObjects: boolean
  fields: Array<{ instr: string; result: string }>
  /** Visible deleted text (tracked deletions) present in the paragraph. */
  deletedText?: string
}

export interface TableSummary {
  tableIndex: number
  depth: number
  rowCount: number
  columnCount: number
  precedingParagraphIndex: number
  parent?: { tableIndex: number; rowIndex: number; columnIndex: number }
  cells: Array<{
    rowIndex: number
    columnIndex: number
    gridColumn: number
    gridSpan: number
    vMerge?: 'restart' | 'continue'
    text: string
    paraIds: Array<string | null>
    hasEquation: boolean
  }>
}

export interface StructureOptions {
  /** Paging over paragraphs (tables/equations/etc. are always complete). */
  paragraphOffset?: number
  paragraphLimit?: number
  includeComments?: boolean
  includeRevisions?: boolean
  includeImages?: boolean
  includeEquations?: boolean
  includeSections?: boolean
  includeListLabels?: boolean
}

export interface DocumentStructure {
  paragraphCount: number
  paragraphs: ParagraphSummary[]
  tables: TableSummary[]
  equations: EquationInfo[]
  sections: SectionInfo[]
  comments: CommentInfo[]
  revisions: RevisionInfo[]
  images: ImageListItem[]
  headings: Array<{ paraId: string | null; paragraphIndex: number; level: number; text: string }>
}

export function getStructure(doc: DocxDocument, options: StructureOptions = {}): DocumentStructure {
  const index = doc.index()
  const sheet = getStyleSheet(doc)
  const numbering = options.includeListLabels === false ? null : new Numbering(doc.numberingDom())
  const layouts = new Map<Element, ParagraphLayout>()
  const layoutOf = (entry: ParagraphEntry): ParagraphLayout => {
    let layout = layouts.get(entry.el)
    if (!layout) {
      layout = computeLayout(entry.el, entry.fieldsIn)
      layouts.set(entry.el, layout)
    }
    return layout
  }
  const offset = options.paragraphOffset ?? 0
  const limit = options.paragraphLimit ?? Number.POSITIVE_INFINITY
  const paragraphs: ParagraphSummary[] = []
  const headings: DocumentStructure['headings'] = []
  for (const entry of index.paragraphs) {
    const layout = layoutOf(entry)
    const styleId = paragraphStyleId(entry.el)
    const headingLevel = paragraphHeadingLevel(sheet, entry.el)
    const numPr = paragraphNumPr(sheet, entry.el)
    const label = numPr && numbering ? numbering.next(numPr.numId, numPr.ilvl) : null
    if (headingLevel !== null && layout.text.trim()) {
      headings.push({
        paraId: doc.paraIdOf(entry.el),
        paragraphIndex: entry.index,
        level: headingLevel,
        text: layout.text
      })
    }
    if (entry.index < offset || paragraphs.length >= limit) continue
    const effectiveStyle = styleId ?? sheet.defaultStyle('paragraph')?.id ?? null
    const summary: ParagraphSummary = {
      paraId: doc.paraIdOf(entry.el),
      paragraphIndex: entry.index,
      styleId,
      styleName: sheet.get(effectiveStyle)?.name ?? null,
      headingLevel,
      numbering: numPr ? { ...numPr, label } : null,
      text: layout.text,
      hash: hashText(layout.text),
      sectionIndex: entry.sectionIndex,
      hasMath: layout.segs.some((seg) => seg.kind === 'math'),
      hasObjects: layout.segs.some((seg) => seg.kind === 'object'),
      fields: layout.fields.map((field) => ({ instr: field.instr, result: layout.text.slice(field.start, field.end) }))
    }
    if (entry.cell) summary.cell = { ...entry.cell }
    if (layout.deletedText) summary.deletedText = layout.deletedText
    paragraphs.push(summary)
  }
  const tables: TableSummary[] = index.tables.map((table) => ({
    tableIndex: table.tableIndex,
    depth: table.depth,
    rowCount: table.rows.length,
    columnCount: table.gridColumns,
    precedingParagraphIndex: table.precedingParagraphIndex,
    parent: table.parent ? { ...table.parent } : undefined,
    cells: table.rows.flatMap((row) =>
      row.cells.map((cell) => ({
        rowIndex: cell.rowIndex,
        columnIndex: cell.columnIndex,
        gridColumn: cell.gridColumn,
        gridSpan: cell.gridSpan,
        vMerge: cell.vMerge,
        text: cell.paragraphs.map((entry) => layoutOf(entry).text).join('\n'),
        paraIds: cell.paragraphs.map((entry) => doc.paraIdOf(entry.el)),
        hasEquation: cell.paragraphs.some((entry) => layoutOf(entry).segs.some((seg) => seg.kind === 'math'))
      }))
    )
  }))
  return {
    paragraphCount: index.paragraphs.length,
    paragraphs,
    tables,
    equations: options.includeEquations === false ? [] : listEquations(doc),
    sections: options.includeSections === false ? [] : listSections(doc),
    comments: options.includeComments === false ? [] : listComments(doc, layoutOf),
    revisions: options.includeRevisions === false ? [] : listRevisions(doc),
    images: options.includeImages === false ? [] : listImages(doc),
    headings
  }
}

type Element = ParagraphEntry['el']
