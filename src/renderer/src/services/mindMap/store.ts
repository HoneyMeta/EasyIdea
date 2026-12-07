/**
 * Reading and writing the notes page's mind maps in Dexie. Every change runs under one Web Lock
 * (shared by the main window and the Research Claw window, which use the same database) and in one
 * Dexie transaction: the rows are read fresh, the change is planned on them, then written together
 * with its undo snapshot. Settings live in the Dexie `settings` table.
 */
import { loggerService } from '@logger'
import { db } from '@renderer/databases'
import {
  AI_CHANGE_KINDS,
  DAILY_MIND_MAP_ID,
  DEFAULT_MIND_MAP_SETTINGS,
  type MindMapChangeKind,
  type MindMapNodeRecord,
  type MindMapQuestionRecord,
  type MindMapRecord,
  type MindMapSettings,
  type MindMapSnapshotRecord
} from '@renderer/types/mindMap'
import { Dexie } from 'dexie'
import { v4 as uuid } from 'uuid'

import { isEmptyChange, type NodeChangeSet, snapshotOf, undoChange, undoConflict, WorkingTree } from './ops'

const logger = loggerService.withContext('MindMapStore')

/** The Web Lock every writer of a mind map takes, in any window. */
export const MIND_MAP_LOCK = 'easyidea-daily-mindmap'

/** Undo snapshots kept per map, for AI changes and for the user's own edits each. */
export const SNAPSHOTS_KEPT = 10

let localQueue: Promise<unknown> = Promise.resolve()

/** Runs `work` while holding the mind map lock (a local queue where Web Locks are missing, as in tests). */
export function withMindMapLock<T>(work: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
  if (locks?.request) return locks.request(MIND_MAP_LOCK, () => work()) as Promise<T>
  const run = localQueue.then(work, work)
  localQueue = run.catch(() => undefined)
  return run
}

export const newMindMapId = () => uuid()

// ---------------------------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------------------------

export const MIND_MAP_SETTINGS_KEY = 'mindmap:settings'

/** Stored settings over the defaults; anything that is not a boolean is ignored. */
export function settingsFrom(value: unknown): MindMapSettings {
  const stored = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  const settings = { ...DEFAULT_MIND_MAP_SETTINGS }
  for (const key of Object.keys(settings) as Array<keyof MindMapSettings>) {
    if (typeof stored[key] === 'boolean') settings[key] = stored[key] as boolean
  }
  return settings
}

export async function readMindMapSettings(): Promise<MindMapSettings> {
  return settingsFrom((await db.settings.get(MIND_MAP_SETTINGS_KEY))?.value)
}

export async function updateMindMapSettings(patch: Partial<MindMapSettings>): Promise<MindMapSettings> {
  return db.transaction('rw', db.settings, async () => {
    const next = { ...settingsFrom((await db.settings.get(MIND_MAP_SETTINGS_KEY))?.value), ...patch }
    await db.settings.put({ id: MIND_MAP_SETTINGS_KEY, value: next })
    return next
  })
}

// ---------------------------------------------------------------------------------------------
// Maps
// ---------------------------------------------------------------------------------------------

/** The daily map, created on first use. */
export async function ensureDailyMap(): Promise<MindMapRecord> {
  return db.transaction('rw', db.mind_maps, async () => {
    const existing = await db.mind_maps.get(DAILY_MIND_MAP_ID)
    if (existing) return existing
    const now = Date.now()
    const map: MindMapRecord = {
      id: DAILY_MIND_MAP_ID,
      kind: 'daily',
      title: '',
      createdAt: now,
      updatedAt: now,
      lastRestructureAt: now,
      filedSinceRestructure: 0
    }
    await db.mind_maps.put(map)
    return map
  })
}

export async function createMindMap(title: string): Promise<MindMapRecord> {
  const now = Date.now()
  const map: MindMapRecord = { id: newMindMapId(), kind: 'user', title: title.trim(), createdAt: now, updatedAt: now }
  await db.mind_maps.add(map)
  return map
}

export async function renameMindMap(id: string, title: string): Promise<void> {
  const next = title.trim()
  if (!next || id === DAILY_MIND_MAP_ID) return
  await db.mind_maps.update(id, { title: next, updatedAt: Date.now() })
}

/** Deletes a user map with its nodes and snapshots; the daily map cannot be deleted. */
export async function deleteMindMap(id: string): Promise<boolean> {
  if (id === DAILY_MIND_MAP_ID) return false
  await withMindMapLock(() =>
    db.transaction('rw', [db.mind_maps, db.mind_map_nodes, db.mind_map_snapshots], async () => {
      await db.mind_map_nodes.where('mapId').equals(id).delete()
      await db.mind_map_snapshots.where('mapId').equals(id).delete()
      await db.mind_maps.delete(id)
    })
  )
  return true
}

export const loadNodes = (mapId: string) => db.mind_map_nodes.where('mapId').equals(mapId).toArray()

const snapshotsOf = async (mapId: string) =>
  (
    await db.mind_map_snapshots
      .where('[mapId+createdAt]')
      .between([mapId, Dexie.minKey], [mapId, Dexie.maxKey])
      .toArray()
  ).sort((left, right) => right.createdAt - left.createdAt)

/** Snapshot ids beyond the newest SNAPSHOTS_KEPT AI changes and SNAPSHOTS_KEPT edits. */
export function snapshotsToDrop(snapshots: readonly MindMapSnapshotRecord[]): string[] {
  const newestFirst = [...snapshots].sort((left, right) => right.createdAt - left.createdAt)
  const isAi = (snapshot: MindMapSnapshotRecord) => AI_CHANGE_KINDS.includes(snapshot.kind)
  return [
    ...newestFirst.filter(isAi).slice(SNAPSHOTS_KEPT),
    ...newestFirst.filter((snapshot) => !isAi(snapshot)).slice(SNAPSHOTS_KEPT)
  ].map((snapshot) => snapshot.id)
}

// ---------------------------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------------------------

export interface PlannedChange<T> {
  change: NodeChangeSet
  /** questions to rewrite along with the nodes */
  questions?: MindMapQuestionRecord[]
  mapPatch?: Partial<MindMapRecord>
  result: T
}

export interface ChangeRequest<T> {
  mapId: string
  /** null: not undoable (folding) */
  kind: MindMapChangeKind | null
  label: string
  /** works out the change on the current rows; null writes nothing */
  plan: (rows: MindMapNodeRecord[], now: number) => Promise<PlannedChange<T> | null> | PlannedChange<T> | null
}

/** Plans and writes one change under the lock and in one transaction; returns the plan's result. */
export async function changeMindMap<T>(request: ChangeRequest<T>): Promise<T | null> {
  return withMindMapLock(() =>
    db.transaction('rw', [db.mind_maps, db.mind_map_nodes, db.mind_map_questions, db.mind_map_snapshots], async () => {
      const rows = await loadNodes(request.mapId)
      const now = Date.now()
      const planned = await request.plan(rows, now)
      if (!planned) return null
      const { change } = planned
      const questions = planned.questions ?? []
      if (isEmptyChange(change) && questions.length === 0 && !planned.mapPatch) return planned.result
      if (request.kind && !isEmptyChange(change)) {
        const questionsBefore = (await db.mind_map_questions.bulkGet(questions.map((question) => question.id))).filter(
          (question): question is MindMapQuestionRecord => !!question
        )
        await db.mind_map_snapshots.add(
          snapshotOf({
            id: newMindMapId(),
            mapId: request.mapId,
            kind: request.kind,
            label: request.label,
            now,
            beforeRows: rows,
            change,
            questionsBefore
          })
        )
        const drop = snapshotsToDrop(await snapshotsOf(request.mapId))
        if (drop.length) await db.mind_map_snapshots.bulkDelete(drop)
      }
      if (change.remove.length) await db.mind_map_nodes.bulkDelete(change.remove)
      if (change.put.length) await db.mind_map_nodes.bulkPut(change.put)
      if (questions.length) await db.mind_map_questions.bulkPut(questions)
      if (!isEmptyChange(change) || planned.mapPatch) {
        await db.mind_maps.update(request.mapId, { updatedAt: now, ...planned.mapPatch })
      }
      return planned.result
    })
  )
}

/**
 * A change made with a WorkingTree: `edit` returns `{ value }` to write the change (and resolve with
 * the value), or the reason it refuses, to write nothing (and resolve with null).
 */
export function editMindMap<T>(
  mapId: string,
  kind: MindMapChangeKind | null,
  label: string,
  edit: (tree: WorkingTree) => { value: T } | string
): Promise<T | null> {
  return changeMindMap({
    mapId,
    kind,
    label,
    plan: (rows, now) => {
      const tree = new WorkingTree(rows, mapId, now, newMindMapId)
      const outcome = edit(tree)
      if (typeof outcome === 'string') {
        logger.info('Mind map edit refused', { mapId, reason: outcome })
        return null
      }
      return { change: tree.diff(), result: outcome.value }
    }
  })
}

export type UndoOutcome =
  | { ok: true; label: string; kind: MindMapChangeKind }
  | { ok: false; reason: 'none' | 'conflict' }

/** Undoes the newest change of `kinds` (default: any) if nothing written since stands in the way. */
export async function undoLastChange(
  mapId: string,
  kinds: readonly MindMapChangeKind[] = ['place', 'restructure', 'import', 'edit']
): Promise<UndoOutcome> {
  return withMindMapLock(() =>
    db.transaction(
      'rw',
      [db.mind_maps, db.mind_map_nodes, db.mind_map_questions, db.mind_map_snapshots],
      async (): Promise<UndoOutcome> => {
        const snapshot = (await snapshotsOf(mapId)).find((entry) => kinds.includes(entry.kind))
        if (!snapshot) return { ok: false, reason: 'none' }
        const current = new Map((await loadNodes(mapId)).map((row) => [row.id, row]))
        const conflict = undoConflict(snapshot, current)
        if (conflict) {
          logger.info('Mind map undo blocked', { mapId, conflict })
          return { ok: false, reason: 'conflict' }
        }
        const change = undoChange(snapshot, current)
        if (change.remove.length) await db.mind_map_nodes.bulkDelete(change.remove)
        if (change.put.length) await db.mind_map_nodes.bulkPut(change.put)
        if (snapshot.questionsBefore.length) await db.mind_map_questions.bulkPut(snapshot.questionsBefore)
        await db.mind_map_snapshots.delete(snapshot.id)
        await db.mind_maps.update(mapId, { updatedAt: Date.now() })
        return { ok: true, label: snapshot.label, kind: snapshot.kind }
      }
    )
  )
}

/** The newest undoable change of `kinds`, for the undo button. */
export async function latestSnapshot(
  mapId: string,
  kinds: readonly MindMapChangeKind[]
): Promise<MindMapSnapshotRecord | undefined> {
  return (await snapshotsOf(mapId)).find((entry) => kinds.includes(entry.kind))
}

// ---------------------------------------------------------------------------------------------
// Questions
// ---------------------------------------------------------------------------------------------

export const addQuestion = (question: MindMapQuestionRecord) => db.mind_map_questions.add(question)

export const getQuestion = (id: string) => db.mind_map_questions.get(id)

export const updateQuestion = (id: string, patch: Partial<MindMapQuestionRecord>) =>
  db.mind_map_questions.update(id, patch)

export const pendingQuestions = () => db.mind_map_questions.where('status').equals('pending').sortBy('createdAt')
