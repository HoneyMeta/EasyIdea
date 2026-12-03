import { loggerService } from '@logger'
import store from '@renderer/store'
import { removeTab } from '@renderer/store/tabs'

import NavigationService from './NavigationService'

const log = loggerService.withContext('TabsService')

/** Shows `path`, waiting briefly when the router is not mounted yet. */
function goTo(path: string) {
  const navigate = NavigationService.navigate
  if (navigate) return void navigate(path)
  log.warn('Navigation service not ready, will navigate on next render')
  setTimeout(() => NavigationService.navigate?.(path), 100)
}

/** Tabs of a project's own sub-pages: '<kind>:<project id>:<record id>'. */
const PROJECT_SUB_TAB_KINDS = new Set([
  'project-datahub',
  'project-journal',
  'project-reference-viewer',
  'project-submit'
])

/** The project a tab belongs to, if any. */
function projectOfTab(tabId: string): string | undefined {
  const [kind, projectId] = tabId.split(':')
  if (kind === 'project') return tabId.slice('project:'.length) || undefined
  return PROJECT_SUB_TAB_KINDS.has(kind) ? projectId || undefined : undefined
}

/** The top tab bar, seen from outside the tab components. */
const tabsService = {
  /**
   * Closes a tab; the last tab cannot be closed. When the closed tab was active, the tab the store
   * activates instead is shown. Returns whether a tab was closed.
   */
  closeTab(tabId: string): boolean {
    const before = store.getState().tabs
    if (!before.tabs.some((tab) => tab.id === tabId)) {
      log.warn(`Tab with id ${tabId} not found`)
      return false
    }
    if (before.tabs.length < 2) {
      log.warn('Cannot close the last tab')
      return false
    }

    const wasActive = before.activeTabId === tabId
    store.dispatch(removeTab(tabId))
    if (wasActive) {
      const after = store.getState().tabs
      const shown = after.tabs.find((tab) => tab.id === after.activeTabId)
      if (shown) goTo(shown.path)
    }
    log.info(`Tab ${tabId} closed successfully`)
    return true
  },

  /**
   * Closes every tab of a project: the project itself and the charts, references, journals and
   * submissions opened from it. Used once the project is deleted. Returns how many tabs were closed.
   */
  closeProjectTabs(projectId: string): number {
    const owned = store.getState().tabs.tabs.filter((tab) => projectOfTab(tab.id) === projectId)
    return owned.filter((tab) => tabsService.closeTab(tab.id)).length
  },

  getActiveTabId() {
    const { activeTabId } = store.getState().tabs
    return activeTabId
  }
}

export default tabsService
