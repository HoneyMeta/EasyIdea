/**
 * Write-back from ProseMirror to the engine, one paragraph / table at a time.
 *
 * ProseMirror documents are persistent: a transaction only re-creates the nodes on the path to what
 * it changed, every untouched paragraph stays the *same object*. DocSync keeps the node objects that
 * were last written (the baseline) and, on flush, compares by identity first; only paragraphs whose
 * node changed are compared by content signature and written with `applyParagraphEdit`. Block
 * insertions, deletions and moves at the story level become insertParagraph / insertTable /
 * deleteBlock; table structure changes become replaceTable. Undo/redo need no special handling:
 * whatever state ProseMirror is in after a transaction is what the next flush writes.
 *
 * Flush also enforces id invariants on the PM side (unique paraIds, new ids for split/pasted
 * paragraphs, one owner per section break) with non-history transactions.
 */
import type { Node as PMNode } from '@tiptap/pm/model'
import type { EditorState, Transaction } from '@tiptap/pm/state'

import {
  paragraphSignature,
  pmInlineToItems,
  pmParagraphToModel,
  pmTableToModel,
  tableStructureSignature
} from './convert'
import type { BlockPosition, DocxEngineAdapter } from './engine/types'

export const SYNC_META = 'docx-sync'

/**
 * The editor view DocSync writes from. `state` MUST be live (an EditorView, or an object with a
 * getter): flush dispatches its own transactions and reads the state again afterwards.
 */
export interface SyncView {
  readonly state: EditorState
  dispatch(tr: Transaction): void
}

/** Dispatch and make sure the view really moved to the transaction's document. */
function dispatchLive(view: SyncView, tr: Transaction): void {
  view.dispatch(tr)
  if (view.state.doc !== tr.doc) {
    throw new Error('DocSync: the view did not apply the transaction (pass a live view, not a state snapshot)')
  }
}

export interface FlushStats {
  paragraphEdits: number
  inserted: number
  deleted: number
  tablesReplaced: number
  remapped: number
  /** Paragraphs the engine asked the editor to reload (after remapping). */
  refresh: string[]
  errors: Array<{ id: string; message: string }>
  ms: number
}

interface ParaEntry {
  node: PMNode
  sig?: string
}

interface TableEntry {
  node: PMNode
  structure?: string
}

export type SyncTarget = 'body' | { story: string }

const PARA_ID_RE = /^[0-9A-F]{8}$/

export class ParaIdAllocator {
  private readonly used = new Set<string>()

  reserve(id: string | null | undefined): void {
    if (id) this.used.add(id.toUpperCase())
  }

  has(id: string): boolean {
    return this.used.has(id.toUpperCase())
  }

  next(): string {
    for (;;) {
      const value = Math.floor(Math.random() * 0x7ffffffe) + 1
      const id = value.toString(16).toUpperCase().padStart(8, '0')
      if (!this.used.has(id)) {
        this.used.add(id)
        return id
      }
    }
  }
}

function blockKey(node: PMNode): string {
  if (node.type.name === 'paragraph') return `p:${node.attrs.paraId}`
  if (node.type.name === 'table') return `t:${node.attrs.tableId}`
  return `o:${node.attrs.handle}`
}

function keyId(key: string): string {
  return key.slice(2)
}

/** Longest increasing subsequence (indices into `values`). */
function lisIndices(values: number[]): Set<number> {
  const tails: number[] = []
  const prev = new Array<number>(values.length).fill(-1)
  for (let i = 0; i < values.length; i++) {
    let lo = 0
    let hi = tails.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (values[tails[mid]] < values[i]) lo = mid + 1
      else hi = mid
    }
    if (lo > 0) prev[i] = tails[lo - 1]
    tails[lo] = i
  }
  const out = new Set<number>()
  let k = tails.length ? tails[tails.length - 1] : -1
  while (k >= 0) {
    out.add(k)
    k = prev[k]
  }
  return out
}

export class DocSync<Doc = unknown> {
  private paras = new Map<string, ParaEntry>()
  private tables = new Map<string, TableEntry>()
  private order: string[] = []
  private baselineDoc: PMNode | null = null
  readonly ids: ParaIdAllocator
  /** Paragraph ids touched by the last flush (for diagnostics/tests). */
  lastWritten: string[] = []

  constructor(
    private readonly engine: DocxEngineAdapter<Doc>,
    private readonly doc: Doc,
    private readonly target: SyncTarget = 'body',
    ids?: ParaIdAllocator
  ) {
    this.ids = ids ?? new ParaIdAllocator()
  }

  /** Adopt `doc` as the state the engine already has (after load or after an engine-side refresh). */
  setBaseline(doc: PMNode): void {
    this.paras.clear()
    this.tables.clear()
    this.order = []
    doc.forEach((child) => this.order.push(blockKey(child)))
    this.indexNodes(doc)
    this.baselineDoc = doc
  }

  private indexNodes(container: PMNode): void {
    container.descendants((node) => {
      if (node.type.name === 'paragraph') {
        this.ids.reserve(node.attrs.paraId)
        if (node.attrs.paraId) this.paras.set(node.attrs.paraId, { node })
        return false
      }
      if (node.type.name === 'table') {
        if (node.attrs.tableId) this.tables.set(node.attrs.tableId, { node })
        return true
      }
      return node.type.name === 'table_row' || node.type.name === 'table_cell'
    })
  }

  isClean(doc: PMNode): boolean {
    return doc === this.baselineDoc
  }

  /**
   * Fix id invariants in the PM document. Returns a non-history transaction or null.
   * - every paragraph has a unique, valid paraId (later duplicates get fresh ids)
   * - duplicated tables (paste) lose their tableId so they are inserted as new tables
   * - a section break belongs to the last paragraph that carries it
   */
  normalize(state: EditorState): Transaction | null {
    const seenParas = new Set<string>()
    const seenTables = new Set<string>()
    const lastSectionOwner = new Map<number, number>()
    const fixes: Array<{ pos: number; attrs: Record<string, unknown> }> = []
    state.doc.descendants((node, pos) => {
      if (node.type.name === 'paragraph') {
        const id = node.attrs.paraId as string | null
        if (!id || !PARA_ID_RE.test(id) || seenParas.has(id)) {
          const fresh = this.ids.next()
          seenParas.add(fresh)
          fixes.push({ pos, attrs: { ...node.attrs, paraId: fresh } })
        } else seenParas.add(id)
        if (node.attrs.sectionIndex !== null && node.attrs.sectionIndex !== undefined) {
          lastSectionOwner.set(node.attrs.sectionIndex, pos)
        }
        return false
      }
      if (node.type.name === 'table') {
        const id = node.attrs.tableId as string | null
        if (id && seenTables.has(id)) fixes.push({ pos, attrs: { ...node.attrs, tableId: null } })
        else if (id) seenTables.add(id)
      }
      return true
    })
    // section breaks: clear on all but the last owner
    state.doc.descendants((node, pos) => {
      if (node.type.name !== 'paragraph') return node.type.name !== 'text'
      const section = node.attrs.sectionIndex
      if (section !== null && section !== undefined && lastSectionOwner.get(section) !== pos) {
        const existing = fixes.find((fix) => fix.pos === pos)
        if (existing) existing.attrs.sectionIndex = null
        else fixes.push({ pos, attrs: { ...node.attrs, sectionIndex: null } })
      }
      return false
    })
    if (!fixes.length) return null
    const tr = state.tr
    for (const fix of fixes) tr.setNodeMarkup(fix.pos, undefined, fix.attrs)
    tr.setMeta('addToHistory', false)
    tr.setMeta(SYNC_META, 'normalize')
    return tr
  }

  private position(prevKey: string | null): BlockPosition {
    if (prevKey) return { after: keyId(prevKey) }
    return { atStartOf: this.target === 'body' ? 'body' : { story: this.target.story } }
  }

  private paraSig(entry: ParaEntry): string {
    entry.sig ??= paragraphSignature(entry.node)
    return entry.sig
  }

  /** Write every change since the baseline to the engine. */
  flush(view: SyncView): FlushStats {
    const started = performance.now()
    const stats: FlushStats = {
      paragraphEdits: 0,
      inserted: 0,
      deleted: 0,
      tablesReplaced: 0,
      remapped: 0,
      refresh: [],
      errors: [],
      ms: 0
    }
    this.lastWritten = []
    if (view.state.doc === this.baselineDoc) {
      stats.ms = performance.now() - started
      return stats
    }
    const normalizeTr = this.normalize(view.state)
    if (normalizeTr) dispatchLive(view, normalizeTr)
    const doc = view.state.doc
    const remaps = new Map<string, string>()
    const tableIdUpdates = new Map<PMNode, string>()

    const guard = (id: string, fn: () => void): void => {
      try {
        fn()
      } catch (error) {
        stats.errors.push({ id, message: error instanceof Error ? error.message : String(error) })
      }
    }

    // ---- story-level structure
    const children: PMNode[] = []
    doc.forEach((child) => children.push(child))
    const newKeys = children.map(blockKey)
    const stable = new Set<string>()
    const deletions: string[] = []
    const sameOrder = newKeys.length === this.order.length && newKeys.every((key, index) => key === this.order[index])
    if (sameOrder) newKeys.forEach((key) => stable.add(key))
    else {
      const oldIndex = new Map(this.order.map((key, index) => [key, index]))
      const candidates: string[] = []
      const indices: number[] = []
      for (const key of newKeys) {
        const index = oldIndex.get(key)
        if (index === undefined || key.endsWith(':null')) continue
        candidates.push(key)
        indices.push(index)
      }
      const keep = lisIndices(indices)
      candidates.forEach((key, index) => {
        if (keep.has(index)) stable.add(key)
      })
      for (const key of this.order) {
        if (stable.has(key)) continue
        if (key.endsWith(':null') || key.length <= 2) continue // never written: nothing to delete
        deletions.push(key)
      }
    }
    const deleteKey = (key: string) =>
      guard(keyId(key), () => {
        this.engine.deleteBlock(this.doc, keyId(key))
        stats.deleted++
      })
    // the engine refills a story that loses its last paragraph with an empty one (select all + type
    // would leave a stray paragraph behind): delete the last old block only after the inserts
    const lastDeletion = deletions.pop()
    for (const key of deletions) deleteKey(key)

    // pass 1: insert new / moved blocks (before content edits, so a split paragraph can still copy
    // the section break of its original before that one is edited)
    let prevKey: string | null = null
    children.forEach((child, index) => {
      const key = newKeys[index]
      if (stable.has(key)) {
        prevKey = key
        return
      }
      // new or moved block
      const position = this.position(prevKey)
      if (child.type.name === 'paragraph') {
        const model = pmParagraphToModel(child)
        guard(child.attrs.paraId, () => {
          const result = this.engine.insertParagraph(this.doc, position, {
            paraId: model.paraId,
            items: model.items,
            props: model.props,
            markInsertion: model.markInsertion,
            sectionBreakFrom: model.sectionIndex
          })
          stats.inserted++
          this.lastWritten.push(result.paraId)
          if (result.refresh) stats.refresh.push(result.paraId)
          if (result.paraId !== model.paraId) remaps.set(model.paraId, result.paraId)
          prevKey = `p:${result.paraId}`
        })
      } else if (child.type.name === 'table') {
        const model = pmTableToModel(child)
        guard(child.attrs.tableId ?? 'new-table', () => {
          const result = this.engine.insertTable(this.doc, position, model)
          stats.inserted++
          for (const [from, to] of Object.entries(result.paraIds)) remaps.set(from, to)
          if (result.tableId !== child.attrs.tableId) tableIdUpdates.set(child, result.tableId)
          prevKey = `t:${result.tableId}`
        })
      } else {
        stats.errors.push({ id: child.attrs.handle ?? '', message: 'opaque blocks cannot be moved or duplicated' })
      }
    })
    if (lastDeletion) deleteKey(lastDeletion)
    // pass 2: content of blocks the engine already has
    children.forEach((child, index) => {
      if (stable.has(newKeys[index])) this.syncExisting(child, stats, guard, remaps)
    })

    if (this.engine.endFlush) {
      guard('endFlush', () => {
        const changes = (this.engine.endFlush as (doc: Doc) => { paraIds?: string[] })(this.doc)
        stats.refresh.push(...(changes.paraIds ?? []))
      })
    }
    this.applyRemaps(view, remaps, tableIdUpdates, stats)
    stats.refresh = [...new Set(stats.refresh.map((id) => remaps.get(id) ?? id))]
    this.setBaseline(view.state.doc)
    stats.ms = performance.now() - started
    return stats
  }

  private syncExisting(
    node: PMNode,
    stats: FlushStats,
    guard: (id: string, fn: () => void) => void,
    remaps: Map<string, string>
  ): void {
    if (node.type.name === 'paragraph') this.syncParagraph(node, stats, guard)
    else if (node.type.name === 'table') this.syncTable(node, stats, guard, remaps)
  }

  private syncParagraph(node: PMNode, stats: FlushStats, guard: (id: string, fn: () => void) => void): void {
    const paraId = node.attrs.paraId as string
    const entry = this.paras.get(paraId)
    if (entry?.node === node) return
    if (entry) {
      const sig = paragraphSignature(node)
      if (sig === this.paraSig(entry)) return
      const oldAttrs = entry.node.attrs
      guard(paraId, () => {
        const edit: Parameters<DocxEngineAdapter['applyParagraphEdit']>[2] = {}
        const itemsChanged = !entry.node.content.eq(node.content)
        if (itemsChanged) edit.items = pmInlineToItems(node)
        if (JSON.stringify(oldAttrs.props) !== JSON.stringify(node.attrs.props)) edit.props = node.attrs.props
        if (JSON.stringify(oldAttrs.markInsertion) !== JSON.stringify(node.attrs.markInsertion)) {
          edit.markInsertion = node.attrs.markInsertion
        }
        if (JSON.stringify(oldAttrs.markDeletion) !== JSON.stringify(node.attrs.markDeletion)) {
          edit.markDeletion = node.attrs.markDeletion
        }
        if (oldAttrs.sectionIndex !== node.attrs.sectionIndex) edit.sectionIndex = node.attrs.sectionIndex
        const result = this.engine.applyParagraphEdit(this.doc, paraId, edit)
        if (result.refresh) stats.refresh.push(paraId)
        stats.paragraphEdits++
        this.lastWritten.push(paraId)
      })
      return
    }
    // a paragraph the engine has never seen inside an existing container (should be handled by
    // the container's structure sync); nothing to do here
  }

  private syncTable(
    node: PMNode,
    stats: FlushStats,
    guard: (id: string, fn: () => void) => void,
    remaps: Map<string, string>
  ): void {
    const tableId = node.attrs.tableId as string
    const entry = this.tables.get(tableId)
    if (entry?.node === node) return
    const structure = tableStructureSignature(node)
    if (entry) entry.structure ??= tableStructureSignature(entry.node)
    if (!entry || entry.structure !== structure) {
      guard(tableId, () => {
        const result = this.engine.replaceTable(this.doc, tableId, pmTableToModel(node))
        stats.tablesReplaced++
        for (const [from, to] of Object.entries(result.paraIds)) remaps.set(from, to)
      })
    }
    // content of paragraphs that existed before (new ones were written by replaceTable)
    node.descendants((child) => {
      if (child.type.name === 'paragraph') {
        if (this.paras.has(child.attrs.paraId)) this.syncParagraph(child, stats, guard)
        return false
      }
      return true
    })
  }

  private applyRemaps(
    view: SyncView,
    remaps: Map<string, string>,
    tableIds: Map<PMNode, string>,
    stats: FlushStats
  ): void {
    if (!remaps.size && !tableIds.size) return
    const tr = view.state.tr
    view.state.doc.descendants((node, pos) => {
      if (node.type.name === 'paragraph') {
        const next = remaps.get(node.attrs.paraId)
        if (next) {
          tr.setNodeMarkup(pos, undefined, { ...node.attrs, paraId: next })
          this.ids.reserve(next)
          stats.remapped++
        }
        return false
      }
      if (node.type.name === 'table') {
        const next = tableIds.get(node)
        if (next) tr.setNodeMarkup(pos, undefined, { ...node.attrs, tableId: next })
      }
      return true
    })
    if (!tr.docChanged) return
    tr.setMeta('addToHistory', false)
    tr.setMeta(SYNC_META, 'remap')
    dispatchLive(view, tr)
  }
}

/** Positions of paragraphs by paraId (whole document walk). */
export function indexParagraphs(doc: PMNode): Map<string, number> {
  const out = new Map<string, number>()
  doc.descendants((node, pos) => {
    if (node.type.name === 'paragraph') {
      if (node.attrs.paraId && !out.has(node.attrs.paraId)) out.set(node.attrs.paraId, pos)
      return false
    }
    return true
  })
  return out
}

export function findParagraphPos(doc: PMNode, paraId: string): number | null {
  let found: number | null = null
  doc.descendants((node, pos) => {
    if (found !== null) return false
    if (node.type.name === 'paragraph') {
      if (node.attrs.paraId === paraId) found = pos
      return false
    }
    return true
  })
  return found
}
