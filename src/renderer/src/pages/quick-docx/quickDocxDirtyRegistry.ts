/**
 * Which "快速打开" documents have unsaved edits, so closing their top tab can ask first (the tab's
 * editor is unmounted on close and the edits would be gone). Keyed by file path; each mounted page
 * instance reports for itself, because a route can briefly be mounted twice while its tab is created.
 */
import { isWin } from '@renderer/config/constant'
import { normalizeComparablePath } from '@renderer/services/docxOpen/docxOpenRouting'

const dirtyHolders = new Map<string, Set<symbol>>()

function keyOf(filePath: string): string {
  return normalizeComparablePath(filePath, isWin)
}

export function setQuickDocxDirty(filePath: string, holder: symbol, dirty: boolean): void {
  const key = keyOf(filePath)
  if (!key) return
  const holders = dirtyHolders.get(key) ?? new Set<symbol>()
  if (dirty) holders.add(holder)
  else holders.delete(holder)
  if (holders.size) dirtyHolders.set(key, holders)
  else dirtyHolders.delete(key)
}

export function isQuickDocxDirty(filePath: string): boolean {
  return Boolean(dirtyHolders.get(keyOf(filePath))?.size)
}
