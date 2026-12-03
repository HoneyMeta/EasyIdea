/**
 * Where a `.docx` the OS asked EasyIdea to open should go. Pure functions; DocxOpenRequestService
 * does the I/O and navigation.
 *
 * 1. A "快速打开" tab already showing the file -> focus it (never a second editor on one file).
 * 2. Inside a project's folder (longest `dataPath` wins for nested projects) -> that project's writing
 *    page, in the writing item whose folder contains the file when there is one.
 * 3. Otherwise -> a new "快速打开" tab that edits the original file in place.
 */
import { buildQuickDocxRoute, parseQuickDocxTabId } from './quickDocxRoute'

export function normalizeComparablePath(value: string | null | undefined, caseInsensitive: boolean): string {
  let normalized = String(value || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
  if (normalized.length > 1 && normalized.endsWith('/') && !/^[A-Za-z]:\/$/.test(normalized)) {
    normalized = normalized.slice(0, -1)
  }
  return caseInsensitive ? normalized.toLowerCase() : normalized
}

export function isSameFilePath(left: string, right: string, caseInsensitive: boolean): boolean {
  const a = normalizeComparablePath(left, caseInsensitive)
  return Boolean(a) && a === normalizeComparablePath(right, caseInsensitive)
}

/** True when `filePath` is strictly inside `rootPath` (a file *named* like the root does not count). */
export function isPathInside(filePath: string, rootPath: string, caseInsensitive: boolean): boolean {
  const file = normalizeComparablePath(filePath, caseInsensitive)
  const root = normalizeComparablePath(rootPath, caseInsensitive)
  if (!file || !root) return false
  const prefix = root.endsWith('/') ? root : `${root}/`
  return file.startsWith(prefix) && file.length > prefix.length
}

function pickLongestContainingRoot<T>(
  filePath: string,
  entries: readonly T[],
  getRoot: (entry: T) => string | null | undefined,
  caseInsensitive: boolean
): T | null {
  let best: T | null = null
  let bestLength = -1
  for (const entry of entries) {
    const root = getRoot(entry)
    if (!root || !isPathInside(filePath, root, caseInsensitive)) continue
    const length = normalizeComparablePath(root, caseInsensitive).length
    if (length > bestLength) {
      best = entry
      bestLength = length
    }
  }
  return best
}

export function matchProjectForFile<T extends { id: string; dataPath?: string | null }>(
  filePath: string,
  projects: readonly T[],
  caseInsensitive: boolean
): T | null {
  return pickLongestContainingRoot(filePath, projects, (project) => project.dataPath, caseInsensitive)
}

export function matchWritingItemForFile<T extends { id: string; filePath?: string | null }>(
  filePath: string,
  items: readonly T[],
  caseInsensitive: boolean
): T | null {
  return pickLongestContainingRoot(filePath, items, (item) => item.filePath, caseInsensitive)
}

export function findQuickDocxTabForFile<T extends { id: string; path: string }>(
  tabs: readonly T[],
  filePath: string,
  caseInsensitive: boolean
): T | null {
  return (
    tabs.find((tab) => {
      const tabFilePath = parseQuickDocxTabId(tab.id)
      return Boolean(tabFilePath) && isSameFilePath(tabFilePath!, filePath, caseInsensitive)
    }) ?? null
  )
}

export type DocxOpenPlan =
  | { kind: 'focus-quick-tab'; route: string }
  | { kind: 'project'; projectId: string }
  | { kind: 'quick'; route: string }

export function planDocxOpen(params: {
  filePath: string
  tabs: ReadonlyArray<{ id: string; path: string }>
  projects: ReadonlyArray<{ id: string; dataPath?: string | null }>
  caseInsensitive: boolean
}): DocxOpenPlan {
  const { filePath, tabs, projects, caseInsensitive } = params
  const quickTab = findQuickDocxTabForFile(tabs, filePath, caseInsensitive)
  if (quickTab) return { kind: 'focus-quick-tab', route: quickTab.path }
  const project = matchProjectForFile(filePath, projects, caseInsensitive)
  if (project) return { kind: 'project', projectId: project.id }
  return { kind: 'quick', route: buildQuickDocxRoute(filePath) }
}

export interface WritingFocusItemState {
  activeItemId: string | null
  openFilePaths: readonly string[]
}

/**
 * Writing item a "open this file" request should end up in, given what the writing page shows now.
 * Switching items closes every open tab there (unsaved Word edits included), so a request that prefers
 * the current item only switches when nothing is open:
 * - file already open -> stay (its tab is focused, nothing reloads);
 * - other tabs open -> stay, the file opens as one more tab;
 * - nothing open -> the requested item ('' = whichever item becomes active).
 */
export function resolveWritingFocusItemId(
  requestedItemId: string,
  filePath: string | null | undefined,
  state: WritingFocusItemState,
  caseInsensitive: boolean
): string {
  if (!state.activeItemId) return requestedItemId
  if (filePath && state.openFilePaths.some((openPath) => isSameFilePath(openPath, filePath, caseInsensitive))) {
    return state.activeItemId
  }
  if (state.openFilePaths.length > 0) return state.activeItemId
  return requestedItemId || state.activeItemId
}
