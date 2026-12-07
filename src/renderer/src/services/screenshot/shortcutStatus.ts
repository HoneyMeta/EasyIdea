/**
 * The screenshot shortcut as the main process reports it (registered or held by another application),
 * shared by the start-up sync and the settings row.
 */
import type { ScreenshotShortcutSetting, ScreenshotShortcutStatus } from '@shared/screenshot'
import { useSyncExternalStore } from 'react'

let current: ScreenshotShortcutStatus | null = null
const listeners = new Set<() => void>()

export function setScreenshotShortcutStatus(next: ScreenshotShortcutStatus | null): void {
  current = next
  for (const listener of listeners) listener()
}

export function getScreenshotShortcutStatus(): ScreenshotShortcutStatus | null {
  return current
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useScreenshotShortcutStatus(): ScreenshotShortcutStatus | null {
  return useSyncExternalStore(subscribe, getScreenshotShortcutStatus, getScreenshotShortcutStatus)
}

/** Hands the keys to the main process, which (re)registers them, and keeps its answer. */
export async function applyScreenshotShortcut(
  setting: ScreenshotShortcutSetting
): Promise<ScreenshotShortcutStatus | null> {
  const api = window.api?.screenshot
  if (!api) return null
  const status = await api.setShortcut({ keys: [...setting.keys], enabled: setting.enabled })
  setScreenshotShortcutStatus(status)
  return status
}
