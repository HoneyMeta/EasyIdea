import type { NavigateFunction, NavigateOptions } from 'react-router-dom'

export type EasyIdeaNavigationGuard = {
  moduleName?: string
  shouldBlock?: () => boolean
  showWarning?: (targetPath: string) => void
}

function getNavigationGuard(): EasyIdeaNavigationGuard | undefined {
  return (window as Window & { __easyideaNavigationGuard?: EasyIdeaNavigationGuard }).__easyideaNavigationGuard
}

export function registerNavigationGuard(guard: EasyIdeaNavigationGuard): () => void {
  const targetWindow = window as Window & { __easyideaNavigationGuard?: EasyIdeaNavigationGuard }
  targetWindow.__easyideaNavigationGuard = guard

  return () => {
    if (targetWindow.__easyideaNavigationGuard === guard) {
      delete targetWindow.__easyideaNavigationGuard
    }
  }
}

export function navigateWithNavigationGuard(
  navigate: NavigateFunction,
  path: string,
  options?: NavigateOptions
): boolean {
  const guard = getNavigationGuard()

  if (guard?.shouldBlock?.() && guard.showWarning) {
    guard.showWarning(path)
    return false
  }

  navigate(path, options)
  return true
}
