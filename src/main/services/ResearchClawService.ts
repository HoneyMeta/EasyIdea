import { loggerService } from '@logger'
import type {
  ResearchClawChannelConfigPayload,
  ResearchClawChannelKey,
  ResearchClawLocalTaskPayload
} from '@shared/researchClaw'

import { latexInstallerService } from './LaTeXInstallerService'
import { openClawService } from './OpenClawService'
import { researchClawChannelService } from './ResearchClawChannelService'
import { windowService } from './WindowService'

const logger = loggerService.withContext('ResearchClawService')

interface WindowStateSummary {
  visible: boolean
  minimized: boolean
  focused: boolean
}

class ResearchClawService {
  public async getRuntimeSummary() {
    const installation = await openClawService.checkInstalled()
    const status = openClawService.getStatus()
    const health = await openClawService.checkHealth()
    const channels = await openClawService.getChannelStatus()

    let runtimeVersion: string | null = null
    if (installation.path) {
      runtimeVersion = await this.tryGetOpenClawVersion(installation.path)
    }

    return {
      installed: installation.installed,
      path: installation.path,
      gatewayStatus: status.status,
      gatewayPort: status.port,
      health,
      channels,
      runtimeVersion,
      runtimeStatus: this.resolveRuntimeStatus(installation.installed, status.status)
    }
  }

  public async getChannelConfig(_: Electron.IpcMainInvokeEvent, channel: ResearchClawChannelKey) {
    return researchClawChannelService.getChannelConfig(_, channel)
  }

  public async saveChannelConfig(
    _: Electron.IpcMainInvokeEvent,
    channel: ResearchClawChannelKey,
    payload: ResearchClawChannelConfigPayload
  ) {
    return researchClawChannelService.saveChannelConfig(_, channel, payload)
  }

  public async validateChannelConfig(
    _: Electron.IpcMainInvokeEvent,
    channel: ResearchClawChannelKey,
    payload?: ResearchClawChannelConfigPayload
  ) {
    return researchClawChannelService.validateChannelConfig(_, channel, payload)
  }

  public async testChannelConfig(
    _: Electron.IpcMainInvokeEvent,
    channel: ResearchClawChannelKey,
    payload?: ResearchClawChannelConfigPayload
  ) {
    return researchClawChannelService.testChannelConfig(_, channel, payload)
  }

  public async navigateMainWindow(
    _: Electron.IpcMainInvokeEvent,
    route: string,
    options?: { focus?: boolean }
  ): Promise<boolean> {
    return windowService.navigateMainWindow(route, { focus: options?.focus ?? false })
  }

  public async startLocalTask(_: Electron.IpcMainInvokeEvent, payload: ResearchClawLocalTaskPayload): Promise<boolean> {
    return windowService.dispatchResearchClawLocalTask(payload)
  }

  public getWindowState(): WindowStateSummary {
    return windowService.getMainWindowState()
  }

  public async showDialogWindow(): Promise<boolean> {
    windowService.showResearchClawMiniWindow()
    return true
  }

  public async resetDialogWindow(): Promise<boolean> {
    return windowService.resetResearchClawMiniWindow()
  }

  public async moveDialogWindow(deltaX: number, deltaY: number): Promise<boolean> {
    return windowService.moveResearchClawMiniWindow(deltaX, deltaY)
  }

  public async showFloatingBubble(): Promise<boolean> {
    windowService.showResearchClawBubbleWindow(true)
    return true
  }

  public async hideFloatingBubble(): Promise<boolean> {
    windowService.hideResearchClawBubbleWindow(true)
    return true
  }

  public async moveFloatingBubble(targetX: number, targetY: number): Promise<boolean> {
    return windowService.moveResearchClawBubbleWindow(targetX, targetY)
  }

  public async showFloatingBubbleContextMenu(): Promise<boolean> {
    return windowService.showResearchClawBubbleContextMenu()
  }

  public async setFloatingBubbleEnabled(enabled: boolean): Promise<boolean> {
    windowService.setResearchClawBubbleEnabled(enabled)
    return true
  }

  public async installMiKTeX() {
    return latexInstallerService.installMiKTeX()
  }

  public async configureTeXCompiler(preferredPath?: string) {
    return latexInstallerService.configureXeLaTeX(preferredPath)
  }

  public openMiKTeXDownloadPage() {
    void latexInstallerService.openManualDownloadPage()
    return true
  }

  private resolveRuntimeStatus(installed: boolean, gatewayStatus: string) {
    if (!installed) {
      return 'not_installed'
    }

    if (gatewayStatus === 'running') {
      return 'running'
    }

    if (gatewayStatus === 'starting') {
      return 'starting'
    }

    if (gatewayStatus === 'error') {
      return 'error'
    }

    return 'ready'
  }

  private async tryGetOpenClawVersion(binaryPath: string): Promise<string | null> {
    try {
      const { spawn } = await import('node:child_process')
      const version = await new Promise<string>((resolve, reject) => {
        const proc = spawn(binaryPath, ['--version'], { stdio: 'pipe' })
        let stdout = ''
        let stderr = ''

        proc.stdout?.on('data', (chunk) => {
          stdout += chunk.toString()
        })
        proc.stderr?.on('data', (chunk) => {
          stderr += chunk.toString()
        })
        proc.on('error', reject)
        proc.on('close', (code) => {
          if (code === 0) {
            resolve((stdout || stderr).trim())
            return
          }
          reject(new Error(stderr || stdout || `OpenClaw version command exited with ${code}`))
        })
      })

      return version || null
    } catch (error) {
      logger.debug('Failed to resolve OpenClaw version', error as Error)
      return null
    }
  }
}

export const researchClawService = new ResearchClawService()
