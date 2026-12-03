import { loggerService } from '@logger'
import type { Reference } from '@renderer/types/easyidea'

const logger = loggerService.withContext('ReferenceDiscoveryService')

const OPENALEX_WORKS_API = 'https://api.openalex.org/works'
const ARXIV_API = 'https://export.arxiv.org/api/query'
const CROSSREF_API = 'https://api.crossref.org/works'

export type ReferenceDiscoverySource = 'arxiv' | 'crossref' | 'openalex'
export type ReferenceDiscoverySourceFilter = ReferenceDiscoverySource | 'all'

export interface ReferenceDiscoveryJournalSubjectQuartile {
  category: string
  quartile?: string
}

export interface ReferenceDiscoveryJournalMetrics {
  journalName: string
  impactFactor?: number | null
  majorCategory?: string
  majorQuartile?: string
  subjectQuartiles?: ReferenceDiscoveryJournalSubjectQuartile[]
  jcrQuartile?: string
  webOfScience?: string
  verifiedSource?: 'database' | 'database_fuzzy'
  verificationScore?: number | null
}

export interface ReferenceDiscoveryItem {
  id: string
  title: string
  authors: string[]
  abstract?: string
  year?: string
  venue?: string
  doi?: string
  source: ReferenceDiscoverySource
  sourceUrl: string
  pdfUrl?: string
  citationCount?: number
  arxivId?: string
  aiRecommendationReason?: string
  aiContentSummary?: string
  relevanceScore?: number
  journalMetrics?: ReferenceDiscoveryJournalMetrics
}

export interface SearchReferenceDiscoveryOptions {
  sources?: ReferenceDiscoverySource[]
  limit?: number
}

/** 查询相关度评分：短语命中标题最高，其次标题/摘要词重叠，再叠加来源排名 base。 */
function computeRelevanceScore(item: ReferenceDiscoveryItem, queryNorm: string, queryTokens: string[]): number {
  let score = item.relevanceScore ?? 0 // 来源相关度排名 base（0~1）
  const titleNorm = normalizeReferenceTitle(item.title)
  if (queryNorm && titleNorm) {
    if (titleNorm.includes(queryNorm)) {
      score += 6 // 整段查询命中标题
    }
    const titleTokens = new Set(titleNorm.split(' ').filter(Boolean))
    score += queryTokens.filter((tok) => titleTokens.has(tok)).length * 1.2
    const absNorm = normalizeReferenceTitle(item.abstract || '')
    if (absNorm) {
      const absTokens = new Set(absNorm.split(' ').filter(Boolean))
      score += queryTokens.filter((tok) => absTokens.has(tok)).length * 0.3
    }
  }
  return score
}

/**
 * 排序：有查询时按「相关度」优先（引用量仅作同分微调），无查询时退回按引用量。
 * 之前一律按引用量排序，导致搜「A Novel」却返回高被引但不相关的论文。
 */
function sortDiscoveryItems(items: ReferenceDiscoveryItem[], query?: string): ReferenceDiscoveryItem[] {
  const queryNorm = normalizeReferenceTitle(query || '')
  const queryTokens = queryNorm ? queryNorm.split(' ').filter(Boolean) : []
  if (queryTokens.length === 0) {
    return [...items].sort(
      (left, right) =>
        (right.citationCount || 0) - (left.citationCount || 0) || Number(right.year || 0) - Number(left.year || 0)
    )
  }
  return [...items]
    .map((item) => ({ item, score: computeRelevanceScore(item, queryNorm, queryTokens) }))
    .sort(
      (left, right) =>
        right.score - left.score ||
        (right.item.citationCount || 0) - (left.item.citationCount || 0) ||
        Number(right.item.year || 0) - Number(left.item.year || 0)
    )
    .map((entry) => entry.item)
}

function normalizeWhitespace(value: string): string {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function normalizeReferenceTitle(value?: string): string {
  return normalizeWhitespace(
    String(value || '')
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, ' ')
  )
}

export function normalizeReferenceDoi(value?: string): string {
  return normalizeWhitespace(
    String(value || '')
      .toLowerCase()
      .replace(/^https?:\/\/doi\.org\//, '')
  )
}

export function getReferenceDiscoveryDedupKey(item: Pick<ReferenceDiscoveryItem, 'doi' | 'title'>): string {
  const normalizedDoi = normalizeReferenceDoi(item.doi)
  if (normalizedDoi) {
    return `doi:${normalizedDoi}`
  }
  return `title:${normalizeReferenceTitle(item.title)}`
}

function rebuildOpenAlexAbstract(invertedIndex?: Record<string, number[]>): string {
  if (!invertedIndex || typeof invertedIndex !== 'object') {
    return ''
  }

  const tokens: Array<[string, number]> = []
  for (const [word, positions] of Object.entries(invertedIndex)) {
    for (const position of positions || []) {
      if (typeof position === 'number') {
        tokens.push([word, position])
      }
    }
  }

  return tokens
    .sort((left, right) => left[1] - right[1])
    .map(([word]) => word)
    .join(' ')
    .trim()
}

function decodeHtmlEntities(value: string): string {
  if (!value) {
    return ''
  }

  const parser = new DOMParser()
  const doc = parser.parseFromString(`<!doctype html><body>${value}</body>`, 'text/html')
  return doc.body.textContent || ''
}

function parseArxivId(idText?: string): string | undefined {
  const match = String(idText || '').match(/arxiv\.org\/abs\/([^v]+)(v\d+)?$/i)
  return match?.[1]?.trim() || undefined
}

function pickOpenAlexPdfUrl(item: any): string | undefined {
  const candidates = [
    item?.best_oa_location?.pdf_url,
    item?.primary_location?.pdf_url,
    item?.open_access?.oa_url,
    ...(Array.isArray(item?.locations)
      ? item.locations.map((entry: any) => entry?.pdf_url || entry?.landing_page_url)
      : [])
  ]

  for (const candidate of candidates) {
    const value = String(candidate || '').trim()
    if (value && /^https?:\/\//i.test(value) && /\.pdf($|\?)/i.test(value)) {
      return value
    }
  }

  return undefined
}

/** 去 JATS/HTML 标签（Crossref 摘要常带 <jats:...>）。 */
function stripMarkupTags(value: string): string {
  return String(value || '').replace(/<[^>]+>/g, ' ')
}

function mergeDiscoveryItem(current: ReferenceDiscoveryItem, incoming: ReferenceDiscoveryItem): ReferenceDiscoveryItem {
  const currentScore =
    Number(Boolean(current.pdfUrl)) + Number(Boolean(current.abstract)) + Number(current.citationCount || 0)
  const incomingScore =
    Number(Boolean(incoming.pdfUrl)) + Number(Boolean(incoming.abstract)) + Number(incoming.citationCount || 0)
  const winner = incomingScore > currentScore ? incoming : current
  const fallback = winner === incoming ? current : incoming
  return {
    ...winner,
    aiRecommendationReason: winner.aiRecommendationReason || fallback.aiRecommendationReason,
    aiContentSummary: winner.aiContentSummary || fallback.aiContentSummary,
    // 跨源去重后保留更高的相关度 base，并把另一源能补的 PDF/摘要带上
    relevanceScore: Math.max(winner.relevanceScore ?? 0, fallback.relevanceScore ?? 0) || undefined,
    pdfUrl: winner.pdfUrl || fallback.pdfUrl,
    abstract: winner.abstract || fallback.abstract,
    citationCount: winner.citationCount ?? fallback.citationCount,
    journalMetrics: winner.journalMetrics || fallback.journalMetrics
  }
}

async function searchOpenAlex(query: string, limit: number): Promise<ReferenceDiscoveryItem[]> {
  const url = new URL(OPENALEX_WORKS_API)
  url.searchParams.set('search', query)
  url.searchParams.set('per-page', String(Math.min(Math.max(limit, 1), 20)))

  const response = await fetch(url.toString(), {
    headers: {
      Accept: 'application/json'
    }
  })

  if (!response.ok) {
    throw new Error(`OpenAlex search failed: HTTP ${response.status}`)
  }

  const payload = (await response.json()) as { results?: Array<any> }
  return (payload.results || []).map((item, index) => ({
    id: `openalex:${String(item.id || item.doi || item.display_name || Math.random())}`,
    title: normalizeWhitespace(item.display_name || item.title || 'Untitled'),
    authors: (item.authorships || []).map((entry: any) => entry?.author?.display_name).filter(Boolean),
    abstract: rebuildOpenAlexAbstract(item.abstract_inverted_index) || undefined,
    year: item.publication_year ? String(item.publication_year) : undefined,
    venue: item.primary_location?.source?.display_name || undefined,
    doi: typeof item.doi === 'string' ? normalizeReferenceDoi(item.doi) : undefined,
    source: 'openalex' as const,
    sourceUrl:
      item.primary_location?.landing_page_url ||
      (typeof item.doi === 'string' ? item.doi : '') ||
      (typeof item.id === 'string' ? item.id : ''),
    pdfUrl: pickOpenAlexPdfUrl(item),
    citationCount: typeof item.cited_by_count === 'number' ? item.cited_by_count : undefined,
    arxivId: parseArxivId(item.ids?.arxiv),
    relevanceScore: 1 - index / 20
  }))
}

async function searchCrossref(query: string, limit: number): Promise<ReferenceDiscoveryItem[]> {
  const url = new URL(CROSSREF_API)
  url.searchParams.set('query', query)
  url.searchParams.set('rows', String(Math.min(Math.max(limit, 1), 20)))
  url.searchParams.set('select', 'DOI,title,author,issued,container-title,abstract,is-referenced-by-count,URL,link')

  const response = await fetch(url.toString(), { headers: { Accept: 'application/json' } })
  if (!response.ok) {
    throw new Error(`Crossref search failed: HTTP ${response.status}`)
  }

  const payload = (await response.json()) as { message?: { items?: Array<any> } }
  return (payload.message?.items || []).map((item, index) => {
    const doi = typeof item.DOI === 'string' ? normalizeReferenceDoi(item.DOI) : undefined
    const rawTitle = Array.isArray(item.title) ? item.title[0] : item.title
    const container = Array.isArray(item['container-title']) ? item['container-title'][0] : item['container-title']
    const pdfLink = Array.isArray(item.link)
      ? item.link.find(
          (link: any) =>
            /pdf/i.test(String(link?.['content-type'] || '')) || /\.pdf($|\?)/i.test(String(link?.URL || ''))
        )?.URL
      : undefined
    return {
      id: `crossref:${doi || normalizeReferenceTitle(rawTitle || '') || index}`,
      title: normalizeWhitespace(decodeHtmlEntities(stripMarkupTags(rawTitle || 'Untitled'))),
      authors: Array.isArray(item.author)
        ? item.author.map((a: any) => normalizeWhitespace(`${a?.given || ''} ${a?.family || ''}`)).filter(Boolean)
        : [],
      abstract: normalizeWhitespace(decodeHtmlEntities(stripMarkupTags(item.abstract || ''))) || undefined,
      year: item.issued?.['date-parts']?.[0]?.[0] ? String(item.issued['date-parts'][0][0]) : undefined,
      venue: normalizeWhitespace(container || '') || undefined,
      doi: doi || undefined,
      source: 'crossref' as const,
      sourceUrl: normalizeWhitespace(item.URL || '') || (doi ? `https://doi.org/${doi}` : ''),
      pdfUrl: pdfLink || undefined,
      citationCount: typeof item['is-referenced-by-count'] === 'number' ? item['is-referenced-by-count'] : undefined,
      relevanceScore: 1 - index / 20
    } satisfies ReferenceDiscoveryItem
  })
}

async function searchArxiv(query: string, limit: number): Promise<ReferenceDiscoveryItem[]> {
  const url = new URL(ARXIV_API)
  url.searchParams.set('search_query', `all:${query}`)
  url.searchParams.set('start', '0')
  url.searchParams.set('max_results', String(Math.min(Math.max(limit, 1), 20)))
  url.searchParams.set('sortBy', 'relevance')
  url.searchParams.set('sortOrder', 'descending')

  const response = await fetch(url.toString(), {
    headers: {
      Accept: 'application/atom+xml,text/xml,*/*'
    }
  })

  if (!response.ok) {
    throw new Error(`arXiv search failed: HTTP ${response.status}`)
  }

  const xmlText = await response.text()
  const xml = new DOMParser().parseFromString(xmlText, 'application/xml')
  const entries = Array.from(xml.querySelectorAll('entry'))

  return entries.map((entry, index) => {
    const idText = entry.querySelector('id')?.textContent || ''
    const arxivId = parseArxivId(idText)
    const pdfLink =
      Array.from(entry.querySelectorAll('link'))
        .find((link) => link.getAttribute('title') === 'pdf')
        ?.getAttribute('href') || (arxivId ? `https://arxiv.org/pdf/${arxivId}.pdf` : undefined)

    return {
      id: `arxiv:${arxivId || index}`,
      title: normalizeWhitespace(decodeHtmlEntities(entry.querySelector('title')?.textContent || 'Untitled')),
      authors: Array.from(entry.querySelectorAll('author > name'))
        .map((node) => normalizeWhitespace(node.textContent || ''))
        .filter(Boolean),
      abstract: normalizeWhitespace(decodeHtmlEntities(entry.querySelector('summary')?.textContent || '')) || undefined,
      year: entry.querySelector('published')?.textContent?.slice(0, 4),
      venue: 'arXiv',
      doi:
        normalizeReferenceDoi(
          Array.from(entry.querySelectorAll('arxiv\\:doi, doi'))
            .map((node) => node.textContent || '')
            .find(Boolean)
        ) || undefined,
      source: 'arxiv',
      sourceUrl: idText || (arxivId ? `https://arxiv.org/abs/${arxivId}` : ''),
      pdfUrl: pdfLink || undefined,
      arxivId,
      relevanceScore: 1 - index / 20
    } satisfies ReferenceDiscoveryItem
  })
}

export async function searchReferenceDiscoveryBySource(
  query: string,
  source: ReferenceDiscoverySource,
  limit = 12
): Promise<ReferenceDiscoveryItem[]> {
  const normalizedQuery = normalizeWhitespace(query)
  if (!normalizedQuery) {
    return []
  }

  const normalizedLimit = Math.min(Math.max(limit, 1), 20)
  if (source === 'arxiv') {
    return await searchArxiv(normalizedQuery, normalizedLimit)
  }
  if (source === 'crossref') {
    return await searchCrossref(normalizedQuery, normalizedLimit)
  }
  return await searchOpenAlex(normalizedQuery, normalizedLimit)
}

const DEFAULT_DISCOVERY_SOURCES: ReferenceDiscoverySource[] = ['openalex', 'crossref', 'arxiv']

export function mergeReferenceDiscoveryItems(
  current: ReferenceDiscoveryItem[],
  incoming: ReferenceDiscoveryItem[],
  limit = 12,
  query?: string
): ReferenceDiscoveryItem[] {
  const deduped = new Map<string, ReferenceDiscoveryItem>()

  for (const item of [...current, ...incoming]) {
    const key = getReferenceDiscoveryDedupKey(item)
    const existing = deduped.get(key)
    deduped.set(key, existing ? mergeDiscoveryItem(existing, item) : item)
  }

  return sortDiscoveryItems(Array.from(deduped.values()), query).slice(0, Math.min(Math.max(limit, 1), 20))
}

export async function searchReferenceDiscovery(
  query: string,
  options: SearchReferenceDiscoveryOptions = {}
): Promise<ReferenceDiscoveryItem[]> {
  const normalizedQuery = normalizeWhitespace(query)
  if (!normalizedQuery) {
    return []
  }

  const limit = Math.min(Math.max(options.limit || 12, 1), 20)
  if (options.sources?.length === 1) {
    return await searchReferenceDiscoveryBySource(normalizedQuery, options.sources[0], limit)
  }

  // 多源并行聚合（OpenAlex + Crossref + arXiv），按「相关度」排序而非引用量
  const sources = options.sources?.length ? options.sources : DEFAULT_DISCOVERY_SOURCES
  const groups = await Promise.all(
    sources.map(async (source) => {
      try {
        // 每个源多取一些，保证聚合后仍有足量相关结果
        return await searchReferenceDiscoveryBySource(normalizedQuery, source, Math.min(limit + 6, 20))
      } catch (error) {
        logger.warn('Reference discovery source failed', {
          source,
          query: normalizedQuery,
          error: error instanceof Error ? error.message : String(error)
        })
        return [] as ReferenceDiscoveryItem[]
      }
    })
  )
  return mergeReferenceDiscoveryItems([], groups.flat(), limit, normalizedQuery)
}

export function findExistingReferenceMatch(
  refs: Reference[] | undefined,
  item: Pick<ReferenceDiscoveryItem, 'doi' | 'title'>
): Reference | undefined {
  if (!refs?.length) {
    return undefined
  }

  const normalizedDoi = normalizeReferenceDoi(item.doi)
  const normalizedTitle = normalizeReferenceTitle(item.title)

  return refs.find((ref) => {
    if (normalizedDoi && normalizeReferenceDoi(ref.doi) === normalizedDoi) {
      return true
    }
    return normalizedTitle && normalizeReferenceTitle(ref.title) === normalizedTitle
  })
}

export function buildReferencePatchFromDiscovery(item: ReferenceDiscoveryItem): Partial<Reference> {
  return {
    title: item.title,
    authorsJson: item.authors.length > 0 ? JSON.stringify(item.authors) : undefined,
    abstract: item.abstract,
    aiSummary: item.aiContentSummary,
    year: item.year,
    venue: item.venue,
    doi: item.doi,
    sourceUrl: item.sourceUrl
  }
}

function normalizeReferencePdfDownloadError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error || '')

  if (/status:\s*403\b/i.test(message)) {
    return new Error(
      '来源站点禁止直接下载该 PDF（403）。这通常是期刊官网的防盗链限制，请点击“查看来源”后在网页中下载，或仅加入元数据。'
    )
  }

  if (/status:\s*404\b/i.test(message)) {
    return new Error('当前 PDF 链接已失效（404）。请点击“查看来源”确认最新页面，或仅加入元数据。')
  }

  return error instanceof Error ? error : new Error(message || '下载 PDF 失败')
}

export async function downloadReferenceDiscoveryPdf(
  item: Pick<ReferenceDiscoveryItem, 'pdfUrl' | 'title'>
): Promise<string> {
  if (!item.pdfUrl) {
    throw new Error('当前结果未提供可直接下载的 PDF，请查看来源或仅加入元数据。')
  }

  try {
    const file = await window.api.file.download(item.pdfUrl, true)
    if (!file?.path) {
      throw new Error(`下载《${item.title || '未命名文献'}》PDF 失败`)
    }
    return file.path
  } catch (error) {
    throw normalizeReferencePdfDownloadError(error)
  }
}
