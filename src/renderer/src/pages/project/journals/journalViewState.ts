import type { JournalDataBundle, JournalRecord, JournalSearchFilters } from './journalDataService'

export interface JournalsViewState {
  version: 1
  meta: JournalDataBundle | null
  currentFilters: JournalSearchFilters
  submittedFilters: JournalSearchFilters | null
  results: JournalRecord[]
  favoriteResults: JournalRecord[]
  favoritesLoaded: boolean
  resultTotal: number
  page: number
  pageSize: number
  hasSearched: boolean
  resultMode: 'idle' | 'search' | 'smart' | 'favorites'
  filterPanelOpen: boolean
  smartMatchContextLabel: string | null
  smartMatchMissing: string[]
  selectedJournalId: string | null
  loadError: string | null
}

const STORAGE_VERSION = 1

function canUseSessionStorage(): boolean {
  return typeof window !== 'undefined' && typeof window.sessionStorage !== 'undefined'
}

function getJournalsViewStateKey(projectId: string): string {
  return `easyidea:journals:view:${projectId}`
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function loadJournalsViewState(projectId: string): JournalsViewState | null {
  if (!projectId || !canUseSessionStorage()) {
    return null
  }

  try {
    const raw = window.sessionStorage.getItem(getJournalsViewStateKey(projectId))
    if (!raw) {
      return null
    }

    const parsed = JSON.parse(raw) as unknown
    if (!isPlainObject(parsed) || parsed.version !== STORAGE_VERSION || !Array.isArray(parsed.results)) {
      return null
    }

    return {
      version: STORAGE_VERSION,
      meta: isPlainObject(parsed.meta) ? (parsed.meta as unknown as JournalDataBundle) : null,
      currentFilters: (isPlainObject(parsed.currentFilters)
        ? parsed.currentFilters
        : {}) as unknown as JournalSearchFilters,
      submittedFilters:
        parsed.submittedFilters == null ? null : (parsed.submittedFilters as unknown as JournalSearchFilters | null),
      results: parsed.results as JournalRecord[],
      favoriteResults: Array.isArray(parsed.favoriteResults) ? (parsed.favoriteResults as JournalRecord[]) : [],
      favoritesLoaded: typeof parsed.favoritesLoaded === 'boolean' ? parsed.favoritesLoaded : false,
      resultTotal: typeof parsed.resultTotal === 'number' ? parsed.resultTotal : 0,
      page: typeof parsed.page === 'number' ? parsed.page : 1,
      pageSize: typeof parsed.pageSize === 'number' ? parsed.pageSize : 20,
      hasSearched: Boolean(parsed.hasSearched),
      resultMode:
        parsed.resultMode === 'search' ||
        parsed.resultMode === 'smart' ||
        parsed.resultMode === 'favorites' ||
        parsed.resultMode === 'idle'
          ? parsed.resultMode
          : 'idle',
      filterPanelOpen: typeof parsed.filterPanelOpen === 'boolean' ? parsed.filterPanelOpen : true,
      smartMatchContextLabel: typeof parsed.smartMatchContextLabel === 'string' ? parsed.smartMatchContextLabel : null,
      smartMatchMissing: Array.isArray(parsed.smartMatchMissing)
        ? parsed.smartMatchMissing.filter((item): item is string => typeof item === 'string')
        : [],
      selectedJournalId: typeof parsed.selectedJournalId === 'string' ? parsed.selectedJournalId : null,
      loadError: typeof parsed.loadError === 'string' ? parsed.loadError : null
    }
  } catch {
    return null
  }
}

export function saveJournalsViewState(projectId: string, state: Omit<JournalsViewState, 'version'>): void {
  if (!projectId || !canUseSessionStorage()) {
    return
  }

  try {
    window.sessionStorage.setItem(
      getJournalsViewStateKey(projectId),
      JSON.stringify({
        version: STORAGE_VERSION,
        ...state
      })
    )
  } catch {
    // Ignore session storage failures.
  }
}

export function getCachedJournalRecord(projectId: string, journalId: string): JournalRecord | null {
  const state = loadJournalsViewState(projectId)
  if (!state) {
    return null
  }

  return (
    state.results.find((item) => item.journalId === journalId) ||
    state.favoriteResults.find((item) => item.journalId === journalId) ||
    null
  )
}

export function mergeJournalRecommendationFields(base: JournalRecord, cached: JournalRecord | null): JournalRecord {
  if (!cached) {
    return base
  }

  return {
    ...base,
    recommendationReason: cached.recommendationReason ?? base.recommendationReason,
    recommendationDifficulty: cached.recommendationDifficulty ?? base.recommendationDifficulty,
    recommendationScore: cached.recommendationScore ?? base.recommendationScore,
    recommendationEvidence: cached.recommendationEvidence ?? base.recommendationEvidence,
    databaseVerified: cached.databaseVerified ?? base.databaseVerified,
    verificationSource: cached.verificationSource ?? base.verificationSource,
    verificationScore: cached.verificationScore ?? base.verificationScore,
    isFavorite: cached.isFavorite ?? base.isFavorite,
    favoriteNote: cached.favoriteNote ?? base.favoriteNote,
    officialLinks: cached.officialLinks ?? base.officialLinks,
    metricHistory: base.metricHistory ?? cached.metricHistory
  }
}
