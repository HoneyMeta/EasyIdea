/**
 * Restructuring the daily mind map with the quick model ("重新整理"): the model sees the topics and
 * some question titles and returns operations, which are checked and applied as one undoable change.
 * Runs on request, or weekly / every 30 filed questions when the user opted in.
 */
import { loggerService } from '@logger'
import { DAILY_MIND_MAP_ID, type MindMapRecord } from '@renderer/types/mindMap'

import { parseJsonObject, retryUserPrompt } from './filing'
import { WorkingTree } from './ops'
import { buildRestructureOutline } from './outline'
import { type CompleteFn, completeWithQuickModel } from './quickModel'
import {
  applyRestructureOps,
  childCounts,
  otherLanguageTopics,
  pruneEmptyTopics,
  RESTRUCTURE_SYSTEM_PROMPT,
  type RestructureOpKind,
  restructureUserPrompt
} from './restructureOps'
import { changeMindMap, ensureDailyMap, loadNodes, newMindMapId } from './store'
import { indexMindMap } from './tree'

const logger = loggerService.withContext('MindMapRestructure')

const DAY_MS = 24 * 60 * 60 * 1000

/** Filed questions after which the periodic restructure runs, and its longest pause. */
export const RESTRUCTURE_EVERY_QUESTIONS = 30
export const RESTRUCTURE_EVERY_DAYS = 7

/** True when the periodic restructure should run: 30 new questions, or a week with at least one. */
export function restructureDue(
  map: Pick<MindMapRecord, 'createdAt' | 'lastRestructureAt' | 'filedSinceRestructure'>,
  now: number
): boolean {
  const filed = map.filedSinceRestructure ?? 0
  if (filed >= RESTRUCTURE_EVERY_QUESTIONS) return true
  const since = map.lastRestructureAt ?? map.createdAt
  return filed > 0 && now - since >= RESTRUCTURE_EVERY_DAYS * DAY_MS
}

export interface RestructureSummary {
  /** operations applied, by kind */
  applied: Partial<Record<RestructureOpKind, number>>
  rejected: number
  /** empty topics the operations left behind and that were removed */
  pruned: number
}

export type RestructureOutcome =
  | { ok: true; summary: RestructureSummary }
  | { ok: false; reason: 'empty' | 'no-answer' | 'bad-answer' }

/** Asks the model once (and again on an unusable answer) and applies what it returns. */
export async function restructureDailyMap(
  options: { signal?: AbortSignal } = {},
  deps: { complete: CompleteFn } = { complete: completeWithQuickModel }
): Promise<RestructureOutcome> {
  await ensureDailyMap()
  let error = ''
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const rows = await loadNodes(DAILY_MIND_MAP_ID)
    if (!rows.some((row) => row.kind === 'topic')) return { ok: false, reason: 'empty' }
    const outline = buildRestructureOutline(indexMindMap(rows))
    const prompt = restructureUserPrompt(outline.text, otherLanguageTopics(rows, outline.refs))
    if (attempt > 0) logger.info('Restructure answer refused; asking once more', { error })
    const answer = await deps.complete({
      systemPrompt: RESTRUCTURE_SYSTEM_PROMPT,
      userPrompt: attempt === 0 ? prompt : retryUserPrompt(prompt, error),
      signal: options.signal
    })
    if (answer === null) return { ok: false, reason: 'no-answer' }
    const ops = parseJsonObject(answer)?.ops
    if (!Array.isArray(ops)) {
      error = 'the answer had no "ops" list'
      continue
    }
    const summary = await changeMindMap<RestructureSummary>({
      mapId: DAILY_MIND_MAP_ID,
      kind: 'restructure',
      label: '',
      plan: (current, now) => {
        const tree = new WorkingTree(current, DAILY_MIND_MAP_ID, now, newMindMapId)
        const result = applyRestructureOps(tree, ops, outline.refs)
        const pruned = pruneEmptyTopics(tree, childCounts(current))
        const applied: RestructureSummary['applied'] = {}
        for (const entry of result.applied) applied[entry.op] = (applied[entry.op] ?? 0) + 1
        if (result.rejected.length) logger.info('Restructure operations refused', { refused: result.rejected })
        return {
          change: tree.diff(),
          mapPatch: { lastRestructureAt: now, filedSinceRestructure: 0 },
          result: { applied, rejected: result.rejected.length, pruned }
        }
      }
    })
    return summary ? { ok: true, summary } : { ok: false, reason: 'bad-answer' }
  }
  return { ok: false, reason: 'bad-answer' }
}
