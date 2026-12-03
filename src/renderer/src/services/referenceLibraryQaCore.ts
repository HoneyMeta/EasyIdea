/**
 * 文献库问答（答案带出处）的确定性部分：分块、BM25 打分、引用标签、把模型答案里的 [P#] 映射回原文位置。
 *
 * 流程（PaperQA2 式，模型推理全部在可见的 OpenCode 对话里完成，这里不调 AI）：
 * 1. references_search_passages：把文献解析结果切成段落块，按问题打分，返回候选段落 P1..Pn；
 * 2. 模型逐段写一句与问题相关的摘要和 0-10 相关度，只保留相关的段落；
 * 3. references_grounded_answer：模型用 [P#] 标注每句话的出处，这里校验并换成 [作者 年份, p.页码]。
 */
import type { PdfSemanticBlockRecord } from '@renderer/components/Preview/pdfPreviewTypes'
import { parseReferenceAuthors } from '@renderer/utils/referenceAuthors'

export interface ReferenceQaSource {
  id: string
  projectId?: string
  title?: string
  authorsJson?: string
  year?: string
}

export interface ReferenceQaChunk {
  chunkId: string
  referenceId: string
  pageNumber: number
  blockIds: string[]
  sectionTitle?: string
  text: string
}

export interface ReferenceQaScoredChunk {
  chunk: ReferenceQaChunk
  score: number
}

export interface ReferenceQaPassage {
  passageId: string
  referenceId: string
  projectId?: string
  title: string
  citeLabel: string
  pageNumber: number
  blockId: string
  blockIds: string[]
  sectionTitle?: string
  score: number
  text: string
}

export interface ReferenceQaEvidenceInput {
  passageId: string
  summary?: string
  relevance?: number
}

export interface ReferenceQaCitation {
  citationId: string
  passageId: string
  label: string
  referenceId: string
  projectId?: string
  title: string
  pageNumber: number
  blockId: string
  excerpt: string
  summary?: string
}

export interface ReferenceQaSentence {
  text: string
  citationIds: string[]
  /** 'cited' 有出处；'not_found' 明确说明文献库里没有；'uncited' 没有出处也没说明 */
  support: 'cited' | 'not_found' | 'uncited'
}

export interface ReferenceQaGroundedAnswer {
  answerMarkdown: string
  sentences: ReferenceQaSentence[]
  citations: ReferenceQaCitation[]
  uncitedSentences: string[]
  invalidPassageIds: string[]
  needsRevision: boolean
}

const SKIPPED_BLOCK_LABELS = new Set([
  'image',
  'figure',
  'chart',
  'header',
  'footer',
  'number',
  'page_number',
  'header_image',
  'footer_image',
  'seal',
  'formula_number'
])

const HEADING_BLOCK_LABELS = new Set(['doc_title', 'paragraph_title', 'title', 'section_title'])

const BIBLIOGRAPHY_HEADING = /^(?:\d+\.?\s*)?(references|bibliography|works cited|参考文献)\s*$/i

const ENGLISH_STOPWORDS = new Set(
  (
    'a an and are as at be been but by can could did do does for from had has have how i if in into is it its ' +
    'may more most no not of on or our over such than that the their them then there these they this those ' +
    'to was we were what when where which while who why will with would you your about between both each using used use'
  ).split(' ')
)

const CJK_CHAR = /[㐀-鿿豈-﫿]/

/** 英文按词切分并去停用词；中文用相邻两字（单字片段保留单字），不依赖分词库。 */
export function tokenizeForRetrieval(text: string): string[] {
  const tokens: string[] = []
  const normalized = String(text || '').toLowerCase()
  const pattern = /[a-z0-9][a-z0-9\-_.]*[a-z0-9]|[a-z0-9]|[㐀-鿿豈-﫿]+/g
  for (const match of normalized.matchAll(pattern)) {
    const token = match[0]
    if (CJK_CHAR.test(token[0])) {
      if (token.length === 1) {
        tokens.push(token)
        continue
      }
      for (let index = 0; index < token.length - 1; index += 1) {
        tokens.push(token.slice(index, index + 2))
      }
      continue
    }
    if (token.length < 2 || ENGLISH_STOPWORDS.has(token)) {
      continue
    }
    tokens.push(token)
  }
  return tokens
}

function normalizeBlockText(block: PdfSemanticBlockRecord): string {
  return String(block.text || block.markdown || '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * 把一篇文献的语义块切成检索块：同页相邻正文块合并到 maxChars 以内，标题作为 sectionTitle，
 * 参考文献表之后的内容不进入检索（否则问题里的术语会大量命中别人的论文标题）。
 */
export function buildReferenceChunks(
  referenceId: string,
  blocks: PdfSemanticBlockRecord[],
  options?: { maxChars?: number; minBlockChars?: number }
): ReferenceQaChunk[] {
  const maxChars = Math.max(200, options?.maxChars ?? 1200)
  const minBlockChars = Math.max(1, options?.minBlockChars ?? 25)
  const chunks: ReferenceQaChunk[] = []
  let sectionTitle = ''
  let current: ReferenceQaChunk | null = null

  const ordered = [...blocks].sort((left, right) =>
    left.pageNumber !== right.pageNumber ? left.pageNumber - right.pageNumber : (left.order ?? 0) - (right.order ?? 0)
  )

  for (const block of ordered) {
    const label = String(block.label || '').toLowerCase()
    if (SKIPPED_BLOCK_LABELS.has(label)) {
      continue
    }
    const text = normalizeBlockText(block)
    if (!text) {
      continue
    }

    if (HEADING_BLOCK_LABELS.has(label)) {
      if (current) chunks.push(current)
      current = null
      if (BIBLIOGRAPHY_HEADING.test(text)) {
        break
      }
      sectionTitle = text.slice(0, 160)
      continue
    }

    if (text.length < minBlockChars) {
      continue
    }

    if (current && (current.pageNumber !== block.pageNumber || current.text.length + text.length + 1 > maxChars)) {
      chunks.push(current)
      current = null
    }

    if (current) {
      current.blockIds.push(block.id)
      current.text = `${current.text} ${text}`
    } else {
      current = {
        chunkId: `${referenceId}:${block.id}`,
        referenceId,
        pageNumber: block.pageNumber,
        blockIds: [block.id],
        sectionTitle: sectionTitle || undefined,
        text
      }
    }

    // 单个超长块直接成块，避免把后面的段落也拖进来
    if (current.text.length >= maxChars) {
      chunks.push(current)
      current = null
    }
  }
  if (current) chunks.push(current)
  return chunks
}

/** Okapi BM25；分数为 0 的块不返回。 */
export function scoreChunksBm25(
  query: string,
  chunks: ReferenceQaChunk[],
  options?: { k1?: number; b?: number }
): ReferenceQaScoredChunk[] {
  const k1 = options?.k1 ?? 1.5
  const b = options?.b ?? 0.75
  const queryTerms = Array.from(new Set(tokenizeForRetrieval(query)))
  if (queryTerms.length === 0 || chunks.length === 0) {
    return []
  }

  const docs = chunks.map((chunk) => {
    const termCounts = new Map<string, number>()
    const tokens = tokenizeForRetrieval(`${chunk.sectionTitle || ''} ${chunk.text}`)
    for (const token of tokens) {
      termCounts.set(token, (termCounts.get(token) || 0) + 1)
    }
    return { chunk, termCounts, length: tokens.length }
  })
  const averageLength = docs.reduce((sum, doc) => sum + doc.length, 0) / docs.length || 1
  const documentFrequency = new Map<string, number>()
  for (const term of queryTerms) {
    documentFrequency.set(term, docs.filter((doc) => doc.termCounts.has(term)).length)
  }

  const scored: ReferenceQaScoredChunk[] = []
  for (const doc of docs) {
    let score = 0
    for (const term of queryTerms) {
      const frequency = doc.termCounts.get(term) || 0
      if (!frequency) continue
      const df = documentFrequency.get(term) || 0
      const idf = Math.log(1 + (docs.length - df + 0.5) / (df + 0.5))
      score += (idf * frequency * (k1 + 1)) / (frequency + k1 * (1 - b + (b * doc.length) / averageLength))
    }
    if (score > 0) {
      scored.push({ chunk: doc.chunk, score })
    }
  }

  return scored.sort((left, right) => right.score - left.score)
}

/** 取前 topK 个块，同一篇文献最多 perReferenceLimit 个，避免一篇长文占满候选。 */
export function selectTopChunks(
  scored: ReferenceQaScoredChunk[],
  options?: { topK?: number; perReferenceLimit?: number }
): ReferenceQaScoredChunk[] {
  const topK = Math.max(1, options?.topK ?? 12)
  const perReferenceLimit = Math.max(1, options?.perReferenceLimit ?? 5)
  const perReference = new Map<string, number>()
  const selected: ReferenceQaScoredChunk[] = []
  for (const item of scored) {
    const used = perReference.get(item.chunk.referenceId) || 0
    if (used >= perReferenceLimit) continue
    perReference.set(item.chunk.referenceId, used + 1)
    selected.push(item)
    if (selected.length >= topK) break
  }
  return selected
}

function extractSurname(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return ''
  if (CJK_CHAR.test(trimmed)) {
    return trimmed.replace(/\s+/g, '')
  }
  if (trimmed.includes(',')) {
    return trimmed.split(',')[0].trim()
  }
  const parts = trimmed.split(/\s+/)
  return parts[parts.length - 1]
}

function extractYear(year?: string): string {
  const match = String(year || '').match(/(1[89]|20)\d{2}/)
  return match ? match[0] : 'n.d.'
}

/** 「Smith 2021」「Smith & Lee 2021」「Smith et al. 2021」；没有作者时用标题前几个词。 */
export function buildAuthorYearKey(source: ReferenceQaSource): string {
  const authors = parseReferenceAuthors(source.authorsJson).map(extractSurname).filter(Boolean)
  const year = extractYear(source.year)
  let authorPart = ''
  if (authors.length === 1) {
    authorPart = authors[0]
  } else if (authors.length === 2) {
    authorPart = CJK_CHAR.test(authors[0]) ? `${authors[0]}、${authors[1]}` : `${authors[0]} & ${authors[1]}`
  } else if (authors.length > 2) {
    authorPart = CJK_CHAR.test(authors[0]) ? `${authors[0]}等` : `${authors[0]} et al.`
  } else {
    const title = String(source.title || '').trim()
    authorPart = CJK_CHAR.test(title) ? title.slice(0, 8) : title.split(/\s+/).slice(0, 3).join(' ')
    authorPart = authorPart || 'Untitled'
  }
  return `${authorPart} ${year}`
}

/** 同名同年的不同文献加 a/b/c 区分，返回 referenceId → key。 */
export function assignAuthorYearKeys(sources: ReferenceQaSource[]): Map<string, string> {
  const groups = new Map<string, string[]>()
  for (const source of sources) {
    const key = buildAuthorYearKey(source)
    const ids = groups.get(key) || []
    if (!ids.includes(source.id)) ids.push(source.id)
    groups.set(key, ids)
  }
  const result = new Map<string, string>()
  for (const [key, ids] of groups) {
    if (ids.length === 1) {
      result.set(ids[0], key)
      continue
    }
    ids.forEach((id, index) => result.set(id, `${key}${String.fromCharCode(97 + (index % 26))}`))
  }
  return result
}

export function formatCitationLabel(authorYearKey: string, pageNumber: number): string {
  return pageNumber > 0 ? `[${authorYearKey}, p.${pageNumber}]` : `[${authorYearKey}]`
}

/** 把检索结果整理成发给模型的候选段落 P1..Pn */
export function buildPassages(
  selected: ReferenceQaScoredChunk[],
  sources: ReferenceQaSource[],
  options?: { maxPassageChars?: number }
): ReferenceQaPassage[] {
  const maxPassageChars = Math.max(200, options?.maxPassageChars ?? 1400)
  const sourceById = new Map(sources.map((source) => [source.id, source]))
  const keys = assignAuthorYearKeys(sources)
  return selected.map((item, index) => {
    const source = sourceById.get(item.chunk.referenceId)
    const key = keys.get(item.chunk.referenceId) || buildAuthorYearKey(source || { id: item.chunk.referenceId })
    const text =
      item.chunk.text.length > maxPassageChars ? `${item.chunk.text.slice(0, maxPassageChars)}…` : item.chunk.text
    return {
      passageId: `P${index + 1}`,
      referenceId: item.chunk.referenceId,
      projectId: source?.projectId,
      title: String(source?.title || '').trim(),
      citeLabel: formatCitationLabel(key, item.chunk.pageNumber),
      pageNumber: item.chunk.pageNumber,
      blockId: item.chunk.blockIds[0],
      blockIds: item.chunk.blockIds,
      sectionTitle: item.chunk.sectionTitle,
      score: Math.round(item.score * 1000) / 1000,
      text
    }
  })
}

const PASSAGE_MARKER = /\[\s*(P\d+(?:\s*[,，;；、]\s*P\d+)*)\s*\]/gi

const NOT_FOUND_PATTERNS = [
  /文献库(中|里)?(未|没有|没)(找到|检索到|提到|涉及|覆盖)/,
  /(未|没有)在(文献库|所选文献|现有文献)中(找到|检索到)/,
  /现有文献(中|里)?(未|没有)(找到|提到|涉及)/,
  /not (found|covered|mentioned|addressed) in the (library|selected papers|retrieved passages|literature)/i,
  /the (library|retrieved passages|selected papers) (do|does) not (contain|mention|address|cover)/i,
  /no (passage|evidence) in the library/i
]

function isNotFoundStatement(text: string): boolean {
  return NOT_FOUND_PATTERNS.some((pattern) => pattern.test(text))
}

/** 只含标题、列表符号或空白的行不算需要出处的句子。 */
function isStructuralText(text: string): boolean {
  const stripped = text
    .replace(/^#{1,6}\s+.*$/gm, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s*/gm, '')
    .replace(/[*_`>:：\s]/g, '')
  return stripped.length === 0
}

/**
 * 按句切分答案。句末标点后的 [P#] 归属前一句（"... works well. [P2]" 与 "... works well [P2]." 等价）。
 * 换行也作为句子边界，标题行单独成句。
 */
export function splitAnswerSentences(answer: string): string[] {
  const sentences: string[] = []
  const lines = String(answer || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
  for (const line of lines) {
    if (!line.trim()) continue
    const parts: string[] = []
    let buffer = ''
    for (let index = 0; index < line.length; index += 1) {
      const char = line[index]
      buffer += char
      const isCjkStop = /[。！？；]/.test(char)
      const isLatinStop = /[.!?]/.test(char) && (index + 1 >= line.length || /\s/.test(line[index + 1]))
      // 小数点、"et al." 、"p." 之类不切
      const looksLikeAbbreviation =
        char === '.' && /(?:\bet al|\bp|\bpp|\bfig|\beq|\bvs|\be\.g|\bi\.e|\d)\.$/i.test(buffer)
      if (isCjkStop || (isLatinStop && !looksLikeAbbreviation)) {
        parts.push(buffer)
        buffer = ''
      }
    }
    if (buffer.trim()) parts.push(buffer)

    for (const part of parts) {
      const trimmed = part.trim()
      if (!trimmed) continue
      const markerOnly = trimmed.replace(PASSAGE_MARKER, '').replace(/[\s.。,，;；]/g, '') === ''
      if (markerOnly && sentences.length > 0) {
        sentences[sentences.length - 1] = `${sentences[sentences.length - 1]} ${trimmed}`
        continue
      }
      sentences.push(trimmed)
    }
  }
  return sentences
}

function extractPassageIds(sentence: string): string[] {
  const ids: string[] = []
  for (const match of sentence.matchAll(PASSAGE_MARKER)) {
    for (const raw of match[1].split(/[,，;；、]/)) {
      const id = raw.trim().toUpperCase()
      if (id && !ids.includes(id)) ids.push(id)
    }
  }
  return ids
}

/**
 * 校验模型答案：[P#] 必须来自本次检索；替换成 [作者 年份, p.页码]；
 * 没有出处、又没说明"文献库中未找到"的句子列入 uncitedSentences，需要模型改写。
 */
export function mapGroundedAnswer(
  answer: string,
  passages: ReferenceQaPassage[],
  evidence?: ReferenceQaEvidenceInput[]
): ReferenceQaGroundedAnswer {
  const passageById = new Map(passages.map((passage) => [passage.passageId.toUpperCase(), passage]))
  const evidenceById = new Map(
    (evidence || []).map(
      (item) =>
        [
          String(item.passageId || '')
            .trim()
            .toUpperCase(),
          item
        ] as const
    )
  )
  const citations: ReferenceQaCitation[] = []
  const citationIdByPassage = new Map<string, string>()
  const invalidPassageIds: string[] = []
  const uncitedSentences: string[] = []

  const ensureCitation = (passage: ReferenceQaPassage): string => {
    const key = passage.passageId.toUpperCase()
    const existing = citationIdByPassage.get(key)
    if (existing) return existing
    const citationId = `C${citations.length + 1}`
    citationIdByPassage.set(key, citationId)
    const summary = evidenceById.get(key)?.summary
    citations.push({
      citationId,
      passageId: passage.passageId,
      label: passage.citeLabel,
      referenceId: passage.referenceId,
      projectId: passage.projectId,
      title: passage.title,
      pageNumber: passage.pageNumber,
      blockId: passage.blockId,
      excerpt: passage.text.length > 360 ? `${passage.text.slice(0, 360)}…` : passage.text,
      summary: summary ? String(summary).trim() : undefined
    })
    return citationId
  }

  const sentences: ReferenceQaSentence[] = []
  for (const rawSentence of splitAnswerSentences(answer)) {
    const ids = extractPassageIds(rawSentence)
    const citationIds: string[] = []
    for (const id of ids) {
      const passage = passageById.get(id)
      if (!passage) {
        if (!invalidPassageIds.includes(id)) invalidPassageIds.push(id)
        continue
      }
      const citationId = ensureCitation(passage)
      if (!citationIds.includes(citationId)) citationIds.push(citationId)
    }
    const text = rawSentence
      .replace(PASSAGE_MARKER, '')
      .replace(/\s+([。，、；！？.,;!?])/g, '$1')
      .replace(/\s{2,}/g, ' ')
      .trim()
    if (!text) continue
    if (isStructuralText(text)) {
      sentences.push({ text, citationIds: [], support: 'cited' })
      continue
    }
    const support: ReferenceQaSentence['support'] =
      citationIds.length > 0 ? 'cited' : isNotFoundStatement(text) ? 'not_found' : 'uncited'
    if (support === 'uncited') uncitedSentences.push(text)
    sentences.push({ text, citationIds, support })
  }

  const labelByCitation = new Map(citations.map((citation) => [citation.citationId, citation.label]))
  const answerMarkdown = sentences
    .map((sentence) => {
      if (sentence.citationIds.length === 0) return sentence.text
      const labels = sentence.citationIds.map((id) => labelByCitation.get(id)).filter(Boolean)
      const ending = sentence.text.match(/[。．.!?！？；;]+$/)?.[0] || ''
      const body = ending ? sentence.text.slice(0, -ending.length) : sentence.text
      return `${body} ${labels.join(' ')}${ending}`
    })
    .join('\n')

  return {
    answerMarkdown,
    sentences,
    citations,
    uncitedSentences,
    invalidPassageIds,
    needsRevision: invalidPassageIds.length > 0 || uncitedSentences.length > 0
  }
}
