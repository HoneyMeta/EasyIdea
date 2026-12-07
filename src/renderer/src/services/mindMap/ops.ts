/**
 * Changes to a mind map, worked out in memory before anything is written: the user's edits, the
 * filing of a question and the AI's restructuring operations. A WorkingTree is edited step by step
 * (each step checked against the current state) and then diffed into the rows to write; the same
 * diff becomes the undo snapshot. Everything here is pure.
 */
import type {
  MindMapChangeKind,
  MindMapNodeKind,
  MindMapNodeRecord,
  MindMapQuestionRecord,
  MindMapSnapshotRecord
} from '@renderer/types/mindMap'

import { indexMindMap, type MindMapIndex } from './tree'

/** Rows to write and rows to delete. */
export interface NodeChangeSet {
  put: MindMapNodeRecord[]
  remove: string[]
}

export const isEmptyChange = (change: NodeChangeSet) => change.put.length === 0 && change.remove.length === 0

/** A mutable copy of a map's rows; every method checks its arguments and returns an error text on misuse. */
export class WorkingTree {
  private readonly original: ReadonlyMap<string, MindMapNodeRecord>
  private readonly rows: Map<string, MindMapNodeRecord>
  private cachedIndex: MindMapIndex | null = null

  constructor(
    nodes: readonly MindMapNodeRecord[],
    private readonly mapId: string,
    private readonly now: number,
    private readonly newId: () => string
  ) {
    this.original = new Map(nodes.map((node) => [node.id, node]))
    this.rows = new Map(nodes.map((node) => [node.id, { ...node }]))
  }

  get index(): MindMapIndex {
    this.cachedIndex ??= indexMindMap([...this.rows.values()])
    return this.cachedIndex
  }

  private touch() {
    this.cachedIndex = null
  }

  get(id: string): MindMapNodeRecord | undefined {
    return this.rows.get(id)
  }

  has(id: string): boolean {
    return this.rows.has(id)
  }

  children(id: string): MindMapNodeRecord[] {
    return this.index.children.get(id) ?? []
  }

  /** True when `nodeId` is `ancestorId` or below it. */
  isWithin(ancestorId: string, nodeId: string): boolean {
    let current: string | undefined = nodeId
    const seen = new Set<string>()
    while (current && !seen.has(current)) {
      if (current === ancestorId) return true
      seen.add(current)
      current = this.rows.get(current)?.parentId || undefined
    }
    return false
  }

  private orderAtEnd(parentId: string): number {
    const siblings = this.children(parentId)
    return siblings.length ? siblings[siblings.length - 1].order + 1 : 0
  }

  /** Adds a node under `parentId` ('' = a new root), after `afterId` when given, else at the end. */
  add(input: {
    parentId: string
    title: string
    kind?: MindMapNodeKind
    afterId?: string
    locked?: boolean
    collapsed?: boolean
    questionId?: string
    id?: string
  }): MindMapNodeRecord | string {
    const title = input.title.trim()
    if (!title) return 'empty title'
    if (input.parentId) {
      const parent = this.rows.get(input.parentId)
      if (!parent) return `unknown parent ${input.parentId}`
      if (parent.kind === 'question') return 'a question cannot have children'
    }
    let order = this.orderAtEnd(input.parentId)
    if (input.afterId) {
      const siblings = this.children(input.parentId)
      const at = siblings.findIndex((node) => node.id === input.afterId)
      if (at >= 0) order = siblings[at + 1] ? (siblings[at].order + siblings[at + 1].order) / 2 : siblings[at].order + 1
    }
    const node: MindMapNodeRecord = {
      id: input.id || this.newId(),
      mapId: this.mapId,
      parentId: input.parentId,
      order,
      title,
      kind: input.kind ?? 'topic',
      ...(input.collapsed ? { collapsed: true } : {}),
      ...(input.locked ? { locked: true } : {}),
      ...(input.questionId ? { questionId: input.questionId } : {}),
      createdAt: this.now,
      updatedAt: this.now
    }
    this.rows.set(node.id, node)
    this.touch()
    return node
  }

  rename(id: string, title: string, options: { asUser?: boolean } = {}): true | string {
    const node = this.rows.get(id)
    if (!node) return `unknown node ${id}`
    const next = title.trim()
    if (!next) return 'empty title'
    if (!options.asUser && node.locked) return `node ${id} is locked`
    if (next === node.title) return true
    this.rows.set(id, { ...node, title: next, updatedAt: this.now, ...(options.asUser ? { locked: true } : {}) })
    this.touch()
    return true
  }

  /** Moves `id` under `parentId` ('' = make it a root), at the end or after `afterId`. */
  move(id: string, parentId: string, options: { asUser?: boolean; afterId?: string } = {}): true | string {
    const node = this.rows.get(id)
    if (!node) return `unknown node ${id}`
    if (!options.asUser && node.locked) return `node ${id} is locked`
    if (parentId) {
      const parent = this.rows.get(parentId)
      if (!parent) return `unknown parent ${parentId}`
      if (parent.kind === 'question') return 'a question cannot have children'
      if (this.isWithin(id, parentId)) return 'a node cannot move into its own subtree'
    } else if (node.kind === 'question') {
      return 'a question cannot be a root'
    }
    let order = this.orderAtEnd(parentId)
    if (options.afterId && options.afterId !== id) {
      const siblings = this.children(parentId).filter((sibling) => sibling.id !== id)
      const at = siblings.findIndex((sibling) => sibling.id === options.afterId)
      if (at >= 0) order = siblings[at + 1] ? (siblings[at].order + siblings[at + 1].order) / 2 : siblings[at].order + 1
    }
    if (node.parentId === parentId && !options.afterId && !options.asUser) return true
    this.rows.set(id, {
      ...node,
      parentId,
      order,
      updatedAt: this.now,
      ...(options.asUser ? { locked: true } : {})
    })
    this.touch()
    return true
  }

  /** Deletes `id` and its subtree. The AI may not delete a locked node or a subtree holding one. */
  remove(id: string, options: { asUser?: boolean } = {}): true | string {
    if (!this.rows.has(id)) return `unknown node ${id}`
    const ids: string[] = []
    const stack = [id]
    while (stack.length) {
      const current = stack.pop()!
      ids.push(current)
      for (const child of this.children(current)) stack.push(child.id)
    }
    if (!options.asUser && ids.some((nodeId) => this.rows.get(nodeId)?.locked)) return `node ${id} holds a locked node`
    for (const nodeId of ids) this.rows.delete(nodeId)
    this.touch()
    return true
  }

  setCollapsed(id: string, collapsed: boolean): true | string {
    const node = this.rows.get(id)
    if (!node) return `unknown node ${id}`
    if (Boolean(node.collapsed) === collapsed) return true
    // folding is a view setting: it neither locks the node nor counts as a change of it
    this.rows.set(id, { ...node, collapsed })
    this.touch()
    return true
  }

  /** The rows that differ from the original. */
  diff(): NodeChangeSet {
    const put = [...this.rows.values()].filter((row) => {
      const before = this.original.get(row.id)
      return !before || !sameRow(before, row)
    })
    const remove = [...this.original.keys()].filter((id) => !this.rows.has(id))
    return { put, remove }
  }

  /** The current rows. */
  values(): MindMapNodeRecord[] {
    return [...this.rows.values()]
  }
}

const ROW_FIELDS: Array<keyof MindMapNodeRecord> = [
  'parentId',
  'order',
  'title',
  'kind',
  'collapsed',
  'locked',
  'questionId',
  'updatedAt'
]

function sameRow(left: MindMapNodeRecord, right: MindMapNodeRecord): boolean {
  return ROW_FIELDS.every((field) => (left[field] ?? undefined) === (right[field] ?? undefined))
}

// ---------------------------------------------------------------------------------------------
// Undo snapshots
// ---------------------------------------------------------------------------------------------

/** The snapshot that undoes `change` applied to `beforeRows`. */
export function snapshotOf(input: {
  id: string
  mapId: string
  kind: MindMapChangeKind
  label: string
  now: number
  beforeRows: readonly MindMapNodeRecord[]
  change: NodeChangeSet
  questionsBefore?: MindMapQuestionRecord[]
}): MindMapSnapshotRecord {
  const before = new Map(input.beforeRows.map((row) => [row.id, row]))
  const modified = input.change.put.filter((row) => before.has(row.id)).map((row) => before.get(row.id)!)
  const removed = input.change.remove.map((id) => before.get(id)).filter((row): row is MindMapNodeRecord => !!row)
  return {
    id: input.id,
    mapId: input.mapId,
    createdAt: input.now,
    kind: input.kind,
    label: input.label,
    touched: input.change.put.map((row) => ({ id: row.id, updatedAt: row.updatedAt })),
    before: [...modified, ...removed],
    createdIds: input.change.put.filter((row) => !before.has(row.id)).map((row) => row.id),
    questionsBefore: input.questionsBefore ?? []
  }
}

/**
 * Why `snapshot` can no longer be undone against the current rows, or null when it can: a row it
 * wrote has changed since (or is gone), a row it deleted is back, something was added later below a
 * row it created, or a row it would bring back has lost its parent.
 */
export function undoConflict(
  snapshot: MindMapSnapshotRecord,
  current: ReadonlyMap<string, MindMapNodeRecord>
): string | null {
  for (const touched of snapshot.touched) {
    const row = current.get(touched.id)
    if (!row) return `node ${touched.id} was deleted later`
    if (row.updatedAt !== touched.updatedAt) return `node ${touched.id} was changed later`
  }
  const written = new Set(snapshot.touched.map((entry) => entry.id))
  for (const row of snapshot.before) {
    if (!written.has(row.id) && current.has(row.id)) return `node ${row.id} exists again`
  }
  const created = new Set(snapshot.createdIds)
  for (const row of current.values()) {
    if (!created.has(row.id) && row.parentId && created.has(row.parentId)) return `node ${row.id} was added later`
  }
  const restored = new Set(snapshot.before.map((row) => row.id))
  for (const row of snapshot.before) {
    if (row.parentId && !restored.has(row.parentId) && !current.has(row.parentId))
      return `the parent of ${row.id} is gone`
  }
  return null
}

/** The rows that undo `snapshot` (check undoConflict first). */
export function undoChange(
  snapshot: MindMapSnapshotRecord,
  current: ReadonlyMap<string, MindMapNodeRecord>
): NodeChangeSet {
  return { put: [...snapshot.before], remove: snapshot.createdIds.filter((id) => current.has(id)) }
}
