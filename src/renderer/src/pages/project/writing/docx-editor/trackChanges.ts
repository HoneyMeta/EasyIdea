/**
 * Track changes on the ProseMirror side.
 *
 * When tracking is on, a user transaction is rewritten before it is applied: the changed region
 * (old doc vs new doc) is computed, the removed content is put back marked as a deletion (text the
 * same author inserted earlier is really removed instead), and the new content is marked as an
 * insertion. Paragraph splits/joins become paragraph-mark insertions/deletions. Formatting changes
 * (mark steps) are applied untracked. The write-back sends these marks as w:ins / w:del items.
 */
import { wordDate } from '@shared/docx-engine/inline'
import { isHistoryTransaction } from '@tiptap/pm/history'
import { Fragment, type Mark, type Node as PMNode, type Schema, Slice } from '@tiptap/pm/model'
import { type EditorState, TextSelection, type Transaction } from '@tiptap/pm/state'
import { ReplaceAroundStep, ReplaceStep } from '@tiptap/pm/transform'

import { SYNC_META } from './sync'

export const NO_TRACK_META = 'docx-no-track'

export interface TrackOptions {
  author: string
  date?: string
}

function isOwnInsertion(marks: readonly Mark[], author: string): boolean {
  return marks.some((mark) => mark.type.name === 'insertion' && (mark.attrs.author ?? '') === author && !mark.attrs.id)
}

/** Remove own fresh insertions from a fragment and mark everything else deleted. */
function markDeleted(fragment: Fragment, schema: Schema, options: TrackOptions): Fragment {
  const nodes: PMNode[] = []
  fragment.forEach((node) => {
    if (node.isInline) {
      if (isOwnInsertion(node.marks, options.author)) return
      if (node.marks.some((mark) => mark.type.name === 'deletion')) {
        nodes.push(node)
        return
      }
      const deletion = schema.marks.deletion.create({ author: options.author, date: options.date ?? null })
      nodes.push(node.mark(deletion.addToSet(node.marks.filter((mark) => mark.type.name !== 'insertion'))))
      return
    }
    if (node.isTextblock) {
      const attrs = node.type.name === 'paragraph' ? { ...node.attrs } : node.attrs
      nodes.push(node.type.create(attrs, markDeleted(node.content, schema, options), node.marks))
      return
    }
    nodes.push(node.copy(markDeleted(node.content, schema, options)))
  })
  return Fragment.from(nodes)
}

function markInserted(fragment: Fragment, schema: Schema, options: TrackOptions): Fragment {
  const nodes: PMNode[] = []
  fragment.forEach((node) => {
    if (node.isInline) {
      if (node.marks.some((mark) => mark.type.name === 'insertion' || mark.type.name === 'deletion')) {
        nodes.push(node)
        return
      }
      const insertion = schema.marks.insertion.create({ author: options.author, date: options.date ?? null })
      nodes.push(node.mark(insertion.addToSet(node.marks)))
      return
    }
    nodes.push(node.copy(markInserted(node.content, schema, options)))
  })
  return Fragment.from(nodes)
}

/** Like Node.sameMarkup, but paragraphs only need the same type (paraIds/marks differ after joins). */
function comparable(a: PMNode, b: PMNode): boolean {
  if (a.isTextblock && b.isTextblock) return a.type === b.type
  return a.sameMarkup(b)
}

/** Fragment.findDiffStart with attribute-insensitive textblocks. */
function diffStart(a: Fragment, b: Fragment, pos: number): number | null {
  for (let i = 0; ; i++) {
    if (i === a.childCount || i === b.childCount) return a.childCount === b.childCount ? null : pos
    const childA = a.child(i)
    const childB = b.child(i)
    if (childA === childB) {
      pos += childA.nodeSize
      continue
    }
    if (!comparable(childA, childB)) return pos
    if (childA.isText && childA.text !== childB.text) {
      const textA = childA.text ?? ''
      const textB = childB.text ?? ''
      for (let j = 0; textA[j] === textB[j]; j++) pos++
      return pos
    }
    if (childA.isText && !childA.sameMarkup(childB)) return pos
    if (childA.content.size || childB.content.size) {
      const inner = diffStart(childA.content, childB.content, pos + 1)
      if (inner !== null) return inner
    }
    pos += childA.nodeSize
  }
}

/** Fragment.findDiffEnd with attribute-insensitive textblocks. */
function diffEnd(a: Fragment, b: Fragment, posA: number, posB: number): { a: number; b: number } | null {
  for (let iA = a.childCount, iB = b.childCount; ; ) {
    if (iA === 0 || iB === 0) return iA === iB ? null : { a: posA, b: posB }
    const childA = a.child(--iA)
    const childB = b.child(--iB)
    const size = childA.nodeSize
    if (childA === childB) {
      posA -= size
      posB -= size
      continue
    }
    if (!comparable(childA, childB)) return { a: posA, b: posB }
    if (childA.isText && childA.text !== childB.text) {
      const textA = childA.text ?? ''
      const textB = childB.text ?? ''
      let same = 0
      const minSize = Math.min(textA.length, textB.length)
      while (same < minSize && textA[textA.length - same - 1] === textB[textB.length - same - 1]) {
        same++
        posA--
        posB--
      }
      return { a: posA, b: posB }
    }
    if (childA.isText && !childA.sameMarkup(childB)) return { a: posA, b: posB }
    if (childA.content.size || childB.content.size) {
      const inner = diffEnd(childA.content, childB.content, posA - 1, posB - 1)
      if (inner) return inner
    }
    posA -= size
    posB -= childB.nodeSize
  }
}

function hasContentSteps(tr: Transaction): boolean {
  return tr.steps.some((step) => step instanceof ReplaceStep || step instanceof ReplaceAroundStep)
}

/**
 * Returns a replacement transaction implementing tracked changes, or null to apply `tr` as is.
 */
export function trackTransaction(tr: Transaction, state: EditorState, options: TrackOptions): Transaction | null {
  if (!tr.docChanged || !hasContentSteps(tr)) return null
  if (tr.getMeta(NO_TRACK_META) || tr.getMeta(SYNC_META) || isHistoryTransaction(tr)) return null
  if (tr.steps.some((step) => step instanceof ReplaceAroundStep)) return null // lifts/wraps: structural, untracked
  const oldDoc = state.doc
  const newDoc = tr.doc
  const start = diffStart(oldDoc.content, newDoc.content, 0)
  if (start === null) return null
  const ends = diffEnd(oldDoc.content, newDoc.content, oldDoc.content.size, newDoc.content.size)
  if (!ends) return null
  let { a: endOld, b: endNew } = ends
  // findDiffEnd may overlap with start when content repeats
  const overlap = start - Math.min(endOld, endNew)
  if (overlap > 0) {
    endOld += overlap
    endNew += overlap
  }
  const schema = state.schema
  const $from = oldDoc.resolve(start)
  const $toOld = oldDoc.resolve(endOld)
  const $toNew = newDoc.resolve(endNew)
  // only track changes inside textblocks (inline content, paragraph splits/joins)
  if (!$from.parent.inlineContent && start !== endOld) return null
  if (!$toOld.parent.inlineContent || !$toNew.parent.inlineContent) {
    if (!$from.parent.inlineContent) return null
  }
  const deleted = oldDoc.slice(start, endOld)
  const inserted = newDoc.slice(start, endNew)
  if (blockDepthChange(deleted) || blockDepthChange(inserted)) return null

  const date = options.date ?? wordDate()
  const opts = { ...options, date }
  const out = state.tr
  for (const key of ['addToHistory', 'paste', 'uiEvent', 'inputType', 'composition']) {
    const value = tr.getMeta(key)
    if (value !== undefined) out.setMeta(key, value)
  }
  // 1. the user's change (structure as intended), new inline content marked inserted
  const insertedMarked = new Slice(markInserted(inserted.content, schema, opts), inserted.openStart, inserted.openEnd)
  out.replace(start, endOld, insertedMarked)
  // paragraphs created by the change get a paragraph-mark insertion
  const insertedEnd = start + insertedMarked.size
  markParagraphMarks(out, start, insertedEnd, 'markInsertion', { author: opts.author, date })
  // 2. put the removed content back (before the insertion), marked deleted
  let deletedSize = 0
  if (deleted.size > 0) {
    const restored = new Slice(markDeleted(deleted.content, schema, opts), deleted.openStart, deleted.openEnd)
    const before = out.doc.content.size
    out.replace(start, start, restored)
    deletedSize = out.doc.content.size - before
    // paragraph marks inside the restored range are deleted paragraph marks
    markParagraphMarks(out, start, start + deletedSize, 'markDeletion', { author: opts.author, date })
  }
  // 3. selection: map the user's intended selection; forward-delete jumps past the struck text
  const sel = tr.selection
  if (sel.empty) {
    let head = sel.head
    if (head >= start) head = Math.min(out.doc.content.size, head + deletedSize)
    const forwardDelete =
      deleted.size > 0 && inserted.size === 0 && state.selection.empty && state.selection.head === start
    const backspace =
      deleted.size > 0 && inserted.size === 0 && state.selection.empty && state.selection.head === endOld
    if (backspace) head = start
    else if (forwardDelete) head = start + deletedSize
    try {
      out.setSelection(TextSelection.create(out.doc, head))
    } catch {
      // keep default mapping
    }
  }
  if (tr.storedMarks) out.setStoredMarks(tr.storedMarks)
  out.scrollIntoView()
  return out
}

/** Set a paragraph-mark revision on every paragraph whose closing token lies in [from, to). */
function markParagraphMarks(
  tr: Transaction,
  from: number,
  to: number,
  attr: 'markInsertion' | 'markDeletion',
  value: { author: string; date: string }
): void {
  if (to <= from) return
  const targets: number[] = []
  tr.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name !== 'paragraph') return true
    const close = pos + node.nodeSize - 1
    if (close >= from && close < to && !node.attrs[attr]) targets.push(pos)
    return false
  })
  for (const pos of targets) {
    const node = tr.doc.nodeAt(pos)
    if (node) tr.setNodeMarkup(pos, undefined, { ...node.attrs, [attr]: value })
  }
}

function blockDepthChange(slice: Slice): boolean {
  // tables or other non-paragraph blocks inside the change are not tracked
  let complex = false
  slice.content.descendants((node) => {
    if (complex) return false
    if (node.isBlock && node.type.name !== 'paragraph') complex = true
    return !node.isTextblock
  })
  return complex
}

// ---------------------------------------------------------------------------- accept / reject

export interface RevisionRef {
  id?: string | null
  author?: string | null
  date?: string | null
}

type RevisionSelector = (kind: 'insertion' | 'deletion', attrs: RevisionRef) => boolean

/**
 * Accept or reject inline insertions/deletions (and paragraph-mark revisions) matching `select`
 * inside [from, to). Returns false when nothing matched.
 */
export function resolveRevisions(
  state: EditorState,
  dispatch: ((tr: Transaction) => void) | undefined,
  accept: boolean,
  select: RevisionSelector,
  range?: { from: number; to: number }
): boolean {
  const { doc } = state
  const from = range?.from ?? 0
  const to = range?.to ?? doc.content.size
  const tr = state.tr
  const removals: Array<{ from: number; to: number }> = []
  const unmark: Array<{ from: number; to: number; mark: Mark }> = []
  const paragraphs: Array<{ pos: number; node: PMNode; drop: 'markInsertion' | 'markDeletion'; join: boolean }> = []
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === 'paragraph') {
      const ins = node.attrs.markInsertion as RevisionRef | null
      const del = node.attrs.markDeletion as RevisionRef | null
      if (ins && select('insertion', ins)) paragraphs.push({ pos, node, drop: 'markInsertion', join: !accept })
      if (del && select('deletion', del)) paragraphs.push({ pos, node, drop: 'markDeletion', join: accept })
    }
    if (!node.isInline) return true
    const start = Math.max(pos, from)
    const end = Math.min(pos + node.nodeSize, to)
    for (const mark of node.marks) {
      if (mark.type.name !== 'insertion' && mark.type.name !== 'deletion') continue
      if (!select(mark.type.name, mark.attrs)) continue
      const removeContent = (mark.type.name === 'insertion') !== accept
      if (removeContent) removals.push({ from: start, to: end })
      else unmark.push({ from: start, to: end, mark })
    }
    return false
  })
  if (!removals.length && !unmark.length && !paragraphs.length) return false
  if (!dispatch) return true
  for (const item of unmark) tr.removeMark(item.from, item.to, item.mark)
  for (const item of paragraphs) {
    tr.setNodeMarkup(tr.mapping.map(item.pos), undefined, {
      ...tr.doc.nodeAt(tr.mapping.map(item.pos))?.attrs,
      [item.drop]: null
    })
  }
  // delete content back to front
  removals.sort((a, b) => b.from - a.from)
  for (const item of removals) tr.delete(tr.mapping.map(item.from), tr.mapping.map(item.to))
  // joining paragraphs whose mark was removed (accepted deletion / rejected insertion)
  const joins = paragraphs
    .filter((item) => item.join)
    .map((item) => tr.mapping.map(item.pos + item.node.nodeSize))
    .sort((a, b) => b - a)
  for (const pos of joins) {
    const $pos = tr.doc.resolve(Math.min(pos, tr.doc.content.size))
    if ($pos.nodeBefore?.type.name === 'paragraph' && $pos.nodeAfter?.type.name === 'paragraph') {
      try {
        tr.join(pos)
      } catch {
        // leave unjoined
      }
    }
  }
  tr.setMeta(NO_TRACK_META, true)
  dispatch(tr.scrollIntoView())
  return true
}
