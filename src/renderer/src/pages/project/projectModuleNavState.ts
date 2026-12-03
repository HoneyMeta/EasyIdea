const STORAGE_KEY = 'easyidea:project-module-nav:collapsed'

function canUseLocalStorage(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined'
}

export function loadProjectModuleNavCollapsed(): boolean {
  if (!canUseLocalStorage()) {
    return false
  }

  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function saveProjectModuleNavCollapsed(collapsed: boolean): void {
  if (!canUseLocalStorage()) {
    return
  }

  try {
    window.localStorage.setItem(STORAGE_KEY, collapsed ? '1' : '0')
  } catch {
    // Ignore storage failures.
  }
}
