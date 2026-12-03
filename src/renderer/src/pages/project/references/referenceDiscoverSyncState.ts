import type {
  ReferenceDiscoveryItem,
  ReferenceDiscoveryJournalMetrics,
  ReferenceDiscoveryJournalSubjectQuartile,
  ReferenceDiscoverySource
} from '@renderer/services/ReferenceDiscoveryService'
import {
  mergeReferenceDiscoveryItems,
  normalizeReferenceDoi,
  normalizeReferenceTitle
} from '@renderer/services/ReferenceDiscoveryService'

const REFERENCES_DISCOVER_SYNC_EVENT = 'easyidea:references-discover-sync'
const STORAGE_VERSION = 1

type ReferenceDiscoverSyncToolItem = {
  abstract?: string | null
  arxiv?: string | null
  arxivId?: string | null
  authors?: string[]
  citationCount?: number | null
  doi?: string | null
  aiContentSummary?: string | null
  aiRecommendationReason?: string | null
  journalMetrics?: ReferenceDiscoveryJournalMetrics | null
  pdfUrl?: string | null
  relevanceScore?: number | string | null
  source?: string | null
  sourceUrl?: string | null
  title?: string | null
  url?: string | null
  venue?: string | null
  year?: number | string | null
}

export interface ReferencesDiscoverSyncPayload {
  error?: string
  query?: string
  replace?: boolean
  results?: ReferenceDiscoverSyncToolItem[]
  statusText?: string
}

export interface ReferencesDiscoverSyncState {
  error: string
  query: string
  results: ReferenceDiscoveryItem[]
  statusText: string
  updatedAt: number
  version: 1
}

type ReferencesDiscoverSyncEventDetail = {
  projectId: string
  state: ReferencesDiscoverSyncState
}

function tryParseJsonValue(value: string): unknown {
  const trimmed = value.trim()
  if (!trimmed || !/^[{[]/.test(trimmed)) {
    return null
  }

  try {
    return JSON.parse(trimmed)
  } catch {
    return null
  }
}

function tryParseJsonRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'string') {
    return null
  }

  const parsed = tryParseJsonValue(value)
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    return parsed as Record<string, unknown>
  }

  if (Array.isArray(parsed)) {
    const firstRecord = parsed.find((item) => item && typeof item === 'object' && !Array.isArray(item)) as
      | Record<string, unknown>
      | undefined
    return firstRecord || null
  }

  return null
}

function normalizeAuthorName(value: unknown): string {
  if (typeof value === 'string') {
    return value.trim()
  }

  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return String(record.name || record.display_name || record.author || '').trim()
  }

  return ''
}

function normalizeAuthors(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map(normalizeAuthorName).filter(Boolean)
  }

  if (typeof value === 'string') {
    const parsed = tryParseJsonValue(value)
    if (Array.isArray(parsed)) {
      return parsed.map(normalizeAuthorName).filter(Boolean)
    }

    return value
      .split(/[,;，；]/)
      .map((author) => author.trim())
      .filter(Boolean)
  }

  return []
}

function normalizeNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }

  if (typeof value === 'string') {
    const normalized = value.trim()
    if (!normalized) {
      return undefined
    }

    const parsed = Number(normalized)
    if (Number.isFinite(parsed)) {
      return parsed
    }
  }

  return undefined
}

function normalizeOptionalText(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim() || undefined : undefined
}

function pickText(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = normalizeOptionalText(record[key])
    if (value) {
      return value
    }
  }
  return undefined
}

function normalizeRelevanceScore(value: unknown): number | undefined {
  const score = normalizeNumber(value)
  if (score == null) {
    return undefined
  }
  return Math.max(0, Math.min(100, Math.round(score)))
}

function normalizeSubjectQuartiles(value: unknown): ReferenceDiscoveryJournalSubjectQuartile[] | undefined {
  if (!Array.isArray(value)) {
    return undefined
  }

  const entries = value
    .map((item) => {
      if (typeof item === 'string') {
        const category = item.trim()
        return category ? { category } : null
      }
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return null
      }

      const record = item as Record<string, unknown>
      const category = String(record.category || record.subject || record.name || '').trim()
      if (!category) {
        return null
      }
      const quartile = String(record.quartile || record.partition || record.zone || '').trim() || undefined
      return { category, quartile }
    })
    .filter((item): item is ReferenceDiscoveryJournalSubjectQuartile => Boolean(item))

  return entries.length > 0 ? entries : undefined
}

function normalizeJournalMetrics(
  value: unknown,
  fallbackJournalName?: string
): ReferenceDiscoveryJournalMetrics | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined
  }

  const record = value as Record<string, unknown>
  const journalName =
    pickText(record, ['journalName', 'journal', 'venue', 'name']) || String(fallbackJournalName || '').trim()
  if (!journalName) {
    return undefined
  }

  const verifiedSource = String(record.verifiedSource || record.verificationSource || '').trim()
  return {
    journalName,
    impactFactor:
      normalizeNumber(record.impactFactor) ??
      normalizeNumber(record.jif) ??
      normalizeNumber(record.jif2024) ??
      normalizeNumber(record.if),
    majorCategory: pickText(record, ['majorCategory', 'sciMajorCategory', 'casMajorCategory']),
    majorQuartile: pickText(record, ['majorQuartile', 'sciMajorQuartile', 'casMajorQuartile', 'majorPartition']),
    subjectQuartiles: normalizeSubjectQuartiles(
      record.subjectQuartiles || record.minorQuartiles || record.subjects || record.sciSubjects
    ),
    jcrQuartile: pickText(record, ['jcrQuartile', 'jcrQuartile2024']),
    webOfScience: pickText(record, ['webOfScience', 'wos']),
    verifiedSource:
      verifiedSource === 'database' || verifiedSource === 'database_fuzzy'
        ? (verifiedSource as ReferenceDiscoveryJournalMetrics['verifiedSource'])
        : undefined,
    verificationScore: normalizeNumber(record.verificationScore)
  }
}

function canUseSessionStorage(): boolean {
  return typeof window !== 'undefined' && typeof window.sessionStorage !== 'undefined'
}

function getStorageKey(projectId: string): string {
  return `easyidea:references:discover-sync:${projectId}`
}

function createEmptyState(): ReferencesDiscoverSyncState {
  return {
    version: STORAGE_VERSION,
    query: '',
    results: [],
    statusText: '',
    error: '',
    updatedAt: 0
  }
}

function inferReferenceDiscoverySource(item: ReferenceDiscoverSyncToolItem): ReferenceDiscoverySource {
  const sourceValue = String(
    (item as Record<string, unknown>).source || (item as Record<string, unknown>).provider || ''
  )
    .trim()
    .toLowerCase()
  const sourceUrl = String(item.sourceUrl || item.url || item.arxiv || '').trim()
  const arxivId = String(item.arxivId || '').trim() || sourceUrl.match(/arxiv\.org\/abs\/([^/?#]+)/i)?.[1]?.trim() || ''

  return sourceValue === 'arxiv' || Boolean(arxivId) || /arxiv\.org/i.test(sourceUrl) ? 'arxiv' : 'openalex'
}

function mapSyncToolItemToDiscoveryItem(
  item: ReferenceDiscoverSyncToolItem,
  index: number
): ReferenceDiscoveryItem | null {
  const rawRecord = item as Record<string, unknown>
  const embeddedRecord =
    tryParseJsonRecord(rawRecord.title) ||
    tryParseJsonRecord(rawRecord.paperTitle) ||
    tryParseJsonRecord(rawRecord.name)
  const record = embeddedRecord ? { ...rawRecord, ...embeddedRecord } : rawRecord
  const title = String(record.title || record.paperTitle || record.name || '').trim()
  if (!title) {
    return null
  }

  const source = inferReferenceDiscoverySource(record as ReferenceDiscoverSyncToolItem)
  const sourceUrlCandidate = String(record.sourceUrl || record.arxiv || record.url || record.link || '').trim()
  const arxivId =
    String(record.arxivId || '').trim() ||
    sourceUrlCandidate.match(/arxiv\.org\/abs\/([^/?#]+)/i)?.[1]?.trim() ||
    undefined
  const doi = normalizeReferenceDoi(String(record.doi || record.DOI || '').trim()) || undefined
  const sourceUrl =
    sourceUrlCandidate ||
    (source === 'arxiv' && arxivId ? `https://arxiv.org/abs/${arxivId}` : '') ||
    String(record.doi || '').trim()
  const pdfUrl = String(record.pdfUrl || (arxivId ? `https://arxiv.org/pdf/${arxivId}.pdf` : '')).trim() || undefined
  const authors = normalizeAuthors(record.authors || record.authorsText || record.author)
  const venue =
    String(record.venue || record.journal || record.containerTitle || '').trim() ||
    (source === 'arxiv' ? 'arXiv' : undefined)
  const citationCountValue =
    normalizeNumber(record.citationCount) ?? normalizeNumber(record.citations) ?? normalizeNumber(record.citedByCount)
  const aiRecommendationReason = pickText(record, [
    'aiRecommendationReason',
    'recommendationReason',
    'recommendedReason',
    'recommendReason',
    'reason',
    'relevanceReason'
  ])
  const aiContentSummary = pickText(record, [
    'aiContentSummary',
    'contentSummary',
    'paperContentSummary',
    'paperSummary',
    'contentOverview',
    'paperOverview'
  ])
  const relevanceScore = normalizeRelevanceScore(
    record.relevanceScore ?? record.relevance ?? record.matchScore ?? record.fitScore ?? record.score
  )
  const journalMetrics =
    normalizeJournalMetrics(record.journalMetrics || record.journalInfo || record.metrics, venue) ||
    normalizeJournalMetrics(
      {
        journalName: record.journalName || venue,
        impactFactor: record.impactFactor ?? record.jif2024 ?? record.jif ?? record.if,
        majorCategory: record.majorCategory,
        majorQuartile: record.majorQuartile,
        subjectQuartiles: record.subjectQuartiles,
        jcrQuartile: record.jcrQuartile ?? record.jcrQuartile2024,
        webOfScience: record.webOfScience ?? record.wos,
        verifiedSource: record.verifiedSource ?? record.verificationSource,
        verificationScore: record.verificationScore
      },
      venue
    )

  return {
    id: `${source}:${doi || arxivId || normalizeReferenceTitle(title) || index}`,
    title,
    authors,
    abstract: String(record.abstract || record.summary || record.description || '').trim() || undefined,
    year:
      record.year != null
        ? String(record.year).trim() || undefined
        : String(record.publishedYear || '').trim() || undefined,
    venue,
    doi,
    source,
    sourceUrl,
    pdfUrl,
    citationCount: citationCountValue,
    arxivId,
    aiRecommendationReason,
    aiContentSummary,
    relevanceScore,
    journalMetrics
  }
}

function buildNextState(
  previous: ReferencesDiscoverSyncState,
  payload: ReferencesDiscoverSyncPayload
): ReferencesDiscoverSyncState {
  const mappedItems = (payload.results || [])
    .map((item, index) => mapSyncToolItemToDiscoveryItem(item, index))
    .filter((item): item is ReferenceDiscoveryItem => Boolean(item))

  return {
    version: STORAGE_VERSION,
    query: String(payload.query || previous.query || '').trim(),
    results: payload.replace ? mappedItems : mergeReferenceDiscoveryItems(previous.results, mappedItems, 12),
    statusText: String(payload.statusText || '').trim(),
    error: String(payload.error || '').trim(),
    updatedAt: Date.now()
  }
}

function emitUpdate(projectId: string, state: ReferencesDiscoverSyncState): void {
  if (typeof window === 'undefined') {
    return
  }

  window.dispatchEvent(
    new CustomEvent<ReferencesDiscoverSyncEventDetail>(REFERENCES_DISCOVER_SYNC_EVENT, {
      detail: {
        projectId,
        state
      }
    })
  )
}

export function loadReferencesDiscoverSyncState(projectId: string): ReferencesDiscoverSyncState | null {
  if (!projectId || !canUseSessionStorage()) {
    return null
  }

  try {
    const raw = window.sessionStorage.getItem(getStorageKey(projectId))
    if (!raw) {
      return null
    }

    const parsed = JSON.parse(raw) as Partial<ReferencesDiscoverSyncState>
    if (!parsed || parsed.version !== STORAGE_VERSION || !Array.isArray(parsed.results)) {
      return null
    }

    return {
      version: STORAGE_VERSION,
      query: String(parsed.query || ''),
      results: parsed.results,
      statusText: String(parsed.statusText || ''),
      error: String(parsed.error || ''),
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0
    }
  } catch {
    return null
  }
}

export function applyReferencesDiscoverSyncState(
  projectId: string,
  payload: ReferencesDiscoverSyncPayload
): ReferencesDiscoverSyncState {
  if (!projectId) {
    throw new Error('Missing projectId for references discover sync state')
  }

  const previous = loadReferencesDiscoverSyncState(projectId) || createEmptyState()
  const next = buildNextState(previous, payload)

  if (canUseSessionStorage()) {
    window.sessionStorage.setItem(getStorageKey(projectId), JSON.stringify(next))
  }

  emitUpdate(projectId, next)
  return next
}

export function subscribeReferencesDiscoverSyncState(
  projectId: string,
  listener: (state: ReferencesDiscoverSyncState) => void
): () => void {
  if (typeof window === 'undefined') {
    return () => undefined
  }

  const handler = (event: Event) => {
    const detail = (event as CustomEvent<ReferencesDiscoverSyncEventDetail>).detail
    if (!detail || detail.projectId !== projectId) {
      return
    }
    listener(detail.state)
  }

  window.addEventListener(REFERENCES_DISCOVER_SYNC_EVENT, handler)
  return () => window.removeEventListener(REFERENCES_DISCOVER_SYNC_EVENT, handler)
}
