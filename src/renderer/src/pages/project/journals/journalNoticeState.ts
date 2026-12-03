const STORAGE_PREFIX = 'easyidea:journals:notice:'

function canUseLocalStorage(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined'
}

function getStorageKey(noticeId: string): string {
  return `${STORAGE_PREFIX}${noticeId}:dismissed`
}

export function isJournalNoticeDismissed(noticeId: string): boolean {
  if (!noticeId || !canUseLocalStorage()) {
    return false
  }

  try {
    return window.localStorage.getItem(getStorageKey(noticeId)) === '1'
  } catch {
    return false
  }
}

export function dismissJournalNotice(noticeId: string): void {
  if (!noticeId || !canUseLocalStorage()) {
    return
  }

  try {
    window.localStorage.setItem(getStorageKey(noticeId), '1')
  } catch {
    // Ignore storage failures.
  }
}
