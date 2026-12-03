/**
 * Low-level inline (run-level) DOM primitives shared by the edit modules.
 */
import { DocxError } from './errors'
import { computeLayout, type ParagraphLayout, type ProtectedSpan, type Seg } from './layout'
import type { FieldFrameState } from './model'
import {
  childW,
  createW,
  type Document,
  type Element,
  elementChildren,
  isW,
  type Node,
  NS,
  sanitizeXmlText,
  setDirectText,
  setWAttr,
  wAttr
} from './xml'

export const TMP_NS = 'urn:easyidea:docx-engine:tmp'

const REMOVABLE_WHEN_EMPTY = new Set([
  'hyperlink',
  'ins',
  'del',
  'moveTo',
  'moveFrom',
  'smartTag',
  'customXml',
  'dir',
  'bdo'
])
const PROPERTY_CHILDREN = new Set(['rPr', 'pPr', 'smartTagPr', 'customXmlPr'])
const REVISION_MARKS_IN_RPR = new Set(['ins', 'del', 'moveFrom', 'moveTo', 'rPrChange'])

export interface TrackedOptions {
  author: string
  /** Word-style date (local wall-clock time with a `Z`, see `wordDate`); defaults to now. */
  date?: string
}

const pad2 = (n: number): string => String(n).padStart(2, '0')

/**
 * Word and WPS write w:date as *local wall-clock time* followed by `Z` and show those digits as
 * they are (they do not treat it as UTC). Writing true UTC would put our comments and revisions
 * hours off in Word, and theirs hours off in ours, so we follow Word.
 */
export function wordDate(date: Date = new Date()): string {
  return (
    `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}` +
    `T${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}Z`
  )
}

/** The real UTC instant of a Word-style date (for w16cex:dateUtc, which Word does write as UTC). */
export function wordDateToUtc(value: string | undefined): string {
  const match = value ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(value) : null
  const date = match ? new Date(+match[1], +match[2] - 1, +match[3], +match[4], +match[5], +match[6]) : new Date()
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

export function revisionDate(tracked: TrackedOptions): string {
  return tracked.date ?? wordDate()
}

/** Deep clone of a run's rPr without revision markers (rPrChange, paragraph-mark ins/del). */
export function cloneRunProps(source: Element | null, options: { dropVertAlign?: boolean } = {}): Element | null {
  if (!source) return null
  const clone = source.cloneNode(true) as Element
  for (const child of elementChildren(clone)) {
    if (isW(child) && REVISION_MARKS_IN_RPR.has(child.localName as string)) clone.removeChild(child)
    else if (options.dropVertAlign && isW(child, 'vertAlign')) clone.removeChild(child)
  }
  if (!clone.firstChild && clone.attributes.length === 0) return clone
  return clone
}

export function runProps(run: Element | null): Element | null {
  return run ? childW(run, 'rPr') : null
}

/** Paragraph-mark run properties (pPr/rPr) converted to a run rPr. */
export function paragraphMarkRunProps(p: Element): Element | null {
  const pPr = childW(p, 'pPr')
  const rPr = pPr ? childW(pPr, 'rPr') : null
  if (!rPr) return null
  const clone = createW(p.ownerDocument, 'rPr')
  for (const child of elementChildren(rPr)) {
    if (isW(child) && REVISION_MARKS_IN_RPR.has(child.localName as string)) continue
    clone.appendChild(child.cloneNode(true))
  }
  return clone.firstChild ? clone : null
}

export function hasVertAlign(run: Element | null): boolean {
  const rPr = runProps(run)
  const vertAlign = rPr ? childW(rPr, 'vertAlign') : null
  const value = vertAlign ? wAttr(vertAlign, 'val') : null
  return value === 'superscript' || value === 'subscript'
}

/** Build run content nodes for text: w:t chunks, w:tab for \t, w:br for \n, special hyphens. */
export function buildRunContent(doc: Document | null, text: string): Element[] {
  const clean = sanitizeXmlText(text.replace(/\r\n?/g, '\n'))
  if (clean.includes('￼')) {
    throw new DocxError('Inserted text may not contain U+FFFC (object placeholder)', 'invalid-text')
  }
  const out: Element[] = []
  let buffer = ''
  const flush = () => {
    if (!buffer) return
    const t = createW(doc, 't')
    setDirectText(t, buffer)
    out.push(t)
    buffer = ''
  }
  for (const ch of clean) {
    if (ch === '\t') {
      flush()
      out.push(createW(doc, 'tab'))
    } else if (ch === '\n') {
      flush()
      out.push(createW(doc, 'br'))
    } else if (ch === '‑') {
      flush()
      out.push(createW(doc, 'noBreakHyphen'))
    } else if (ch === '­') {
      flush()
      out.push(createW(doc, 'softHyphen'))
    } else buffer += ch
  }
  flush()
  return out
}

export function createRun(doc: Document | null, rPr: Element | null, content: Element[]): Element {
  const run = createW(doc, 'r')
  if (rPr) run.appendChild(rPr)
  for (const node of content) run.appendChild(node)
  return run
}

/** Split the w:t of a text segment at an absolute paragraph offset (no-op at segment edges). */
export function splitTextSegAt(seg: Seg, offset: number): void {
  if (seg.kind !== 'text' || offset <= seg.start || offset >= seg.end) return
  const t = seg.node
  const text = t.textContent || ''
  const cut = offset - seg.start
  const right = t.cloneNode(false) as Element
  setDirectText(t, text.slice(0, cut))
  setDirectText(right, text.slice(cut))
  t.parentNode?.insertBefore(right, t.nextSibling)
}

/** Ensure no text segment crosses any of the given offsets; returns a fresh layout. */
export function isolateOffsets(p: Element, fieldsIn: FieldFrameState[], offsets: number[]): ParagraphLayout {
  let layout = computeLayout(p, fieldsIn)
  let changed = false
  // descending order: a split keeps the left part in the original node, so stale segs stay valid
  const sorted = [...new Set(offsets)].sort((a, b) => b - a)
  for (const offset of sorted) {
    for (const seg of layout.segs) {
      if (seg.kind === 'text' && offset > seg.start && offset < seg.end) {
        splitTextSegAt(seg, offset)
        changed = true
      }
    }
  }
  if (changed) layout = computeLayout(p, fieldsIn)
  return layout
}

/**
 * Split a run before `node` (a content child). Returns the new right-hand run (inserted after the
 * original) or null when `node` is the first content child (nothing to split).
 */
export function splitRunBefore(run: Element, node: Node | null): Element | null {
  if (!node) return null
  let hasContentBefore = false
  for (let child = run.firstChild; child && child !== node; child = child.nextSibling) {
    if (child.nodeType === 1 && !isW(child, 'rPr')) hasContentBefore = true
  }
  if (!hasContentBefore) return null
  const right = run.cloneNode(false) as Element
  const rPr = childW(run, 'rPr')
  if (rPr) right.appendChild(rPr.cloneNode(true))
  let cur: Node | null = node
  while (cur) {
    const next: Node | null = cur.nextSibling
    right.appendChild(cur)
    cur = next
  }
  run.parentNode?.insertBefore(right, run.nextSibling)
  return right
}

/** Split a run after `node`. Returns the right-hand run or null when nothing follows. */
export function splitRunAfter(run: Element, node: Node): Element | null {
  let next = node.nextSibling
  while (next && next.nodeType !== 1) next = next.nextSibling
  if (!next) return null
  return splitRunBefore(run, next)
}

/** Isolate `nodes` (consecutive content children of `run`) in their own run; returns that run. */
export function isolateNodesInRun(run: Element, nodes: Element[]): Element {
  if (nodes.length === 0) return run
  const first = nodes[0]
  const last = nodes[nodes.length - 1]
  const middle = splitRunBefore(run, first) ?? run
  splitRunAfter(middle, last)
  return middle
}

/** Is the element an empty run / wrapper that should be removed after deletions? */
function isEmptyContainer(el: Element): boolean {
  for (let child = el.firstChild; child; child = child.nextSibling) {
    if (child.nodeType !== 1) continue
    if (isW(child) && PROPERTY_CHILDREN.has(child.localName as string)) continue
    return false
  }
  return true
}

/** Remove `el` if empty, then walk up removing emptied wrappers (never the paragraph). */
export function removeIfEmpty(el: Element | null): void {
  let cur: Element | null = el
  while (cur && cur.parentNode) {
    const local = cur.localName as string
    const removable = isW(cur, 'r') || (isW(cur) && REMOVABLE_WHEN_EMPTY.has(local))
    if (!removable || !isEmptyContainer(cur)) return
    const parent = cur.parentNode as Element
    parent.removeChild(cur)
    cur = parent
  }
}

/** Merge adjacent w:t siblings in a run (keeps attributes of the first; sets xml:space as needed). */
export function mergeAdjacentText(run: Element): void {
  let child = run.firstChild
  while (child) {
    const next: Node | null = child.nextSibling
    if ((isW(child, 't') && next && isW(next, 't')) || (isW(child, 'delText') && next && isW(next, 'delText'))) {
      setDirectText(child, (child.textContent || '') + (next.textContent || ''))
      run.removeChild(next)
      continue
    }
    child = next
  }
}

/** Convert w:t → w:delText and w:instrText → w:delInstrText inside `root`. */
export function convertToDeleted(root: Element): void {
  const doc = root.ownerDocument
  const visit = (el: Element) => {
    for (const child of elementChildren(el)) {
      if (isW(child, 't') || isW(child, 'instrText')) {
        const replacement = createW(doc, child.localName === 't' ? 'delText' : 'delInstrText')
        for (let i = 0; i < child.attributes.length; i++) {
          const attr = child.attributes.item(i)
          if (attr) replacement.setAttributeNS(attr.namespaceURI, attr.name, attr.value)
        }
        while (child.firstChild) replacement.appendChild(child.firstChild)
        el.replaceChild(replacement, child)
      } else if (!isW(child, 'rPr')) visit(child)
    }
  }
  visit(root)
}

/** Convert w:delText → w:t and w:delInstrText → w:instrText inside `root`. */
export function convertFromDeleted(root: Element): void {
  const doc = root.ownerDocument
  const visit = (el: Element) => {
    for (const child of elementChildren(el)) {
      if (isW(child, 'delText') || isW(child, 'delInstrText')) {
        const replacement = createW(doc, child.localName === 'delText' ? 't' : 'instrText')
        for (let i = 0; i < child.attributes.length; i++) {
          const attr = child.attributes.item(i)
          if (attr) replacement.setAttributeNS(attr.namespaceURI, attr.name, attr.value)
        }
        while (child.firstChild) replacement.appendChild(child.firstChild)
        el.replaceChild(replacement, child)
      } else visit(child)
    }
  }
  visit(root)
}

export function createRevisionWrapper(
  doc: Document | null,
  type: 'ins' | 'del',
  id: number,
  tracked: TrackedOptions
): Element {
  return createW(doc, type, { id, author: tracked.author, date: revisionDate(tracked) })
}

/** Nearest ancestor revision wrapper (w:ins/w:del/w:moveTo/w:moveFrom) below the paragraph. */
export function revisionAncestor(node: Node, paragraph: Element): Element | null {
  for (let cur = node.parentNode; cur && cur !== paragraph; cur = cur.parentNode) {
    if (isW(cur, 'ins') || isW(cur, 'del') || isW(cur, 'moveTo') || isW(cur, 'moveFrom')) return cur as Element
  }
  return null
}

/**
 * Split a wrapper element (w:ins, w:hyperlink...) before `child` so that content can be placed
 * between the halves. Returns the insertion point (parent + reference node).
 */
export function splitWrapperBefore(
  wrapper: Element,
  child: Node | null,
  newId?: () => number
): { parent: Node; before: Node | null } {
  const parent = wrapper.parentNode as Node
  if (!child) return { parent, before: wrapper.nextSibling }
  let first: Node | null = wrapper.firstChild
  while (
    first &&
    (first.nodeType !== 1 || (isW(first) && PROPERTY_CHILDREN.has((first as Element).localName as string)))
  ) {
    first = first.nextSibling
  }
  if (child === first) return { parent, before: wrapper }
  const clone = wrapper.cloneNode(false) as Element
  if (newId && wAttr(clone, 'id') !== null) setWAttr(clone, 'id', newId())
  let cur: Node | null = child
  while (cur) {
    const next: Node | null = cur.nextSibling
    clone.appendChild(cur)
    cur = next
  }
  parent.insertBefore(clone, wrapper.nextSibling)
  return { parent, before: clone }
}

export function createTmpMarker(doc: Document | null): Element {
  if (!doc) throw new Error('createTmpMarker: missing owner document')
  return doc.createElementNS(TMP_NS, 'tmp:anchor')
}

// ---------------------------------------------------------------------------
// Construct boundaries for protected spans
// ---------------------------------------------------------------------------

function constructStart(span: ProtectedSpan, seg: Seg | undefined): Node | null {
  if (span.kind === 'field') return span.members?.[0] ?? null
  if (span.kind === 'fieldSimple' || span.kind === 'math') return span.node
  if (span.kind === 'object') return seg?.run ?? span.node
  return null
}

function constructEnd(span: ProtectedSpan, seg: Seg | undefined): Node | null {
  if (span.kind === 'field') return span.members ? span.members[span.members.length - 1] : null
  if (span.kind === 'fieldSimple' || span.kind === 'math') return span.node
  if (span.kind === 'object') return seg?.run ?? span.node
  return null
}

export interface BoundaryPosition {
  parent: Node
  before: Node | null
  /** Run whose formatting new text should inherit (may be null). */
  formatRun: Element | null
}

function isRunLevelContainer(node: Node): boolean {
  return (
    isW(node, 'p') ||
    isW(node, 'hyperlink') ||
    isW(node, 'ins') ||
    isW(node, 'moveTo') ||
    isW(node, 'smartTag') ||
    isW(node, 'customXml') ||
    isW(node, 'sdtContent') ||
    isW(node, 'dir') ||
    isW(node, 'bdo')
  )
}

/**
 * Resolve a run-level insertion point at `offset` (layout must be isolated at `offset`).
 * `prefer` decides which neighbour to attach to when both are eligible.
 * Throws when the offset is strictly inside a protected span.
 */
export function boundaryPosition(
  layout: ParagraphLayout,
  offset: number,
  prefer: 'left' | 'right' = 'left'
): BoundaryPosition {
  for (const span of layout.spans) {
    if (span.start < offset && offset < span.end) {
      throw new DocxError(
        `Offset ${offset} is inside a protected ${span.kind} (${span.start}-${span.end})`,
        'inside-protected',
        { offset, span: { kind: span.kind, start: span.start, end: span.end, instr: span.instr } }
      )
    }
  }
  const p = layout.el
  let left: Seg | undefined
  let right: Seg | undefined
  for (const seg of layout.segs) {
    if (seg.end <= offset) left = seg
    else if (seg.start >= offset && !right) right = seg
  }
  if (left && left.end !== offset) left = undefined
  if (right && right.start !== offset) right = undefined

  const fromLeft = (): BoundaryPosition | null => {
    if (!left) return null
    if (left.span >= 0) {
      const span = layout.spans[left.span]
      const end = constructEnd(span, left)
      if (!end) return null
      return { parent: end.parentNode as Node, before: end.nextSibling, formatRun: left.run }
    }
    const run = left.run as Element
    splitRunAfter(run, left.node)
    return { parent: run.parentNode as Node, before: run.nextSibling, formatRun: run }
  }
  const fromRight = (): BoundaryPosition | null => {
    if (!right) return null
    if (right.span >= 0) {
      const span = layout.spans[right.span]
      const start = constructStart(span, right)
      if (!start) return null
      return { parent: start.parentNode as Node, before: start, formatRun: right.run }
    }
    const run = right.run as Element
    const after = splitRunBefore(run, right.node)
    const target = after ?? run
    return { parent: target.parentNode as Node, before: target, formatRun: target }
  }
  const order = prefer === 'left' ? [fromLeft, fromRight] : [fromRight, fromLeft]
  for (const attempt of order) {
    const position = attempt()
    if (position && isRunLevelContainer(position.parent)) return position
  }
  // empty paragraph (or only zero-width content): append at the end of the paragraph
  return { parent: p, before: null, formatRun: null }
}

export function insertAt(position: { parent: Node; before: Node | null }, node: Node): void {
  position.parent.insertBefore(node, position.before)
}

export { NS }
