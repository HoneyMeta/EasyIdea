import { isMac } from '@renderer/config/constant'
import { useAppSelector } from '@renderer/store'
import { useMemo } from 'react'
import { useHotkeys } from 'react-hotkeys-hook'

/**
 * `enabled: false` keeps the binding but skips the callback. `enableOnContentEditable` also fires inside
 * contenteditable elements (the CodeMirror editor), which react-hotkeys-hook ignores by default.
 */
type ShortcutOptions = Partial<
  Record<'preventDefault' | 'enableOnFormTags' | 'enableOnContentEditable' | 'enabled', boolean>
> & {
  description?: string
}

/** Used when no options are passed. Options that are passed replace these as a whole. */
const DEFAULT_OPTIONS: ShortcutOptions = { preventDefault: true, enableOnFormTags: true, enabled: true }

/** react-hotkeys-hook's name for a stored key name. */
function hotkeyName(key: string): string {
  const name = key.toLowerCase()
  if (name === 'command') return 'meta'
  if (name === 'commandorcontrol') return isMac ? 'meta' : 'ctrl'
  return name
}

/** Runs `callback` when the stored keys of the shortcut `shortcutKey` are pressed, while it is enabled. */
export function useShortcut(
  name: string,
  callback: (event: KeyboardEvent) => void,
  options: ShortcutOptions = DEFAULT_OPTIONS
) {
  const binding = useAppSelector((state) => state.shortcuts.shortcuts.find((shortcut) => shortcut.key === name))
  const { enableOnFormTags, enableOnContentEditable, description } = options

  useHotkeys(
    binding?.enabled ? binding.shortcut.map(hotkeyName).join('+') : 'none',
    (event) => {
      if (options.preventDefault) event.preventDefault()
      if (options.enabled !== false) callback(event)
    },
    {
      enableOnFormTags,
      ...(enableOnContentEditable ? { enableOnContentEditable } : {}),
      description: description || binding?.key,
      enabled: !!binding?.enabled
    }
  )
}

/** All stored shortcuts, the system-wide ones first. */
export function useShortcuts() {
  const stored = useAppSelector((state) => state.shortcuts.shortcuts)
  const shortcuts = useMemo(() => [...stored].sort((a, b) => Number(b.system) - Number(a.system)), [stored])
  return { shortcuts }
}
