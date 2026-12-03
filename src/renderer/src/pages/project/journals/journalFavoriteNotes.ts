import type { JournalRecord } from './journalDataService'

const STORAGE_PREFIX = 'easyidea:journals:favorite-notes:'

function canUseLocalStorage(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined'
}

function getStorageKey(projectId: string): string {
  return `${STORAGE_PREFIX}${projectId}`
}

export function loadJournalFavoriteNotes(projectId: string): Record<string, string> {
  if (!projectId || !canUseLocalStorage()) {
    return {}
  }

  try {
    const raw = window.localStorage.getItem(getStorageKey(projectId))
    if (!raw) {
      return {}
    }

    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {}
    }

    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, string] => typeof entry[0] === 'string' && typeof entry[1] === 'string'
      )
    )
  } catch {
    return {}
  }
}

function saveJournalFavoriteNotes(projectId: string, notes: Record<string, string>): void {
  if (!projectId || !canUseLocalStorage()) {
    return
  }

  try {
    window.localStorage.setItem(getStorageKey(projectId), JSON.stringify(notes))
  } catch {
    // Ignore storage failures.
  }
}

export function getJournalFavoriteNote(projectId: string, journalId: string): string | undefined {
  if (!projectId || !journalId) {
    return undefined
  }

  return loadJournalFavoriteNotes(projectId)[journalId]
}

export function setJournalFavoriteNote(projectId: string, journalId: string, note: string): void {
  if (!projectId || !journalId) {
    return
  }

  const notes = loadJournalFavoriteNotes(projectId)
  const normalized = note.trim()

  if (normalized) {
    notes[journalId] = normalized
  } else {
    delete notes[journalId]
  }

  saveJournalFavoriteNotes(projectId, notes)
}

export function applyJournalFavoriteNotes(projectId: string, records: JournalRecord[]): JournalRecord[] {
  if (!projectId || records.length === 0) {
    return records
  }

  const notes = loadJournalFavoriteNotes(projectId)
  return records.map((record) => ({
    ...record,
    favoriteNote: notes[record.journalId] || record.favoriteNote
  }))
}
