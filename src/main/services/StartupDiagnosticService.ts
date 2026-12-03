import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { loggerService } from '@logger'
import { app } from 'electron'
import Store from 'electron-store'

type RendererStartupSnapshot = {
  hasAccessToken: boolean
  hasRefreshToken: boolean
  hasUser: boolean
  hasPersistedRoot: boolean
  projectCount: number | null
  projectCountError?: string | null
  referenceCount: number | null
  referenceCountError?: string | null
  pageHref?: string | null
}

type StartupDiagnosticEntry = {
  timestamp: string
  launchId: string
  phase: 'main' | 'renderer'
  version: string
  pid: number
  exePath: string
  userDataPath: string
  logsPath: string
  diagnosticsPath: string
  installMode: 'install' | 'portable'
  isPackaged: boolean
  researchClawConfig: {
    dingtalkChannelConfigPresent: boolean
    feishuChannelConfigPresent: boolean
    remoteConversationSessionsPresent: boolean
    rootConfigPresent: boolean
  }
  payload?: RendererStartupSnapshot
}

const logger = loggerService.withContext('StartupDiagnosticService')

class StartupDiagnosticService {
  private readonly launchId = `${Date.now()}-${process.pid}`
  private readonly store = new Store()

  private getFilePath(): string {
    return path.join(loggerService.getLogsDir(), 'startup-diagnostics.log')
  }

  public getDiagnosticsPath(): string {
    return this.getFilePath()
  }

  private appendEntry(entry: StartupDiagnosticEntry): void {
    const filePath = this.getFilePath()

    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true })
      fs.writeFileSync(filePath, `${JSON.stringify(entry)}${os.EOL}`, {
        encoding: 'utf-8',
        flag: 'a'
      })
    } catch (error) {
      logger.error('Failed to append startup diagnostics entry', error as Error)
    }
  }

  private buildBaseEntry(phase: 'main' | 'renderer'): StartupDiagnosticEntry {
    return {
      timestamp: new Date().toISOString(),
      launchId: this.launchId,
      phase,
      version: app.getVersion(),
      pid: process.pid,
      exePath: app.getPath('exe'),
      userDataPath: app.getPath('userData'),
      logsPath: loggerService.getLogsDir(),
      diagnosticsPath: this.getFilePath(),
      installMode: process.env.PORTABLE_EXECUTABLE_DIR ? 'portable' : 'install',
      researchClawConfig: this.buildResearchClawConfigSnapshot(),
      isPackaged: app.isPackaged
    }
  }

  private buildResearchClawConfigSnapshot(): StartupDiagnosticEntry['researchClawConfig'] {
    return {
      dingtalkChannelConfigPresent: this.store.has('researchClaw.channels.dingtalk'),
      feishuChannelConfigPresent: this.store.has('researchClaw.channels.feishu'),
      remoteConversationSessionsPresent: this.store.has('researchClaw.remoteConversationSessions'),
      rootConfigPresent: this.store.has('researchClaw')
    }
  }

  public recordMainStartup(): void {
    this.appendEntry(this.buildBaseEntry('main'))
  }

  public recordRendererStartup(payload: RendererStartupSnapshot): void {
    this.appendEntry({
      ...this.buildBaseEntry('renderer'),
      payload
    })
  }
}

export const startupDiagnosticService = new StartupDiagnosticService()
export type { RendererStartupSnapshot }
