import { beforeEach, describe, expect, it, vi } from 'vitest'

import { navigateWithNavigationGuard, registerNavigationGuard } from '../navigationGuard'

describe('navigateWithNavigationGuard', () => {
  const navigate = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    delete (window as Window & { __easyideaNavigationGuard?: unknown }).__easyideaNavigationGuard
  })

  it('navigates when there is no active guard', () => {
    const result = navigateWithNavigationGuard(navigate as never, '/settings/provider')

    expect(result).toBe(true)
    expect(navigate).toHaveBeenCalledWith('/settings/provider', undefined)
  })

  it('shows the warning instead of navigating when the guard blocks', () => {
    const showWarning = vi.fn()
    ;(
      window as Window & {
        __easyideaNavigationGuard?: {
          shouldBlock: () => boolean
          showWarning: (targetPath: string) => void
        }
      }
    ).__easyideaNavigationGuard = {
      shouldBlock: () => true,
      showWarning
    }

    const result = navigateWithNavigationGuard(navigate as never, '/settings/provider')

    expect(result).toBe(false)
    expect(showWarning).toHaveBeenCalledWith('/settings/provider')
    expect(navigate).not.toHaveBeenCalled()
  })

  it('navigates when the guard allows the transition', () => {
    const showWarning = vi.fn()
    ;(
      window as Window & {
        __easyideaNavigationGuard?: {
          shouldBlock: () => boolean
          showWarning: (targetPath: string) => void
        }
      }
    ).__easyideaNavigationGuard = {
      shouldBlock: () => false,
      showWarning
    }

    const result = navigateWithNavigationGuard(navigate as never, '/chat')

    expect(result).toBe(true)
    expect(showWarning).not.toHaveBeenCalled()
    expect(navigate).toHaveBeenCalledWith('/chat', undefined)
  })
})

describe('registerNavigationGuard', () => {
  beforeEach(() => {
    delete (window as Window & { __easyideaNavigationGuard?: unknown }).__easyideaNavigationGuard
  })

  it('cleans up the guard it registered', () => {
    const cleanup = registerNavigationGuard({
      moduleName: 'idea',
      shouldBlock: () => true,
      showWarning: vi.fn()
    })

    expect((window as Window & { __easyideaNavigationGuard?: unknown }).__easyideaNavigationGuard).toBeTruthy()

    cleanup()

    expect((window as Window & { __easyideaNavigationGuard?: unknown }).__easyideaNavigationGuard).toBeUndefined()
  })

  it('does not remove a newer guard during cleanup', () => {
    const cleanupOld = registerNavigationGuard({
      moduleName: 'idea',
      shouldBlock: () => true,
      showWarning: vi.fn()
    })
    const newGuard = {
      moduleName: 'references',
      shouldBlock: () => false,
      showWarning: vi.fn()
    }

    registerNavigationGuard(newGuard)
    cleanupOld()

    expect((window as Window & { __easyideaNavigationGuard?: unknown }).__easyideaNavigationGuard).toBe(newGuard)
  })
})
