/**
 * Editor bridge — read side. `getEditorModel` returns a block tree a rich-text editor
 * (ProseMirror) can render: paragraphs with resolved properties and inline items (text spans with
 * resolved marks, atoms with opaque handles for everything that must not be edited as text).
 *
 * Handles are per-DocxDocument opaque strings mapped to the original DOM nodes. They stay valid
 * for the lifetime of the document object; `applyParagraphEdit` re-inserts atoms from their
 * handles, never re-serialising them.
 */
import type { DocxDocument } from '../document'
import { ommlToLinear } from '../math/linear'
import {
  drawingExtentOf,
  type FieldFrameState,
  imageRelIdsOf,
  isDrawingLike,
  type ParagraphEntry,
  type StoryIndex
} from '../model'
import { revisionKeyOf } from '../revisions'
import { Numbering, paragraphNumPr } from '../styles'
import { childW, type Element, elementChildren, isM, isW, type Node, NS, nsAttr, wAttr } from '../xml'
import { type EditorMarks, PropsResolver, type ResolvedParagraphProps, resolveParagraphProps } from './props'

export type AtomKind =
  | 'field'
  | 'fieldPart'
  | 'drawing'
  | 'math'
  | 'footnoteRef'
  | 'endnoteRef'
  | 'commentRef'
  | 'bookmarkStart'
  | 'bookmarkEnd'
  | 'commentStart'
  | 'commentEnd'
  | 'tab'
  | 'break'
  | 'pageBreak'
  | 'columnBreak'
  | 'sym'
  | 'noBreakHyphen'
  | 'softHyphen'
  | 'opaque'

export interface RevisionMark {
  type: 'insertion' | 'deletion' | 'moveFrom' | 'moveTo'
  /** Unique engine key of the revision element (w:id may be duplicated). */
  revisionKey?: string
  id: string | null
  author: string | null
  date: string | null
}

export interface LinkMark {
  relId?: string | null
  url?: string | null
  anchor?: string | null
}

export interface EditorTextItem {
  type: 'text'
  text: string
  marks: EditorMarks
  /** Handle of the source run (informational; alignment does not depend on it). */
  source?: string
  revision?: RevisionMark | null
  comments?: string[]
  link?: LinkMark | null
}

export interface EditorAtomItem {
  type: 'atom'
  kind: AtomKind
  /** Opaque handle of the original node(s). Omit only for new tab/break/pageBreak/columnBreak/hyphen atoms. */
  handle?: string
  /** Text to display (field result, math linear text, U+FFFC for drawings, "\t" ...). */
  display?: string
  marks?: EditorMarks
  revision?: RevisionMark | null
  comments?: string[]
  link?: LinkMark | null
  data?: {
    instr?: string
    imageRelIds?: string[]
    extent?: { cx: number; cy: number } | null
    inline?: boolean
    noteId?: string
    commentId?: string
    bookmarkId?: string
    bookmarkName?: string
    symFont?: string | null
    symChar?: string | null
    nodeName?: string
  }
}

export type EditorInlineItem = EditorTextItem | EditorAtomItem

export interface EditorParagraph {
  type: 'paragraph'
  paraId: string | null
  paragraphIndex: number
  props: ResolvedParagraphProps
  items: EditorInlineItem[]
}

export interface EditorTable {
  type: 'table'
  tableIndex: number
  handle: string
  styleId: string | null
  gridColumns: number[]
  rows: Array<{
    handle: string
    header: boolean
    cells: Array<{
      handle: string
      gridSpan: number
      vMerge: 'restart' | 'continue' | null
      width: number | null
      shading: string | null
      vAlign: string | null
      blocks: EditorBlock[]
    }>
  }>
}

export interface EditorSectionBreak {
  type: 'sectionBreak'
  sectionIndex: number
  breakType: string | null
}

export interface EditorOpaqueBlock {
  type: 'opaqueBlock'
  handle: string
  name: string
  text: string
}

export type EditorBlock = EditorParagraph | EditorTable | EditorSectionBreak | EditorOpaqueBlock

export interface EditorModel {
  part: string
  blocks: EditorBlock[]
  /** Note stories when `part` is a footnotes/endnotes part. */
  notes?: EditorNote[]
}

// ---------------------------------------------------------------------------
// Handle registry
// ---------------------------------------------------------------------------

interface Registry {
  next: number
  byHandle: Map<string, Node[]>
  byNode: WeakMap<Node, string>
}

const REGISTRIES = new WeakMap<DocxDocument, Registry>()

function registry(doc: DocxDocument): Registry {
  let reg = REGISTRIES.get(doc)
  if (!reg) {
    reg = { next: 1, byHandle: new Map(), byNode: new WeakMap() }
    REGISTRIES.set(doc, reg)
  }
  return reg
}

export function handleFor(doc: DocxDocument, nodes: Node[]): string {
  const reg = registry(doc)
  const existing = reg.byNode.get(nodes[0])
  if (existing) {
    reg.byHandle.set(existing, nodes)
    return existing
  }
  const handle = `h${reg.next++}`
  reg.byHandle.set(handle, nodes)
  reg.byNode.set(nodes[0], handle)
  return handle
}

/** DOM node(s) behind a handle (e.g. to read OMML or drawing XML). */
export function resolveHandle(doc: DocxDocument, handle: string): Node[] | null {
  return registry(doc).byHandle.get(handle) ?? null
}

// ---------------------------------------------------------------------------
// Paragraph collection (items + units used by applyParagraphEdit)
// ---------------------------------------------------------------------------

/** Wrapper between the paragraph and a run (hyperlink, ins, del, sdt, smartTag, ...). */
export type Chain = Element[]

export interface Unit {
  /** One UTF-16 code unit of text, or an atom. */
  kind: 'char' | 'atom'
  ch: string
  /** Source run for chars and in-run atoms; null for paragraph-level atoms. */
  run: Element | null
  /** w:t / w:delText node (chars) — or the atom's nodes. */
  node: Element | null
  nodes: Node[]
  offsetInNode: number
  chain: Chain
  itemIndex: number
  handle?: string
}

export interface CollectedParagraph {
  items: EditorInlineItem[]
  units: Unit[]
}

const WRAPPERS = new Set([
  'hyperlink',
  'smartTag',
  'customXml',
  'dir',
  'bdo',
  'sdt',
  'ins',
  'del',
  'moveTo',
  'moveFrom',
  'fldSimple'
])
const PROPERTY_LOCALS = new Set(['rPr', 'pPr', 'smartTagPr', 'customXmlPr', 'sdtPr', 'sdtEndPr'])

function revisionOf(doc: DocxDocument, chain: Chain): RevisionMark | null {
  for (let i = chain.length - 1; i >= 0; i--) {
    const el = chain[i]
    if (isW(el, 'ins') || isW(el, 'del') || isW(el, 'moveTo') || isW(el, 'moveFrom')) {
      const local = el.localName as string
      return {
        type: local === 'ins' ? 'insertion' : local === 'del' ? 'deletion' : (local as 'moveFrom' | 'moveTo'),
        revisionKey: revisionKeyOf(doc, el),
        id: wAttr(el, 'id'),
        author: wAttr(el, 'author'),
        date: wAttr(el, 'date')
      }
    }
  }
  return null
}

function isDeletedChain(chain: Chain): boolean {
  return chain.some((el) => isW(el, 'del') || isW(el, 'moveFrom'))
}

/** Content container of a wrapper (sdt → its sdtContent). */
export function wrapperContent(el: Element): Element | null {
  if (isW(el, 'sdt')) return childW(el, 'sdtContent')
  return el
}

function textOfNodes(nodes: Node[]): string {
  let out = ''
  const visit = (node: Node) => {
    if (node.nodeType !== 1) return
    const el = node as Element
    if (isW(el, 't')) out += el.textContent || ''
    else if (isW(el, 'tab')) out += '\t'
    else if (isW(el, 'instrText') || isW(el, 'delText') || isW(el, 'rPr')) return
    for (let child = el.firstChild; child; child = child.nextSibling) visit(child)
  }
  for (const node of nodes) visit(node)
  return out
}

interface CollectContext {
  doc: DocxDocument
  resolver: PropsResolver
  paragraphStyleId: string | null
  openComments: Set<string>
  linkOf: (el: Element) => LinkMark
}

/**
 * Collect items and units of a paragraph. `fieldsIn` are complex fields open at paragraph start
 * (their content in this paragraph becomes read-only "fieldPart" atoms).
 */
export function collectParagraph(
  doc: DocxDocument,
  p: Element,
  fieldsIn: FieldFrameState[],
  resolver: PropsResolver,
  openComments: Set<string> = new Set(),
  part: string = doc.mainPart
): CollectedParagraph {
  const items: EditorInlineItem[] = []
  const units: Unit[] = []
  const rels = doc.pkg.rels(part)
  const ctx: CollectContext = {
    doc,
    resolver,
    paragraphStyleId: resolver.paragraphStyleId(p),
    openComments,
    linkOf: (el) => {
      const relId = nsAttr(el, NS.r, 'id')
      return { relId, url: relId ? (rels.get(relId)?.target ?? null) : null, anchor: wAttr(el, 'anchor') }
    }
  }
  let fieldDepth = fieldsIn.length
  let fieldPhaseResult = fieldsIn.every((frame) => frame.phase === 'result')

  const context = (chain: Chain) => {
    const link = [...chain].reverse().find((el) => isW(el, 'hyperlink'))
    return {
      revision: revisionOf(doc, chain),
      comments: ctx.openComments.size ? [...ctx.openComments] : undefined,
      link: link ? ctx.linkOf(link) : null
    }
  }

  const pushAtom = (
    kind: AtomKind,
    nodes: Node[],
    run: Element | null,
    chain: Chain,
    display: string,
    data?: EditorAtomItem['data'],
    marks?: EditorMarks
  ) => {
    const handle = handleFor(doc, nodes)
    const item: EditorAtomItem = { type: 'atom', kind, handle, display, ...context(chain) }
    if (marks) item.marks = marks
    if (data) item.data = data
    items.push(item)
    units.push({
      kind: 'atom',
      ch: '',
      run,
      node: nodes[0].nodeType === 1 ? (nodes[0] as Element) : null,
      nodes,
      offsetInNode: 0,
      chain,
      itemIndex: items.length - 1,
      handle
    })
  }

  const pushText = (text: string, node: Element, run: Element, chain: Chain, marks: EditorMarks) => {
    if (!text) return
    const last = items[items.length - 1]
    const lastUnit = units[units.length - 1]
    let itemIndex: number
    if (last && last.type === 'text' && lastUnit && lastUnit.run === run && lastUnit.kind === 'char') {
      last.text += text
      itemIndex = items.length - 1
    } else {
      items.push({ type: 'text', text, marks, source: handleFor(doc, [run]), ...context(chain) })
      itemIndex = items.length - 1
    }
    for (let i = 0; i < text.length; i++) {
      units.push({ kind: 'char', ch: text[i], run, node, nodes: [node], offsetInNode: i, chain, itemIndex })
    }
  }

  const visitRun = (run: Element, chain: Chain) => {
    const marks = resolver.runMarks(ctx.paragraphStyleId, childW(run, 'rPr'))
    const deleted = isDeletedChain(chain)
    let hasContent = false
    for (let child = run.firstChild; child; child = child.nextSibling) {
      if (child.nodeType !== 1) continue
      const el = child as Element
      if (isW(el, 'rPr')) continue
      hasContent = true
      const local = el.localName as string
      if (isW(el)) {
        if (local === 't' || local === 'delText') {
          pushText(el.textContent || '', el, run, chain, marks)
          continue
        }
        if (local === 'tab' || local === 'ptab') {
          pushAtom('tab', [el], run, chain, '\t', undefined, marks)
          continue
        }
        if (local === 'br') {
          const type = wAttr(el, 'type')
          pushAtom(
            type === 'page' ? 'pageBreak' : type === 'column' ? 'columnBreak' : 'break',
            [el],
            run,
            chain,
            '\n',
            undefined,
            marks
          )
          continue
        }
        if (local === 'cr') {
          pushAtom('break', [el], run, chain, '\n', undefined, marks)
          continue
        }
        if (local === 'noBreakHyphen' || local === 'softHyphen') {
          pushAtom(local, [el], run, chain, local === 'noBreakHyphen' ? '‑' : '­', undefined, marks)
          continue
        }
        if (local === 'sym') {
          const code = Number.parseInt(wAttr(el, 'char') || '', 16)
          pushAtom(
            'sym',
            [el],
            run,
            chain,
            Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '',
            { symFont: wAttr(el, 'font'), symChar: wAttr(el, 'char') },
            marks
          )
          continue
        }
        if (local === 'footnoteReference' || local === 'endnoteReference') {
          pushAtom(
            local === 'footnoteReference' ? 'footnoteRef' : 'endnoteRef',
            [el],
            run,
            chain,
            '',
            { noteId: wAttr(el, 'id') ?? undefined },
            marks
          )
          continue
        }
        if (local === 'commentReference') {
          pushAtom('commentRef', [el], run, chain, '', { commentId: wAttr(el, 'id') ?? undefined }, marks)
          continue
        }
      }
      if (isDrawingLike(el)) {
        pushAtom(
          'drawing',
          [el],
          run,
          chain,
          deleted ? '' : '￼',
          { imageRelIds: imageRelIdsOf(el), extent: drawingExtentOf(el), inline: !hasAnchor(el) },
          marks
        )
        continue
      }
      pushAtom('opaque', [el], run, chain, '', { nodeName: el.nodeName }, marks)
    }
    if (!hasContent) pushAtom('opaque', [run], null, chain, '', { nodeName: 'w:r' })
  }

  /** Try to take a complex field [begin .. end] as one atom among siblings. */
  const takeField = (begin: Element, chain: Chain): Element | null => {
    let depth = 0
    const nodes: Node[] = []
    let instr = ''
    let result = ''
    let phase: 'instr' | 'result' = 'instr'
    for (let cur: Node | null = begin; cur; cur = cur.nextSibling) {
      nodes.push(cur)
      if (!isW(cur, 'r')) {
        if (cur.nodeType === 1 && hasFieldChar(cur as Element)) return null
        if (cur.nodeType === 1 && depth === 1 && phase === 'result') result += textOfNodes([cur])
        continue
      }
      for (let child = cur.firstChild; child; child = child.nextSibling) {
        if (isW(child, 'fldChar')) {
          const type = wAttr(child, 'fldCharType')
          if (type === 'begin') depth++
          else if (type === 'separate' && depth === 1) phase = 'result'
          else if (type === 'end') depth--
        } else if ((isW(child, 'instrText') || isW(child, 'delInstrText')) && depth === 1)
          instr += child.textContent || ''
        else if (depth >= 1 && phase === 'result' && isW(child, 't')) result += child.textContent || ''
        else if (depth >= 1 && phase === 'result' && isW(child, 'tab')) result += '\t'
      }
      if (depth === 0) {
        pushAtom('field', nodes, null, chain, isDeletedChain(chain) ? '' : result, { instr: instr.trim() })
        return cur as Element
      }
    }
    return null
  }

  const visitContainer = (container: Element, chain: Chain) => {
    for (let child: Node | null = container.firstChild; child; child = child.nextSibling) {
      if (child.nodeType !== 1) {
        pushAtom('opaque', [child], null, chain, '', { nodeName: '#text' })
        continue
      }
      const el = child as Element
      if (isW(el) && PROPERTY_LOCALS.has(el.localName as string)) continue
      if (fieldDepth > 0) {
        // inside a field that began in an earlier paragraph
        pushAtom('fieldPart', [el], null, chain, fieldPhaseResult ? textOfNodes([el]) : '')
        for (const fc of fieldCharsOf(el)) {
          if (fc === 'begin') fieldDepth++
          else if (fc === 'end') fieldDepth--
          else if (fc === 'separate') fieldPhaseResult = true
        }
        continue
      }
      if (isM(el, 'oMath') || isM(el, 'oMathPara')) {
        pushAtom('math', [el], null, chain, isDeletedChain(chain) ? '' : ommlToLinear(el))
        continue
      }
      if (isW(el, 'r')) {
        if (startsField(el)) {
          const end = takeField(el, chain)
          if (end) {
            child = end
            continue
          }
          // field leaves this container: remaining siblings become field parts
          fieldDepth = 0
          for (let cur: Node | null = el; cur; cur = cur.nextSibling) {
            if (cur.nodeType !== 1) continue
            pushAtom('fieldPart', [cur], null, chain, '')
            for (const fc of fieldCharsOf(cur as Element)) fieldDepth += fc === 'begin' ? 1 : fc === 'end' ? -1 : 0
            child = cur
          }
          fieldPhaseResult = false
          continue
        }
        visitRun(el, chain)
        continue
      }
      if (isW(el, 'fldSimple')) {
        pushAtom('field', [el], null, chain, isDeletedChain(chain) ? '' : textOfNodes([el]), {
          instr: (wAttr(el, 'instr') || '').trim()
        })
        continue
      }
      if (isW(el) && WRAPPERS.has(el.localName as string)) {
        const content = wrapperContent(el)
        if (content) visitContainer(content, [...chain, el])
        continue
      }
      if (isW(el, 'bookmarkStart')) {
        pushAtom('bookmarkStart', [el], null, chain, '', {
          bookmarkId: wAttr(el, 'id') ?? undefined,
          bookmarkName: wAttr(el, 'name') ?? undefined
        })
        continue
      }
      if (isW(el, 'bookmarkEnd')) {
        pushAtom('bookmarkEnd', [el], null, chain, '', { bookmarkId: wAttr(el, 'id') ?? undefined })
        continue
      }
      if (isW(el, 'commentRangeStart')) {
        const id = wAttr(el, 'id') ?? ''
        pushAtom('commentStart', [el], null, chain, '', { commentId: id })
        ctx.openComments.add(id)
        continue
      }
      if (isW(el, 'commentRangeEnd')) {
        const id = wAttr(el, 'id') ?? ''
        ctx.openComments.delete(id)
        pushAtom('commentEnd', [el], null, chain, '', { commentId: id })
        continue
      }
      pushAtom('opaque', [el], null, chain, '', { nodeName: el.nodeName })
    }
  }

  visitContainer(p, [])
  return { items, units }
}

function hasAnchor(el: Element): boolean {
  let found = false
  const visit = (node: Element) => {
    for (const child of elementChildren(node)) {
      if (child.localName === 'anchor' && child.namespaceURI === NS.wp) found = true
      if (!found) visit(child)
    }
  }
  visit(el)
  return found
}

function startsField(run: Element): boolean {
  for (const child of elementChildren(run)) {
    if (isW(child, 'fldChar')) return wAttr(child, 'fldCharType') === 'begin'
    if (!isW(child, 'rPr')) return false
  }
  return false
}

function fieldCharsOf(el: Element): string[] {
  const out: string[] = []
  const visit = (node: Element) => {
    for (const child of elementChildren(node)) {
      if (isW(child, 'fldChar')) out.push(wAttr(child, 'fldCharType') || '')
      else visit(child)
    }
  }
  if (isW(el, 'fldChar')) out.push(wAttr(el, 'fldCharType') || '')
  else visit(el)
  return out
}

function hasFieldChar(el: Element): boolean {
  return fieldCharsOf(el).length > 0
}

// ---------------------------------------------------------------------------
// Block tree
// ---------------------------------------------------------------------------

function tcProps(tc: Element): {
  gridSpan: number
  vMerge: 'restart' | 'continue' | null
  width: number | null
  shading: string | null
  vAlign: string | null
} {
  const tcPr = childW(tc, 'tcPr')
  const gridSpan = Number(tcPr && childW(tcPr, 'gridSpan') ? wAttr(childW(tcPr, 'gridSpan') as Element, 'val') : 1) || 1
  const vMergeEl = tcPr ? childW(tcPr, 'vMerge') : null
  const tcW = tcPr ? childW(tcPr, 'tcW') : null
  const shd = tcPr ? childW(tcPr, 'shd') : null
  const vAlign = tcPr ? childW(tcPr, 'vAlign') : null
  const fill = shd ? wAttr(shd, 'fill') : null
  return {
    gridSpan,
    vMerge: vMergeEl ? (wAttr(vMergeEl, 'val') === 'restart' ? 'restart' : 'continue') : null,
    width: tcW && wAttr(tcW, 'w') !== null ? Number(wAttr(tcW, 'w')) : null,
    shading: fill && fill !== 'auto' ? fill : null,
    vAlign: vAlign ? wAttr(vAlign, 'val') : null
  }
}

/** Build the editor block tree of the main document (or another story part). */
export interface EditorNote {
  /** w:id of the footnote/endnote. */
  id: string
  kind: 'footnote' | 'endnote'
  /** separator / continuationSeparator / continuationNotice / normal. */
  noteType: string
  blocks: EditorBlock[]
}

/** Numbering labels of a story, cached per story index and package version. */
const LABEL_CACHE = new WeakMap<object, { version: number; labels: Map<Element, string | null> }>()

function numberingLabels(doc: DocxDocument, part: string, resolver: PropsResolver): Map<Element, string | null> {
  const index = doc.index(part)
  const cached = LABEL_CACHE.get(index)
  if (cached && cached.version === doc.pkg.version) return cached.labels
  const numbering = new Numbering(doc.numberingDom())
  const labels = new Map<Element, string | null>()
  for (const entry of index.paragraphs) {
    const numPr = paragraphNumPr(resolver.sheet, entry.el)
    if (numPr) labels.set(entry.el, numbering.next(numPr.numId, numPr.ilvl))
  }
  LABEL_CACHE.set(index, { version: doc.pkg.version, labels })
  return labels
}

/** Builds editor blocks for any container of a story (body, cell, header, one note ...). */
export class EditorModelWalker {
  readonly index: StoryIndex
  readonly resolver: PropsResolver
  private readonly labels: Map<Element, string | null>
  private readonly openComments = new Set<string>()
  private readonly sectionByParagraph = new Map<Element, number>()

  constructor(
    readonly doc: DocxDocument,
    readonly part: string = doc.mainPart,
    resolver?: PropsResolver
  ) {
    this.index = doc.index(part)
    this.resolver = resolver ?? new PropsResolver(doc)
    this.labels = numberingLabels(doc, part, this.resolver)
    for (const section of this.index.sections) {
      if (section.paragraph) this.sectionByParagraph.set(section.paragraph.el, section.sectionIndex)
    }
  }

  paragraphBlock(entry: ParagraphEntry): EditorParagraph {
    const props = resolveParagraphProps(this.resolver, entry.el) as ResolvedParagraphProps
    const numPr = paragraphNumPr(this.resolver.sheet, entry.el)
    props.numbering = numPr ? { ...numPr, label: this.labels.get(entry.el) ?? null } : null
    return {
      type: 'paragraph',
      paraId: this.doc.paraIdOf(entry.el),
      paragraphIndex: entry.index,
      props,
      items: collectParagraph(this.doc, entry.el, entry.fieldsIn, this.resolver, this.openComments, this.part).items
    }
  }

  tableBlock(tbl: Element): EditorTable {
    const table = this.index.tables.find((entry) => entry.el === tbl)
    const tblPr = childW(tbl, 'tblPr')
    const grid = childW(tbl, 'tblGrid')
    return {
      type: 'table',
      tableIndex: table?.tableIndex ?? -1,
      handle: handleFor(this.doc, [tbl]),
      styleId: tblPr && childW(tblPr, 'tblStyle') ? wAttr(childW(tblPr, 'tblStyle') as Element, 'val') : null,
      gridColumns: grid
        ? elementChildren(grid)
            .filter((el) => isW(el, 'gridCol'))
            .map((el) => Number(wAttr(el, 'w')) || 0)
        : [],
      rows: (table?.rows ?? []).map((row) => ({
        handle: handleFor(this.doc, [row.el]),
        header: !!(childW(row.el, 'trPr') && childW(childW(row.el, 'trPr') as Element, 'tblHeader')),
        cells: row.cells.map((cell) => {
          const blocks: EditorBlock[] = []
          this.walk(cell.el, blocks)
          return { handle: handleFor(this.doc, [cell.el]), ...tcProps(cell.el), blocks }
        })
      }))
    }
  }

  walk(container: Element, out: EditorBlock[]): void {
    for (const child of elementChildren(container)) {
      if (isW(child, 'p')) {
        const entry = this.index.byElement.get(child)
        if (!entry) continue
        out.push(this.paragraphBlock(entry))
        const sectionIndex = this.sectionByParagraph.get(child)
        if (sectionIndex !== undefined) {
          const sectPr = childW(childW(child, 'pPr') as Element, 'sectPr') as Element
          out.push({
            type: 'sectionBreak',
            sectionIndex,
            breakType: childW(sectPr, 'type') ? wAttr(childW(sectPr, 'type') as Element, 'val') : null
          })
        }
      } else if (isW(child, 'tbl')) {
        out.push(this.tableBlock(child))
      } else if (isW(child, 'sdt')) {
        const content = childW(child, 'sdtContent')
        if (content) this.walk(content, out)
      } else if (isW(child, 'customXml')) {
        this.walk(child, out)
      } else if (isW(child, 'sectPr')) {
        if (container === this.doc.body) {
          const final = this.index.sections.find((section) => section.sectPr === child)
          out.push({
            type: 'sectionBreak',
            sectionIndex: final?.sectionIndex ?? this.index.sections.length - 1,
            breakType: childW(child, 'type') ? wAttr(childW(child, 'type') as Element, 'val') : null
          })
        }
      } else if (!isW(child, 'tcPr')) {
        out.push({
          type: 'opaqueBlock',
          handle: handleFor(this.doc, [child]),
          name: child.nodeName,
          text: textOfNodes([child])
        })
      }
    }
  }

  /** Footnotes / endnotes of a notes part as separate note stories. */
  notes(): EditorNote[] {
    const kind = this.index.kind === 'endnotes' ? 'endnote' : 'footnote'
    const root = this.doc.pkg.getXml(this.part).documentElement as Element
    return elementChildren(root)
      .filter((el) => isW(el, kind))
      .map((el) => {
        const blocks: EditorBlock[] = []
        this.walk(el, blocks)
        return { id: wAttr(el, 'id') ?? '', kind, noteType: wAttr(el, 'type') ?? 'normal', blocks }
      })
  }
}

/**
 * Build the editor block tree of the main document or another story part. For footnote/endnote
 * parts the notes are returned as separate stories in `notes` (and `blocks` is empty).
 */
export function getEditorModel(doc: DocxDocument, part: string = doc.mainPart): EditorModel {
  const walker = new EditorModelWalker(doc, part)
  if (walker.index.kind === 'footnotes' || walker.index.kind === 'endnotes') {
    return { part, blocks: [], notes: walker.notes() }
  }
  const blocks: EditorBlock[] = []
  const root = walker.index.kind === 'document' ? doc.body : (doc.pkg.getXml(part).documentElement as Element)
  walker.walk(root, blocks)
  return { part, blocks }
}
