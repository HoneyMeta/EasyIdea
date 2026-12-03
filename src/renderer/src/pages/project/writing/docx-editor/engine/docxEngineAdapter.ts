/**
 * DocxEngineAdapter over the in-house OOXML engine (@shared/docx-engine).
 *
 * Translation rules between the engine's editor bridge and the editor model:
 * - Engine text spans carry *resolved* marks; the editor keeps *direct* formatting (difference from
 *   what the paragraph/character style chain gives). Write-back resolves again, so the engine only
 *   writes what differs from the inherited formatting.
 * - Paragraph props: the editor reads/writes the paragraph's direct w:pPr.
 * - Paragraphs without w14:paraId get an in-memory id; it is written into the XML only when that
 *   paragraph is written (so a no-op save stays byte-identical).
 * - Tracked changes: paragraphs with *new* revision marks are written with `tracked` (the engine
 *   produces w:ins/w:del itself); the paragraph is then reloaded so the editor gets revision ids.
 * - Drawings, equations, notes, fields and comments are created through the engine's dedicated APIs
 *   at a paragraph offset (`*At` methods), never as raw atoms.
 */
import {
  addComment,
  addFootnote,
  addHyperlink,
  editor,
  executeDocxAction,
  hydrateReviewTargets,
  insertEquation,
  insertImage,
  insertToc,
  listRevisions,
  mathmlToOmml,
  ommlToMathml,
  removeComment,
  replyToComment,
  resolveAllRevisions,
  resolveComment,
  resolveRevisionsByKey,
  restoreParagraphs,
  type ReviewTarget,
  type RevisionSnapshot,
  setHeaderFooter,
  setPageSetup,
  updateCommentText,
  updateToc,
  wordDate,
  writeReviewTargets
} from '@shared/docx-engine'
import type { DocxDocument, ParagraphRef } from '@shared/docx-engine/document'
import { DocxDocument as DocxDocumentClass } from '@shared/docx-engine/document'
import { REL_TYPES } from '@shared/docx-engine/package'
import { SECTPR_ORDER } from '@shared/docx-engine/sections'
import { ensureHeadingStyle, getStyleSheet, invalidateStyles, PPR_ORDER } from '@shared/docx-engine/styles'
import {
  childW,
  createW,
  type Element,
  elementChildren,
  ensureIgnorable,
  isW,
  type Node,
  NS,
  nsAttr,
  setOrderedChild,
  unwrapElement,
  walkElements,
  wAttr
} from '@shared/docx-engine/xml'

import { drawingDisplay } from './drawingDisplay'
import type {
  AtomData,
  AtomItem,
  AtomKind,
  BlockPosition,
  BorderSet,
  BorderSpec,
  CommentAnchorAt,
  CommentBody,
  CommentModel,
  DocxEngineAdapter,
  EditOptions,
  EditorBlock,
  EditorModel,
  EditorParagraph,
  EditorTable,
  EditorTableCell,
  EngineActionResult,
  EngineChangeSet,
  HeaderFooterVariant,
  InlineItem,
  InsertParagraphRequest,
  InsertPoint,
  NoteModel,
  NumberingInstance,
  NumberingLevelDef,
  ParagraphEdit,
  ParagraphProps,
  ParagraphSpacing,
  ReviewTargetMeta,
  RevisionInfo,
  RunMarks,
  SectionModel,
  StoryModel,
  StyleSummary,
  TextItem
} from './types'

type EMarks = editor.EditorMarks
type EItem = editor.EditorInlineItem
type EBlock = editor.EditorBlock

export interface EngineDoc {
  doc: DocxDocument
  /** Bytes of images added through addMedia but not yet placed. */
  pendingMedia: Map<string, { bytes: Uint8Array; contentType: string }>
  resolver: editor.PropsResolver
  /** In-memory paraIds of paragraphs that have no w14:paraId in the XML (yet). */
  virtualIds: Map<string, Element>
  virtualOf: WeakMap<Element, string>
}

const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  emf: 'image/emf',
  wmf: 'image/wmf',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  webp: 'image/webp'
}

const DRAWINGML_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main'

/** Image types a browser renders in an <img>. */
const BROWSER_IMAGE_RE = /^image\/(png|jpeg|gif|bmp|svg\+xml|webp)$/

const ALIGN_IN: Record<string, ParagraphProps['align']> = {
  left: 'left',
  start: 'left',
  center: 'center',
  right: 'right',
  end: 'right',
  both: 'both',
  justify: 'both',
  distribute: 'distribute'
}

function num(el: Element | null, attr: string): number | undefined {
  if (!el) return undefined
  const value = wAttr(el, attr)
  return value !== null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : undefined
}

/** A pct width ("100%", or fiftieths of a percent as in "5000") as a percentage. */
function pctWidth(value: string | null): number | undefined {
  if (!value) return undefined
  const percent = value.trim().endsWith('%') ? Number.parseFloat(value) : Number(value) / 50
  return Number.isFinite(percent) && percent > 0 ? Math.min(percent, 100) : undefined
}

function onOffEl(el: Element | null): boolean | undefined {
  if (!el) return undefined
  const value = wAttr(el, 'val')
  return value === null || !['0', 'false', 'off'].includes(value)
}

function clean<T extends object>(value: T): T {
  for (const key of Object.keys(value) as Array<keyof T>) if (value[key] === undefined) delete value[key]
  return value
}

/** Direct paragraph properties of a w:pPr (also used for style definitions). */
export function readPPr(pPr: Element | null): ParagraphProps {
  const props: ParagraphProps = {}
  if (!pPr) return props
  const style = childW(pPr, 'pStyle')
  if (style) props.styleId = wAttr(style, 'val') ?? undefined
  const jc = childW(pPr, 'jc')
  if (jc) props.align = ALIGN_IN[wAttr(jc, 'val') ?? ''] ?? 'left'
  const ind = childW(pPr, 'ind')
  if (ind) {
    props.indent = clean({
      left: num(ind, 'left') ?? num(ind, 'start'),
      right: num(ind, 'right') ?? num(ind, 'end'),
      firstLine: num(ind, 'firstLine'),
      hanging: num(ind, 'hanging'),
      leftChars: num(ind, 'leftChars') ?? num(ind, 'startChars'),
      rightChars: num(ind, 'rightChars') ?? num(ind, 'endChars'),
      firstLineChars: num(ind, 'firstLineChars'),
      hangingChars: num(ind, 'hangingChars')
    })
  }
  const spacing = childW(pPr, 'spacing')
  if (spacing) {
    const rule = wAttr(spacing, 'lineRule')
    props.spacing = clean({
      before: num(spacing, 'before'),
      after: num(spacing, 'after'),
      line: num(spacing, 'line'),
      lineRule: (rule === 'exact' || rule === 'atLeast' || rule === 'auto'
        ? rule
        : undefined) as ParagraphSpacing['lineRule'],
      beforeLines: num(spacing, 'beforeLines'),
      afterLines: num(spacing, 'afterLines'),
      beforeAutospacing: onOffAttr(spacing, 'beforeAutospacing'),
      afterAutospacing: onOffAttr(spacing, 'afterAutospacing')
    })
  }
  const outline = childW(pPr, 'outlineLvl')
  if (outline) props.outlineLevel = num(outline, 'val')
  for (const key of [
    'keepNext',
    'keepLines',
    'pageBreakBefore',
    'widowControl',
    'contextualSpacing',
    'autoSpaceDE',
    'autoSpaceDN'
  ] as const) {
    const value = onOffEl(childW(pPr, key))
    if (value !== undefined) props[key] = value
  }
  const numPr = childW(pPr, 'numPr')
  if (numPr) {
    const numId = childW(numPr, 'numId') ? wAttr(childW(numPr, 'numId') as Element, 'val') : null
    const ilvl = childW(numPr, 'ilvl') ? Number(wAttr(childW(numPr, 'ilvl') as Element, 'val')) : 0
    if (numId === '0') props.numbering = null
    else if (numId) props.numbering = { numId, ilvl: Number.isFinite(ilvl) ? ilvl : 0 }
  }
  const shd = childW(pPr, 'shd')
  const fill = shd ? wAttr(shd, 'fill') : null
  if (fill && fill !== 'auto') props.shading = fill
  // display only (never written back by the editor): drop caps and vertical text alignment
  const frame = childW(pPr, 'framePr')
  const dropCap = frame ? wAttr(frame, 'dropCap') : null
  if (frame && (dropCap === 'drop' || dropCap === 'margin'))
    props.dropCap = { kind: dropCap, lines: num(frame, 'lines') ?? 3 }
  const textAlignment = childW(pPr, 'textAlignment')
  const vertical = textAlignment ? wAttr(textAlignment, 'val') : null
  if (vertical === 'top' || vertical === 'center' || vertical === 'bottom' || vertical === 'baseline')
    props.textAlignment = vertical
  return props
}

function onOffAttr(el: Element, attr: string): boolean | undefined {
  const value = wAttr(el, attr)
  if (value === null) return undefined
  return ['1', 'true', 'on'].includes(value)
}

/** Engine run marks (direct rPr subset) → editor RunMarks. */
function marksFromEngine(marks: EMarks): RunMarks {
  const out: RunMarks = {}
  if (marks.bold !== undefined) out.bold = marks.bold
  if (marks.italic !== undefined) out.italic = marks.italic
  if (marks.underline !== undefined) out.underline = marks.underline ?? 'none'
  if (marks.strike !== undefined) out.strike = marks.strike
  if (marks.dstrike !== undefined) out.doubleStrike = marks.dstrike
  if (marks.vertAlign !== undefined) out.vertAlign = marks.vertAlign ?? 'baseline'
  if (marks.color !== undefined) out.color = marks.color ?? 'auto'
  if (marks.highlight !== undefined) out.highlight = marks.highlight ?? 'none'
  if (marks.shading !== undefined) out.shading = marks.shading ?? 'auto'
  if (marks.fontAscii) out.fontAscii = marks.fontAscii
  if (marks.fontEastAsia) out.fontEastAsia = marks.fontEastAsia
  if (marks.sizeHalfPoints) out.size = marks.sizeHalfPoints
  if (marks.caps !== undefined) out.caps = marks.caps
  if (marks.smallCaps !== undefined) out.smallCaps = marks.smallCaps
  if (marks.charStyleId) out.styleId = marks.charStyleId
  return out
}

const MARK_KEYS: Array<keyof EMarks> = [
  'bold',
  'italic',
  'underline',
  'strike',
  'dstrike',
  'vertAlign',
  'color',
  'highlight',
  'shading',
  'fontAscii',
  'fontEastAsia',
  'sizeHalfPoints',
  'caps',
  'smallCaps'
]

const MARK_DEFAULTS: Record<string, unknown> = {
  bold: false,
  italic: false,
  underline: null,
  strike: false,
  dstrike: false,
  vertAlign: null,
  color: null,
  highlight: null,
  shading: null,
  fontAscii: null,
  fontEastAsia: null,
  sizeHalfPoints: null,
  caps: false,
  smallCaps: false
}

/** Resolved marks → direct difference from the inherited marks. */
function directMarks(resolved: EMarks, inherited: Required<EMarks>): RunMarks | undefined {
  const diff: EMarks = {}
  for (const key of MARK_KEYS) {
    const value = resolved[key] ?? MARK_DEFAULTS[key]
    const base = inherited[key] ?? MARK_DEFAULTS[key]
    if (value !== base) (diff as Record<string, unknown>)[key] = resolved[key] ?? null
  }
  if (resolved.charStyleId) diff.charStyleId = resolved.charStyleId
  const out = marksFromEngine(diff)
  return Object.keys(out).length ? out : undefined
}

/** Editor direct marks → fully resolved engine marks. */
function resolvedMarks(direct: RunMarks | undefined, inherited: Required<EMarks>): EMarks {
  const out: EMarks = { ...inherited }
  if (!direct) return out
  if (direct.bold !== undefined) out.bold = direct.bold
  if (direct.italic !== undefined) out.italic = direct.italic
  if (direct.underline !== undefined) out.underline = direct.underline === 'none' ? null : direct.underline
  if (direct.strike !== undefined) out.strike = direct.strike
  if (direct.doubleStrike !== undefined) out.dstrike = direct.doubleStrike
  if (direct.vertAlign !== undefined) out.vertAlign = direct.vertAlign === 'baseline' ? null : direct.vertAlign
  if (direct.color !== undefined) out.color = direct.color === 'auto' ? null : direct.color.toUpperCase()
  if (direct.highlight !== undefined) out.highlight = direct.highlight === 'none' ? null : direct.highlight
  if (direct.shading !== undefined) out.shading = direct.shading === 'auto' ? null : direct.shading.toUpperCase()
  if (direct.fontAscii !== undefined) out.fontAscii = direct.fontAscii
  if (direct.fontEastAsia !== undefined) out.fontEastAsia = direct.fontEastAsia
  if (direct.size !== undefined) out.sizeHalfPoints = direct.size
  if (direct.caps !== undefined) out.caps = direct.caps
  if (direct.smallCaps !== undefined) out.smallCaps = direct.smallCaps
  out.charStyleId = direct.styleId ?? null
  return out
}

function revisionInfo(revision: editor.RevisionMark | null | undefined): {
  insertion?: RevisionInfo
  deletion?: RevisionInfo
} {
  if (!revision) return {}
  const info = clean({
    id: revision.revisionKey ?? revision.id ?? undefined,
    author: revision.author ?? undefined,
    date: revision.date ?? undefined
  })
  return revision.type === 'insertion' || revision.type === 'moveTo' ? { insertion: info } : { deletion: info }
}

function borderOf(el: Element | null): BorderSpec | undefined {
  if (!el) return undefined
  return clean({
    style: wAttr(el, 'val') ?? 'single',
    size: num(el, 'sz'),
    color: wAttr(el, 'color') ?? undefined,
    space: num(el, 'space')
  })
}

function bordersOf(container: Element | null): BorderSet | undefined {
  if (!container) return undefined
  const out: BorderSet = {}
  for (const side of ['top', 'bottom', 'left', 'right', 'insideH', 'insideV'] as const) {
    const el =
      childW(container, side) ??
      (side === 'left' ? childW(container, 'start') : side === 'right' ? childW(container, 'end') : null)
    const spec = borderOf(el)
    if (spec) out[side] = spec
  }
  return Object.keys(out).length ? out : undefined
}

function writeBorders(
  doc: Element['ownerDocument'],
  parentName: 'tblBorders' | 'tcBorders',
  borders: BorderSet
): Element {
  const el = createW(doc, parentName)
  for (const side of ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'] as const) {
    if (parentName === 'tcBorders' && (side === 'insideH' || side === 'insideV')) continue
    const spec = borders[side]
    if (!spec) continue
    const attrs: Record<string, string | number> = { val: spec.style }
    if (spec.style !== 'nil' && spec.style !== 'none') {
      attrs.sz = spec.size ?? 4
      attrs.space = spec.space ?? 0
      attrs.color = spec.color ?? 'auto'
    }
    el.appendChild(createW(doc, side, attrs))
  }
  return el
}

export class EngineAdapter implements DocxEngineAdapter<EngineDoc> {
  readonly name = 'docx-engine'

  open(bytes: Uint8Array): EngineDoc {
    const doc = DocxDocumentClass.open(bytes)
    return {
      doc,
      pendingMedia: new Map(),
      resolver: new editor.PropsResolver(doc),
      virtualIds: new Map(),
      virtualOf: new WeakMap()
    }
  }

  save(ed: EngineDoc): Uint8Array {
    return ed.doc.save()
  }

  private refreshResolver(ed: EngineDoc): void {
    invalidateStyles(ed.doc)
    ed.resolver = new editor.PropsResolver(ed.doc)
  }

  // ------------------------------------------------------------------ paragraph ids

  /** paraId of a paragraph element: the real w14:paraId, else a stable in-memory id. */
  private idOf(ed: EngineDoc, el: Element): string {
    const real = ed.doc.paraIdOf(el)
    if (real) return real
    let id = ed.virtualOf.get(el)
    if (!id) {
      id = ed.doc.newParaId()
      ed.virtualOf.set(el, id)
      ed.virtualIds.set(id, el)
    }
    return id
  }

  private partOfNode(ed: EngineDoc, node: Node): string {
    const ownerDoc = node.ownerDocument
    for (const story of ed.doc.stories()) {
      if (ed.doc.pkg.isParsed(story.part) && ed.doc.pkg.getXml(story.part) === ownerDoc) return story.part
    }
    return ed.doc.mainPart
  }

  /** Reference for reading (never changes the XML). */
  private readRef(ed: EngineDoc, paraId: string): ParagraphRef {
    const el = ed.virtualIds.get(paraId)
    if (!el) return paraId
    const part = this.partOfNode(ed, el)
    const entry = ed.doc.index(part).byElement.get(el)
    if (!entry) throw new Error(`paragraph ${paraId} not found`)
    return { index: entry.index, part }
  }

  /** Reference for writing: an in-memory id is written into the paragraph now. */
  private writeRef(ed: EngineDoc, paraId: string): string {
    const el = ed.virtualIds.get(paraId)
    if (!el) return paraId
    el.setAttributeNS(NS.w14, 'w14:paraId', paraId)
    const part = this.partOfNode(ed, el)
    ensureIgnorable(ed.doc.pkg.getXml(part), 'w14', NS.w14)
    ed.doc.touch(part)
    ed.virtualIds.delete(paraId)
    ed.virtualOf.delete(el)
    return paraId
  }

  private paragraphElement(ed: EngineDoc, paraId: string): Element | null {
    const virtual = ed.virtualIds.get(paraId)
    if (virtual) return virtual
    try {
      return ed.doc.resolveParagraph(paraId).el
    } catch {
      return null
    }
  }

  // ------------------------------------------------------------------ reading

  private contentTypeOf(part: string): string {
    const ext = part.split('.').pop()?.toLowerCase() ?? ''
    return IMAGE_TYPES[ext] ?? 'application/octet-stream'
  }

  private convertItems(ed: EngineDoc, items: EItem[], paragraphStyleId: string | null, part: string): InlineItem[] {
    const resolver = ed.resolver
    const rels = ed.doc.pkg.rels(part)
    const out: InlineItem[] = []
    for (const item of items) {
      if (item.type === 'text') {
        const inherited = resolver.inheritedMarks(paragraphStyleId, item.marks.charStyleId ?? null)
        const text: TextItem = { type: 'text', text: item.text }
        const marks = directMarks(item.marks, inherited)
        if (marks) text.marks = marks
        if (item.link) {
          text.link = clean({
            href: item.link.url ?? undefined,
            anchor: item.link.anchor ?? undefined,
            handle: item.link.relId ?? undefined
          })
        }
        Object.assign(text, revisionInfo(item.revision))
        out.push(text)
        continue
      }
      out.push(this.convertAtom(ed, item, paragraphStyleId, rels))
    }
    return out
  }

  private convertAtom(
    ed: EngineDoc,
    item: editor.EditorAtomItem,
    paragraphStyleId: string | null,
    rels: ReturnType<DocxDocument['pkg']['rels']>
  ): AtomItem {
    const data: AtomData = { name: item.kind }
    let kind: AtomKind
    switch (item.kind) {
      case 'field':
      case 'fieldPart': {
        kind = 'field'
        data.text = item.display ?? ''
        data.instr = item.data?.instr
        data.fieldType =
          item.kind === 'fieldPart' ? 'PART' : (item.data?.instr ?? '').trim().split(/\s+/)[0]?.toUpperCase()
        break
      }
      case 'drawing': {
        kind = 'drawing'
        // the first image a browser can show (EMF/WMF/TIFF covers fall back to a quiet placeholder)
        let shown = false
        for (const relId of item.data?.imageRelIds ?? []) {
          const rel = rels.get(relId)
          const target = rel ? rels.targetPart(rel) : null
          if (!target || !ed.doc.pkg.hasPart(target)) continue
          const part = ed.doc.pkg.partName(target)
          const contentType = this.contentTypeOf(part)
          if (!BROWSER_IMAGE_RE.test(contentType)) continue
          data.mediaPart = part
          data.contentType = contentType
          shown = true
          break
        }
        if (!shown) data.nonImage = true
        if (item.data?.extent) {
          data.widthEmu = item.data.extent.cx
          data.heightEmu = item.data.extent.cy
        }
        data.floating = item.data?.inline === false
        // position, fill and text box content for display (shapes, VML covers); the XML is untouched
        const root = item.handle ? (editor.resolveHandle(ed.doc, item.handle)?.[0] as Element | undefined) : undefined
        if (root) {
          try {
            const display = drawingDisplay(root)
            if (!data.widthEmu && display.widthEmu) data.widthEmu = display.widthEmu
            if (!data.heightEmu && display.heightEmu) data.heightEmu = display.heightEmu
            if (display.anchor) {
              data.anchor = display.anchor
              data.floating = true
            }
            if (display.fill) data.fill = display.fill
            if (display.invisible) data.invisible = true
            if (display.textBox?.length) data.textBox = display.textBox
            if (display.textAnchor) data.textAnchor = display.textAnchor
          } catch {
            // unusual markup: the drawing keeps its plain placeholder
          }
        }
        break
      }
      case 'math': {
        kind = 'math'
        data.linear = item.display ?? ''
        const node = item.handle ? (editor.resolveHandle(ed.doc, item.handle)?.[0] as Element | undefined) : undefined
        data.display = Boolean(node && node.localName === 'oMathPara')
        if (node) {
          try {
            data.mathml = ommlToMathml(node, { display: data.display })
          } catch {
            // linear text stays as the fallback rendering
          }
        }
        break
      }
      case 'footnoteRef':
      case 'endnoteRef':
        kind = item.kind
        data.noteId = item.data?.noteId
        data.text = ''
        {
          // w:customMarkFollows: the note is marked by the run's own text/symbol, not a number
          const ref = item.handle ? (editor.resolveHandle(ed.doc, item.handle)?.[0] as Element | undefined) : undefined
          const custom = ref ? wAttr(ref, 'customMarkFollows') : null
          if (custom !== null && !['0', 'false', 'off'].includes(custom)) data.customMark = true
        }
        break
      case 'commentRef':
      case 'commentStart':
      case 'commentEnd':
        kind = item.kind
        data.commentId = item.data?.commentId
        break
      case 'bookmarkStart':
      case 'bookmarkEnd':
        kind = item.kind
        data.bookmarkId = item.data?.bookmarkId
        data.bookmarkName = item.data?.bookmarkName
        break
      case 'tab':
        kind = 'tab'
        break
      case 'break':
        kind = 'break'
        data.breakType = 'textWrapping'
        break
      case 'pageBreak':
        kind = 'break'
        data.breakType = 'page'
        break
      case 'columnBreak':
        kind = 'break'
        data.breakType = 'column'
        break
      case 'sym':
      case 'noBreakHyphen':
      case 'softHyphen':
        kind = 'sym'
        data.text = item.display ?? ''
        if (item.data?.symFont) data.font = item.data.symFont
        break
      default:
        kind = 'opaque'
        data.name = 'opaque'
        data.text = item.display || ''
    }
    const atom: AtomItem = { type: 'atom', kind, handle: item.handle ?? null, data }
    if (item.marks) {
      const inherited = ed.resolver.inheritedMarks(paragraphStyleId, item.marks.charStyleId ?? null)
      const marks = directMarks(item.marks, inherited)
      if (marks) atom.marks = marks
    }
    if (item.link) {
      atom.link = clean({
        href: item.link.url ?? undefined,
        anchor: item.link.anchor ?? undefined,
        handle: item.link.relId ?? undefined
      })
    }
    Object.assign(atom, revisionInfo(item.revision))
    return atom
  }

  private paragraphFromEngine(ed: EngineDoc, block: editor.EditorParagraph, part: string): EditorParagraph {
    const { doc } = ed
    let el: Element | null = null
    if (block.paraId) el = this.paragraphElement(ed, block.paraId)
    if (!el && block.paragraphIndex >= 0) el = doc.index(part).paragraphs[block.paragraphIndex]?.el ?? null
    const paraId = el ? this.idOf(ed, el) : (block.paraId ?? '')
    const paragraph: EditorParagraph = {
      type: 'paragraph',
      paraId,
      props: readPPr(el ? childW(el, 'pPr') : null),
      items: this.convertItems(ed, block.items, block.props.styleId, part)
    }
    if (block.props.numbering?.label !== undefined && block.props.numbering?.label !== null) {
      paragraph.numberingLabel = { text: block.props.numbering.label }
    }
    const mark = block.props.markRevision
    if (mark) {
      const info = clean({
        id: mark.revisionKey ?? mark.id ?? undefined,
        author: mark.author ?? undefined,
        date: mark.date ?? undefined
      })
      if (mark.type === 'insertion') paragraph.markInsertion = info
      else paragraph.markDeletion = info
    }
    return paragraph
  }

  private tableFromEngine(ed: EngineDoc, block: editor.EditorTable, part: string): EditorTable {
    const tbl = editor.resolveHandle(ed.doc, block.handle)?.[0] as Element | undefined
    const tblPr = tbl ? childW(tbl, 'tblPr') : null
    const sheet = getStyleSheet(ed.doc)
    let borders = bordersOf(tblPr ? childW(tblPr, 'tblBorders') : null)
    if (!borders && block.styleId) {
      for (const style of sheet.chain(block.styleId)) {
        const styleTblPr = childW(style.el, 'tblPr')
        borders = bordersOf(styleTblPr ? childW(styleTblPr, 'tblBorders') : null)
        if (borders) break
      }
    }
    const jc = tblPr ? childW(tblPr, 'jc') : null
    const tblW = tblPr ? childW(tblPr, 'tblW') : null
    const tblInd = tblPr ? childW(tblPr, 'tblInd') : null
    const layout = tblPr ? childW(tblPr, 'tblLayout') : null
    const align = jc ? wAttr(jc, 'val') : null
    return {
      type: 'table',
      tableId: block.handle,
      props: clean({
        styleId: block.styleId ?? undefined,
        borders,
        align: align === 'center' ? 'center' : align === 'right' || align === 'end' ? 'right' : undefined,
        widthTwips: tblW && wAttr(tblW, 'type') === 'dxa' ? num(tblW, 'w') : undefined,
        widthPct: tblW && wAttr(tblW, 'type') === 'pct' ? pctWidth(wAttr(tblW, 'w')) : undefined,
        indentTwips: tblInd ? num(tblInd, 'w') : undefined,
        layout: layout ? (wAttr(layout, 'type') === 'fixed' ? 'fixed' : 'autofit') : undefined
      }),
      gridCols: block.gridColumns,
      rows: block.rows.map((row) => {
        const tr = editor.resolveHandle(ed.doc, row.handle)?.[0] as Element | undefined
        const trPr = tr ? childW(tr, 'trPr') : null
        const height = trPr ? childW(trPr, 'trHeight') : null
        const before = trPr ? childW(trPr, 'gridBefore') : null
        const after = trPr ? childW(trPr, 'gridAfter') : null
        return {
          rowHandle: row.handle,
          props: clean({
            header: row.header || undefined,
            heightTwips: num(height, 'val'),
            heightRule: height
              ? ((wAttr(height, 'hRule') as 'atLeast' | 'exact' | 'auto' | null) ?? undefined)
              : undefined,
            cantSplit: trPr ? onOffEl(childW(trPr, 'cantSplit')) : undefined,
            gridBefore: num(before, 'val'),
            gridAfter: num(after, 'val')
          }),
          cells: row.cells.map((cell): EditorTableCell => {
            const tc = editor.resolveHandle(ed.doc, cell.handle)?.[0] as Element | undefined
            const tcPr = tc ? childW(tc, 'tcPr') : null
            return {
              cellHandle: cell.handle,
              props: clean({
                gridSpan: cell.gridSpan > 1 ? cell.gridSpan : undefined,
                vMerge: cell.vMerge ?? undefined,
                widthTwips: cell.width ?? undefined,
                shading: cell.shading ?? undefined,
                vAlign:
                  cell.vAlign === 'center'
                    ? 'center'
                    : cell.vAlign === 'bottom'
                      ? 'bottom'
                      : cell.vAlign === 'top'
                        ? 'top'
                        : undefined,
                borders: bordersOf(tcPr ? childW(tcPr, 'tcBorders') : null)
              }),
              blocks: this.blocksFromEngine(ed, cell.blocks, part)
            }
          })
        }
      })
    }
  }

  private blocksFromEngine(ed: EngineDoc, blocks: EBlock[], part: string): EditorBlock[] {
    const out: EditorBlock[] = []
    let last: EditorParagraph | null = null
    let lastHadBreak = false
    for (const block of blocks) {
      if (block.type === 'paragraph') {
        last = this.paragraphFromEngine(ed, block, part)
        lastHadBreak = block.props.hasSectionBreak
        out.push(last)
      } else if (block.type === 'sectionBreak') {
        if (last && lastHadBreak) last.sectionIndex = block.sectionIndex
        last = null
        lastHadBreak = false
      } else if (block.type === 'table') {
        out.push(this.tableFromEngine(ed, block, part))
        last = null
      } else {
        out.push({ type: 'opaque', handle: block.handle, label: block.name, text: block.text || undefined })
        last = null
      }
    }
    return out
  }

  getSections(ed: EngineDoc): SectionModel[] {
    return editor.getSectionSummaries(ed.doc).map((info) => {
      const ref = (map: typeof info.headers) => {
        const out: Partial<Record<HeaderFooterVariant, string>> = {}
        for (const variant of ['default', 'first', 'even'] as const) {
          const entry = map[variant]
          if (entry?.partName) out[variant] = entry.partName
        }
        return out
      }
      const m = info.margins
      return {
        index: info.sectionIndex,
        pageWidth: info.pageSize.width ?? 11906,
        pageHeight: info.pageSize.height ?? 16838,
        orientation: info.pageSize.orientation,
        margins: {
          top: m.top ?? 1440,
          right: m.right ?? 1800,
          bottom: m.bottom ?? 1440,
          left: m.left ?? 1800,
          header: m.header ?? 851,
          footer: m.footer ?? 992,
          gutter: m.gutter ?? 0
        },
        titlePage: info.titlePage,
        headers: ref(info.headers),
        footers: ref(info.footers),
        pageNumberStart: info.pageNumberStart ?? undefined,
        pageNumberFormat: info.pageNumberFormat ?? undefined,
        breakType: (info.breakType as SectionModel['breakType']) ?? undefined,
        columns:
          info.columns && info.columns.count > 1
            ? {
                count: info.columns.count,
                space: info.columns.space ?? 720,
                separator: info.columns.separator || undefined,
                widths: info.columns.columns.length
                  ? info.columns.columns.map((col) => ({ width: col.width ?? 0, space: col.space ?? undefined }))
                  : undefined
              }
            : undefined,
        docGrid:
          info.docGrid?.type && info.docGrid.type !== 'default'
            ? { type: info.docGrid.type, linePitch: info.docGrid.linePitch ?? undefined }
            : undefined
      }
    })
  }

  getStories(ed: EngineDoc, sections: SectionModel[]): Record<string, StoryModel> {
    const out: Record<string, StoryModel> = {}
    const parts = new Map<string, 'header' | 'footer'>()
    for (const section of sections) {
      for (const part of Object.values(section.headers)) if (part) parts.set(part, 'header')
      for (const part of Object.values(section.footers)) if (part) parts.set(part, 'footer')
    }
    for (const [part, kind] of parts) {
      try {
        out[part] = {
          id: part,
          kind,
          part,
          blocks: this.blocksFromEngine(ed, editor.getStoryBlocks(ed.doc, part), part)
        }
      } catch {
        // unreadable story: the page shows no header
      }
    }
    return out
  }

  getNotes(ed: EngineDoc): Record<string, NoteModel> {
    const out: Record<string, NoteModel> = {}
    for (const kind of ['footnote', 'endnote'] as const) {
      const part = ed.doc.relatedPart(kind === 'footnote' ? REL_TYPES.footnotes : REL_TYPES.endnotes)
      let notes: editor.EditorNote[] = []
      try {
        notes = editor.getNoteStories(ed.doc, kind)
      } catch {
        notes = []
      }
      for (const note of notes) {
        if (note.noteType !== 'normal') continue
        out[`${kind}:${note.id}`] = {
          id: note.id,
          kind,
          blocks: this.blocksFromEngine(ed, note.blocks, part ?? ed.doc.mainPart)
        }
      }
    }
    return out
  }

  private styles(ed: EngineDoc): { styles: StyleSummary[]; docDefaults: EditorModel['docDefaults'] } {
    const sheet = getStyleSheet(ed.doc)
    const styles: StyleSummary[] = []
    for (const info of sheet.styles.values()) {
      const el = info.el
      const priority = childW(el, 'uiPriority')
      styles.push(
        clean({
          styleId: info.id,
          name: info.name,
          type: (['paragraph', 'character', 'table', 'numbering'].includes(info.type)
            ? info.type
            : 'paragraph') as StyleSummary['type'],
          basedOn: info.basedOn ?? undefined,
          next: childW(el, 'next') ? (wAttr(childW(el, 'next') as Element, 'val') ?? undefined) : undefined,
          isDefault: info.isDefault || undefined,
          hidden: Boolean(childW(el, 'semiHidden') || childW(el, 'hidden')) || undefined,
          uiPriority: priority ? num(priority, 'val') : undefined,
          paragraph: readPPr(childW(el, 'pPr')),
          run: marksFromEngine(editor.readRunProps(childW(el, 'rPr')))
        })
      )
    }
    const root = sheet.dom?.documentElement ?? null
    const defaults = root ? childW(root, 'docDefaults') : null
    const rPrDefault = defaults ? childW(defaults, 'rPrDefault') : null
    const pPrDefault = defaults ? childW(defaults, 'pPrDefault') : null
    return {
      styles,
      docDefaults: {
        run: marksFromEngine(editor.readRunProps(rPrDefault ? childW(rPrDefault, 'rPr') : null)),
        paragraph: readPPr(pPrDefault ? childW(pPrDefault, 'pPr') : null)
      }
    }
  }

  private numbering(ed: EngineDoc): Record<string, NumberingInstance> {
    const dom = ed.doc.numberingDom()
    const out: Record<string, NumberingInstance> = {}
    if (!dom?.documentElement) return out
    const abstracts = new Map<string, NumberingLevelDef[]>()
    for (const el of elementChildren(dom.documentElement)) {
      if (!isW(el, 'abstractNum')) continue
      const levels: NumberingLevelDef[] = []
      for (const lvl of elementChildren(el).filter((child) => isW(child, 'lvl'))) {
        const ilvl = Number(wAttr(lvl, 'ilvl') ?? levels.length)
        const suff = childW(lvl, 'suff')
        const suffix = suff ? wAttr(suff, 'val') : null
        levels.push(
          clean({
            ilvl,
            format: childW(lvl, 'numFmt') ? (wAttr(childW(lvl, 'numFmt') as Element, 'val') ?? 'decimal') : 'decimal',
            text: childW(lvl, 'lvlText') ? (wAttr(childW(lvl, 'lvlText') as Element, 'val') ?? '') : '',
            start: childW(lvl, 'start') ? Number(wAttr(childW(lvl, 'start') as Element, 'val') ?? 1) : 1,
            suffix: suffix === 'space' || suffix === 'nothing' ? suffix : 'tab',
            indent: readPPr(childW(lvl, 'pPr')).indent,
            isLegal: childW(lvl, 'isLgl') ? true : undefined,
            marks: marksFromEngine(editor.readRunProps(childW(lvl, 'rPr')))
          }) as NumberingLevelDef
        )
      }
      abstracts.set(wAttr(el, 'abstractNumId') ?? '', levels)
    }
    for (const el of elementChildren(dom.documentElement)) {
      if (!isW(el, 'num')) continue
      const numId = wAttr(el, 'numId') ?? ''
      const abstractEl = childW(el, 'abstractNumId')
      const abstractId = abstractEl ? (wAttr(abstractEl, 'val') ?? '') : ''
      const startOverrides: Record<number, number> = {}
      for (const override of elementChildren(el).filter((child) => isW(child, 'lvlOverride'))) {
        const start = childW(override, 'startOverride')
        if (start) startOverrides[Number(wAttr(override, 'ilvl') ?? 0)] = Number(wAttr(start, 'val') ?? 1)
      }
      out[numId] = { numId, abstractId, levels: abstracts.get(abstractId) ?? [], startOverrides }
    }
    return out
  }

  getComments(ed: EngineDoc): CommentModel[] {
    try {
      return editor.getComments(ed.doc).map((info) =>
        clean({
          id: info.id,
          author: info.author,
          initials: info.initials ?? undefined,
          date: info.date ?? undefined,
          parentId: info.parentId ?? undefined,
          done: info.done || undefined,
          text: info.text
        })
      )
    } catch {
      return []
    }
  }

  getTargets(ed: EngineDoc): ReviewTargetMeta[] {
    try {
      return hydrateReviewTargets(ed.doc).map((target) =>
        clean({
          id: target.targetId,
          kind: target.kind,
          sourceKind: (target.sourceKind as ReviewTargetMeta['sourceKind']) ?? undefined,
          status: target.status ?? 'pending',
          revisionState: (target.revisionState as ReviewTargetMeta['revisionState']) ?? undefined,
          previewState: (target.previewState as ReviewTargetMeta['previewState']) ?? undefined,
          score: target.score ?? null,
          riskLevel: target.riskLevel ?? undefined,
          commentId: target.commentId ?? undefined,
          revisionIds: target.revisionIds ? target.revisionIds.split(',').filter(Boolean) : undefined,
          text: target.originalText ?? undefined,
          proposalText: target.proposalText ?? undefined,
          proposalSummary: target.proposalSummary ?? undefined,
          createdAt: target.createdAt ?? undefined,
          updatedAt: target.updatedAt ?? undefined
        })
      )
    } catch {
      return []
    }
  }

  getEditorModel(ed: EngineDoc): EditorModel {
    const { doc } = ed
    const blocks = this.blocksFromEngine(ed, editor.getEditorModel(doc).blocks, doc.mainPart)
    const sections = this.getSections(ed)
    const { styles, docDefaults } = this.styles(ed)
    const settings = doc.settingsDom()?.documentElement ?? null
    return {
      blocks,
      sections,
      stories: this.getStories(ed, sections),
      notes: this.getNotes(ed),
      comments: this.getComments(ed),
      targets: this.getTargets(ed),
      styles,
      numbering: this.numbering(ed),
      docDefaults,
      themeFonts: this.themeFonts(ed),
      settings: settings
        ? clean({
            evenAndOddHeaders: onOffEl(childW(settings, 'evenAndOddHeaders')),
            doNotUseHTMLParagraphAutoSpacing: onOffEl(
              childW(childW(settings, 'compat') ?? settings, 'doNotUseHTMLParagraphAutoSpacing')
            ),
            trackRevisions: onOffEl(childW(settings, 'trackRevisions')),
            defaultTabStop: num(childW(settings, 'defaultTabStop'), 'val')
          })
        : undefined
    }
  }

  /**
   * Theme fonts by the names runs refer to (minorEastAsia, majorHAnsi...), from the main theme's
   * font scheme. An empty East-Asian slot falls back to the scheme's Simplified Chinese font.
   */
  private themeFonts(ed: EngineDoc): Record<string, string> | undefined {
    const { doc } = ed
    const rels = doc.pkg.rels(doc.mainPart)
    const rel = rels.list().find((item) => item.type.endsWith('/theme'))
    const part = rel ? rels.targetPart(rel) : null
    if (!part || !doc.pkg.hasPart(part)) return undefined
    let scheme: Element | undefined
    try {
      scheme = doc.pkg.getXml(part).getElementsByTagNameNS(DRAWINGML_NS, 'fontScheme')[0]
    } catch {
      return undefined
    }
    if (!scheme) return undefined
    const out: Record<string, string> = {}
    for (const level of ['major', 'minor'] as const) {
      const font = elementChildren(scheme).find((el) => el.localName === `${level}Font`)
      if (!font) continue
      const children = elementChildren(font)
      const typeface = (local: string): string | null =>
        children.find((el) => el.localName === local)?.getAttribute('typeface') || null
      const script = (name: string): string | null =>
        children
          .find((el) => el.localName === 'font' && el.getAttribute('script') === name)
          ?.getAttribute('typeface') || null
      const latin = typeface('latin')
      const eastAsia = typeface('ea') ?? script('Hans') ?? script('Hant') ?? script('Jpan')
      const bidi = typeface('cs') ?? script('Arab')
      if (latin) {
        out[`${level}Ascii`] = latin
        out[`${level}HAnsi`] = latin
      }
      if (eastAsia) out[`${level}EastAsia`] = eastAsia
      if (bidi) out[`${level}Bidi`] = bidi
    }
    return Object.keys(out).length ? out : undefined
  }
  getBlock(ed: EngineDoc, id: string): EditorBlock | null {
    const { doc } = ed
    const el = this.paragraphElement(ed, id)
    if (el) {
      const part = this.partOfNode(ed, el)
      try {
        return this.paragraphFromEngine(ed, editor.getParagraphBlock(doc, this.readRef(ed, id)), part)
      } catch {
        return null
      }
    }
    const node = editor.resolveHandle(doc, id)?.[0] as Element | undefined
    if (node && isW(node, 'tbl') && node.parentNode) {
      try {
        return this.tableFromEngine(ed, editor.getTableBlock(doc, id), this.partOfNode(ed, node))
      } catch {
        return null
      }
    }
    return null
  }

  getStory(ed: EngineDoc, storyId: string): StoryModel | null {
    try {
      const kind = ed.doc.storyKind(storyId)
      if (kind !== 'header' && kind !== 'footer') return null
      return {
        id: storyId,
        kind,
        part: storyId,
        blocks: this.blocksFromEngine(ed, editor.getStoryBlocks(ed.doc, storyId), storyId)
      }
    } catch {
      return null
    }
  }

  getMedia(ed: EngineDoc, part: string): { bytes: Uint8Array; contentType: string } | null {
    const pending = ed.pendingMedia.get(part)
    if (pending) return pending
    if (!ed.doc.pkg.hasPart(part)) return null
    return { bytes: ed.doc.pkg.getBytes(part), contentType: this.contentTypeOf(part) }
  }

  // ------------------------------------------------------------------ writing paragraphs

  private propsPatch(oldProps: ParagraphProps, next: ParagraphProps): editor.ParagraphPropsPatch {
    const patch: editor.ParagraphPropsPatch = {}
    const changed = (key: keyof ParagraphProps) => JSON.stringify(oldProps[key]) !== JSON.stringify(next[key])
    if (changed('styleId')) patch.styleId = next.styleId ?? null
    if (changed('align')) patch.alignment = next.align ?? null
    if (changed('indent')) {
      const indent = next.indent
      if (!indent) patch.indent = null
      else {
        const keys = [
          'left',
          'right',
          'firstLine',
          'hanging',
          'leftChars',
          'rightChars',
          'firstLineChars',
          'hangingChars'
        ] as const
        patch.indent = Object.fromEntries(keys.map((key) => [key, indent[key] ?? null]))
      }
    }
    if (changed('spacing')) {
      const spacing = next.spacing
      patch.spacing = spacing
        ? {
            before: spacing.before ?? null,
            after: spacing.after ?? null,
            line: spacing.line ?? null,
            lineRule: spacing.lineRule ?? null,
            beforeLines: spacing.beforeLines ?? null,
            afterLines: spacing.afterLines ?? null
          }
        : null
    }
    if (changed('outlineLevel')) patch.outlineLevel = next.outlineLevel ?? null
    for (const key of ['keepNext', 'keepLines', 'pageBreakBefore', 'widowControl'] as const) {
      if (changed(key)) patch[key] = next[key] ?? null
    }
    if (changed('numbering')) {
      patch.numbering = next.numbering === null ? { numId: '0', ilvl: 0 } : (next.numbering ?? null)
    }
    return patch
  }

  private toEngineItems(
    ed: EngineDoc,
    items: InlineItem[],
    paragraphStyleId: string | null,
    tracked: boolean
  ): EItem[] {
    const resolver = ed.resolver
    const out: EItem[] = []
    for (const item of items) {
      const isNewDeletion = item.deletion && !item.deletion.id
      if (tracked && isNewDeletion) continue // the engine writes w:del for what disappears
      const revision: editor.RevisionMark | null = item.insertion?.id
        ? {
            type: 'insertion',
            id: item.insertion.id,
            author: item.insertion.author ?? null,
            date: item.insertion.date ?? null
          }
        : item.deletion?.id
          ? {
              type: 'deletion',
              id: item.deletion.id,
              author: item.deletion.author ?? null,
              date: item.deletion.date ?? null
            }
          : null
      const link = item.link
        ? { relId: item.link.handle ?? null, url: item.link.href ?? null, anchor: item.link.anchor ?? null }
        : null
      if (item.type === 'text') {
        const inherited = resolver.inheritedMarks(paragraphStyleId, item.marks?.styleId ?? null)
        out.push({ type: 'text', text: item.text, marks: resolvedMarks(item.marks, inherited), revision, link })
        continue
      }
      const atom: editor.EditorAtomItem = { type: 'atom', kind: engineAtomKind(item), revision, link }
      if (item.handle) atom.handle = item.handle
      if (item.marks) {
        const inherited = resolver.inheritedMarks(paragraphStyleId, item.marks.styleId ?? null)
        atom.marks = resolvedMarks(item.marks, inherited)
      }
      out.push(atom)
    }
    return out
  }

  /** Paragraph-mark revision (w:pPr/w:rPr/w:ins|w:del) written for tracked splits/joins. */
  private setMarkRevision(ed: EngineDoc, p: Element, type: 'ins' | 'del', info: RevisionInfo | null): boolean {
    const dom = p.ownerDocument
    let pPr = childW(p, 'pPr')
    const existingRPr = pPr ? childW(pPr, 'rPr') : null
    const existing = existingRPr ? childW(existingRPr, type) : null
    if (!info) {
      if (!existing || !existingRPr) return false
      existingRPr.removeChild(existing)
      if (!existingRPr.firstChild) pPr?.removeChild(existingRPr)
      return true
    }
    if (existing) return false
    if (!pPr) {
      pPr = createW(dom, 'pPr')
      p.insertBefore(pPr, p.firstChild)
    }
    const rPr = existingRPr ?? setOrderedChild(pPr, createW(dom, 'rPr'), PPR_ORDER)
    const el = createW(dom, type, {
      id: ed.doc.newNumericId(),
      author: info.author ?? 'EasyIdea',
      date: info.date ?? wordDate()
    })
    rPr.insertBefore(el, rPr.firstChild)
    return true
  }

  applyParagraphEdit(
    ed: EngineDoc,
    paraId: string,
    edit: ParagraphEdit,
    options?: EditOptions
  ): { changed: boolean; refresh?: boolean } {
    const { doc } = ed
    const ref = this.writeRef(ed, paraId)
    const entry = doc.resolveParagraph(ref)
    let changed = false
    let refresh = false
    if (edit.props) {
      const patch = this.propsPatch(readPPr(childW(entry.el, 'pPr')), edit.props)
      if (Object.keys(patch).length) {
        editor.setParagraphProps(doc, ref, patch)
        changed = true
      }
    }
    for (const [key, type] of [
      ['markInsertion', 'ins'],
      ['markDeletion', 'del']
    ] as const) {
      const value = edit[key]
      if (value === undefined || (value && value.id)) continue
      if (this.setMarkRevision(ed, entry.el, type, value)) {
        doc.touch(entry.part)
        changed = true
        refresh = true
      }
    }
    if (edit.sectionIndex === null) {
      const pPr = childW(entry.el, 'pPr')
      const sectPr = pPr ? childW(pPr, 'sectPr') : null
      if (sectPr && pPr) {
        pPr.removeChild(sectPr)
        doc.touch(entry.part)
        changed = true
      }
    }
    if (edit.items) {
      // revision ids and links the paragraph has now (write-back keeps unchanged runs with their
      // w:ins / w:del / w:hyperlink wrappers, so mark-only changes must be applied explicitly)
      const before = editor.collectParagraph(doc, entry.el, entry.fieldsIn, ed.resolver)
      const oldRevisions = new Map<string, editor.RevisionMark['type']>()
      const oldLinks = new Set<string>()
      for (const item of before.items) {
        if (item.revision?.revisionKey) oldRevisions.set(item.revision.revisionKey, item.revision.type)
        if (item.link?.relId) oldLinks.add(`r:${item.link.relId}`)
        else if (item.link?.anchor) oldLinks.add(`a:${item.link.anchor}`)
      }
      // ids the paragraph does not have (pasted or moved text) are new revisions
      const items = edit.items.map((item) => {
        let next = item
        if (item.insertion?.id && !oldRevisions.has(item.insertion.id))
          next = { ...next, insertion: { ...item.insertion, id: undefined } }
        if (item.deletion?.id && !oldRevisions.has(item.deletion.id))
          next = { ...next, deletion: { ...item.deletion, id: undefined } }
        return next
      })
      const keptIds = new Set<string>()
      const keptLinks = new Set<string>()
      for (const item of items) {
        if (item.insertion?.id) keptIds.add(item.insertion.id)
        if (item.deletion?.id) keptIds.add(item.deletion.id)
        if (item.link?.handle) keptLinks.add(`r:${item.link.handle}`)
        else if (item.link?.anchor) keptLinks.add(`a:${item.link.anchor}`)
      }
      // revisions the editor resolved: make them plain first; the item diff then removes text that is gone
      // (accepting an insertion whose text was removed = rejecting it, and vice versa)
      for (const [id, type] of oldRevisions) {
        if (keptIds.has(id)) continue
        try {
          if (type === 'insertion' || type === 'moveTo') resolveRevisionsByKey(doc, [id], true)
          else resolveRevisionsByKey(doc, [id], false)
          refresh = true
        } catch {
          // already resolved elsewhere (e.g. through the editor's accept/reject)
        }
      }
      // links the editor removed: unwrap their w:hyperlink
      for (const key of oldLinks) {
        if (keptLinks.has(key)) continue
        const hyperlinks: Element[] = []
        walkElements(entry.el, (el) => {
          if (!isW(el, 'hyperlink')) return
          const relId = nsAttr(el, NS.r, 'id')
          if ((relId && key === `r:${relId}`) || (!relId && key === `a:${wAttr(el, 'anchor')}`)) hyperlinks.push(el)
        })
        for (const el of hyperlinks) unwrapElement(el)
        if (hyperlinks.length) {
          doc.touch(entry.part)
          refresh = true
        }
      }
      const hasNewRevision = items.some(
        (item) => (item.insertion && !item.insertion.id) || (item.deletion && !item.deletion.id)
      )
      const author =
        options?.author ??
        items.find((item) => item.insertion && !item.insertion.id)?.insertion?.author ??
        items.find((item) => item.deletion && !item.deletion.id)?.deletion?.author ??
        'EasyIdea'
      const styleId = ed.resolver.paragraphStyleId(entry.el)
      const newLinks = collectNewLinks(items)
      const result = editor.applyParagraphEdit(
        doc,
        ref,
        this.toEngineItems(ed, items, styleId, hasNewRevision),
        hasNewRevision ? { tracked: { author, date: options?.date } } : {}
      )
      changed = changed || result.changed
      refresh = refresh || hasNewRevision
      for (const link of newLinks.reverse()) {
        try {
          addHyperlink(doc, { paragraph: ref, start: link.start, end: link.end, url: link.href })
          refresh = true
        } catch {
          // ranges crossing fields cannot be linked; the text stays without link
        }
      }
      // never lose review state silently: every revision / link the editor kept must still be there,
      // and every resolved one must be gone
      const after = editor.collectParagraph(doc, entry.el, entry.fieldsIn, ed.resolver)
      const afterIds = new Set<string>()
      const afterLinks = new Set<string>()
      for (const item of after.items) {
        if (item.revision?.revisionKey) afterIds.add(item.revision.revisionKey)
        if (item.link?.relId) afterLinks.add(`r:${item.link.relId}`)
        else if (item.link?.anchor) afterLinks.add(`a:${item.link.anchor}`)
      }
      const lostRevision = [...keptIds].find((id) => !afterIds.has(id))
      const staleRevision = [...oldRevisions.keys()].find((id) => !keptIds.has(id) && afterIds.has(id))
      const lostLink = [...keptLinks].find((key) => !afterLinks.has(key))
      const staleLink = [...oldLinks].find((key) => !keptLinks.has(key) && afterLinks.has(key))
      if (lostRevision || staleRevision || lostLink || staleLink) {
        throw new Error(
          `write-back of paragraph ${paraId} would lose review state (${lostRevision ? `revision ${lostRevision} dropped` : staleRevision ? `revision ${staleRevision} not resolved` : lostLink ? `link ${lostLink} dropped` : `link ${staleLink} not removed`})`
        )
      }
    }
    return { changed, refresh }
  }

  private position(ed: EngineDoc, position: BlockPosition): editor.BlockPosition {
    if ('atStartOf' in position) {
      return { atStartOf: position.atStartOf === 'body' ? 'body' : position.atStartOf.story }
    }
    const id = 'after' in position ? position.after : position.before
    if (this.paragraphElement(ed, id)) {
      const ref = this.writeRef(ed, id)
      return 'after' in position ? { after: ref } : { before: ref }
    }
    return 'after' in position ? { afterTable: id } : { beforeTable: id }
  }

  insertParagraph(
    ed: EngineDoc,
    position: BlockPosition,
    request: InsertParagraphRequest,
    options?: EditOptions
  ): { paraId: string; refresh?: boolean } {
    const result = editor.insertParagraphAt(ed.doc, this.position(ed, position), {})
    let paraId = result.paraId
    // adopt the editor's proposed id when it is free
    if (request.paraId && /^[0-7][0-9A-F]{7}$/i.test(request.paraId) && request.paraId !== paraId) {
      const taken = this.paragraphElement(ed, request.paraId)
      if (!taken) {
        const el = ed.doc.resolveParagraph(paraId).el
        el.setAttributeNS(NS.w14, 'w14:paraId', request.paraId.toUpperCase())
        ed.doc.invalidate(this.partOfNode(ed, el))
        paraId = request.paraId.toUpperCase()
      }
    }
    if (request.sectionBreakFrom !== undefined) {
      const source = ed.doc.index().sections[request.sectionBreakFrom]?.sectPr
      const p = ed.doc.resolveParagraph(paraId).el
      if (source) {
        const pPr = childW(p, 'pPr') ?? (p.insertBefore(createW(p.ownerDocument, 'pPr'), p.firstChild) as Element)
        pPr.appendChild(source.cloneNode(true))
        ed.doc.touch(ed.doc.mainPart)
      }
    }
    const edited = this.applyParagraphEdit(
      ed,
      paraId,
      { props: request.props, items: request.items ?? [], markInsertion: request.markInsertion },
      options
    )
    return { paraId, refresh: edited.refresh }
  }

  // ------------------------------------------------------------------ tables

  /** Editor table → engine table model (paragraph content as engine items). */
  private engineTable(ed: EngineDoc, table: EditorTable): editor.EditorTable {
    const blocks = (list: EditorBlock[]): EBlock[] =>
      list.map((block): EBlock => {
        if (block.type === 'paragraph') {
          const paraId = this.paragraphElement(ed, block.paraId) ? this.writeRef(ed, block.paraId) : block.paraId
          return {
            type: 'paragraph',
            paraId,
            paragraphIndex: -1,
            props: {
              styleId: block.props.styleId ?? null,
              alignment: block.props.align ?? null
            } as editor.ResolvedParagraphProps,
            items: this.toEngineItems(ed, block.items, block.props.styleId ?? null, false)
          }
        }
        if (block.type === 'table') return this.engineTable(ed, block)
        return { type: 'opaqueBlock', handle: block.handle, name: block.label, text: block.text ?? '' }
      })
    return {
      type: 'table',
      tableIndex: -1,
      handle: table.tableId ?? '',
      styleId: table.props.styleId ?? null,
      gridColumns: table.gridCols,
      rows: table.rows.map((row) => ({
        handle: row.rowHandle ?? '',
        header: Boolean(row.props.header),
        cells: row.cells.map((cell) => ({
          handle: cell.cellHandle ?? '',
          gridSpan: cell.props.gridSpan ?? 1,
          vMerge: cell.props.vMerge ?? null,
          width: cell.props.widthTwips ?? null,
          shading: cell.props.shading ?? null,
          vAlign: cell.props.vAlign ?? null,
          blocks: blocks(cell.blocks)
        }))
      }))
    }
  }

  /** Borders and full paragraph props after the engine rebuilt a table. */
  private finishTable(ed: EngineDoc, tbl: Element, table: EditorTable, paraIds: string[]): Record<string, string> {
    const dom = tbl.ownerDocument
    const tblPr = childW(tbl, 'tblPr')
    if (tblPr) {
      const old = childW(tblPr, 'tblBorders')
      if (table.props.borders) {
        const next = writeBorders(dom, 'tblBorders', table.props.borders)
        if (old) tblPr.replaceChild(next, old)
        else tblPr.appendChild(next)
      }
      if (table.props.layout === 'fixed' && !childW(tblPr, 'tblLayout'))
        tblPr.appendChild(createW(dom, 'tblLayout', { type: 'fixed' }))
    }
    const rows = elementChildren(tbl).filter((el) => isW(el, 'tr'))
    table.rows.forEach((row, rowIndex) => {
      const cells = rows[rowIndex] ? elementChildren(rows[rowIndex]).filter((el) => isW(el, 'tc')) : []
      row.cells.forEach((cell, cellIndex) => {
        const tc = cells[cellIndex]
        const tcPr = tc ? childW(tc, 'tcPr') : null
        if (!tcPr) return
        const old = childW(tcPr, 'tcBorders')
        if (cell.props.borders) {
          const next = writeBorders(dom, 'tcBorders', cell.props.borders)
          if (old) tcPr.replaceChild(next, old)
          else {
            const before =
              childW(tcPr, 'shd') ?? childW(tcPr, 'noWrap') ?? childW(tcPr, 'tcMar') ?? childW(tcPr, 'vAlign')
            tcPr.insertBefore(next, before)
          }
        } else if (old) tcPr.removeChild(old)
      })
    })
    // map the editor's paragraph ids (traversal order) to what the engine used, and write props
    const map: Record<string, string> = {}
    const ours: EditorParagraph[] = []
    const visit = (blocks: EditorBlock[]): void => {
      for (const block of blocks) {
        if (block.type === 'paragraph') ours.push(block)
        else if (block.type === 'table') for (const row of block.rows) for (const cell of row.cells) visit(cell.blocks)
      }
    }
    for (const row of table.rows) for (const cell of row.cells) visit(cell.blocks)
    ours.forEach((block, index) => {
      const actual = paraIds[index]
      if (!actual) return
      if (actual !== block.paraId) map[block.paraId] = actual
      const entry = ed.doc.resolveParagraph(actual)
      const patch = this.propsPatch(readPPr(childW(entry.el, 'pPr')), block.props)
      if (Object.keys(patch).length) editor.setParagraphProps(ed.doc, actual, patch)
    })
    return map
  }

  insertTable(
    ed: EngineDoc,
    position: BlockPosition,
    table: EditorTable,
    options?: EditOptions
  ): { tableId: string; paraIds: Record<string, string> } {
    const result = editor.replaceTableFromModel(ed.doc, null, this.engineTable(ed, { ...table, tableId: '' }), {
      insertAt: this.position(ed, position),
      tracked: options?.tracked ? { author: options.author ?? 'EasyIdea' } : undefined
    })
    const tbl = editor.resolveHandle(ed.doc, result.handle)?.[0] as Element
    const paraIds = this.finishTable(ed, tbl, table, result.paraIds)
    ed.doc.touch(this.partOfNode(ed, tbl))
    return { tableId: result.handle, paraIds }
  }

  replaceTable(
    ed: EngineDoc,
    tableId: string,
    table: EditorTable
  ): { tableId: string; paraIds: Record<string, string> } {
    const result = editor.replaceTableFromModel(ed.doc, tableId, this.engineTable(ed, table))
    const tbl = editor.resolveHandle(ed.doc, result.handle)?.[0] as Element
    const paraIds = this.finishTable(ed, tbl, table, result.paraIds)
    ed.doc.touch(this.partOfNode(ed, tbl))
    return { tableId: result.handle, paraIds }
  }

  deleteBlock(ed: EngineDoc, id: string): void {
    const el = this.paragraphElement(ed, id)
    if (el) {
      editor.deleteBlocks(ed.doc, [this.readRef(ed, id)])
      return
    }
    const node = editor.resolveHandle(ed.doc, id)?.[0] as Element | undefined
    if (!node?.parentNode) throw new Error(`block ${id} not found`)
    if (isW(node, 'tbl')) {
      editor.deleteBlocks(ed.doc, [
        {
          tableIndex: ed.doc.index(this.partOfNode(ed, node)).tables.findIndex((t) => t.el === node),
          part: this.partOfNode(ed, node)
        }
      ])
      return
    }
    const part = this.partOfNode(ed, node)
    node.parentNode.removeChild(node)
    ed.doc.touch(part)
  }

  // ------------------------------------------------------------------ sections / stories

  setSection(ed: EngineDoc, sectionIndex: number, patch: Partial<Omit<SectionModel, 'index'>>): EngineChangeSet {
    const { doc } = ed
    if (patch.pageWidth !== undefined || patch.pageHeight !== undefined || patch.orientation || patch.margins) {
      const current = this.getSections(ed)[sectionIndex]
      setPageSetup(doc, {
        sectionIndexes: [sectionIndex],
        size:
          patch.pageWidth !== undefined || patch.pageHeight !== undefined
            ? { width: patch.pageWidth ?? current.pageWidth, height: patch.pageHeight ?? current.pageHeight }
            : undefined,
        orientation: patch.orientation,
        margins: patch.margins
      })
    }
    const sectPr = doc.index().sections[sectionIndex]?.sectPr
    if (
      sectPr &&
      (patch.titlePage !== undefined || 'pageNumberStart' in patch || patch.pageNumberFormat !== undefined)
    ) {
      const dom = sectPr.ownerDocument
      if (patch.titlePage !== undefined) {
        const existing = childW(sectPr, 'titlePg')
        if (patch.titlePage && !existing) setOrderedChild(sectPr, createW(dom, 'titlePg'), SECTPR_ORDER)
        if (!patch.titlePage && existing) sectPr.removeChild(existing)
      }
      if ('pageNumberStart' in patch || patch.pageNumberFormat !== undefined) {
        const existing = childW(sectPr, 'pgNumType')
        const el = existing ?? setOrderedChild(sectPr, createW(dom, 'pgNumType'), SECTPR_ORDER)
        if (patch.pageNumberFormat) el.setAttributeNS(NS.w, 'w:fmt', patch.pageNumberFormat)
        if ('pageNumberStart' in patch) {
          if (patch.pageNumberStart === undefined) el.removeAttributeNS(NS.w, 'start')
          else el.setAttributeNS(NS.w, 'w:start', String(patch.pageNumberStart))
        }
      }
      doc.touch(doc.mainPart)
    }
    return { sections: true }
  }

  ensureHeaderFooter(
    ed: EngineDoc,
    sectionIndex: number,
    kind: 'header' | 'footer',
    variant: HeaderFooterVariant
  ): { storyId: string; changes: EngineChangeSet } {
    const section = this.getSections(ed)[sectionIndex]
    const existing = (kind === 'header' ? section?.headers : section?.footers)?.[variant]
    if (existing) return { storyId: existing, changes: {} }
    setHeaderFooter(ed.doc, { kind, variant, sectionIndexes: [sectionIndex], text: '' })
    const next = this.getSections(ed)[sectionIndex]
    const storyId = (kind === 'header' ? next?.headers : next?.footers)?.[variant]
    if (!storyId) throw new Error('could not create header/footer')
    return { storyId, changes: { sections: true, stories: [storyId] } }
  }

  // ------------------------------------------------------------------ inserts at a position

  addMedia(ed: EngineDoc, bytes: Uint8Array, contentType: string): { mediaPart: string } {
    const mediaPart = `pending:${ed.pendingMedia.size + 1}:${Date.now()}`
    ed.pendingMedia.set(mediaPart, { bytes, contentType })
    return { mediaPart }
  }

  mathmlToOmml(mathml: string): string {
    return mathmlToOmml(mathml)
  }

  insertImageAt(
    ed: EngineDoc,
    at: InsertPoint,
    image: { mediaPart: string; widthEmu?: number; heightEmu?: number }
  ): EngineChangeSet {
    const media = ed.pendingMedia.get(image.mediaPart) ?? this.getMedia(ed, image.mediaPart)
    if (!media) throw new Error('image data not found')
    insertImage(ed.doc, {
      data: media.bytes,
      contentType: media.contentType,
      width: image.widthEmu,
      height: image.heightEmu,
      paragraph: this.writeRef(ed, at.paraId),
      offset: at.offset
    })
    ed.pendingMedia.delete(image.mediaPart)
    return { paraIds: [at.paraId] }
  }

  resizeDrawing(
    ed: EngineDoc,
    handle: string,
    size: { widthEmu?: number; heightEmu?: number; altText?: string }
  ): EngineChangeSet {
    editor.resizeDrawing(ed.doc, handle, { cx: size.widthEmu, cy: size.heightEmu, altText: size.altText })
    const node = editor.resolveHandle(ed.doc, handle)?.[0]
    let p: Node | null = node ?? null
    while (p && !isW(p, 'p')) p = p.parentNode
    return p ? { paraIds: [this.idOf(ed, p as Element)] } : {}
  }

  insertEquationAt(
    ed: EngineDoc,
    at: InsertPoint,
    math: { mathml?: string; omml?: string; display?: boolean }
  ): EngineChangeSet {
    if (math.display) {
      // a display equation is its own paragraph (m:oMathPara, centred by Word) after the current one
      insertEquation(ed.doc, {
        mathml: math.omml ? undefined : math.mathml,
        omml: math.omml,
        after: this.writeRef(ed, at.paraId)
      })
      return { paraIds: [at.paraId], structure: true }
    }
    insertEquation(ed.doc, {
      mathml: math.omml ? undefined : math.mathml,
      omml: math.omml,
      paragraph: this.writeRef(ed, at.paraId),
      offset: at.offset
    })
    return { paraIds: [at.paraId] }
  }

  insertNoteAt(
    ed: EngineDoc,
    at: InsertPoint,
    kind: 'footnote' | 'endnote',
    text: string
  ): { noteId: string; changes: EngineChangeSet } {
    const result = addFootnote(ed.doc, { paragraph: this.writeRef(ed, at.paraId), offset: at.offset, text, kind })
    return { noteId: String(result.noteId), changes: { paraIds: [at.paraId], notes: true } }
  }

  insertFieldAt(ed: EngineDoc, at: InsertPoint, instr: string, text: string): EngineChangeSet {
    const words = instr.trim().split(/\s+/)
    const kind = (words[0] ?? '').toUpperCase()
    let spec: editor.FieldSpec
    if (kind === 'PAGE' || kind === 'NUMPAGES' || kind === 'SECTIONPAGES') spec = { kind }
    else if ((kind === 'REF' || kind === 'PAGEREF') && words[1])
      spec = { kind, bookmark: words[1], hyperlink: words.includes('\\h') }
    else if (kind === 'SEQ' && words[1]) {
      const format = words[words.indexOf('\\*') + 1]
      spec = { kind: 'SEQ', identifier: words[1], format: words.includes('\\*') ? format : undefined }
    } else spec = { kind: 'custom', instr: instr.trim(), result: text }
    editor.insertField(ed.doc, { paragraph: this.writeRef(ed, at.paraId), offset: at.offset }, spec)
    return { paraIds: [at.paraId] }
  }

  addCommentAt(
    ed: EngineDoc,
    anchor: CommentAnchorAt,
    body: CommentBody
  ): { commentId: string; changes: EngineChangeSet } {
    const start = this.writeRef(ed, anchor.startParaId)
    const end = this.writeRef(ed, anchor.endParaId)
    const result = addComment(ed.doc, {
      anchor: {
        paragraph: start,
        start: anchor.startOffset,
        end: anchor.endOffset,
        endParagraph: end !== start ? end : undefined
      },
      text: body.text,
      author: body.author,
      initials: body.initials,
      date: body.date
    })
    return { commentId: result.commentId, changes: { paraIds: [...new Set([start, end])], comments: true } }
  }

  upsertComment(ed: EngineDoc, body: CommentBody): { commentId: string } {
    if (body.parentId && !body.id) {
      const result = replyToComment(ed.doc, body.parentId, {
        text: body.text,
        author: body.author,
        initials: body.initials,
        date: body.date
      })
      return { commentId: result.commentId }
    }
    if (body.id) {
      const current = editor.getComments(ed.doc).find((comment) => comment.id === body.id)
      if (current && body.done !== undefined && current.done !== body.done) resolveComment(ed.doc, body.id, body.done)
      if (current && body.text !== current.text) updateCommentText(ed.doc, body.id, body.text)
      return { commentId: body.id }
    }
    throw new Error('new comments need an anchor (addCommentAt)')
  }

  deleteComment(ed: EngineDoc, commentId: string): EngineChangeSet {
    removeComment(ed.doc, commentId)
    return { comments: true }
  }

  // ------------------------------------------------------------------ revisions / targets / styles

  /** Revisions of the document (or of some paragraphs), with editor paragraph ids. */
  listRevisions(
    ed: EngineDoc,
    paraIds?: string[]
  ): Array<{ id: string; type: string; author: string | null; paraId: string | null }> {
    const wanted = paraIds ? new Set(paraIds) : null
    const out: Array<{ id: string; type: string; author: string | null; paraId: string | null }> = []
    for (const info of listRevisions(ed.doc)) {
      let paraId = info.paraId
      if (!paraId && info.paragraphIndex !== null) {
        const el = ed.doc.index(info.part).paragraphs[info.paragraphIndex]?.el
        if (el) paraId = this.idOf(ed, el)
      }
      if (wanted && (!paraId || !wanted.has(paraId))) continue
      out.push({ id: info.revisionKey, type: info.type, author: info.author, paraId })
    }
    return out
  }

  /**
   * Accept or reject revisions by engine revision key (w:id can be shared). Inline run revisions report the paragraphs to reload;
   * paragraph-mark, table-row/cell and move revisions change structure.
   */
  /**
   * Paragraphs an accept/reject touches get their in-memory ids written first, so the engine's
   * undo snapshot (XML clones) and the restored blocks keep the ids the editor knows.
   */
  private materializeRevisionParagraphs(ed: EngineDoc, infos: Array<{ type: string; paraId: string | null }>): void {
    for (const info of infos) {
      if (!info.paraId) continue
      const el = this.paragraphElement(ed, info.paraId)
      if (!el) continue
      if (ed.virtualIds.has(info.paraId)) this.writeRef(ed, info.paraId)
      // paragraph-mark changes join a paragraph with the next block
      if (info.type.startsWith('paragraphMark')) {
        let next = el.nextSibling
        while (next && next.nodeType !== 1) next = next.nextSibling
        if (next && isW(next, 'p')) {
          const nextId = ed.virtualOf.get(next as Element)
          if (nextId) this.writeRef(ed, nextId)
        }
      }
    }
  }

  /**
   * Accept or reject revisions by engine revision key (w:id can be shared). Inline run revisions
   * report the paragraphs to reload; paragraph-mark, table-row/cell and move revisions change
   * structure. `undo` carries the engine snapshot for restoreSnapshot.
   */
  resolveRevisions(ed: EngineDoc, ids: string[], accept: boolean): EngineChangeSet {
    const wanted = new Set(ids)
    const infos = this.listRevisions(ed).filter((info) => wanted.has(info.id))
    if (!infos.length) return {}
    this.materializeRevisionParagraphs(ed, infos)
    const structural = infos.some((info) => /^(paragraphMark|tableRow|cell|move|section|numbering)/.test(info.type))
    const paraIds = new Set<string>()
    for (const info of infos) if (info.paraId) paraIds.add(info.paraId)
    const result = resolveRevisionsByKey(
      ed.doc,
      infos.map((info) => info.id),
      accept
    )
    this.anchorSnapshot(ed, result.snapshot)
    const changes: EngineChangeSet = structural || !paraIds.size ? { structure: true } : { paraIds: [...paraIds] }
    changes.undo = result.snapshot
    return changes
  }

  acceptRevision(ed: EngineDoc, id: string): EngineChangeSet {
    return this.resolveRevisions(ed, [id], true)
  }

  rejectRevision(ed: EngineDoc, id: string): EngineChangeSet {
    return this.resolveRevisions(ed, [id], false)
  }

  private resolveAll(ed: EngineDoc, accept: boolean): EngineChangeSet {
    const infos = this.listRevisions(ed)
    if (!infos.length) return {}
    this.materializeRevisionParagraphs(ed, infos)
    const result = resolveAllRevisions(ed.doc, accept)
    this.anchorSnapshot(ed, result.snapshot)
    return result.processed > 0 ? { structure: true, undo: result.snapshot } : {}
  }

  acceptAllRevisions(ed: EngineDoc): EngineChangeSet {
    return this.resolveAll(ed, true)
  }

  rejectAllRevisions(ed: EngineDoc): EngineChangeSet {
    return this.resolveAll(ed, false)
  }

  /** First paragraph id of a block (the block itself, or its first paragraph for tables). */
  private blockKey(ed: EngineDoc, el: Element): string | null {
    if (isW(el, 'p')) return ed.doc.paraIdOf(el)
    let found: string | null = null
    walkElements(el, (child) => {
      if (!found && isW(child, 'p')) found = ed.doc.paraIdOf(child)
    })
    return found
  }

  /**
   * Snapshot boundaries are live sibling elements. Write their paragraph ids into the XML so a later
   * restore that replaced them with clones can be re-bound by id (see rebindSnapshot).
   */
  private anchorSnapshot(ed: EngineDoc, snapshot: RevisionSnapshot): void {
    for (const entry of snapshot.entries) {
      for (const el of [entry.before, entry.after]) {
        if (!el) continue
        const target = isW(el, 'p')
          ? el
          : (() => {
              let first: Element | null = null
              walkElements(el, (child) => {
                if (!first && isW(child, 'p')) first = child
              })
              return first as Element | null
            })()
        if (!target) continue
        const id = ed.virtualOf.get(target)
        if (id) this.writeRef(ed, id)
      }
    }
  }

  /** Re-bind boundaries that an intervening restore replaced with clones (same paragraph id). */
  private rebindSnapshot(ed: EngineDoc, snapshot: RevisionSnapshot): void {
    for (const entry of snapshot.entries) {
      for (const side of ['before', 'after'] as const) {
        const el = entry[side]
        if (!el || el.parentNode === entry.parent) continue
        const key = this.blockKey(ed, el)
        const match = key ? elementChildren(entry.parent).find((child) => this.blockKey(ed, child) === key) : undefined
        if (match) entry[side] = match
      }
    }
  }

  /** Undo/redo of accept/reject: restore an engine snapshot; returns the inverse and paragraphs to reload. */
  restoreSnapshot(ed: EngineDoc, token: unknown): { paraIds: string[]; inverse: unknown } {
    const snapshot = token as RevisionSnapshot
    this.rebindSnapshot(ed, snapshot)
    const result = restoreParagraphs(ed.doc, snapshot)
    this.anchorSnapshot(ed, result.inverse)
    return { paraIds: result.paraIds, inverse: result.inverse }
  }
  setTargets(ed: EngineDoc, allTargets: ReviewTargetMeta[]): void {
    // only targets anchored in the package (comment / revisions) survive a reopen; runtime-anchor targets
    // (add-to-chat, per-paragraph polish) and renderer-only metadata stay in memory
    const targets = allTargets.filter((target) => target.commentId || target.revisionIds?.length)
    const existing = this.getTargets(ed)
    if (!targets.length && !existing.length) return
    const project = (target: ReviewTargetMeta) =>
      JSON.stringify(
        clean({
          id: target.id,
          kind: target.kind,
          sourceKind: target.sourceKind,
          status: target.status,
          revisionState: target.revisionState,
          previewState: target.previewState,
          score: target.score ?? null,
          riskLevel: target.riskLevel,
          commentId: target.commentId,
          revisionIds: target.revisionIds,
          text: target.text,
          proposalText: target.proposalText,
          proposalSummary: target.proposalSummary,
          createdAt: target.createdAt,
          updatedAt: target.updatedAt
        })
      )
    if (
      existing.length === targets.length &&
      existing.every((target, index) => project(target) === project(targets[index]))
    ) {
      return // nothing changed: keep the package untouched
    }
    const records: ReviewTarget[] = targets.map((target) => ({
      targetId: target.id,
      kind: target.kind,
      commentId: target.commentId ?? null,
      sourceKind: target.sourceKind ?? null,
      score: target.score ?? null,
      riskLevel: target.riskLevel ?? null,
      status: target.status,
      revisionState: target.revisionState ?? null,
      previewState: target.previewState ?? null,
      proposalText: target.proposalText ?? null,
      proposalSummary: target.proposalSummary ?? null,
      originalText: target.text ?? null,
      revisionIds: target.revisionIds?.join(',') ?? null,
      createdAt: target.createdAt ?? null,
      updatedAt: target.updatedAt ?? null
    }))
    writeReviewTargets(ed.doc, records)
  }

  ensureStyle(ed: EngineDoc, styleId: string): StyleSummary | null {
    const heading = /^Heading([1-9])$/i.exec(styleId)
    if (heading) ensureHeadingStyle(ed.doc, Number(heading[1]))
    this.refreshResolver(ed)
    const sheet = getStyleSheet(ed.doc)
    const style =
      sheet.get(styleId) ?? (heading ? sheet.get(sheet.headingStyleId(Number(heading[1])) ?? '') : undefined)
    if (!style) return null
    return this.styles(ed).styles.find((item) => item.styleId === style.id) ?? null
  }

  ensureNumbering(ed: EngineDoc, kind: 'bullet' | 'decimal' | 'multilevel' | 'chinese'): NumberingInstance {
    const { numId } = editor.ensureNumbering(ed.doc, kind)
    return this.numbering(ed)[numId]
  }

  setTrackRevisions(ed: EngineDoc, on: boolean): void {
    const settings = ed.doc.settingsDom()
    const root = settings?.documentElement
    if (!root) return
    const existing = childW(root, 'trackRevisions')
    if (on === Boolean(existing && onOffEl(existing))) return
    if (existing) root.removeChild(existing)
    if (on) root.insertBefore(createW(settings, 'trackRevisions'), root.firstChild)
    const part = ed.doc.relatedPart(REL_TYPES.settings)
    if (part) ed.doc.touch(part)
  }

  runAction(ed: EngineDoc, action: string, args: Record<string, unknown>, options?: EditOptions): EngineActionResult {
    try {
      if (action === 'word.toc.insertOrUpdate') {
        const hasToc = editor
          .getEditorModel(ed.doc)
          .blocks.some(
            (block) =>
              block.type === 'paragraph' &&
              block.items.some(
                (item) => item.type === 'atom' && (item.data?.instr ?? '').trim().toUpperCase().startsWith('TOC')
              )
          )
        const after = typeof args.paraId === 'string' ? this.writeRef(ed, args.paraId) : undefined
        if (hasToc) updateToc(ed.doc, { title: '目录' })
        else insertToc(ed.doc, { after, title: '目录', updateFieldsOnOpen: true })
        return { ok: true, changes: { structure: true } }
      }
      if (action === 'word.section.insertBreak') {
        if (typeof args.paraId !== 'string') return { ok: false, changes: {}, error: 'paraId required' }
        const type = (args.breakType as editor.SectionBreakType) ?? 'nextPage'
        editor.insertSectionBreak(ed.doc, this.writeRef(ed, args.paraId), type)
        return { ok: true, changes: { structure: true, sections: true } }
      }
      // locators may name editor (in-memory) paragraph ids
      const locator = args.locator as { paraId?: string } | undefined
      if (locator?.paraId) this.writeRef(ed, locator.paraId)
      if (typeof args.paraId === 'string') this.writeRef(ed, args.paraId)
      const result = executeDocxAction(ed.doc, action, args, { defaultAuthor: options?.author })
      const ok = result.status === 'success'
      const preserved = (result.data as { preservedAtoms?: unknown[] } | undefined)?.preservedAtoms
      return {
        ok,
        changes: result.changed ? { structure: true, sections: true, comments: true, targets: true, notes: true } : {},
        data: result.data,
        error: ok ? undefined : (result.unsupportedReason ?? result.summary),
        preservedAtoms: Array.isArray(preserved) && preserved.length ? preserved : undefined
      }
    } catch (error) {
      return { ok: false, changes: {}, error: error instanceof Error ? error.message : String(error) }
    }
  }
}

function engineAtomKind(item: AtomItem): editor.AtomKind {
  const named = item.data?.name
  const ENGINE_KINDS = new Set([
    'field',
    'fieldPart',
    'drawing',
    'math',
    'footnoteRef',
    'endnoteRef',
    'commentRef',
    'bookmarkStart',
    'bookmarkEnd',
    'commentStart',
    'commentEnd',
    'tab',
    'break',
    'pageBreak',
    'columnBreak',
    'sym',
    'noBreakHyphen',
    'softHyphen',
    'opaque'
  ])
  if (named && ENGINE_KINDS.has(named)) return named as editor.AtomKind
  if (item.kind === 'break') {
    if (item.data.breakType === 'page') return 'pageBreak'
    if (item.data.breakType === 'column') return 'columnBreak'
    return 'break'
  }
  if (item.kind === 'fieldBoundary') return 'fieldPart'
  return item.kind as editor.AtomKind
}

/** Text ranges (visible-text offsets) carrying a link the engine does not know yet. */
function collectNewLinks(items: InlineItem[]): Array<{ start: number; end: number; href: string }> {
  const out: Array<{ start: number; end: number; href: string }> = []
  let offset = 0
  for (const item of items) {
    const length = item.deletion ? 0 : item.type === 'text' ? item.text.length : atomTextLength(item)
    if (item.link?.href && !item.link.handle) {
      const last = out[out.length - 1]
      if (last && last.end === offset && last.href === item.link.href) last.end += length
      else out.push({ start: offset, end: offset + length, href: item.link.href })
    }
    offset += length
  }
  return out.filter((link) => link.end > link.start)
}

function atomTextLength(item: AtomItem): number {
  switch (item.kind) {
    case 'tab':
    case 'break':
    case 'drawing':
      return 1
    case 'math':
      return (item.data.linear ?? '').length
    case 'field':
    case 'sym':
      return (item.data.text ?? '').length
    default:
      return 0
  }
}

export const docxEngineAdapter = new EngineAdapter()
