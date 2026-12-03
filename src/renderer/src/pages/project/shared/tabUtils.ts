export interface ClosableTabLike {
  id: string
  modified?: boolean
}

function getTargetIndex<T extends ClosableTabLike>(tabs: T[], targetTabId: string): number {
  return tabs.findIndex((tab) => tab.id === targetTabId)
}

export function closeOthers<T extends ClosableTabLike>(tabs: T[], targetTabId: string): string[] {
  return tabs.filter((tab) => tab.id !== targetTabId).map((tab) => tab.id)
}

export function closeToRight<T extends ClosableTabLike>(tabs: T[], targetTabId: string): string[] {
  const targetIndex = getTargetIndex(tabs, targetTabId)
  if (targetIndex < 0) {
    return []
  }
  return tabs.slice(targetIndex + 1).map((tab) => tab.id)
}

export function closeUnmodified<T extends ClosableTabLike>(
  tabs: T[],
  options?: {
    excludeIds?: string[]
  }
): string[] {
  const excludedIds = new Set(options?.excludeIds || [])
  return tabs.filter((tab) => !tab.modified && !excludedIds.has(tab.id)).map((tab) => tab.id)
}
