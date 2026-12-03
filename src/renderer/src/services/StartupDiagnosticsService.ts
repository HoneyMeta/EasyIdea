import { loggerService } from '@logger'
import { db } from '@renderer/databases'

import { getStoredAccessToken, getStoredRefreshToken, getStoredUser } from './AuthStorage'

const logger = loggerService.withContext('StartupDiagnosticsService')

export async function reportStartupDiagnostics(): Promise<void> {
  try {
    let projectCount: number | null = null
    let projectCountError: string | null = null
    let referenceCount: number | null = null
    let referenceCountError: string | null = null

    try {
      projectCount = await db.projects.count()
    } catch (error) {
      projectCountError = error instanceof Error ? error.message : String(error)
    }

    try {
      referenceCount = await db.references.count()
    } catch (error) {
      referenceCountError = error instanceof Error ? error.message : String(error)
    }

    await window.api.reportStartupDiagnostics({
      hasAccessToken: Boolean(getStoredAccessToken()),
      hasRefreshToken: Boolean(getStoredRefreshToken()),
      hasUser: Boolean(getStoredUser()),
      hasPersistedRoot: Boolean(localStorage.getItem('persist:easyidea')),
      projectCount,
      projectCountError,
      referenceCount,
      referenceCountError,
      pageHref: window.location.href
    })
  } catch (error) {
    logger.warn('Failed to report startup diagnostics', error as Error)
  }
}
