/**
 * Keys of the capture overlay: Esc cancels; with a selection, Enter or Cmd/Ctrl+C copies, Space asks AI
 * and Cmd/Ctrl+S saves. Key codes are used for letters so other keyboard layouts and Option combinations
 * still match.
 */
import type { ScreenshotAction } from '@shared/screenshot'

export interface OverlayKey {
  key: string
  code: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
  repeat?: boolean
  isComposing?: boolean
}

export function overlayKeyAction(
  event: OverlayKey,
  options: { isMac: boolean; hasSelection: boolean }
): ScreenshotAction | null {
  if (event.isComposing) return null
  if (event.key === 'Escape' || event.code === 'Escape') return 'cancel'
  if (!options.hasSelection || event.repeat) return null

  const command = options.isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  const plain = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey
  if (command && !event.altKey && event.code === 'KeyC') return 'copy'
  if (command && !event.altKey && event.code === 'KeyS') return 'save'
  if (plain && (event.key === 'Enter' || event.code === 'Enter' || event.code === 'NumpadEnter')) return 'copy'
  if (plain && (event.key === ' ' || event.code === 'Space')) return 'ask'
  return null
}
