const PROJECT_EXPLORER_FOCUS_SKIP_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="textbox"]'

export function shouldFocusProjectExplorerPanel(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return true
  }

  return !target.closest(PROJECT_EXPLORER_FOCUS_SKIP_SELECTOR)
}
