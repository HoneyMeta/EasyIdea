import { API_BASE_URL } from '@renderer/config/api'
import AuthService from '@renderer/services/AuthService'
import { getStoredAccessToken } from '@renderer/services/AuthStorage'
import { waitForLocalApiReady } from '@renderer/services/LocalApiHealth'
import { loggerService } from '@renderer/services/LoggerService'

const logger = loggerService.withContext('JournalDataService')

export interface JournalOfficialLink {
  label: string
  url: string
}

export interface JournalMetricHistoryEntry {
  year: string
  jcrYear?: string
  jif?: number | null
  jcrQuartile?: string
  jcrRank?: string
  webOfScience?: string
  majorCategory?: string
  majorQuartile?: string
  majorQuartileValue?: number | null
  top?: string
  openAccess?: string
  oaIndexed?: string
  review?: string
}

export interface JournalRecord {
  id: string
  journalId: string
  journal: string
  year?: string
  issn?: string
  eissn?: string
  issnCombined?: string
  review?: string
  oaIndexed?: string
  openAccess?: string
  webOfScience?: string
  note?: string
  majorCategory?: string
  majorQuartile?: string
  majorQuartileValue?: number | null
  top?: string
  subject1?: string
  subject1Quartile?: string
  subject2?: string
  subject2Quartile?: string
  subject3?: string
  subject3Quartile?: string
  subject4?: string
  subject4Quartile?: string
  subject5?: string
  subject5Quartile?: string
  subject6?: string
  subject6Quartile?: string
  jcrCategory2024?: string
  jif2024?: number | null
  jcrQuartile2024?: string
  jcrRank2024?: string
  isFavorite?: boolean
  favoriteNote?: string
  recommendationReason?: string
  recommendationDifficulty?: string
  recommendationScore?: number | null
  recommendationEvidence?: string[]
  databaseVerified?: boolean
  verificationSource?: 'database' | 'database_fuzzy'
  verificationScore?: number | null
  metricHistory?: JournalMetricHistoryEntry[]
  officialLinks?: JournalOfficialLink[]
}

export interface JournalDatasetSummary {
  total: number
  withJif: number
  withCas: number
  scieCount: number
  topCount: number
}

export interface JournalFacetOption {
  value: string
  count: number
}

export interface JournalDatasetFacets {
  majorCategories: JournalFacetOption[]
  jcrCategories: JournalFacetOption[]
  subjectCategories: JournalFacetOption[]
}

export interface JournalDataBundle {
  dataDir: string
  loadedAt: number
  summary: JournalDatasetSummary
  facets: JournalDatasetFacets
}

export interface JournalSearchFilters {
  keyword: string
  issn: string
  subjectKeyword: string
  subjectCategories: string[]
  majorCategories: string[]
  jcrCategories: string[]
  webOfScience: string[]
  majorQuartiles: string[]
  minorQuartiles: string[]
  jcrQuartiles: string[]
  openAccessMode: 'all' | 'oa' | 'non_oa'
  oaIndexedOnly: boolean
  reviewOnly: boolean
  topOnly: boolean
  ifMin?: number | null
  ifMax?: number | null
  sortBy: 'if_desc' | 'if_asc' | 'journal_asc' | 'cas_asc'
}

export interface JournalSearchResult {
  items: JournalRecord[]
  total: number
  page: number
  pageSize: number
  loadedAt: number
  summary: JournalDatasetSummary
  dataDir: string
}

export interface JournalRecommendationCandidate {
  journal: string
  reason?: string
  difficulty?: string
  fitScore?: number | null
  evidence?: string[]
  officialLinks?: JournalOfficialLink[]
  officialUrl?: string
  website?: string
  homepage?: string
  submissionUrl?: string
  authorGuidelinesUrl?: string
}

export interface ResolvedJournalRecommendations {
  matched: JournalRecord[]
  missing: JournalRecommendationCandidate[]
  totalCandidates: number
}

export interface JournalExternalEvidenceItem {
  provider: 'openalex' | 'crossref' | 'brave'
  query: string
  title: string
  journal?: string
  summary?: string
  url?: string
  year?: string
  doi?: string
}

export interface JournalExternalQueryResult {
  query: string
  results: JournalExternalEvidenceItem[]
}

export interface JournalAggregatedEvidence {
  journal: string
  mentions: number
  providers: Array<'openalex' | 'crossref' | 'brave'>
  evidence: string[]
}

export interface JournalExternalSearchResult {
  queries: JournalExternalQueryResult[]
  aggregatedJournals: JournalAggregatedEvidence[]
  providerStatus: Record<'openalex' | 'crossref' | 'brave', 'ok' | 'error' | 'skipped'>
}

type ApiEnvelope<T> = {
  success: boolean
  data: T
  message?: string
}

type JournalRequestOptions = {
  signal?: AbortSignal
}

function isAbortLikeError(error: unknown): boolean {
  return Boolean(
    error && typeof error === 'object' && 'name' in error && (error as { name?: string }).name === 'AbortError'
  )
}

function buildRequestHeaders(options: RequestInit = {}) {
  const accessToken = getStoredAccessToken()
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> | undefined)
  }

  if (options.body != null && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json'
  }

  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`
  }

  return headers
}

async function requestJournalApi<T>(path: string, options: RequestInit = {}): Promise<T> {
  const doRequest = async () =>
    fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers: buildRequestHeaders(options)
    })

  let response: Response

  try {
    response = await doRequest()
  } catch (error) {
    if (options.signal?.aborted || isAbortLikeError(error)) {
      throw error
    }
    const ready = await waitForLocalApiReady({ timeoutMs: 12000, intervalMs: 500 })
    if (options.signal?.aborted) {
      throw error
    }
    if (!ready) {
      throw error
    }
    response = await doRequest()
  }

  if (response.status === 401 && AuthService.hasStoredSession()) {
    const refreshed = await AuthService.refreshToken()
    if (refreshed) {
      response = await doRequest()
    }
  }

  const payload = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(payload?.message || `Journal request failed: ${response.status}`)
  }

  return payload as T
}

export function hasJournalAccessToken(): boolean {
  return Boolean(getStoredAccessToken())
}

export async function getJournalDataMeta(): Promise<JournalDataBundle> {
  const payload = await requestJournalApi<ApiEnvelope<JournalDataBundle>>('/api/journals/meta')
  return payload.data
}

export async function reloadJournalData(): Promise<JournalDataBundle> {
  logger.info('Reloading journal dataset')
  const payload = await requestJournalApi<ApiEnvelope<JournalDataBundle>>('/api/journals/reload', { method: 'POST' })
  return payload.data
}

export async function searchJournalData(
  params: JournalSearchFilters & { page: number; pageSize: number }
): Promise<JournalSearchResult> {
  logger.info('Searching journal dataset', {
    page: params.page,
    pageSize: params.pageSize,
    keywordLength: params.keyword.length,
    subjectCategoryCount: params.subjectCategories.length,
    webOfScienceCount: params.webOfScience.length,
    majorQuartileCount: params.majorQuartiles.length,
    minorQuartileCount: params.minorQuartiles.length,
    jcrQuartileCount: params.jcrQuartiles.length
  })

  const payload = await requestJournalApi<ApiEnvelope<JournalSearchResult>>('/api/journals/search', {
    method: 'POST',
    body: JSON.stringify(params)
  })

  return payload.data
}

export async function getFavoriteJournals(): Promise<JournalRecord[]> {
  const payload = await requestJournalApi<ApiEnvelope<JournalRecord[]>>('/api/journals/favorites')
  return payload.data
}

export async function toggleJournalFavorite(journalId: string): Promise<boolean> {
  const payload = await requestJournalApi<ApiEnvelope<{ favorited: boolean }>>(
    `/api/journals/${encodeURIComponent(journalId)}/favorite`,
    { method: 'POST' }
  )
  return payload.data.favorited
}

export async function resolveJournalRecommendations(
  candidates: JournalRecommendationCandidate[],
  options?: JournalRequestOptions
): Promise<ResolvedJournalRecommendations> {
  const payload = await requestJournalApi<ApiEnvelope<ResolvedJournalRecommendations>>(
    '/api/journals/resolve-recommendations',
    {
      method: 'POST',
      body: JSON.stringify({ candidates }),
      signal: options?.signal
    }
  )

  return payload.data
}

export async function searchJournalExternalEvidence(
  queries: string[],
  perQuery = 6,
  options?: JournalRequestOptions
): Promise<JournalExternalSearchResult> {
  const payload = await requestJournalApi<ApiEnvelope<JournalExternalSearchResult>>('/api/journals/external-search', {
    method: 'POST',
    body: JSON.stringify({ queries, perQuery }),
    signal: options?.signal
  })

  return payload.data
}

export async function getJournalDetail(journalId: string): Promise<JournalRecord> {
  const payload = await requestJournalApi<ApiEnvelope<JournalRecord>>(`/api/journals/${encodeURIComponent(journalId)}`)
  return payload.data
}
