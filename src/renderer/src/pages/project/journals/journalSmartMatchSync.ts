import { EVENT_NAMES, EventEmitter } from '@renderer/services/EventService'

import type { JournalRecord } from './journalDataService'
import { applyJournalFavoriteNotes } from './journalFavoriteNotes'
import { type JournalsViewState, loadJournalsViewState, saveJournalsViewState } from './journalViewState'

const JOURNALS_SMART_MATCH_SYNC_EVENT = 'easyidea:journals:smart-match-sync'

export interface JournalsSmartMatchSyncPayload {
  contextLabel?: string | null
  matched: JournalRecord[]
  missing?: string[]
  resultTotal?: number | null
}

type JournalsSmartMatchSyncEventDetail = {
  projectId: string
  state: JournalsViewState
}

function createDefaultFilters(): JournalsViewState['currentFilters'] {
  return {
    keyword: '',
    issn: '',
    subjectKeyword: '',
    subjectCategories: [],
    majorCategories: [],
    jcrCategories: [],
    webOfScience: [],
    majorQuartiles: [],
    minorQuartiles: [],
    jcrQuartiles: [],
    openAccessMode: 'all',
    oaIndexedOnly: false,
    reviewOnly: false,
    topOnly: false,
    ifMin: null,
    ifMax: null,
    sortBy: 'if_desc'
  }
}

function emitUpdate(projectId: string, state: JournalsViewState): void {
  void EventEmitter.emit(EVENT_NAMES.JOURNALS_SMART_MATCH_SYNC, {
    projectId,
    state
  })

  if (typeof window === 'undefined') {
    return
  }

  window.dispatchEvent(
    new CustomEvent<JournalsSmartMatchSyncEventDetail>(JOURNALS_SMART_MATCH_SYNC_EVENT, {
      detail: {
        projectId,
        state
      }
    })
  )
}

export function applyJournalsSmartMatchSync(
  projectId: string,
  payload: JournalsSmartMatchSyncPayload
): JournalsViewState {
  if (!projectId) {
    throw new Error('Missing projectId for journals smart match sync')
  }

  const previous = loadJournalsViewState(projectId)
  const matched = applyJournalFavoriteNotes(projectId, Array.isArray(payload.matched) ? payload.matched : [])
  const missing = Array.isArray(payload.missing)
    ? payload.missing.map((item) => String(item || '').trim()).filter(Boolean)
    : []
  const next: JournalsViewState = {
    version: 1,
    meta: previous?.meta || null,
    currentFilters: previous?.currentFilters || createDefaultFilters(),
    submittedFilters: previous?.submittedFilters || null,
    results: matched,
    favoriteResults: previous?.favoriteResults || [],
    favoritesLoaded: previous?.favoritesLoaded || false,
    resultTotal:
      typeof payload.resultTotal === 'number' && Number.isFinite(payload.resultTotal)
        ? payload.resultTotal
        : matched.length,
    page: 1,
    pageSize: previous?.pageSize || 20,
    hasSearched: true,
    resultMode: 'smart',
    filterPanelOpen: matched.length > 0 ? false : (previous?.filterPanelOpen ?? true),
    smartMatchContextLabel: typeof payload.contextLabel === 'string' ? payload.contextLabel : null,
    smartMatchMissing: missing,
    selectedJournalId: previous?.selectedJournalId || matched[0]?.journalId || null,
    loadError: null
  }

  saveJournalsViewState(projectId, {
    meta: next.meta,
    currentFilters: next.currentFilters,
    submittedFilters: next.submittedFilters,
    results: next.results,
    favoriteResults: next.favoriteResults,
    favoritesLoaded: next.favoritesLoaded,
    resultTotal: next.resultTotal,
    page: next.page,
    pageSize: next.pageSize,
    hasSearched: next.hasSearched,
    resultMode: next.resultMode,
    filterPanelOpen: next.filterPanelOpen,
    smartMatchContextLabel: next.smartMatchContextLabel,
    smartMatchMissing: next.smartMatchMissing,
    selectedJournalId: next.selectedJournalId,
    loadError: next.loadError
  })
  emitUpdate(projectId, next)
  return next
}

export function subscribeJournalsSmartMatchSync(
  projectId: string,
  listener: (state: JournalsViewState) => void
): () => void {
  let lastNotifiedState: JournalsViewState | null = null
  const notify = (state: JournalsViewState) => {
    if (lastNotifiedState === state) {
      return
    }
    lastNotifiedState = state
    listener(state)
  }

  const unsubscribeEmitter = EventEmitter.on(
    EVENT_NAMES.JOURNALS_SMART_MATCH_SYNC,
    (detail: { projectId?: string; state?: JournalsViewState }) => {
      if (!detail || detail.projectId !== projectId || !detail.state) {
        return
      }
      notify(detail.state)
    }
  )

  const handler = (event: Event) => {
    const detail = (event as CustomEvent<JournalsSmartMatchSyncEventDetail>).detail
    if (!detail || detail.projectId !== projectId) {
      return
    }
    notify(detail.state)
  }

  if (typeof window !== 'undefined') {
    window.addEventListener(JOURNALS_SMART_MATCH_SYNC_EVENT, handler)
  }

  return () => {
    unsubscribeEmitter()
    if (typeof window !== 'undefined') {
      window.removeEventListener(JOURNALS_SMART_MATCH_SYNC_EVENT, handler)
    }
  }
}
