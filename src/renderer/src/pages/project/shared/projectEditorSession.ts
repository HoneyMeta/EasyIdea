export interface ProjectEditorTabLike {
  id: string
  path: string
  modified: boolean
  pinned?: boolean
  preview?: boolean
  lastActiveAt?: number
}

export interface OpenProjectEditorTabOptions {
  pinned?: boolean
  preview?: boolean
  now?: number
}

export interface OpenProjectEditorTabResult<T extends ProjectEditorTabLike> {
  tabs: T[]
  activeId: string
  reused: boolean
  replacedPreviewId?: string
}

function normalizePath(value: string): string {
  return value.replace(/\\/g, '/')
}

export function touchProjectEditorTab<T extends ProjectEditorTabLike>(tabs: T[], tabId: string, now = Date.now()): T[] {
  return tabs.map((tab) => (tab.id === tabId ? { ...tab, lastActiveAt: now } : tab))
}

export function openProjectEditorTab<T extends ProjectEditorTabLike>(
  tabs: T[],
  nextTab: T,
  options: OpenProjectEditorTabOptions = {}
): OpenProjectEditorTabResult<T> {
  const timestamp = options.now ?? Date.now()
  const normalizedNextPath = normalizePath(nextTab.path)
  const existing = tabs.find((tab) => normalizePath(tab.path) === normalizedNextPath)
  if (existing) {
    return {
      tabs: tabs.map((tab) => {
        if (tab.id !== existing.id) {
          return tab
        }
        const pinned = Boolean(options.pinned || tab.modified || tab.pinned)
        return {
          ...tab,
          pinned,
          preview: pinned ? false : (options.preview ?? tab.preview),
          lastActiveAt: timestamp
        }
      }),
      activeId: existing.id,
      reused: true
    }
  }

  const shouldUsePreview = options.preview === true && options.pinned !== true
  const previewCandidate = shouldUsePreview
    ? tabs.find((tab) => tab.preview && !tab.modified && !tab.pinned)
    : undefined
  const hydratedTab = {
    ...nextTab,
    pinned: Boolean(options.pinned === true || nextTab.pinned),
    preview: nextTab.pinned ? false : shouldUsePreview,
    lastActiveAt: timestamp
  }

  if (previewCandidate) {
    return {
      tabs: tabs.map((tab) => (tab.id === previewCandidate.id ? { ...hydratedTab, id: previewCandidate.id } : tab)),
      activeId: previewCandidate.id,
      reused: false,
      replacedPreviewId: previewCandidate.id
    }
  }

  return {
    tabs: [...tabs, hydratedTab],
    activeId: hydratedTab.id,
    reused: false
  }
}

export function pinProjectEditorTab<T extends ProjectEditorTabLike>(tabs: T[], tabId: string): T[] {
  return tabs.map((tab) => (tab.id === tabId ? { ...tab, pinned: true, preview: false } : tab))
}

export function reorderProjectEditorTabs<T extends ProjectEditorTabLike>(
  tabs: T[],
  sourceId: string,
  targetId: string
): T[] {
  const sourceIndex = tabs.findIndex((tab) => tab.id === sourceId)
  const targetIndex = tabs.findIndex((tab) => tab.id === targetId)
  if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) {
    return tabs
  }

  const nextTabs = [...tabs]
  const [sourceTab] = nextTabs.splice(sourceIndex, 1)
  nextTabs.splice(targetIndex, 0, sourceTab)
  return nextTabs
}

export function pickNextProjectEditorTabId<T extends ProjectEditorTabLike>(
  tabs: T[],
  closingId: string,
  activeId?: string | null
): string | null {
  const remaining = tabs.filter((tab) => tab.id !== closingId)
  if (!remaining.length) {
    return null
  }

  if (activeId && activeId !== closingId && remaining.some((tab) => tab.id === activeId)) {
    return activeId
  }

  const mruCandidate = [...remaining]
    .filter((tab) => typeof tab.lastActiveAt === 'number')
    .sort((left, right) => (right.lastActiveAt ?? 0) - (left.lastActiveAt ?? 0))[0]
  if (mruCandidate) {
    return mruCandidate.id
  }

  const closedIndex = tabs.findIndex((tab) => tab.id === closingId)
  const neighbor = remaining[Math.min(closedIndex, remaining.length - 1)] || remaining[remaining.length - 1]
  return neighbor?.id ?? null
}

export function getProjectEditorMruIds<T extends ProjectEditorTabLike>(tabs: T[]): string[] {
  return [...tabs].sort((left, right) => (right.lastActiveAt ?? 0) - (left.lastActiveAt ?? 0)).map((tab) => tab.id)
}
