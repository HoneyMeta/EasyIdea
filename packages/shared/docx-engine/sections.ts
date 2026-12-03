/**
 * Sections: page setup, headers/footers per section and variant (default / first / even), page
 * number fields. Header/footer inheritance follows ECMA-376 §17.10.5: a section without its own
 * reference of a type inherits the previous section's.
 */
import type { DocxDocument } from './document'
import { DocxError } from './errors'
import { buildRunContent, cloneRunProps, createRun } from './inline'
import { computeLayout } from './layout'
import { imageRelIdsOf, isDrawingLike, type SectionEntry } from './model'
import { CONTENT_TYPES, REL_TYPES, relativeTarget } from './package'
import { getStyleSheet } from './styles'
import {
  childW,
  createW,
  docOf,
  type Document,
  type Element,
  elementChildren,
  isW,
  NS,
  nsAttr,
  onOff,
  setOrderedChild,
  setWAttr,
  wAttr,
  WORD_NAMESPACE_DECLS
} from './xml'

export type HeaderFooterKind = 'header' | 'footer'
export type HeaderFooterVariant = 'default' | 'first' | 'even'

export const SECTPR_ORDER = [
  'headerReference',
  'footerReference',
  'footnotePr',
  'endnotePr',
  'type',
  'pgSz',
  'pgMar',
  'paperSrc',
  'pgBorders',
  'lnNumType',
  'pgNumType',
  'cols',
  'formProt',
  'vAlign',
  'noEndnote',
  'titlePg',
  'textDirection',
  'bidi',
  'rtlGutter',
  'docGrid',
  'printerSettings',
  'sectPrChange'
] as const

export function normalizeVariant(value: string | undefined | null): HeaderFooterVariant {
  const v = String(value || 'default').toLowerCase()
  if (v === 'first' || v === 'title' || v === 'firstpage') return 'first'
  if (v === 'even' || v === 'evenpage') return 'even'
  if (v === 'default' || v === 'odd' || v === 'primary') return 'default'
  throw new DocxError(`Unknown header/footer variant "${value}"`, 'invalid-argument')
}

// ---------------------------------------------------------------------------
// Units
// ---------------------------------------------------------------------------

/** Convert a length to twips. Numbers are twips; strings accept mm, cm, in, pt, twip/tw, emu. */
export function toTwips(value: number | string): number {
  if (typeof value === 'number') return Math.round(value)
  const match = /^\s*(-?\d+(?:\.\d+)?)\s*(mm|cm|in|pt|twips?|tw|emu)?\s*$/i.exec(value)
  if (!match) throw new DocxError(`Invalid length "${value}"`, 'invalid-argument')
  const n = Number(match[1])
  switch ((match[2] || 'twip').toLowerCase()) {
    case 'mm':
      return Math.round((n * 1440) / 25.4)
    case 'cm':
      return Math.round((n * 1440) / 2.54)
    case 'in':
      return Math.round(n * 1440)
    case 'pt':
      return Math.round(n * 20)
    case 'emu':
      return Math.round(n / 635)
    default:
      return Math.round(n)
  }
}

export const PAPER_SIZES: Record<string, { width: number; height: number }> = {
  A3: { width: 16838, height: 23811 },
  A4: { width: 11906, height: 16838 },
  A5: { width: 8391, height: 11906 },
  B5: { width: 9978, height: 14173 },
  LETTER: { width: 12240, height: 15840 },
  LEGAL: { width: 12240, height: 20160 }
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export interface HeaderFooterRefInfo {
  relId: string
  partName: string
  /** Section that owns the reference (differs from the asked section when inherited). */
  fromSection: number
  inherited: boolean
}

export interface SectionInfo {
  sectionIndex: number
  firstParagraphIndex: number
  lastParagraphIndex: number
  breakType: string | null
  pageSize: { width: number | null; height: number | null; orientation: 'portrait' | 'landscape' }
  margins: Record<'top' | 'right' | 'bottom' | 'left' | 'header' | 'footer' | 'gutter', number | null>
  titlePage: boolean
  pageNumberFormat: string | null
  pageNumberStart: number | null
  headers: Record<HeaderFooterVariant, (HeaderFooterRefInfo & { text: string }) | null>
  footers: Record<HeaderFooterVariant, (HeaderFooterRefInfo & { text: string }) | null>
  /** w:cols: column count, spacing (twips), separator line and unequal widths (twips). */
  columns: SectionColumns | null
  /** w:docGrid: type (lines, linesAndChars, snapToChars) and line pitch (twips). */
  docGrid: { type: string | null; linePitch: number | null; charSpace: number | null } | null
}

export interface SectionColumns {
  count: number
  space: number | null
  separator: boolean
  equalWidth: boolean
  columns: Array<{ width: number | null; space: number | null }>
}

function readColumns(sectPr: Element): SectionColumns | null {
  const cols = childW(sectPr, 'cols')
  if (!cols) return null
  const columns = elementChildren(cols)
    .filter((el) => isW(el, 'col'))
    .map((el) => ({ width: numAttr(el, 'w'), space: numAttr(el, 'space') }))
  const equal = wAttr(cols, 'equalWidth')
  const equalWidth = equal === null ? !columns.length : !['0', 'false', 'off'].includes(equal)
  const count = equalWidth ? (numAttr(cols, 'num') ?? 1) : columns.length || (numAttr(cols, 'num') ?? 1)
  return {
    count: Math.max(1, count),
    space: numAttr(cols, 'space'),
    separator: ['1', 'true', 'on'].includes(wAttr(cols, 'sep') ?? ''),
    equalWidth,
    columns: equalWidth ? [] : columns
  }
}

function sections(doc: DocxDocument): SectionEntry[] {
  return doc.index().sections
}

function ownRefs(
  doc: DocxDocument,
  sectPr: Element,
  kind: HeaderFooterKind
): Map<HeaderFooterVariant, { relId: string; el: Element }> {
  const out = new Map<HeaderFooterVariant, { relId: string; el: Element }>()
  for (const el of elementChildren(sectPr)) {
    if (!isW(el, `${kind}Reference`)) continue
    const type = normalizeVariantSafe(wAttr(el, 'type'))
    const relId = nsAttr(el, NS.r, 'id') ?? nsAttr(el, NS.rStrict, 'id')
    if (type && relId) out.set(type, { relId, el })
  }
  void doc
  return out
}

function normalizeVariantSafe(value: string | null): HeaderFooterVariant | null {
  try {
    return normalizeVariant(value)
  } catch {
    return null
  }
}

function relPart(doc: DocxDocument, relId: string): string | null {
  const rels = doc.pkg.rels(doc.mainPart)
  const rel = rels.get(relId)
  if (!rel) return null
  const target = rels.targetPart(rel)
  return target && doc.pkg.hasPart(target) ? doc.pkg.partName(target) : null
}

/** Effective reference for a section (own or inherited). */
export function effectiveHeaderFooter(
  doc: DocxDocument,
  sectionIndex: number,
  kind: HeaderFooterKind,
  variant: HeaderFooterVariant
): HeaderFooterRefInfo | null {
  const list = sections(doc)
  for (let i = sectionIndex; i >= 0; i--) {
    const ref = ownRefs(doc, list[i].sectPr, kind).get(variant)
    if (ref) {
      const partName = relPart(doc, ref.relId)
      if (!partName) return null
      return { relId: ref.relId, partName, fromSection: i, inherited: i !== sectionIndex }
    }
  }
  return null
}

export function storyText(doc: DocxDocument, part: string): string {
  return doc
    .index(part)
    .paragraphs.map((entry) => computeLayout(entry.el, entry.fieldsIn).text)
    .join('\n')
}

function numAttr(el: Element | null, local: string): number | null {
  if (!el) return null
  const value = wAttr(el, local)
  return value !== null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null
}

export function listSections(doc: DocxDocument, options: { includeText?: boolean } = {}): SectionInfo[] {
  const includeText = options.includeText ?? true
  return sections(doc).map((section) => {
    const sectPr = section.sectPr
    const pgSz = childW(sectPr, 'pgSz')
    const pgMar = childW(sectPr, 'pgMar')
    const pgNumType = childW(sectPr, 'pgNumType')
    const width = numAttr(pgSz, 'w')
    const height = numAttr(pgSz, 'h')
    const orient = pgSz ? wAttr(pgSz, 'orient') : null
    const build = (kind: HeaderFooterKind) => {
      const out = {} as SectionInfo['headers']
      for (const variant of ['default', 'first', 'even'] as const) {
        const ref = effectiveHeaderFooter(doc, section.sectionIndex, kind, variant)
        out[variant] = ref ? { ...ref, text: includeText ? storyText(doc, ref.partName) : '' } : null
      }
      return out
    }
    return {
      sectionIndex: section.sectionIndex,
      firstParagraphIndex: section.firstParagraphIndex,
      lastParagraphIndex: section.lastParagraphIndex,
      breakType: childW(sectPr, 'type') ? wAttr(childW(sectPr, 'type') as Element, 'val') : null,
      pageSize: {
        width,
        height,
        orientation:
          orient === 'landscape' || (orient === null && width !== null && height !== null && width > height)
            ? 'landscape'
            : 'portrait'
      },
      margins: {
        top: numAttr(pgMar, 'top'),
        right: numAttr(pgMar, 'right'),
        bottom: numAttr(pgMar, 'bottom'),
        left: numAttr(pgMar, 'left'),
        header: numAttr(pgMar, 'header'),
        footer: numAttr(pgMar, 'footer'),
        gutter: numAttr(pgMar, 'gutter')
      },
      titlePage: onOff(childW(sectPr, 'titlePg')),
      pageNumberFormat: pgNumType ? wAttr(pgNumType, 'fmt') : null,
      pageNumberStart: numAttr(pgNumType, 'start'),
      headers: build('header'),
      footers: build('footer'),
      columns: readColumns(sectPr),
      docGrid: childW(sectPr, 'docGrid')
        ? {
            type: wAttr(childW(sectPr, 'docGrid') as Element, 'type'),
            linePitch: numAttr(childW(sectPr, 'docGrid'), 'linePitch'),
            charSpace: numAttr(childW(sectPr, 'docGrid'), 'charSpace')
          }
        : null
    }
  })
}

export function getHeaderFooter(
  doc: DocxDocument,
  sectionIndex: number,
  kind: HeaderFooterKind,
  variant: HeaderFooterVariant | string = 'default'
): {
  exists: boolean
  partName: string | null
  inherited: boolean
  fromSection: number | null
  text: string
  paragraphs: string[]
} {
  checkSectionIndex(doc, sectionIndex)
  const ref = effectiveHeaderFooter(doc, sectionIndex, kind, normalizeVariant(variant))
  if (!ref) return { exists: false, partName: null, inherited: false, fromSection: null, text: '', paragraphs: [] }
  const paragraphs = doc.index(ref.partName).paragraphs.map((entry) => computeLayout(entry.el, entry.fieldsIn).text)
  return {
    exists: true,
    partName: ref.partName,
    inherited: ref.inherited,
    fromSection: ref.fromSection,
    text: paragraphs.join('\n'),
    paragraphs
  }
}

function checkSectionIndex(doc: DocxDocument, index: number): void {
  const count = sections(doc).length
  if (!Number.isInteger(index) || index < 0 || index >= count) {
    throw new DocxError(`sectionIndex ${index} out of range (document has ${count} sections)`, 'section-not-found', {
      sectionCount: count
    })
  }
}

export function resolveSectionIndexes(doc: DocxDocument, scope: number | number[] | 'all' | undefined): number[] {
  const count = sections(doc).length
  if (scope === undefined || scope === 'all') return Array.from({ length: count }, (_, i) => i)
  const list = Array.isArray(scope) ? scope : [scope]
  for (const index of list) checkSectionIndex(doc, index)
  return [...new Set(list)].sort((a, b) => a - b)
}

// ---------------------------------------------------------------------------
// Writing headers/footers
// ---------------------------------------------------------------------------

const HDR_DECLS = Object.entries(WORD_NAMESPACE_DECLS)
  .map(([prefix, uri]) => `xmlns:${prefix}="${uri}"`)
  .join(' ')

function newHeaderFooterPart(
  doc: DocxDocument,
  kind: HeaderFooterKind,
  sourceXml?: string
): { partName: string; relId: string } {
  const partName = doc.pkg.uniquePartName(`word/${kind}`, 'xml')
  const root = kind === 'header' ? 'hdr' : 'ftr'
  const xml =
    sourceXml ??
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:${root} ${HDR_DECLS} mc:Ignorable="w14"><w:p/></w:${root}>`
  const relId = doc.pkg.addRelatedPart(
    doc.mainPart,
    partName,
    kind === 'header' ? REL_TYPES.header : REL_TYPES.footer,
    kind === 'header' ? CONTENT_TYPES.header : CONTENT_TYPES.footer,
    xml
  )
  // copy the source part's relationships (images in headers)
  return { partName, relId }
}

function cloneHeaderFooterPart(
  doc: DocxDocument,
  kind: HeaderFooterKind,
  sourcePart: string
): { partName: string; relId: string } {
  const created = newHeaderFooterPart(doc, kind, doc.pkg.getText(sourcePart))
  const sourceRels = doc.pkg.rels(sourcePart)
  const targetRels = doc.pkg.rels(created.partName)
  for (const rel of sourceRels.list()) {
    // keep ids identical so r:embed references stay valid
    const target =
      rel.targetMode === 'External'
        ? rel.target
        : relativeTarget(created.partName, sourceRels.targetPart(rel) as string)
    const id = targetRels.add(rel.type, target, rel.targetMode === 'External' ? 'External' : undefined)
    if (id !== rel.id) {
      const added = targetRels.get(id)
      added?.element.setAttribute('Id', rel.id)
    }
  }
  return created
}

function addReference(
  doc: DocxDocument,
  sectPr: Element,
  kind: HeaderFooterKind,
  variant: HeaderFooterVariant,
  relId: string
): void {
  const dom = sectPr.ownerDocument
  const existing = ownRefs(doc, sectPr, kind).get(variant)
  if (existing) {
    existing.el.setAttributeNS(NS.r, 'r:id', relId)
    return
  }
  const el = createW(dom, `${kind}Reference`, { type: variant })
  el.setAttributeNS(NS.r, 'r:id', relId)
  // references come first in sectPr; keep header refs before footer refs
  let ref: Element | null = null
  for (const child of elementChildren(sectPr)) {
    if (isW(child, 'headerReference') || isW(child, 'footerReference')) continue
    ref = child
    break
  }
  sectPr.insertBefore(el, ref)
}

function ensureTitlePage(sectPr: Element): boolean {
  const titlePg = childW(sectPr, 'titlePg')
  if (titlePg && onOff(titlePg)) return false
  if (titlePg) titlePg.parentNode?.removeChild(titlePg)
  setOrderedChild(sectPr, createW(sectPr.ownerDocument, 'titlePg'), SECTPR_ORDER)
  return true
}

function ensureEvenAndOdd(doc: DocxDocument, kindsTouched: HeaderFooterKind[]): boolean {
  const settings = doc.settingsDom()
  if (!settings?.documentElement) return false
  const root = settings.documentElement
  const existing = childW(root, 'evenAndOddHeaders')
  if (existing && onOff(existing)) return false
  if (existing) root.removeChild(existing)
  const el = createW(settings, 'evenAndOddHeaders')
  // place after w:mirrorMargins / before w:bookFoldRevPrinting... approximate: after zoom-related elements
  const anchor = elementChildren(root).find((child) =>
    [
      'bookFoldRevPrinting',
      'bookFoldPrinting',
      'bookFoldPrintingSheets',
      'drawingGridHorizontalSpacing',
      'defaultTabStop',
      'characterSpacingControl',
      'compat'
    ].includes(child.localName as string)
  )
  root.insertBefore(el, anchor ?? null)
  doc.touch(doc.relatedPart(REL_TYPES.settings) as string)
  // sections without an even header/footer previously showed the default one on even pages: keep that
  for (const kind of ['header', 'footer'] as const) {
    void kindsTouched
    for (const section of sections(doc)) {
      if (effectiveHeaderFooter(doc, section.sectionIndex, kind, 'even')) continue
      const def = effectiveHeaderFooter(doc, section.sectionIndex, kind, 'default')
      if (def) addReference(doc, section.sectPr, kind, 'even', def.relId)
    }
  }
  return true
}

export interface HeaderFooterContent {
  /** Plain text; lines become paragraphs. Placeholders {PAGE}, {NUMPAGES}, {SECTIONPAGES} become fields. */
  text: string
  align?: 'left' | 'center' | 'right' | 'both'
  /** Keep the first paragraph's properties and first run's formatting of the existing part (default true). */
  preserveFormatting?: boolean
  /**
   * Replace everything (old behaviour). By default drawings/images, equations and fields other
   * than page-number fields in the existing part are kept; only the text is replaced.
   */
  replaceAll?: boolean
}

export interface PreservedHeaderFooterItem {
  part: string
  kind: 'drawing' | 'field' | 'math'
  instr?: string
  imageRelIds?: string[]
  position: 'leading' | 'trailing'
}

export interface SetHeaderFooterOptions extends HeaderFooterContent {
  kind: HeaderFooterKind
  variant?: HeaderFooterVariant | string
  sectionIndexes?: number | number[] | 'all'
}

export interface HeaderFooterChangeSummary {
  op: string
  kind: HeaderFooterKind
  variant: HeaderFooterVariant
  requestedSectionIndexes: number[]
  appliedSectionIndexes: number[]
  partsWritten: string[]
  partsCreated: string[]
  exactSectionTargetVerified: boolean
  /** Items kept from the previous content (unless replaceAll). */
  preserved: PreservedHeaderFooterItem[]
}

export function fieldRuns(dom: Document | null, instr: string, cached: string, rPr: Element | null): Element[] {
  const clone = () => (rPr ? (rPr.cloneNode(true) as Element) : null)
  const instrEl = createW(dom, 'instrText')
  instrEl.setAttributeNS(NS.xml, 'xml:space', 'preserve')
  instrEl.appendChild(docOf(instrEl).createTextNode(` ${instr.trim()} `))
  return [
    createRun(dom, clone(), [createW(dom, 'fldChar', { fldCharType: 'begin' })]),
    createRun(dom, clone(), [instrEl]),
    createRun(dom, clone(), [createW(dom, 'fldChar', { fldCharType: 'separate' })]),
    createRun(dom, clone(), buildRunContent(dom, cached || '1')),
    createRun(dom, clone(), [createW(dom, 'fldChar', { fldCharType: 'end' })])
  ]
}

const PLACEHOLDER_RE = /\{(PAGE|NUMPAGES|SECTIONPAGES)\}/g

/** Runs for a line of header/footer text with field placeholders. */
export function runsWithPlaceholders(dom: Document | null, line: string, rPr: Element | null): Element[] {
  const out: Element[] = []
  let cursor = 0
  for (const match of line.matchAll(PLACEHOLDER_RE)) {
    const before = line.slice(cursor, match.index)
    if (before) out.push(createRun(dom, rPr ? (rPr.cloneNode(true) as Element) : null, buildRunContent(dom, before)))
    out.push(...fieldRuns(dom, match[1], '1', rPr))
    cursor = (match.index ?? 0) + match[0].length
  }
  const rest = line.slice(cursor)
  if (rest) out.push(createRun(dom, rPr ? (rPr.cloneNode(true) as Element) : null, buildRunContent(dom, rest)))
  return out
}

const PAGE_FIELD_RE = /^(PAGE|NUMPAGES|SECTIONPAGES)(?![A-Z])/i

/** Collect drawings / non-page fields / math of a story part, in document order. */
function collectPreservable(
  doc: DocxDocument,
  partName: string
): Array<{ nodes: Element[]; item: PreservedHeaderFooterItem }> {
  const out: Array<{ nodes: Element[]; item: PreservedHeaderFooterItem }> = []
  const usedRuns = new Set<Element>()
  for (const entry of doc.index(partName).paragraphs) {
    const layout = computeLayout(entry.el, entry.fieldsIn)
    for (const span of layout.spans) {
      const position: 'leading' | 'trailing' = layout.text.slice(0, span.start).trim() ? 'trailing' : 'leading'
      if (span.kind === 'object' && span.node) {
        const run = span.node.parentNode as Element
        if (usedRuns.has(run)) continue
        const onlyDrawings = elementChildren(run).every((child) => isW(child, 'rPr') || isDrawingLike(child))
        let node: Element = run
        if (!onlyDrawings) {
          node = run.cloneNode(false) as Element
          const rPr = childW(run, 'rPr')
          if (rPr) node.appendChild(rPr.cloneNode(true))
          node.appendChild(span.node)
        } else usedRuns.add(run)
        out.push({
          nodes: [node],
          item: { part: partName, kind: 'drawing', imageRelIds: imageRelIdsOf(node), position }
        })
      } else if (span.kind === 'math' && span.node) {
        out.push({ nodes: [span.node], item: { part: partName, kind: 'math', position } })
      } else if (
        (span.kind === 'field' || span.kind === 'fieldSimple') &&
        span.members &&
        !PAGE_FIELD_RE.test((span.instr ?? '').trim())
      ) {
        for (const member of span.members) usedRuns.add(member)
        out.push({
          nodes: [...span.members],
          item: { part: partName, kind: 'field', instr: (span.instr ?? '').trim(), position }
        })
      }
    }
  }
  return out
}

function writeContent(
  doc: DocxDocument,
  partName: string,
  kind: HeaderFooterKind,
  content: HeaderFooterContent
): PreservedHeaderFooterItem[] {
  const keep = content.replaceAll ? [] : collectPreservable(doc, partName)
  const dom = doc.pkg.getXml(partName)
  const root = dom.documentElement as Element
  const paragraphs = elementChildren(root).filter((el) => isW(el, 'p'))
  const preserve = content.preserveFormatting !== false
  let pPr: Element | null = null
  let rPr: Element | null = null
  if (preserve && paragraphs.length) {
    const firstWithText = paragraphs.find((p) => computeLayout(p).text.trim()) ?? paragraphs[0]
    pPr = childW(firstWithText, 'pPr')?.cloneNode(true) as Element | null
    const run = elementChildren(firstWithText).find((el) => isW(el, 'r') && childW(el, 't'))
    rPr = cloneRunProps(run ? childW(run, 'rPr') : null)
  }
  if (pPr) {
    for (const child of elementChildren(pPr))
      if (isW(child, 'sectPr') || isW(child, 'pPrChange')) pPr.removeChild(child)
  } else {
    const sheet = getStyleSheet(doc)
    const style = sheet.resolve(kind, 'paragraph') ?? sheet.get(kind === 'header' ? 'Header' : 'Footer')
    pPr = createW(dom, 'pPr')
    if (style) pPr.appendChild(createW(dom, 'pStyle', { val: style.id }))
  }
  if (content.align) {
    const existing = childW(pPr, 'jc')
    const jc = createW(dom, 'jc', { val: content.align })
    if (existing) pPr.replaceChild(jc, existing)
    else {
      const before = elementChildren(pPr).find((child) =>
        ['textDirection', 'textAlignment', 'outlineLvl', 'rPr'].includes(child.localName as string)
      )
      pPr.insertBefore(jc, before ?? null)
    }
  }
  // remove existing block content (keep sectPr-less unknown root children like w:sdt? replaced too)
  for (const child of elementChildren(root)) {
    if (isW(child, 'p') || isW(child, 'tbl') || isW(child, 'sdt') || isW(child, 'customXml')) root.removeChild(child)
  }
  const lines = content.text.replace(/\r\n?/g, '\n').split('\n')
  const created: Element[] = []
  for (const line of lines) {
    const p = createW(dom, 'p')
    p.setAttributeNS(NS.w14, 'w14:paraId', doc.newParaId())
    if (pPr && pPr.firstChild) p.appendChild(pPr.cloneNode(true))
    for (const run of runsWithPlaceholders(dom, line, rPr)) p.appendChild(run)
    root.appendChild(p)
    created.push(p)
  }
  const first = created[0]
  const lastParagraph = created[created.length - 1]
  const leadingAnchor = childW(first, 'pPr') ? (childW(first, 'pPr') as Element).nextSibling : first.firstChild
  for (const { nodes, item } of keep) {
    for (const node of nodes) {
      if (item.position === 'leading') first.insertBefore(node, leadingAnchor)
      else lastParagraph.appendChild(node)
    }
  }
  if (!root.getAttributeNS(NS.xmlns, 'w14')) root.setAttributeNS(NS.xmlns, 'xmlns:w14', NS.w14)
  doc.touch(partName)
  return keep.map(({ item }) => item)
}

/** Parts referenced by more than one section (for the given kind). */
function partUsers(
  doc: DocxDocument,
  kind: HeaderFooterKind,
  partName: string
): Array<{ section: number; variant: HeaderFooterVariant }> {
  const users: Array<{ section: number; variant: HeaderFooterVariant }> = []
  for (const section of sections(doc)) {
    for (const [variant, ref] of ownRefs(doc, section.sectPr, kind)) {
      if (relPart(doc, ref.relId)?.toLowerCase() === partName.toLowerCase())
        users.push({ section: section.sectionIndex, variant })
    }
  }
  return users
}

/** Set header/footer text for one or more sections; other variants and sections are untouched. */
export function setHeaderFooter(doc: DocxDocument, options: SetHeaderFooterOptions): HeaderFooterChangeSummary {
  const kind = options.kind
  const variant = normalizeVariant(options.variant)
  const requested = resolveSectionIndexes(doc, options.sectionIndexes ?? 'all')
  const created: string[] = []
  const written = new Set<string>()
  const list = sections(doc)
  if (variant === 'even') ensureEvenAndOdd(doc, [kind])
  // Snapshot effective references before changes so untouched sections keep what they showed.
  const before = list.map((section) => effectiveHeaderFooter(doc, section.sectionIndex, kind, variant))
  const targets = new Set(requested)
  const assigned = new Map<number, string>() // section → part written
  const preserved: PreservedHeaderFooterItem[] = []

  // Decide the part each requested section writes to.
  const sharedNew = new Map<string, string>() // old part → new part (requested sections sharing an inherited part)
  for (const index of requested) {
    const own = ownRefs(doc, list[index].sectPr, kind).get(variant)
    const ownPart = own ? relPart(doc, own.relId) : null
    if (ownPart) {
      const users = partUsers(doc, kind, ownPart)
      const inheritingUsers = list.filter(
        (section) => before[section.sectionIndex]?.partName.toLowerCase() === ownPart.toLowerCase()
      )
      const allTargeted =
        users.every((user) => targets.has(user.section) && user.variant === variant) &&
        inheritingUsers.every((section) => targets.has(section.sectionIndex))
      if (allTargeted) {
        assigned.set(index, ownPart)
        continue
      }
      const clone = cloneHeaderFooterPart(doc, kind, ownPart)
      created.push(clone.partName)
      addReference(doc, list[index].sectPr, kind, variant, clone.relId)
      assigned.set(index, clone.partName)
      continue
    }
    const inheritedPart = before[index]?.partName ?? ''
    let partName = sharedNew.get(inheritedPart)
    if (!partName) {
      const fresh = inheritedPart ? cloneHeaderFooterPart(doc, kind, inheritedPart) : newHeaderFooterPart(doc, kind)
      created.push(fresh.partName)
      partName = fresh.partName
      sharedNew.set(inheritedPart, partName)
    }
    const relId = doc.pkg
      .rels(doc.mainPart)
      .list()
      .find((rel) => relPart(doc, rel.id)?.toLowerCase() === partName?.toLowerCase())?.id as string
    addReference(doc, list[index].sectPr, kind, variant, relId)
    assigned.set(index, partName)
  }

  // Untargeted sections that relied on inheritance must keep showing what they showed before.
  for (const section of list) {
    if (targets.has(section.sectionIndex)) continue
    if (ownRefs(doc, section.sectPr, kind).get(variant)) continue
    const now = effectiveHeaderFooter(doc, section.sectionIndex, kind, variant)
    const was = before[section.sectionIndex]
    if ((now?.partName ?? null) === (was?.partName ?? null)) continue
    if (was) addReference(doc, section.sectPr, kind, variant, was.relId)
    else {
      const empty = newHeaderFooterPart(doc, kind)
      created.push(empty.partName)
      addReference(doc, section.sectPr, kind, variant, empty.relId)
    }
  }

  for (const index of requested) {
    if (variant === 'first') ensureTitlePage(list[index].sectPr)
    const partName = assigned.get(index) as string
    if (!written.has(partName)) {
      preserved.push(...writeContent(doc, partName, kind, options))
      written.add(partName)
    }
  }
  doc.pkg.markDirty(doc.mainPart)
  doc.invalidate()
  const applied = requested.filter((index) => {
    const ref = effectiveHeaderFooter(doc, index, kind, variant)
    return !!ref && !ref.inherited && written.has(ref.partName)
  })
  return {
    op: 'setHeaderFooter',
    kind,
    variant,
    requestedSectionIndexes: requested,
    appliedSectionIndexes: applied,
    partsWritten: [...written],
    partsCreated: created,
    exactSectionTargetVerified: applied.length === requested.length,
    preserved
  }
}

export interface PageNumberOptions {
  kind?: HeaderFooterKind
  variant?: HeaderFooterVariant | string
  sectionIndexes?: number | number[] | 'all'
  align?: 'left' | 'center' | 'right'
  /** Text template; default "{PAGE}". E.g. "第 {PAGE} 页 共 {NUMPAGES} 页". */
  template?: string
  /** w:pgNumType/@w:fmt (decimal, lowerRoman, upperRoman, lowerLetter, upperLetter, chineseCounting...). */
  numberFormat?: string
  /** Restart numbering at this value. */
  start?: number
  /** 'append' (default) adds a paragraph if no PAGE field exists; 'replace' replaces the content. */
  mode?: 'append' | 'replace'
}

function hasPageField(doc: DocxDocument, partName: string): boolean {
  return doc
    .index(partName)
    .paragraphs.some((entry) =>
      computeLayout(entry.el, entry.fieldsIn).fields.some((field) => /^PAGE\b/i.test(field.instr))
    )
}

export function insertPageNumber(
  doc: DocxDocument,
  options: PageNumberOptions = {}
): HeaderFooterChangeSummary & { skippedSections: number[] } {
  const kind = options.kind ?? 'footer'
  const variant = normalizeVariant(options.variant)
  const requested = resolveSectionIndexes(doc, options.sectionIndexes ?? 'all')
  const template = options.template ?? '{PAGE}'
  const align = options.align ?? 'center'
  const list = sections(doc)
  for (const index of requested) {
    const sectPr = list[index].sectPr
    if (options.numberFormat !== undefined || options.start !== undefined) {
      const pgNumType =
        childW(sectPr, 'pgNumType') ?? setOrderedChild(sectPr, createW(sectPr.ownerDocument, 'pgNumType'), SECTPR_ORDER)
      if (options.numberFormat) setWAttr(pgNumType, 'fmt', options.numberFormat)
      if (options.start !== undefined) setWAttr(pgNumType, 'start', options.start)
    }
  }
  if (options.mode === 'replace') {
    const summary = setHeaderFooter(doc, { kind, variant, sectionIndexes: requested, text: template, align })
    return { ...summary, op: 'insertPageNumber', skippedSections: [] }
  }
  // append mode: sections whose effective part has no PAGE field get a new paragraph
  const skipped: number[] = []
  const needing: number[] = []
  for (const index of requested) {
    const ref = effectiveHeaderFooter(doc, index, kind, variant)
    if (ref && hasPageField(doc, ref.partName)) skipped.push(index)
    else needing.push(index)
  }
  const summary: HeaderFooterChangeSummary = {
    op: 'insertPageNumber',
    kind,
    variant,
    requestedSectionIndexes: requested,
    appliedSectionIndexes: [...skipped],
    partsWritten: [],
    partsCreated: [],
    exactSectionTargetVerified: true,
    preserved: []
  }
  for (const index of needing) {
    const ref = effectiveHeaderFooter(doc, index, kind, variant)
    if (!ref) {
      const result = setHeaderFooter(doc, { kind, variant, sectionIndexes: [index], text: template, align })
      summary.partsCreated.push(...result.partsCreated)
      summary.partsWritten.push(...result.partsWritten)
      summary.appliedSectionIndexes.push(...result.appliedSectionIndexes)
      continue
    }
    if (summary.partsWritten.includes(ref.partName)) {
      summary.appliedSectionIndexes.push(index)
      continue
    }
    // shared part: appending affects all users of the part, which all lack a PAGE field
    const dom = doc.pkg.getXml(ref.partName)
    const root = dom.documentElement as Element
    const p = createW(dom, 'p')
    if (!root.getAttributeNS(NS.xmlns, 'w14')) root.setAttributeNS(NS.xmlns, 'xmlns:w14', NS.w14)
    p.setAttributeNS(NS.w14, 'w14:paraId', doc.newParaId())
    const sheet = getStyleSheet(doc)
    const style = sheet.resolve(kind, 'paragraph') ?? sheet.get(kind === 'header' ? 'Header' : 'Footer')
    const pPr = createW(dom, 'pPr')
    if (style) pPr.appendChild(createW(dom, 'pStyle', { val: style.id }))
    pPr.appendChild(createW(dom, 'jc', { val: align }))
    p.appendChild(pPr)
    for (const run of runsWithPlaceholders(dom, template, null)) p.appendChild(run)
    root.appendChild(p)
    doc.touch(ref.partName)
    summary.partsWritten.push(ref.partName)
    summary.appliedSectionIndexes.push(index)
  }
  summary.appliedSectionIndexes.sort((a, b) => a - b)
  summary.exactSectionTargetVerified = requested.every((index) => summary.appliedSectionIndexes.includes(index))
  doc.pkg.markDirty(doc.mainPart)
  return { ...summary, skippedSections: skipped }
}

// ---------------------------------------------------------------------------
// Page setup
// ---------------------------------------------------------------------------

export interface PageSetupOptions {
  sectionIndexes?: number | number[] | 'all'
  size?:
    | keyof typeof PAPER_SIZES
    | 'a4'
    | 'a3'
    | 'a5'
    | 'b5'
    | 'letter'
    | 'legal'
    | { width: number | string; height: number | string }
  orientation?: 'portrait' | 'landscape'
  margins?: Partial<Record<'top' | 'right' | 'bottom' | 'left' | 'header' | 'footer' | 'gutter', number | string>>
}

export function setPageSetup(
  doc: DocxDocument,
  options: PageSetupOptions
): { op: 'setPageSetup'; appliedSectionIndexes: number[] } {
  const indexes = resolveSectionIndexes(doc, options.sectionIndexes ?? 'all')
  const list = sections(doc)
  for (const index of indexes) {
    const sectPr = list[index].sectPr
    const dom = sectPr.ownerDocument
    if (options.size || options.orientation) {
      const pgSz = childW(sectPr, 'pgSz') ?? setOrderedChild(sectPr, createW(dom, 'pgSz'), SECTPR_ORDER)
      let width = numAttr(pgSz, 'w') ?? PAPER_SIZES.A4.width
      let height = numAttr(pgSz, 'h') ?? PAPER_SIZES.A4.height
      if (options.size) {
        const size =
          typeof options.size === 'string'
            ? PAPER_SIZES[options.size.toUpperCase()]
            : { width: toTwips(options.size.width), height: toTwips(options.size.height) }
        if (!size) throw new DocxError(`Unknown paper size ${String(options.size)}`, 'invalid-argument')
        width = size.width
        height = size.height
      }
      const orientation =
        options.orientation ?? (wAttr(pgSz, 'orient') === 'landscape' || width > height ? 'landscape' : 'portrait')
      if ((orientation === 'landscape' && width < height) || (orientation === 'portrait' && width > height)) {
        ;[width, height] = [height, width]
      }
      setWAttr(pgSz, 'w', width)
      setWAttr(pgSz, 'h', height)
      if (orientation === 'landscape') setWAttr(pgSz, 'orient', 'landscape')
      else if (pgSz.hasAttributeNS(NS.w, 'orient')) pgSz.removeAttributeNS(NS.w, 'orient')
    }
    if (options.margins) {
      const pgMar = childW(sectPr, 'pgMar') ?? setOrderedChild(sectPr, createW(dom, 'pgMar'), SECTPR_ORDER)
      const defaults = { top: 1440, right: 1800, bottom: 1440, left: 1800, header: 851, footer: 992, gutter: 0 }
      for (const key of Object.keys(defaults) as Array<keyof typeof defaults>) {
        const value = options.margins[key]
        if (value !== undefined) setWAttr(pgMar, key, toTwips(value))
        else if (wAttr(pgMar, key) === null) setWAttr(pgMar, key, defaults[key])
      }
    }
  }
  doc.pkg.markDirty(doc.mainPart)
  return { op: 'setPageSetup', appliedSectionIndexes: indexes }
}
