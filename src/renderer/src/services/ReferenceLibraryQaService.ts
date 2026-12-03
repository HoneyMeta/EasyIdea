/**
 * 文献库问答：读取项目文献的解析结果做检索，并校验模型给出的带出处答案。不调用 AI。
 */
import { db } from '@renderer/databases'
import { loadPaddleSemanticBlocks } from '@renderer/services/PaddleOcrOfficialService'
import type { Reference } from '@renderer/types/easyidea'
import { v4 as uuidv4 } from 'uuid'

import {
  buildPassages,
  buildReferenceChunks,
  mapGroundedAnswer,
  type ReferenceQaChunk,
  type ReferenceQaEvidenceInput,
  type ReferenceQaGroundedAnswer,
  type ReferenceQaPassage,
  type ReferenceQaSource,
  scoreChunksBm25,
  selectTopChunks
} from './referenceLibraryQaCore'

const RETRIEVAL_CACHE_LIMIT = 30
const DEFAULT_TOP_K = 12
const MAX_TOP_K = 30

interface RetrievalRecord {
  retrievalId: string
  projectId: string
  question: string
  passages: ReferenceQaPassage[]
  createdAt: string
}

const retrievalCache = new Map<string, RetrievalRecord>()
const chunkCache = new Map<string, ReferenceQaChunk[]>()

function rememberRetrieval(record: RetrievalRecord) {
  retrievalCache.set(record.retrievalId, record)
  while (retrievalCache.size > RETRIEVAL_CACHE_LIMIT) {
    const oldest = retrievalCache.keys().next().value
    if (oldest === undefined) break
    retrievalCache.delete(oldest)
  }
}

function getMarkdownPath(reference: Reference): string {
  return String(reference.parsedMarkdownPath || reference.parsedTextPath || '').trim()
}

async function loadReferenceChunks(reference: Reference): Promise<ReferenceQaChunk[]> {
  const markdownPath = getMarkdownPath(reference)
  if (!markdownPath) return []
  const cacheKey = `${reference.id}|${markdownPath}|${reference.fullTextLength || 0}`
  const cached = chunkCache.get(cacheKey)
  if (cached) return cached
  const blocks = await loadPaddleSemanticBlocks(markdownPath).catch(() => [])
  const chunks = buildReferenceChunks(reference.id, blocks)
  chunkCache.set(cacheKey, chunks)
  return chunks
}

function normalizeLookup(value: unknown): string {
  return String(value || '')
    .trim()
    .toLowerCase()
}

/** refIds 可以是文献 ID，也可以是标题（模型常从上下文里抄标题） */
function filterReferences(references: Reference[], refIds?: unknown): { selected: Reference[]; unknown: string[] } {
  const requested = (Array.isArray(refIds) ? refIds : typeof refIds === 'string' && refIds.trim() ? [refIds] : [])
    .map((item) => String(item || '').trim())
    .filter(Boolean)
  if (requested.length === 0) {
    return { selected: references, unknown: [] }
  }
  const selected: Reference[] = []
  const unknown: string[] = []
  for (const query of requested) {
    const match =
      references.find((reference) => reference.id === query) ||
      references.find((reference) => normalizeLookup(reference.title) === normalizeLookup(query))
    if (!match) {
      unknown.push(query)
      continue
    }
    if (!selected.includes(match)) selected.push(match)
  }
  return { selected, unknown }
}

function toSource(reference: Reference): ReferenceQaSource {
  return {
    id: reference.id,
    projectId: reference.projectId,
    title: reference.title,
    authorsJson: reference.authorsJson,
    year: reference.year
  }
}

export async function searchReferenceLibraryPassages(params: {
  projectId: string
  question: string
  refIds?: unknown
  topK?: unknown
}) {
  const question = String(params.question || '').trim()
  if (!question) {
    return { success: false, error: '缺少 question：请传入用户的问题原文。' }
  }

  const allReferences = await db.references.where('projectId').equals(params.projectId).toArray()
  const { selected, unknown } = filterReferences(allReferences, params.refIds)
  const withText = selected.filter((reference) => getMarkdownPath(reference))
  const withoutText = selected.filter((reference) => !getMarkdownPath(reference))

  const chunks: ReferenceQaChunk[] = []
  for (const reference of withText) {
    chunks.push(...(await loadReferenceChunks(reference)))
  }

  const requestedTopK = Math.trunc(Number(params.topK) || DEFAULT_TOP_K)
  const topK = Math.min(MAX_TOP_K, Math.max(1, requestedTopK))
  const selectedChunks = selectTopChunks(scoreChunksBm25(question, chunks), { topK })
  const passages = buildPassages(selectedChunks, selected.map(toSource))
  const retrievalId = `rq-${uuidv4().slice(0, 8)}`
  rememberRetrieval({
    retrievalId,
    projectId: params.projectId,
    question,
    passages,
    createdAt: new Date().toISOString()
  })

  return {
    success: true,
    retrievalId,
    question,
    method: 'bm25',
    searchedReferenceCount: withText.length,
    chunkCount: chunks.length,
    passages: passages.map((passage) => ({
      passageId: passage.passageId,
      citeLabel: passage.citeLabel,
      referenceId: passage.referenceId,
      title: passage.title,
      pageNumber: passage.pageNumber,
      sectionTitle: passage.sectionTitle || '',
      score: passage.score,
      text: passage.text
    })),
    referencesWithoutFullText: withoutText.map((reference) => ({ id: reference.id, title: reference.title || '' })),
    unknownRefIds: unknown,
    nextSteps: [
      '1. 逐段阅读 passages：为每段写一句与问题直接相关的摘要，并给 0-10 的相关度；与问题无关的段落相关度给 0。',
      '2. 只保留相关度 >= 5 的段落（通常 3-8 段）作为证据；如果没有相关段落，就如实说明文献库中未找到相关内容。',
      '3. 只用保留下来的段落写答案，每句话末尾用 [P#] 标注出处（可多个，如 [P2, P5]）；不得使用 passages 之外的知识、数字或文献。',
      '4. 找不到依据的部分单独成句，写明“文献库中未找到……”，不要猜测。',
      '5. 调用 references_grounded_answer，传入 retrievalId、question、answer 和 evidence（passageId/summary/relevance），把返回的 answerMarkdown 原样给用户。'
    ],
    hint:
      passages.length === 0
        ? '没有检索到匹配段落：可换用论文里的英文术语再检索一次；仍无结果时直接告诉用户文献库中未找到。'
        : undefined
  }
}

export function getReferenceLibraryRetrieval(retrievalId: string): RetrievalRecord | undefined {
  return retrievalCache.get(String(retrievalId || '').trim())
}

function normalizeEvidence(raw: unknown): ReferenceQaEvidenceInput[] {
  let value = raw
  if (typeof raw === 'string' && raw.trim()) {
    try {
      value = JSON.parse(raw)
    } catch {
      return []
    }
  }
  if (!Array.isArray(value)) return []
  return value
    .map((item): ReferenceQaEvidenceInput | null => {
      if (!item || typeof item !== 'object') return null
      const record = item as Record<string, unknown>
      const passageId = String(record.passageId || record.id || '').trim()
      if (!passageId) return null
      const relevance = Number(record.relevance ?? record.score)
      return {
        passageId,
        summary: typeof record.summary === 'string' ? record.summary : undefined,
        relevance: Number.isFinite(relevance) ? relevance : undefined
      }
    })
    .filter((item): item is ReferenceQaEvidenceInput => Boolean(item))
}

export type ReferenceGroundedAnswerResult =
  | ({ success: true; retrievalId: string; question: string; hint?: string } & ReferenceQaGroundedAnswer)
  | { success: false; error: string; hint?: string }

export function buildReferenceGroundedAnswer(params: {
  projectId: string
  retrievalId?: unknown
  question?: unknown
  answer?: unknown
  evidence?: unknown
}): ReferenceGroundedAnswerResult {
  const retrieval = getReferenceLibraryRetrieval(String(params.retrievalId || ''))
  if (!retrieval || retrieval.projectId !== params.projectId) {
    return {
      success: false,
      error: '找不到这次检索（retrievalId 无效或已过期）。',
      hint: '请重新调用 references_search_passages，并使用新返回的 retrievalId 与 P# 编号。'
    }
  }
  const answer = String(params.answer || '').trim()
  if (!answer) {
    return { success: false, error: '缺少 answer：请传入带 [P#] 出处标注的答案。' }
  }

  const evidence = normalizeEvidence(params.evidence)
  const mapped = mapGroundedAnswer(answer, retrieval.passages, evidence)
  const hintParts: string[] = []
  if (mapped.invalidPassageIds.length > 0) {
    hintParts.push(`这些编号不在本次检索结果中，已忽略：${mapped.invalidPassageIds.join('、')}。`)
  }
  if (mapped.uncitedSentences.length > 0) {
    hintParts.push(
      '以下句子没有出处：要么补上来自 passages 的 [P#]，要么改写为“文献库中未找到……”，然后重新调用本工具。'
    )
  }

  return {
    success: true,
    retrievalId: retrieval.retrievalId,
    question: String(params.question || '').trim() || retrieval.question,
    ...mapped,
    hint: hintParts.length > 0 ? hintParts.join('') : undefined
  }
}
