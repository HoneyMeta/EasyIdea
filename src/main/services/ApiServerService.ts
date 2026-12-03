/**
 * Process-level control of the local API server (see src/main/apiServer): start, stop, restart, status.
 * The IPC channels for it are wired in ipc/providerChannels.ts.
 */
import type { ApiServerConfig } from '@types'

import { apiServer, config } from '../apiServer'
import { loggerService } from './LoggerService'

const log = loggerService.withContext('ApiServerService')

/** Runs one lifecycle step, logging how it went; failures are re-thrown to the caller. */
async function lifecycleStep(outcome: string, step: () => Promise<void>): Promise<void> {
  try {
    await step()
    log.info(`API server ${outcome}`)
  } catch (error) {
    log.error(`API server could not be ${outcome}`, error as Error)
    throw error
  }
}

export const apiServerService = {
  start: () => lifecycleStep('started', () => apiServer.open()),
  stop: () => lifecycleStep('stopped', () => apiServer.shutdown()),
  restart: () => lifecycleStep('restarted', () => apiServer.reopen()),
  isRunning: () => apiServer.isListening(),
  getCurrentConfig: (): Promise<ApiServerConfig> => config.get()
}
