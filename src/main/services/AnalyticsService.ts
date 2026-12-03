import { loggerService } from '@logger'

const log = loggerService.withContext('AnalyticsService')

export interface TokenUsageData {
  provider: string
  model: string
  input_tokens: number
  output_tokens: number
}

/**
 * EasyIdea collects no analytics. The renderer still reports token usage over IPC, so the
 * service exists and drops what it is given.
 */
export const analyticsService = {
  init(): void {
    log.info('Analytics collection is disabled in this EasyIdea build')
  },
  trackTokenUsage(...report: [event: Electron.IpcMainInvokeEvent, usage: TokenUsageData]): void {
    void report
  },
  async destroy(): Promise<void> {}
}
