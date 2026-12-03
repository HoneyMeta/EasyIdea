/**
 * Format-preserving text edits.
 *
 * All edits are expressed as hunks over a paragraph's visible text (see layout.ts). Unchanged spans
 * keep their runs untouched; new text goes into the run of the replaced text (or the best
 * neighbour run for pure insertions) so it inherits its formatting. With `tracked`, deletions are
 * wrapped in w:del (w:t → w:delText) and insertions in w:ins.
 */
import { applyHunks, diffText, type Hunk } from './diff'
import type { DocxDocument, ParagraphRef } from './document'
import { DocxError } from './errors'
import {
  boundaryPosition,
  buildRunContent,
  cloneRunProps,
  convertToDeleted,
  createRevisionWrapper,
  createRun,
  createTmpMarker,
  hasVertAlign,
  isolateNodesInRun,
  isolateOffsets,
  mergeAdjacentText,
  paragraphMarkRunProps,
  removeIfEmpty,
  revisionAncestor,
  runProps,
  splitRunAfter,
  splitRunBefore,
  splitWrapperBefore,
  type TrackedOptions
} from './inline'
import { computeLayout, hashText, OBJECT_CHAR, type ParagraphLayout, type ProtectedSpan, type Seg } from './layout'
import type { ParagraphEntry } from './model'
import { type Element, isW, type Node, wAttr } from './xml'

export type { Hunk, TrackedOptions }

export interface TextEditOptions {
  /** Emit tracked changes (w:ins / w:del) with this author/date. */
  tracked?: TrackedOptions
  /** Allow deleting whole protected constructs (fields, equations, images) fully covered by a deletion. */
  allowDeleteProtected?: boolean
  /** Refuse the edit when the paragraph's current text hash differs (optimistic concurrency). */
  expectedHash?: string
  /** Refuse the edit when the paragraph's current text differs. */
  expectedText?: string
}

export interface TextEditSummary {
  op: string
  part: string
  paraId: string
  paraIdAssigned: boolean
  paragraphIndex: number
  changed: boolean
  hunks: Hunk[]
  insertedChars: number
  deletedChars: number
  revisionIds: number[]
  oldText: string
  newText: string
  newHash: string
  /** Protected constructs / markers inside edited ranges that were kept in place automatically. */
  preservedAtoms: PreservedAtom[]
}

export interface PreservedAtom {
  kind: string
  text: string
  instr?: string
  /** Offsets in the old paragraph text. */
  start: number
  end: number
}

/** How hunks were produced: 'diff' (whole new text) or 'explicit' (caller-chosen range). */
export type HunkMode = 'diff' | 'explicit'

const WORDISH = /[\p{L}\p{N}_]/u
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

function snapCut(text: string, k: number): number {
  const isBoundary = (i: number) =>
    i <= 0 ||
    i >= text.length ||
    !(WORDISH.test(text[i - 1]) && WORDISH.test(text[i])) ||
    CJK.test(text[i - 1]) ||
    CJK.test(text[i])
  for (let d = 0; d <= 12; d++) {
    if (isBoundary(k - d)) return Math.max(0, k - d)
    if (isBoundary(k + d)) return Math.min(text.length, k + d)
  }
  return k
}

/**
 * Keep protected constructs (fields, equations, images) and zero-width markers that lie inside
 * edited ranges: each hunk is split around them and its replacement text distributed to the
 * nearest corresponding positions. In 'explicit' mode a non-empty range made only of protected
 * constructs is refused (the caller targeted the atom itself).
 */
export function preserveProtectedInHunks(
  layout: ParagraphLayout,
  hunks: Hunk[],
  mode: HunkMode
): { hunks: Hunk[]; preserved: PreservedAtom[] } {
  const out: Hunk[] = []
  const preserved: PreservedAtom[] = []
  const insideSpan = (offset: number) => layout.spans.some((span) => span.start < offset && offset < span.end)
  for (const hunk of hunks) {
    const text = mode === 'diff' ? hunk.text.split(OBJECT_CHAR).join('') : hunk.text
    for (const marker of layout.markers) {
      if (marker.offset > hunk.start && marker.offset < hunk.end) {
        preserved.push({ kind: marker.kind, text: '', start: marker.offset, end: marker.offset })
      }
    }
    const spans = layout.spans
      .filter((span) => span.end > span.start && span.start < hunk.end && hunk.start < span.end)
      .sort((a, b) => a.start - b.start)
    if (!spans.length) {
      if (hunk.end > hunk.start || text) out.push({ ...hunk, text })
      continue
    }
    if (mode === 'explicit' && hunk.end > hunk.start) {
      let covered = hunk.start
      for (const span of spans) if (span.start <= covered) covered = Math.max(covered, span.end)
      if (covered >= hunk.end) {
        const span = spans[0]
        throw new DocxError(
          `The edit range consists of a protected ${span.kind} "${layout.text.slice(span.start, span.end)}"; pass allowDeleteProtected to delete it`,
          'edit-deletes-protected',
          { span: { kind: span.kind, start: span.start, end: span.end, instr: span.instr?.trim() } }
        )
      }
    }
    const intervals: Array<{ start: number; end: number; insertable: boolean }> = []
    let cursor = hunk.start
    for (const span of spans) {
      const end = Math.max(cursor, Math.min(span.start, hunk.end))
      intervals.push({ start: cursor, end, insertable: !insideSpan(cursor) })
      cursor = Math.max(cursor, span.end)
      preserved.push({
        kind: span.kind,
        text: layout.text.slice(span.start, span.end),
        instr: span.instr?.trim(),
        start: span.start,
        end: span.end
      })
    }
    intervals.push({ start: cursor, end: Math.max(cursor, hunk.end), insertable: !insideSpan(cursor) })
    const oldLength = Math.max(1, hunk.end - hunk.start)
    const cuts: number[] = []
    let last = 0
    for (const span of spans) {
      const rel = (Math.min(Math.max(span.start, hunk.start), hunk.end) - hunk.start) / oldLength
      const cut = Math.max(last, snapCut(text, Math.round(rel * text.length)))
      cuts.push(cut)
      last = cut
    }
    const segments: string[] = []
    let from = 0
    for (const cut of cuts) {
      segments.push(text.slice(from, cut))
      from = cut
    }
    segments.push(text.slice(from))
    let carry = ''
    const produced: Hunk[] = []
    intervals.forEach((interval, i) => {
      const segment = carry + segments[i]
      if (!interval.insertable) {
        carry = segment
        if (interval.end > interval.start) produced.push({ start: interval.start, end: interval.end, text: '' })
        return
      }
      carry = ''
      if (interval.end > interval.start || segment)
        produced.push({ start: interval.start, end: interval.end, text: segment })
    })
    if (carry) {
      const target = produced.find((item) => !insideSpan(item.start))
      if (target) target.text = carry + target.text
    }
    out.push(...produced)
  }
  return { hunks: out, preserved }
}

interface HunkContext {
  doc: DocxDocument
  entry: ParagraphEntry
  options: TextEditOptions
  revisionIds: number[]
}

function spanCovered(span: ProtectedSpan, start: number, end: number): boolean {
  return span.end > span.start && start <= span.start && span.end <= end
}

/** Validate hunks against protected spans (throws DocxError). */
export function validateHunks(layout: ParagraphLayout, hunks: Hunk[], options: TextEditOptions): void {
  for (const hunk of hunks) {
    if (hunk.start < 0 || hunk.end > layout.text.length || hunk.start > hunk.end) {
      throw new DocxError(`Range ${hunk.start}-${hunk.end} is outside the paragraph text`, 'range-out-of-bounds')
    }
    for (const span of layout.spans) {
      if (span.end <= span.start) continue
      const describe = {
        kind: span.kind,
        start: span.start,
        end: span.end,
        text: layout.text.slice(span.start, span.end),
        instr: span.instr?.trim()
      }
      if (hunk.end > hunk.start && span.start < hunk.end && hunk.start < span.end) {
        if (!spanCovered(span, hunk.start, hunk.end)) {
          throw new DocxError(
            `Edit ${hunk.start}-${hunk.end} cuts through a protected ${span.kind} "${describe.text}" (${span.start}-${span.end}); edit around it or replace it as a whole`,
            'edit-cuts-protected',
            { span: describe, hunk }
          )
        }
        if (!options.allowDeleteProtected) {
          throw new DocxError(
            `Edit ${hunk.start}-${hunk.end} would delete a protected ${span.kind} "${describe.text}"; keep it in the new text or pass allowDeleteProtected`,
            'edit-deletes-protected',
            { span: describe, hunk }
          )
        }
        if (!span.members) {
          throw new DocxError(
            `The ${span.kind} at ${span.start}-${span.end} spans several paragraphs and cannot be deleted here`,
            'edit-deletes-protected',
            { span: describe, hunk }
          )
        }
        if (options.tracked && (span.kind === 'math' || span.kind === 'fieldSimple')) {
          throw new DocxError(`Tracked deletion of a ${span.kind} is not supported`, 'unsupported-tracked-delete', {
            span: describe
          })
        }
      }
      if (hunk.text && span.start < hunk.start && hunk.start < span.end) {
        throw new DocxError(
          `Cannot insert text inside a protected ${span.kind} "${describe.text}"`,
          'insert-inside-protected',
          { span: describe, hunk }
        )
      }
    }
  }
}

function neighbourScore(layout: ParagraphLayout, seg: Seg | undefined, p: Element): number {
  if (!seg) return -1000
  if (seg.span >= 0 || seg.kind === 'object' || seg.kind === 'math' || !seg.run) return -100
  let score = 0
  if (hasVertAlign(seg.run)) score -= 5
  for (let cur = seg.run.parentNode; cur && cur !== p; cur = cur.parentNode) {
    if (isW(cur, 'hyperlink')) score -= 2
    if (isW(cur, 'ins') || isW(cur, 'moveTo')) score -= 1
  }
  void layout
  return score
}

function neighbours(layout: ParagraphLayout, start: number, end: number): { left?: Seg; right?: Seg } {
  let left: Seg | undefined
  let right: Seg | undefined
  for (const seg of layout.segs) {
    if (seg.end === start) left = seg
    if (seg.start === end && !right) right = seg
  }
  return { left, right }
}

function nearestPlainRun(layout: ParagraphLayout, offset: number): Element | null {
  let best: Element | null = null
  for (const seg of layout.segs) {
    if (seg.span >= 0 || !seg.run || seg.kind !== 'text') continue
    if (seg.start < offset || !best) best = seg.run
    if (seg.start >= offset) break
  }
  return best
}

/** Apply a single hunk to a paragraph (layout is recomputed). */
function applyHunk(ctx: HunkContext, hunk: Hunk): void {
  const p = ctx.entry.el
  const doc = p.ownerDocument
  const { start, end, text } = hunk
  const layout = isolateOffsets(p, ctx.entry.fieldsIn, [start, end])
  const deleteSpans = end > start ? layout.spans.filter((span) => spanCovered(span, start, end)) : []
  const deleteSegs = layout.segs.filter((seg) => seg.span < 0 && seg.start >= start && seg.end <= end)
  if (ctx.options.tracked) applyTracked(ctx, layout, hunk, deleteSegs, deleteSpans)
  else applyPlain(layout, hunk, deleteSegs, deleteSpans)
  void doc
  void text
}

function applyPlain(layout: ParagraphLayout, hunk: Hunk, deleteSegs: Seg[], deleteSpans: ProtectedSpan[]): void {
  const p = layout.el
  const doc = p.ownerDocument
  const touched = new Set<Element>()
  if (hunk.text) {
    const content = buildRunContent(doc, hunk.text)
    const firstDeleted = deleteSegs.find((seg) => seg.run)
    if (firstDeleted?.run) {
      for (const node of content) firstDeleted.run.insertBefore(node, firstDeleted.node)
      touched.add(firstDeleted.run)
    } else {
      const { left, right } = neighbours(layout, hunk.start, hunk.end)
      const leftScore = neighbourScore(layout, left, p)
      const rightScore = neighbourScore(layout, right, p)
      if (leftScore > -100 && leftScore >= rightScore && left?.run) {
        let ref: Node | null = left.node.nextSibling
        for (const node of content) {
          left.run.insertBefore(node, ref)
          ref = node.nextSibling
        }
        touched.add(left.run)
      } else if (rightScore > -100 && right?.run) {
        for (const node of content) right.run.insertBefore(node, right.node)
        touched.add(right.run)
      } else {
        const position = boundaryPosition(layout, hunk.start, 'left')
        const source = position.formatRun && !position.formatRun.parentNode ? null : nearestPlainRun(layout, hunk.start)
        const rPr = source ? cloneRunProps(runProps(source), { dropVertAlign: true }) : paragraphMarkRunProps(p)
        position.parent.insertBefore(createRun(doc, rPr, content), position.before)
      }
    }
  }
  for (const seg of deleteSegs) {
    seg.node.parentNode?.removeChild(seg.node)
    if (seg.run) touched.add(seg.run)
  }
  for (const span of deleteSpans) {
    for (const member of span.members ?? []) {
      const parent = member.parentNode as Element | null
      parent?.removeChild(member)
      if (parent && isW(parent, 'r')) touched.add(parent)
      else if (parent) removeIfEmpty(parent)
    }
  }
  for (const run of touched) {
    if (!run.parentNode) continue
    mergeAdjacentText(run)
    removeIfEmpty(run)
  }
}

function applyTracked(
  ctx: HunkContext,
  layout: ParagraphLayout,
  hunk: Hunk,
  deleteSegs: Seg[],
  deleteSpans: ProtectedSpan[]
): void {
  const tracked = ctx.options.tracked as TrackedOptions
  const p = layout.el
  const doc = p.ownerDocument
  const deletedRuns: Element[] = []
  let formatRun: Element | null = null

  // 1. isolate deleted content into their own runs (groups of consecutive nodes per run)
  const byRun = new Map<Element, Element[]>()
  const runOrder: Element[] = []
  for (const seg of deleteSegs) {
    const run = seg.run as Element
    if (!byRun.has(run)) {
      byRun.set(run, [])
      runOrder.push(run)
    }
    ;(byRun.get(run) as Element[]).push(seg.node)
  }
  const pieces: Array<{ order: number; run: Element }> = []
  for (const run of runOrder) {
    const nodes = byRun.get(run) as Element[]
    // split nodes into groups of consecutive siblings
    const groups: Element[][] = []
    for (const node of nodes) {
      const last = groups[groups.length - 1]
      if (last) {
        let prev = node.previousSibling
        while (prev && prev.nodeType !== 1) prev = prev.previousSibling
        if (prev === last[last.length - 1]) {
          last.push(node)
          continue
        }
      }
      groups.push([node])
    }
    let current = run
    for (const group of groups) {
      const piece = isolateNodesInRun(current, group)
      pieces.push({ order: pieces.length, run: piece })
      if (!formatRun) formatRun = piece
      let next = piece.nextSibling
      while (next && !isW(next, 'r')) next = next.nextSibling
      current = (next as Element) ?? piece
    }
  }
  for (const piece of pieces) deletedRuns.push(piece.run)
  for (const span of deleteSpans) {
    if (span.kind === 'field') deletedRuns.push(...(span.members as Element[]))
    else if (span.kind === 'object') {
      const drawing = span.node as Element
      const run = drawing.parentNode as Element
      deletedRuns.push(isolateNodesInRun(run, [drawing]))
    }
  }
  deletedRuns.sort((a, b) => compareDocumentOrder(a, b))

  // 2. insertion anchor
  let marker: Element | null = null
  if (hunk.text) {
    marker = createTmpMarker(doc)
    if (deletedRuns.length) {
      const first = deletedRuns[0]
      const last = deletedRuns[deletedRuns.length - 1]
      if (last.parentNode === first.parentNode) last.parentNode?.insertBefore(marker, last.nextSibling)
      else first.parentNode?.insertBefore(marker, first)
      if (!formatRun) formatRun = nearestPlainRun(layout, hunk.start)
    } else {
      const { left, right } = neighbours(layout, hunk.start, hunk.end)
      const leftScore = neighbourScore(layout, left, p)
      const rightScore = neighbourScore(layout, right, p)
      if (leftScore > -100 && leftScore >= rightScore && left?.run) {
        splitRunAfter(left.run, left.node)
        left.run.parentNode?.insertBefore(marker, left.run.nextSibling)
        formatRun = left.run
      } else if (rightScore > -100 && right?.run) {
        const target = splitRunBefore(right.run, right.node) ?? right.run
        target.parentNode?.insertBefore(marker, target)
        formatRun = target
      } else {
        const position = boundaryPosition(layout, hunk.start, 'left')
        position.parent.insertBefore(marker, position.before)
        formatRun = null
      }
    }
  }
  const formatProps = formatRun
    ? cloneRunProps(runProps(formatRun), { dropVertAlign: !!formatRun && neighbourIsProtected(layout, formatRun) })
    : nearestPlainRun(layout, hunk.start)
      ? cloneRunProps(runProps(nearestPlainRun(layout, hunk.start)), { dropVertAlign: true })
      : paragraphMarkRunProps(p)

  // 3. wrap deletions
  let currentDel: Element | null = null
  for (const run of deletedRuns) {
    const revision = revisionAncestor(run, p)
    if (revision && isW(revision, 'ins') && wAttr(revision, 'author') === tracked.author) {
      const parent = run.parentNode as Element
      parent.removeChild(run)
      removeIfEmpty(parent)
      continue
    }
    convertToDeleted(run)
    let prev = run.previousSibling
    while (prev && prev.nodeType !== 1) prev = prev.previousSibling
    if (currentDel && prev === currentDel) {
      currentDel.appendChild(run)
      continue
    }
    const id = ctx.doc.newNumericId()
    currentDel = createRevisionWrapper(doc, 'del', id, tracked)
    run.parentNode?.insertBefore(currentDel, run)
    currentDel.appendChild(run)
    ctx.revisionIds.push(id)
  }

  // 4. insertion
  if (marker && hunk.text) {
    const newRun = createRun(doc, formatProps, buildRunContent(doc, hunk.text))
    const parent = marker.parentNode as Element
    if (isW(parent, 'ins') && wAttr(parent, 'author') === tracked.author) {
      parent.insertBefore(newRun, marker)
    } else {
      let position: { parent: Node; before: Node | null } = { parent, before: marker }
      if (isW(parent, 'ins') || isW(parent, 'moveTo')) {
        position = splitWrapperBefore(parent, marker, () => ctx.doc.newNumericId())
      }
      const id = ctx.doc.newNumericId()
      const ins = createRevisionWrapper(doc, 'ins', id, tracked)
      ins.appendChild(newRun)
      position.parent.insertBefore(ins, position.before)
      ctx.revisionIds.push(id)
    }
    const markerParent = marker.parentNode as Element | null
    markerParent?.removeChild(marker)
    if (markerParent) removeIfEmpty(markerParent)
  }
}

function neighbourIsProtected(layout: ParagraphLayout, run: Element): boolean {
  return layout.segs.some((seg) => seg.run === run && seg.span >= 0)
}

function compareDocumentOrder(a: Node, b: Node): number {
  if (a === b) return 0
  const pathOf = (node: Node): Node[] => {
    const path: Node[] = []
    for (let cur: Node | null = node; cur; cur = cur.parentNode) path.unshift(cur)
    return path
  }
  const pa = pathOf(a)
  const pb = pathOf(b)
  let i = 0
  while (i < pa.length && i < pb.length && pa[i] === pb[i]) i++
  if (i >= pa.length) return -1
  if (i >= pb.length) return 1
  for (let cur = pa[i].nextSibling; cur; cur = cur.nextSibling) if (cur === pb[i]) return -1
  return 1
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

function checkExpectations(layout: ParagraphLayout, options: TextEditOptions): void {
  if (options.expectedHash && hashText(layout.text) !== options.expectedHash) {
    throw new DocxError('Paragraph text changed since it was read (hash mismatch)', 'stale-paragraph', {
      currentHash: hashText(layout.text)
    })
  }
  if (options.expectedText !== undefined && layout.text !== options.expectedText) {
    throw new DocxError('Paragraph text differs from expectedText', 'stale-paragraph', { currentText: layout.text })
  }
}

/** Apply hunks (old-text coordinates) to a paragraph atomically. */
export function applyHunksToParagraph(
  doc: DocxDocument,
  entry: ParagraphEntry,
  hunks: Hunk[],
  options: TextEditOptions,
  op: string,
  mode: HunkMode = 'explicit'
): TextEditSummary {
  const layout = computeLayout(entry.el, entry.fieldsIn)
  checkExpectations(layout, options)
  const input = [...hunks].sort((a, b) => a.start - b.start)
  for (let i = 1; i < input.length; i++) {
    if (input[i].start < input[i - 1].end) throw new DocxError('Overlapping edit ranges', 'overlapping-ranges')
  }
  let preservedAtoms: PreservedAtom[] = []
  let sorted = input
  if (!options.allowDeleteProtected) {
    const adjusted = preserveProtectedInHunks(layout, input, mode)
    sorted = adjusted.hunks.sort((a, b) => a.start - b.start)
    preservedAtoms = adjusted.preserved
  }
  validateHunks(layout, sorted, options)
  const expected = applyHunks(layout.text, sorted)
  const hadParaId = !!doc.paraIdOf(entry.el)
  const summary: TextEditSummary = {
    op,
    part: entry.part,
    paraId: '',
    paraIdAssigned: false,
    paragraphIndex: entry.index,
    changed: sorted.length > 0,
    hunks: sorted,
    insertedChars: sorted.reduce((sum, hunk) => sum + hunk.text.length, 0),
    deletedChars: sorted.reduce((sum, hunk) => sum + (hunk.end - hunk.start), 0),
    revisionIds: [],
    oldText: layout.text,
    newText: layout.text,
    newHash: hashText(layout.text),
    preservedAtoms
  }
  if (sorted.length === 0) {
    summary.paraId = doc.paraIdOf(entry.el) ?? ''
    return summary
  }
  const backup = entry.el.cloneNode(true) as Element
  const ctx: HunkContext = { doc, entry, options, revisionIds: summary.revisionIds }
  try {
    for (let i = sorted.length - 1; i >= 0; i--) applyHunk(ctx, sorted[i])
    const after = computeLayout(entry.el, entry.fieldsIn)
    if (after.text !== expected) {
      throw new DocxError('Internal error: edited paragraph text does not match the expected text', 'verify-failed', {
        expected,
        actual: after.text
      })
    }
    summary.newText = after.text
    summary.newHash = hashText(after.text)
  } catch (error) {
    // restore the paragraph exactly as it was
    const parent = entry.el.parentNode
    if (parent) {
      // copy children back into the original element to keep index references valid
      while (entry.el.firstChild) entry.el.removeChild(entry.el.firstChild)
      while (backup.firstChild) entry.el.appendChild(backup.firstChild)
    }
    throw error
  }
  summary.paraId = doc.ensureParaId(entry)
  summary.paraIdAssigned = !hadParaId
  doc.pkg.markDirty(entry.part)
  return summary
}

/** Replace the whole visible text of a paragraph, preserving formatting of unchanged spans. */
export function replaceParagraphText(
  doc: DocxDocument,
  ref: ParagraphRef,
  newText: string,
  options: TextEditOptions = {}
): TextEditSummary {
  const entry = doc.resolveParagraph(ref)
  const layout = computeLayout(entry.el, entry.fieldsIn)
  checkExpectations(layout, options)
  const normalized = newText.replace(/\r\n?/g, '\n')
  const atomic = layout.spans
    .filter((span) => span.end > span.start)
    .map((span) => ({ start: span.start, end: span.end }))
  const hunks = diffText(layout.text, normalized, atomic)
  return applyHunksToParagraph(doc, entry, hunks, options, 'replaceParagraphText', 'diff')
}

/** Replace text in [start, end) of a paragraph's visible text. */
export function replaceRange(
  doc: DocxDocument,
  ref: ParagraphRef,
  start: number,
  end: number,
  text: string,
  options: TextEditOptions = {}
): TextEditSummary {
  const entry = doc.resolveParagraph(ref)
  return applyHunksToParagraph(
    doc,
    entry,
    [{ start, end, text: text.replace(/\r\n?/g, '\n') }],
    options,
    'replaceRange'
  )
}

export interface FindReplaceOptions extends Omit<TextEditOptions, 'expectedHash' | 'expectedText'> {
  find: string | RegExp
  /** Replacement text, or a function receiving the match (RegExp groups available on the match). */
  replace: string | ((match: RegExpExecArray) => string)
  matchCase?: boolean
  wholeWord?: boolean
  /** Which stories to search: 'document' (default), 'all', or explicit part names. */
  stories?: 'document' | 'all' | string[]
  /** Restrict to these paragraphs. */
  paragraphs?: ParagraphRef[]
  /** Maximum replacements (default unlimited). */
  limit?: number
}

export interface FindReplaceSummary {
  op: 'findReplace'
  replacements: number
  skippedProtected: number
  paragraphs: TextEditSummary[]
  errors: Array<{ paraId: string | null; paragraphIndex: number; part: string; message: string }>
}

function buildFindRegExp(options: FindReplaceOptions): RegExp {
  if (options.find instanceof RegExp) {
    const flags = options.find.flags.includes('g') ? options.find.flags : `${options.find.flags}g`
    return new RegExp(options.find.source, flags)
  }
  if (!options.find) throw new DocxError('find must not be empty', 'invalid-argument')
  let source = options.find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (options.wholeWord) source = `(?<![\\p{L}\\p{N}_])${source}(?![\\p{L}\\p{N}_])`
  return new RegExp(source, `gu${options.matchCase === false ? 'i' : ''}`)
}

/** Find/replace across runs in one or more stories. Matches touching protected spans are skipped. */
export function findReplace(doc: DocxDocument, options: FindReplaceOptions): FindReplaceSummary {
  const regex = buildFindRegExp(options)
  const summary: FindReplaceSummary = {
    op: 'findReplace',
    replacements: 0,
    skippedProtected: 0,
    paragraphs: [],
    errors: []
  }
  const parts =
    options.stories === 'all'
      ? doc.stories().map((story) => story.part)
      : Array.isArray(options.stories)
        ? options.stories
        : [doc.mainPart]
  const targetEntries = options.paragraphs ? options.paragraphs.map((ref) => doc.resolveParagraph(ref)) : null
  const limit = options.limit ?? Number.POSITIVE_INFINITY
  for (const part of parts) {
    const entries = targetEntries ? targetEntries.filter((entry) => entry.part === part) : doc.index(part).paragraphs
    for (const entry of entries) {
      if (summary.replacements >= limit) return summary
      const layout = computeLayout(entry.el, entry.fieldsIn)
      if (!layout.text) continue
      regex.lastIndex = 0
      const hunks: Hunk[] = []
      for (let match = regex.exec(layout.text); match; match = regex.exec(layout.text)) {
        if (match[0].length === 0) {
          regex.lastIndex++
          continue
        }
        const start = match.index
        const end = start + match[0].length
        const touchesProtected = layout.spans.some(
          (span) => span.end > span.start && span.start < end && start < span.end
        )
        if (touchesProtected) {
          summary.skippedProtected++
          continue
        }
        const text =
          typeof options.replace === 'function' ? options.replace(match) : expandReplacement(options.replace, match)
        if (text === match[0]) continue
        hunks.push({ start, end, text })
        if (summary.replacements + hunks.length >= limit) break
      }
      if (!hunks.length) continue
      try {
        const result = applyHunksToParagraph(doc, entry, hunks, options, 'findReplace')
        summary.replacements += hunks.length
        summary.paragraphs.push(result)
      } catch (error) {
        summary.errors.push({
          paraId: doc.paraIdOf(entry.el),
          paragraphIndex: entry.index,
          part: entry.part,
          message: (error as Error).message
        })
      }
    }
  }
  return summary
}

function expandReplacement(template: string, match: RegExpExecArray): string {
  return template.replace(/\$(\$|&|\d{1,2})/g, (whole, token: string) => {
    if (token === '$') return '$'
    if (token === '&') return match[0]
    const group = match[Number(token)]
    return group ?? whole
  })
}

export type ReplaceManyItem =
  | ({ paragraph: ParagraphRef; newText: string } & Pick<TextEditOptions, 'expectedHash' | 'expectedText'>)
  | ({ paragraph: ParagraphRef; start: number; end: number; text: string } & Pick<
      TextEditOptions,
      'expectedHash' | 'expectedText'
    >)
  | ({ paragraph: ParagraphRef; find: string; replace: string; occurrence?: number | 'all' } & Pick<
      TextEditOptions,
      'expectedHash' | 'expectedText'
    >)

export interface ReplaceManyOptions extends Omit<TextEditOptions, 'expectedHash' | 'expectedText'> {
  /** Validate every item before applying anything; fail the whole batch on the first invalid item. */
  atomic?: boolean
}

export interface ReplaceManyResult {
  op: 'replaceMany'
  applied: number
  failed: number
  results: Array<{ index: number; ok: boolean; summary?: TextEditSummary; error?: { code: string; message: string } }>
}

function planItem(doc: DocxDocument, item: ReplaceManyItem): { entry: ParagraphEntry; hunks: Hunk[]; mode: HunkMode } {
  const entry = doc.resolveParagraph(item.paragraph)
  const layout = computeLayout(entry.el, entry.fieldsIn)
  checkExpectations(layout, item)
  if ('newText' in item) {
    const atomic = layout.spans
      .filter((span) => span.end > span.start)
      .map((span) => ({ start: span.start, end: span.end }))
    return { entry, hunks: diffText(layout.text, item.newText.replace(/\r\n?/g, '\n'), atomic), mode: 'diff' }
  }
  if ('find' in item) {
    if (!item.find) throw new DocxError('find must not be empty', 'invalid-argument')
    const hunks: Hunk[] = []
    let from = 0
    let count = 0
    for (;;) {
      const found = layout.text.indexOf(item.find, from)
      if (found < 0) break
      count++
      if (item.occurrence === 'all' || item.occurrence === undefined || item.occurrence === count) {
        hunks.push({ start: found, end: found + item.find.length, text: item.replace })
      }
      from = found + item.find.length
    }
    if (!hunks.length) {
      throw new DocxError(`Text "${item.find}" not found in paragraph`, 'text-not-found', {
        paragraphText: layout.text
      })
    }
    return { entry, hunks, mode: 'explicit' }
  }
  return { entry, hunks: [{ start: item.start, end: item.end, text: item.text }], mode: 'explicit' }
}

/** Apply many text edits. Items targeting the same paragraph are applied sequentially. */
export function replaceMany(
  doc: DocxDocument,
  items: ReplaceManyItem[],
  options: ReplaceManyOptions = {}
): ReplaceManyResult {
  const result: ReplaceManyResult = { op: 'replaceMany', applied: 0, failed: 0, results: [] }
  if (options.atomic) {
    const seen = new Set<Element>()
    items.forEach((item, index) => {
      const plan = planItem(doc, item)
      if (seen.has(plan.entry.el)) {
        throw new DocxError(`Item ${index} targets a paragraph already edited in this atomic batch`, 'duplicate-target')
      }
      seen.add(plan.entry.el)
      const planLayout = computeLayout(plan.entry.el, plan.entry.fieldsIn)
      const planned = options.allowDeleteProtected
        ? plan.hunks
        : preserveProtectedInHunks(planLayout, plan.hunks, plan.mode).hunks
      validateHunks(planLayout, planned, options)
    })
  }
  items.forEach((item, index) => {
    try {
      const plan = planItem(doc, item)
      const summary = applyHunksToParagraph(doc, plan.entry, plan.hunks, options, 'replaceMany', plan.mode)
      result.results.push({ index, ok: true, summary })
      result.applied++
    } catch (error) {
      if (options.atomic) throw error
      result.results.push({
        index,
        ok: false,
        error: { code: (error as DocxError).code ?? 'error', message: (error as Error).message }
      })
      result.failed++
    }
  })
  return result
}
