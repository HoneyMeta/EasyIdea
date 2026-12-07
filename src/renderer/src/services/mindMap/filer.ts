/**
 * Files recorded questions into the daily mind map with the quick model: one question right after it
 * was recorded, or the pending ones in batches (the "file now" button and the 30-day import). A bad
 * answer is retried once; after that the question stays pending. Every write is one undoable change.
 */
import { loggerService } from '@logger'
import { db } from '@renderer/databases'
import {
  DAILY_MIND_MAP_ID,
  type MindMapChangeKind,
  type MindMapQuestionRecord,
  type MindMapRecord
} from '@renderer/types/mindMap'

import {
  applyPlacement,
  BATCH_PLACEMENT_SYSTEM_PROMPT,
  batchPlacementUserPrompt,
  checkPlacement,
  parseJsonObject,
  PLACEMENT_SYSTEM_PROMPT,
  placementUserPrompt,
  retryUserPrompt
} from './filing'
import { WorkingTree } from './ops'
import { buildPlacementOutline } from './outline'
import { type CompleteFn, completeWithQuickModel } from './quickModel'
import { restructureDailyMap, restructureDue } from './restructure'
import {
  changeMindMap,
  ensureDailyMap,
  getQuestion,
  loadNodes,
  newMindMapId,
  pendingQuestions,
  readMindMapSettings
} from './store'
import { indexMindMap } from './tree'

const logger = loggerService.withContext('MindMapFiler')

export interface FilerDeps {
  complete: CompleteFn
}

const defaultDeps: FilerDeps = { complete: completeWithQuickModel }

/** Questions being filed by this window, so a second trigger does not file one twice. */
const filing = new Set<string>()

/** Where a question was asked, for the prompt: "the writing module of project X" style hints. */
export function questionOrigin(question: MindMapQuestionRecord): string {
  const where =
    question.source === 'claw'
      ? 'Research Claw'
      : question.source === 'notes'
        ? 'notes'
        : question.moduleKey || 'module'
  return question.projectName ? `${where}, project “${question.projectName}”` : where
}

export type FileOutcome = 'placed' | 'skipped' | 'pending' | 'gone'

type PlanResult = { outcome: FileOutcome } | { error: string }

/** Marks a failed attempt; the question stays pending. */
async function countFailure(question: MindMapQuestionRecord, reason: string) {
  logger.info('Question left pending', { questionId: question.id, reason })
  await db.mind_map_questions.update(question.id, { attempts: (question.attempts ?? 0) + 1 })
}

/** Files one pending question. Never throws; failures leave the question pending. */
export async function fileQuestion(questionId: string, deps: FilerDeps = defaultDeps): Promise<FileOutcome> {
  if (filing.has(questionId)) return 'pending'
  filing.add(questionId)
  try {
    const question = await getQuestion(questionId)
    if (!question) return 'gone'
    if (question.status !== 'pending') return question.status
    await ensureDailyMap()
    let error = ''
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const rows = await loadNodes(DAILY_MIND_MAP_ID)
      const outline = buildPlacementOutline(indexMindMap(rows), question.text)
      const prompt = placementUserPrompt({
        outline: outline.text,
        question: question.text,
        origin: questionOrigin(question)
      })
      if (attempt > 0) logger.info('Placement answer refused; asking once more', { questionId, error })
      const answer = await deps.complete({
        systemPrompt: PLACEMENT_SYSTEM_PROMPT,
        userPrompt: attempt === 0 ? prompt : retryUserPrompt(prompt, error)
      })
      if (answer === null) {
        // the call itself failed (offline, no model, quota): retrying at once would fail the same way
        await countFailure(question, 'no answer')
        return 'pending'
      }
      const parsed = parseJsonObject(answer)
      if (!parsed) {
        error = 'the answer was not a JSON object'
        continue
      }
      const result = await changeMindMap<PlanResult>({
        mapId: DAILY_MIND_MAP_ID,
        kind: 'place',
        label: question.text.slice(0, 40),
        plan: async (current, now) => {
          const fresh = await db.mind_map_questions.get(questionId)
          if (!fresh || fresh.status !== 'pending')
            return { change: { put: [], remove: [] }, result: { outcome: fresh ? fresh.status : 'gone' } }
          const tree = new WorkingTree(current, DAILY_MIND_MAP_ID, now, newMindMapId)
          const check = checkPlacement(parsed, outline.refs, tree)
          if (!check.ok) return { change: { put: [], remove: [] }, result: { error: check.error } }
          const leaf = applyPlacement(tree, check.placement, questionId)
          if (!leaf) {
            return {
              change: { put: [], remove: [] },
              questions: [{ ...fresh, status: 'skipped' }],
              result: { outcome: 'skipped' }
            }
          }
          const map = await db.mind_maps.get(DAILY_MIND_MAP_ID)
          return {
            change: tree.diff(),
            questions: [{ ...fresh, status: 'placed', mapId: DAILY_MIND_MAP_ID, nodeId: leaf.id, filedAt: now }],
            mapPatch: { filedSinceRestructure: (map?.filedSinceRestructure ?? 0) + 1 },
            result: { outcome: 'placed' }
          }
        }
      })
      if (result && 'outcome' in result) {
        if (result.outcome === 'placed') void maybeRestructure(deps)
        return result.outcome
      }
      error = result?.error || 'the answer did not fit the map'
    }
    await countFailure(question, error)
    return 'pending'
  } catch (failure) {
    logger.warn('Filing a question failed', failure as Error)
    return 'pending'
  } finally {
    filing.delete(questionId)
  }
}

export interface BatchProgress {
  done: number
  total: number
  placed: number
  skipped: number
}

export interface BatchOptions {
  ids?: string[]
  batchSize?: number
  kind?: Extract<MindMapChangeKind, 'place' | 'import'>
  signal?: AbortSignal
  onProgress?: (progress: BatchProgress) => void
}

export const FILING_BATCH_SIZE = 20

/** Model calls needed to file `count` questions in batches. */
export const batchCallCount = (count: number, batchSize = FILING_BATCH_SIZE) => Math.ceil(count / batchSize)

type BatchPlan = { placed: number; skipped: number; left: number }

/**
 * Files pending questions (all of them, or `ids`) in batches of `batchSize` per model call. A batch
 * whose answer is no usable JSON is asked again once; questions it leaves out stay pending.
 */
export async function filePendingQuestions(
  options: BatchOptions = {},
  deps: FilerDeps = defaultDeps
): Promise<BatchProgress> {
  const batchSize = options.batchSize ?? FILING_BATCH_SIZE
  const wanted = options.ids ? new Set(options.ids) : null
  const queue = (await pendingQuestions()).filter(
    (question) => (!wanted || wanted.has(question.id)) && !filing.has(question.id)
  )
  const progress: BatchProgress = { done: 0, total: queue.length, placed: 0, skipped: 0 }
  options.onProgress?.({ ...progress })
  if (queue.length === 0) return progress
  await ensureDailyMap()
  for (let start = 0; start < queue.length; start += batchSize) {
    if (options.signal?.aborted) break
    const batch = queue.slice(start, start + batchSize)
    batch.forEach((question) => filing.add(question.id))
    try {
      const outcome = await fileBatch(batch, options, deps)
      progress.placed += outcome.placed
      progress.skipped += outcome.skipped
    } catch (failure) {
      logger.warn('Filing a batch of questions failed', failure as Error)
    } finally {
      batch.forEach((question) => filing.delete(question.id))
    }
    progress.done = Math.min(queue.length, start + batch.length)
    options.onProgress?.({ ...progress })
  }
  if (progress.placed > 0) void maybeRestructure(deps)
  return progress
}

async function fileBatch(batch: MindMapQuestionRecord[], options: BatchOptions, deps: FilerDeps): Promise<BatchPlan> {
  const refOf = new Map(batch.map((question, at) => [`q${at + 1}`, question]))
  let error = ''
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (options.signal?.aborted) break
    const rows = await loadNodes(DAILY_MIND_MAP_ID)
    const outline = buildPlacementOutline(indexMindMap(rows), batch.map((question) => question.text).join('\n'))
    const prompt = batchPlacementUserPrompt({
      outline: outline.text,
      questions: [...refOf.entries()].map(([ref, question]) => ({
        ref,
        text: question.text,
        origin: questionOrigin(question)
      }))
    })
    if (attempt > 0) logger.info('Batch placement answer refused; asking once more', { error })
    const answer = await deps.complete({
      systemPrompt: BATCH_PLACEMENT_SYSTEM_PROMPT,
      userPrompt: attempt === 0 ? prompt : retryUserPrompt(prompt, error),
      signal: options.signal
    })
    if (answer === null) break
    const results = parseJsonObject(answer)?.results
    if (!Array.isArray(results)) {
      error = 'the answer had no "results" list'
      continue
    }
    const planned = await changeMindMap<BatchPlan>({
      mapId: DAILY_MIND_MAP_ID,
      kind: options.kind ?? 'place',
      label: String(batch.length),
      plan: async (current, now) => {
        const tree = new WorkingTree(current, DAILY_MIND_MAP_ID, now, newMindMapId)
        const fresh = new Map(
          (await db.mind_map_questions.bulkGet(batch.map((question) => question.id)))
            .filter((question): question is MindMapQuestionRecord => question?.status === 'pending')
            .map((question) => [question.id, question])
        )
        const updated: MindMapQuestionRecord[] = []
        const outcome: BatchPlan = { placed: 0, skipped: 0, left: 0 }
        for (const raw of results) {
          const ref = raw && typeof raw === 'object' ? String((raw as Record<string, unknown>).q ?? '').trim() : ''
          const question = refOf.get(ref)
          const row = question ? fresh.get(question.id) : undefined
          if (!row) continue
          const check = checkPlacement(raw, outline.refs, tree)
          if (!check.ok) continue
          const leaf = applyPlacement(tree, check.placement, row.id)
          fresh.delete(row.id)
          if (leaf) {
            updated.push({ ...row, status: 'placed', mapId: DAILY_MIND_MAP_ID, nodeId: leaf.id, filedAt: now })
            outcome.placed += 1
          } else {
            updated.push({ ...row, status: 'skipped' })
            outcome.skipped += 1
          }
        }
        for (const row of fresh.values()) updated.push({ ...row, attempts: (row.attempts ?? 0) + 1 })
        outcome.left = fresh.size
        const map: MindMapRecord | undefined = await db.mind_maps.get(DAILY_MIND_MAP_ID)
        return {
          change: tree.diff(),
          questions: updated,
          mapPatch: outcome.placed
            ? { filedSinceRestructure: (map?.filedSinceRestructure ?? 0) + outcome.placed }
            : undefined,
          result: outcome
        }
      }
    })
    return planned ?? { placed: 0, skipped: 0, left: batch.length }
  }
  return { placed: 0, skipped: 0, left: batch.length }
}

let restructuring = false

/** Runs the opt-in periodic restructure when it is due (weekly or every 30 filed questions). */
export async function maybeRestructure(deps: FilerDeps = defaultDeps): Promise<void> {
  if (restructuring) return
  try {
    const settings = await readMindMapSettings()
    if (!settings.autoRestructure) return
    const map = await db.mind_maps.get(DAILY_MIND_MAP_ID)
    if (!map || !restructureDue(map, Date.now())) return
    restructuring = true
    await restructureDailyMap({}, deps)
  } catch (failure) {
    logger.warn('Automatic restructure failed', failure as Error)
  } finally {
    restructuring = false
  }
}
