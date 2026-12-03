type SaveShortcutEvent = Pick<KeyboardEvent, 'altKey' | 'ctrlKey' | 'defaultPrevented' | 'key' | 'metaKey' | 'shiftKey'>

/**
 * Whether Ctrl/Cmd+S belongs to this writing page. Every open project tab keeps its writing page
 * mounted and listens on window in the capture phase, so only the page of the visible route may take
 * the key; otherwise a hidden tab saves its own file and stops the event before the visible editor
 * (the DOCX editor saves on its own Ctrl+S) sees it.
 */
export function isWritingSaveShortcut(event: SaveShortcutEvent, routeActive: boolean): boolean {
  if (!routeActive || event.defaultPrevented || event.altKey || event.shiftKey) return false
  return (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's'
}
