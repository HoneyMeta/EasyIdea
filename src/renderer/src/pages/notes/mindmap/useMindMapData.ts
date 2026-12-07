/**
 * Live Dexie data of the mind maps for the notes page: the map list (daily map first), one map's
 * nodes, the settings, the number of questions waiting to be filed and the newest undoable change.
 */
import { db } from '@renderer/databases'
import { MIND_MAP_SETTINGS_KEY, settingsFrom } from '@renderer/services/mindMap/store'
import type {
  MindMapChangeKind,
  MindMapNodeRecord,
  MindMapQuestionRecord,
  MindMapRecord,
  MindMapSettings,
  MindMapSnapshotRecord
} from '@renderer/types/mindMap'
import { Dexie } from 'dexie'
import { useLiveQuery } from 'dexie-react-hooks'

const NO_NODES: MindMapNodeRecord[] = []

/** The daily map first, then the user's maps from the oldest. */
export const sortMaps = (maps: readonly MindMapRecord[]) =>
  [...maps].sort(
    (left, right) => (left.kind === 'daily' ? -1 : right.kind === 'daily' ? 1 : 0) || left.createdAt - right.createdAt
  )

/** Every map, daily first; undefined while loading. */
export function useMindMaps(): MindMapRecord[] | undefined {
  return useLiveQuery(async () => sortMaps(await db.mind_maps.toArray()), [])
}

/** The map's nodes; undefined while loading. */
export function useMindMapNodes(mapId: string | undefined): MindMapNodeRecord[] | undefined {
  return useLiveQuery(() => (mapId ? db.mind_map_nodes.where('mapId').equals(mapId).toArray() : NO_NODES), [mapId])
}

export function useMindMapSettings(): MindMapSettings {
  return settingsFrom(useLiveQuery(() => db.settings.get(MIND_MAP_SETTINGS_KEY), [])?.value)
}

/** How long a question just asked may stay pending before it counts as waiting (it is being filed). */
export const FILING_GRACE_MS = 2 * 60 * 1000

/**
 * Pending questions the user has to file by hand: all of them with auto-filing off; with it on, only
 * those that failed once or were left over (a question just asked is being filed right now).
 */
export function countWaiting(
  pending: readonly Pick<MindMapQuestionRecord, 'attempts' | 'createdAt'>[],
  autoPlace: boolean,
  now: number
): number {
  if (!autoPlace) return pending.length
  return pending.filter((question) => (question.attempts ?? 0) > 0 || question.createdAt < now - FILING_GRACE_MS).length
}

export function usePendingQuestionCount(autoPlace: boolean): number {
  return useLiveQuery(
    async () =>
      countWaiting(await db.mind_map_questions.where('status').equals('pending').toArray(), autoPlace, Date.now()),
    [autoPlace],
    0
  )
}

/** The newest change of `kinds` that undo would revert. */
export function useLatestChange(
  mapId: string | undefined,
  kinds: readonly MindMapChangeKind[]
): MindMapSnapshotRecord | undefined {
  const signature = kinds.join(',')
  return useLiveQuery(async () => {
    if (!mapId) return undefined
    const snapshots = await db.mind_map_snapshots
      .where('[mapId+createdAt]')
      .between([mapId, Dexie.minKey], [mapId, Dexie.maxKey])
      .toArray()
    return snapshots
      .filter((snapshot) => signature.split(',').includes(snapshot.kind))
      .sort((left, right) => right.createdAt - left.createdAt)[0]
  }, [mapId, signature])
}
