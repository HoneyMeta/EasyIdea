/**
 * Tracked changes: list, accept/reject by id, accept/reject all (run-level ins/del/move, paragraph
 * marks, formatting changes, table row/cell changes, section/table property changes).
 */
import type { DocxDocument } from './document'
import { DocxError } from './errors'
import { convertFromDeleted, removeIfEmpty } from './inline'
import { computeLayout } from './layout'
import { childW, type Element, elementChildren, isW, type Node, unwrapElement, walkElements, wAttr } from './xml'

export type RevisionType =
  | 'insertion'
  | 'deletion'
  | 'moveFrom'
  | 'moveTo'
  | 'paragraphMarkInsertion'
  | 'paragraphMarkDeletion'
  | 'runFormatChange'
  | 'paragraphFormatChange'
  | 'sectionFormatChange'
  | 'tableFormatChange'
  | 'tableRowInsertion'
  | 'tableRowDeletion'
  | 'cellInsertion'
  | 'cellDeletion'
  | 'cellMerge'
  | 'numberingChange'
  | 'moveRangeMarker'

export interface RevisionInfo {
  /** Unique engine key (use for accept/reject; w:id may be duplicated in real documents). */
  revisionKey: string
  id: string
  type: RevisionType
  author: string | null
  date: string | null
  part: string
  /** Main-document (or story) paragraph index of the containing paragraph, if any. */
  paragraphIndex: number | null
  paraId: string | null
  /** Inserted/deleted text for run-level revisions. */
  text?: string
}

const PROPERTY_CHANGES: Record<string, RevisionType> = {
  rPrChange: 'runFormatChange',
  pPrChange: 'paragraphFormatChange',
  sectPrChange: 'sectionFormatChange',
  tblPrChange: 'tableFormatChange',
  tblPrExChange: 'tableFormatChange',
  trPrChange: 'tableFormatChange',
  tcPrChange: 'tableFormatChange',
  tblGridChange: 'tableFormatChange',
  numberingChange: 'numberingChange'
}

const MOVE_MARKERS = new Set(['moveFromRangeStart', 'moveFromRangeEnd', 'moveToRangeStart', 'moveToRangeEnd'])

interface RevisionNode {
  el: Element
  type: RevisionType
  part: string
}

function classify(el: Element): RevisionType | null {
  if (!isW(el)) return null
  const local = el.localName as string
  if (PROPERTY_CHANGES[local]) return PROPERTY_CHANGES[local]
  if (MOVE_MARKERS.has(local)) return 'moveRangeMarker'
  if (local === 'cellIns') return 'cellInsertion'
  if (local === 'cellDel') return 'cellDeletion'
  if (local === 'cellMerge') return 'cellMerge'
  if (local !== 'ins' && local !== 'del' && local !== 'moveFrom' && local !== 'moveTo') return null
  const parent = el.parentNode as Element | null
  if (parent && isW(parent, 'rPr') && parent.parentNode && isW(parent.parentNode, 'pPr')) {
    return local === 'ins' || local === 'moveTo' ? 'paragraphMarkInsertion' : 'paragraphMarkDeletion'
  }
  if (parent && isW(parent, 'trPr')) return local === 'ins' ? 'tableRowInsertion' : 'tableRowDeletion'
  if (parent && isW(parent, 'rPr')) return null // run-level property markers inside numbering etc.
  if (local === 'ins') return 'insertion'
  if (local === 'del') return 'deletion'
  return local === 'moveFrom' ? 'moveFrom' : 'moveTo'
}

function collect(doc: DocxDocument): RevisionNode[] {
  const out: RevisionNode[] = []
  for (const story of doc.stories()) {
    const dom = doc.pkg.getXml(story.part)
    walkElements(dom, (el) => {
      const type = classify(el)
      if (type) out.push({ el, type, part: story.part })
    })
  }
  return out
}

function revisionText(el: Element): string {
  let text = ''
  walkElements(el, (node) => {
    if (isW(node, 't') || isW(node, 'delText')) text += node.textContent || ''
    else if (isW(node, 'tab')) text += '\t'
    else if (isW(node, 'br') || isW(node, 'cr')) text += '\n'
    return !(isW(node, 'rPr') || isW(node, 'pPr'))
  })
  return text
}

function owningParagraph(el: Element): Element | null {
  for (let cur: Node | null = el; cur; cur = cur.parentNode) if (isW(cur, 'p')) return cur as Element
  return null
}

export function listRevisions(doc: DocxDocument): RevisionInfo[] {
  const out: RevisionInfo[] = []
  for (const node of collect(doc)) {
    if (node.type === 'moveRangeMarker') continue
    const p = owningParagraph(node.el)
    const entry = p ? doc.index(node.part).byElement.get(p) : undefined
    const info: RevisionInfo = {
      revisionKey: revisionKeyOf(doc, node.el),
      id: wAttr(node.el, 'id') ?? '',
      type: node.type,
      author: wAttr(node.el, 'author'),
      date: wAttr(node.el, 'date'),
      part: node.part,
      paragraphIndex: entry ? entry.index : null,
      paraId: p ? doc.paraIdOf(p) : null
    }
    if (['insertion', 'deletion', 'moveFrom', 'moveTo'].includes(node.type)) info.text = revisionText(node.el)
    out.push(info)
  }
  return out
}

// ---------------------------------------------------------------------------
// accept / reject
// ---------------------------------------------------------------------------

/** Move the content of paragraph `p` to the start of the next paragraph (classic "join" semantics). */
function joinWithNext(p: Element): boolean {
  let next = p.nextSibling
  while (next && next.nodeType !== 1) next = next.nextSibling
  if (!next || !isW(next, 'p')) return false
  const pPr = childW(p, 'pPr')
  if (pPr && childW(pPr, 'sectPr')) return false
  const nextPPr = childW(next as Element, 'pPr')
  const anchor = nextPPr ? nextPPr.nextSibling : (next as Element).firstChild
  const moving: Node[] = []
  for (let child = p.firstChild; child; child = child.nextSibling) if (!isW(child, 'pPr')) moving.push(child)
  for (const child of moving) (next as Element).insertBefore(child, anchor)
  p.parentNode?.removeChild(p)
  return true
}

function removeMarker(el: Element): void {
  const parent = el.parentNode as Element | null
  parent?.removeChild(el)
  if (parent && isW(parent, 'rPr') && !parent.firstChild) parent.parentNode?.removeChild(parent)
}

/** Replace property container content with the old properties stored in a *PrChange element. */
function rejectPropertyChange(change: Element): void {
  const container = change.parentNode as Element
  const old = elementChildren(change).find((child) => isW(child))
  const local = change.localName as string
  if (local === 'tblGridChange') {
    // container is tblGrid: replace gridCols with the old ones
    const oldGrid = old
    for (const child of elementChildren(container)) if (!isW(child, 'tblGridChange')) container.removeChild(child)
    if (oldGrid) for (const col of elementChildren(oldGrid)) container.insertBefore(col.cloneNode(true), change)
    container.removeChild(change)
    return
  }
  const keep = new Set(
    local === 'pPrChange'
      ? ['rPr', 'sectPr', 'pPrChange']
      : local === 'sectPrChange'
        ? ['headerReference', 'footerReference', 'sectPrChange']
        : local === 'rPrChange'
          ? ['ins', 'del', 'moveFrom', 'moveTo']
          : [local]
  )
  if (local === 'numberingChange') {
    container.removeChild(change)
    return
  }
  const preserved: Element[] = []
  for (const child of elementChildren(container)) {
    if (keep.has(child.localName as string) && child !== change) preserved.push(child)
    container.removeChild(child)
  }
  if (old) for (const child of elementChildren(old)) container.appendChild(child.cloneNode(true))
  // reinsert preserved elements in schema-friendly places
  for (const child of preserved) {
    if (
      ['headerReference', 'footerReference', 'ins', 'del', 'moveFrom', 'moveTo'].includes(child.localName as string)
    ) {
      container.insertBefore(child, container.firstChild)
    } else container.appendChild(child)
  }
}

function applyOne(node: RevisionNode, accept: boolean, paragraphJoins: Element[]): void {
  const el = node.el
  if (!el.parentNode) return
  switch (node.type) {
    case 'insertion':
    case 'moveTo':
      if (accept) unwrapElement(el)
      else removeWithCleanup(el)
      break
    case 'deletion':
    case 'moveFrom':
      if (accept) removeWithCleanup(el)
      else {
        convertFromDeleted(el)
        unwrapElement(el)
      }
      break
    case 'moveRangeMarker':
      el.parentNode?.removeChild(el)
      break
    case 'paragraphMarkInsertion': {
      const p = owningParagraph(el)
      removeMarker(el)
      if (!accept && p) paragraphJoins.push(p)
      break
    }
    case 'paragraphMarkDeletion': {
      const p = owningParagraph(el)
      removeMarker(el)
      if (accept && p) paragraphJoins.push(p)
      break
    }
    case 'tableRowInsertion':
    case 'tableRowDeletion': {
      const tr = (el.parentNode as Element).parentNode as Element
      const removeRow = node.type === 'tableRowInsertion' ? !accept : accept
      removeMarker(el)
      if (removeRow && tr?.parentNode) {
        const tbl = tr.parentNode as Element
        tbl.removeChild(tr)
        if (!elementChildren(tbl).some((child) => isW(child, 'tr'))) tbl.parentNode?.removeChild(tbl)
      }
      break
    }
    case 'cellInsertion':
    case 'cellDeletion': {
      const tc = (el.parentNode as Element)?.parentNode as Element
      const removeCell = node.type === 'cellInsertion' ? !accept : accept
      removeMarker(el)
      if (removeCell && tc?.parentNode) tc.parentNode.removeChild(tc)
      break
    }
    case 'cellMerge':
      removeMarker(el)
      break
    default:
      // property changes
      if (accept) el.parentNode?.removeChild(el)
      else rejectPropertyChange(el)
      break
  }
}

function removeWithCleanup(el: Element): void {
  const parent = el.parentNode as Element | null
  parent?.removeChild(el)
  if (parent) removeIfEmpty(parent)
}

export interface RevisionChangeSummary {
  op: string
  processed: number
  ids: string[]
  partsChanged: string[]
}

function finish(doc: DocxDocument, nodes: RevisionNode[], accept: boolean, op: string): RevisionChangeSummary {
  const joins: Element[] = []
  // process in reverse document order so nested wrappers / joins cascade safely
  for (let i = nodes.length - 1; i >= 0; i--) applyOne(nodes[i], accept, joins)
  for (const p of joins) if (p.parentNode) joinWithNext(p)
  const parts = [...new Set(nodes.map((node) => node.part))]
  for (const part of parts) doc.touch(part)
  return {
    op,
    processed: nodes.filter((node) => node.type !== 'moveRangeMarker').length,
    ids: [
      ...new Set(nodes.filter((node) => node.type !== 'moveRangeMarker').map((node) => wAttr(node.el, 'id') ?? ''))
    ],
    partsChanged: parts
  }
}

export interface RevisionFilter {
  author?: string
  ids?: string[]
  types?: RevisionType[]
}

function filterNodes(nodes: RevisionNode[], filter: RevisionFilter): RevisionNode[] {
  return nodes.filter((node) => {
    if (filter.author && wAttr(node.el, 'author') !== filter.author && node.type !== 'moveRangeMarker') return false
    if (filter.types && !filter.types.includes(node.type)) return false
    if (filter.ids && !filter.ids.includes(wAttr(node.el, 'id') ?? '')) return false
    return true
  })
}

export function acceptAllRevisions(doc: DocxDocument, filter: RevisionFilter = {}): RevisionChangeSummary {
  return finish(doc, filterNodes(collect(doc), filter), true, 'acceptAllRevisions')
}

export function rejectAllRevisions(doc: DocxDocument, filter: RevisionFilter = {}): RevisionChangeSummary {
  return finish(doc, filterNodes(collect(doc), filter), false, 'rejectAllRevisions')
}

function nodesForId(doc: DocxDocument, id: string): RevisionNode[] {
  const nodes = filterNodes(collect(doc), { ids: [String(id)] }).filter((node) => node.type !== 'moveRangeMarker')
  if (!nodes.length) throw new DocxError(`Revision ${id} not found`, 'revision-not-found', { id })
  if (nodes.length > 1) {
    throw new DocxError(
      `Revision id ${id} is used by ${nodes.length} revisions; resolve by revisionKey instead`,
      'revision-id-ambiguous',
      { id, keys: nodes.map((node) => revisionKeyOf(doc, node.el)) }
    )
  }
  return nodes
}

/** Accept one revision by w:id (refused when the id is shared by several revisions). */
export function acceptRevision(doc: DocxDocument, id: string): RevisionChangeSummary {
  return finish(doc, nodesForId(doc, id), true, 'acceptRevision')
}

/** Reject one revision by w:id (refused when the id is shared by several revisions). */
export function rejectRevision(doc: DocxDocument, id: string): RevisionChangeSummary {
  return finish(doc, nodesForId(doc, id), false, 'rejectRevision')
}

/** Visible text of the main document after a hypothetical accept-all (for previews). */
export function paragraphTextIgnoringRevisions(p: Element): string {
  return computeLayout(p).text
}

// ---------------------------------------------------------------------------
// Revision keys (unique per revision element, independent of w:id)
// ---------------------------------------------------------------------------

interface KeyRegistry {
  next: number
  byEl: WeakMap<Element, string>
  byKey: Map<string, Element>
}

const KEY_REGISTRIES = new WeakMap<DocxDocument, KeyRegistry>()

/**
 * Stable engine key of a revision element. Real documents reuse w:id (LibreOffice writes many
 * w:id="0"), so keys — not ids — identify revisions. Keys live as long as the DocxDocument object
 * and are not persisted; nothing is renumbered in the file.
 */
export function revisionKeyOf(doc: DocxDocument, el: Element): string {
  let reg = KEY_REGISTRIES.get(doc)
  if (!reg) {
    reg = { next: 1, byEl: new WeakMap(), byKey: new Map() }
    KEY_REGISTRIES.set(doc, reg)
  }
  let key = reg.byEl.get(el)
  if (!key) {
    key = `rv${reg.next++}`
    reg.byEl.set(el, key)
    reg.byKey.set(key, el)
  }
  return key
}

function attached(el: Element): boolean {
  for (let cur: Node | null = el; cur; cur = cur.parentNode) if (cur.nodeType === 9) return true
  return false
}

function nodesForKeys(doc: DocxDocument, keys: string[]): RevisionNode[] {
  const wanted = new Set(keys)
  const found = collect(doc).filter(
    (node) => node.type !== 'moveRangeMarker' && wanted.has(revisionKeyOf(doc, node.el))
  )
  const missing = keys.filter((key) => !found.some((node) => revisionKeyOf(doc, node.el) === key))
  if (missing.length) {
    const reg = KEY_REGISTRIES.get(doc)
    const stale = missing.filter((key) => {
      const el = reg?.byKey.get(key)
      return !el || !attached(el)
    })
    throw new DocxError(`Revision key(s) not found: ${missing.join(', ')}`, 'revision-not-found', { missing, stale })
  }
  return found
}

// ---------------------------------------------------------------------------
// Snapshots (undo of accept/reject)
// ---------------------------------------------------------------------------

export interface RevisionSnapshotEntry {
  part: string
  parent: Element
  /** Element right before the replaced range (null = range starts at the first child). */
  before: Element | null
  /** Element right after the replaced range (null = range runs to the end). */
  after: Element | null
  /** Deep clones of the nodes the range held when the snapshot was taken. */
  nodes: Node[]
}

/** Opaque restore token: block-level clones of everything an accept/reject touched. */
export interface RevisionSnapshot {
  entries: RevisionSnapshotEntry[]
}

const STORY_CONTAINERS = new Set(['body', 'hdr', 'ftr', 'footnote', 'endnote', 'comment'])

function blockOf(el: Element): { container: Element; block: Element } | null {
  let cur: Element = el
  for (let parent = el.parentNode as Element | null; parent; parent = parent.parentNode as Element | null) {
    if (isW(parent) && STORY_CONTAINERS.has(parent.localName as string)) return { container: parent, block: cur }
    cur = parent
  }
  return null
}

function nextElement(el: Element): Element | null {
  let next = el.nextSibling
  while (next && next.nodeType !== 1) next = next.nextSibling
  return next as Element | null
}

/** Capture the block ranges that accepting/rejecting `nodes` may change. */
function takeSnapshot(nodes: RevisionNode[]): RevisionSnapshot {
  const byContainer = new Map<Element, { part: string; blocks: Set<Element> }>()
  for (const node of nodes) {
    const found = blockOf(node.el)
    if (!found) continue
    let group = byContainer.get(found.container)
    if (!group) {
      group = { part: node.part, blocks: new Set() }
      byContainer.set(found.container, group)
    }
    group.blocks.add(found.block)
    // paragraph-mark changes join a paragraph with the next block
    if (node.type === 'paragraphMarkInsertion' || node.type === 'paragraphMarkDeletion') {
      let target: Element | null = found.block
      const p = owningParagraph(node.el)
      if (p && p !== found.block) target = p
      const next = target ? nextElement(target) : null
      if (next) {
        const nextBlock = blockOf(next)
        if (nextBlock?.container === found.container) group.blocks.add(nextBlock.block)
      }
    }
  }
  const entries: RevisionSnapshotEntry[] = []
  for (const [container, group] of byContainer) {
    const children = elementChildren(container)
    const indexes = [...group.blocks]
      .map((block) => children.indexOf(block))
      .filter((i) => i >= 0)
      .sort((a, b) => a - b)
    let rangeStart = -1
    let rangeEnd = -1
    const flush = () => {
      if (rangeStart < 0) return
      const first = children[rangeStart]
      const last = children[rangeEnd]
      const nodesInRange: Node[] = []
      for (let cur: Node | null = first; cur; cur = cur.nextSibling) {
        nodesInRange.push(cur.cloneNode(true))
        if (cur === last) break
      }
      entries.push({
        part: group.part,
        parent: container,
        before: rangeStart > 0 ? children[rangeStart - 1] : null,
        after: rangeEnd + 1 < children.length ? children[rangeEnd + 1] : null,
        nodes: nodesInRange
      })
    }
    for (const i of indexes) {
      if (rangeStart >= 0 && i <= rangeEnd + 1) rangeEnd = Math.max(rangeEnd, i)
      else {
        flush()
        rangeStart = i
        rangeEnd = i
      }
    }
    flush()
  }
  return { entries }
}

/**
 * Restore the exact XML captured by a snapshot (undo of accept/reject). Returns the inverse
 * snapshot (redo) and the paraIds of the restored paragraphs. Atom handles and revision keys
 * inside the restored blocks are new: refresh those blocks in the editor.
 */
export function restoreParagraphs(
  doc: DocxDocument,
  snapshot: RevisionSnapshot
): { op: 'restoreParagraphs'; inverse: RevisionSnapshot; paraIds: string[] } {
  const inverse: RevisionSnapshot = { entries: [] }
  const paraIds: string[] = []
  const parts = new Set<string>()
  for (const entry of snapshot.entries) {
    const { parent, before, after } = entry
    if ((before && before.parentNode !== parent) || (after && after.parentNode !== parent)) {
      throw new DocxError('The document changed around the snapshot; it can no longer be restored', 'snapshot-stale')
    }
  }
  for (const entry of [...snapshot.entries].reverse()) {
    const { parent, before, after } = entry
    const current: Node[] = []
    for (
      let cur: Node | null = before ? before.nextSibling : parent.firstChild;
      cur && cur !== after;
      cur = cur.nextSibling
    ) {
      current.push(cur)
    }
    for (const node of current) parent.removeChild(node)
    const restored = entry.nodes.map((node) => node.cloneNode(true))
    for (const node of restored) {
      parent.insertBefore(node, after)
      if (node.nodeType === 1) {
        walkElements(node, (el) => {
          if (isW(el, 'p')) {
            const id = doc.paraIdOf(el)
            if (id) paraIds.push(id)
          }
        })
        if (isW(node, 'p')) {
          const id = doc.paraIdOf(node as Element)
          if (id) paraIds.push(id)
        }
      }
    }
    inverse.entries.unshift({ part: entry.part, parent, before, after, nodes: current })
    parts.add(entry.part)
  }
  for (const part of parts) doc.touch(part)
  return { op: 'restoreParagraphs', inverse, paraIds: [...new Set(paraIds)] }
}

export interface ResolveRevisionsResult extends RevisionChangeSummary {
  /** Restore token for undo (see restoreParagraphs). */
  snapshot: RevisionSnapshot
  keys: string[]
}

/** Accept or reject revisions by engine key, returning an undo snapshot. */
export function resolveRevisionsByKey(doc: DocxDocument, keys: string[], accept: boolean): ResolveRevisionsResult {
  const nodes = nodesForKeys(doc, keys)
  const snapshot = takeSnapshot(nodes)
  const summary = finish(doc, nodes, accept, accept ? 'acceptRevisions' : 'rejectRevisions')
  return { ...summary, snapshot, keys }
}

export function acceptRevisionByKey(doc: DocxDocument, key: string): ResolveRevisionsResult {
  return resolveRevisionsByKey(doc, [key], true)
}

export function rejectRevisionByKey(doc: DocxDocument, key: string): ResolveRevisionsResult {
  return resolveRevisionsByKey(doc, [key], false)
}

/** Accept/reject all (optionally filtered) with an undo snapshot. */
export function resolveAllRevisions(
  doc: DocxDocument,
  accept: boolean,
  filter: RevisionFilter = {}
): ResolveRevisionsResult {
  const nodes = filterNodes(collect(doc), filter)
  const snapshot = takeSnapshot(nodes)
  const summary = finish(doc, nodes, accept, accept ? 'acceptAllRevisions' : 'rejectAllRevisions')
  return { ...summary, snapshot, keys: [] }
}
