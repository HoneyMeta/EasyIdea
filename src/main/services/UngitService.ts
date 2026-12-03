import { spawn } from 'child_process'
import type { IpcMainInvokeEvent } from 'electron'
import { app } from 'electron'
import path from 'path'

import { loggerService } from './LoggerService'

const logger = loggerService.withContext('UngitService')

interface UngitConfig {
  port: number
  rootPath?: string
  autoLaunchBrowser?: boolean
}

class UngitServiceClass {
  private ungitProcess: any = null
  private port = 8448
  private isRunning = false

  /**
   * Start Ungit server
   */
  async start(
    _event: IpcMainInvokeEvent,
    config?: Partial<UngitConfig>
  ): Promise<{ success: boolean; port: number; error?: string }> {
    if (this.isRunning) {
      logger.info('Ungit is already running')
      return { success: true, port: this.port }
    }

    try {
      const ungitPort = config?.port || this.port
      const rootPath = config?.rootPath || app.getPath('home')

      logger.info(`Starting Ungit server on port ${ungitPort}`)

      // Get ungit executable path
      const ungitPath = path.join(__dirname, '../../node_modules/.bin/ungit')

      // Start ungit process
      this.ungitProcess = spawn(
        process.platform === 'win32' ? 'node' : ungitPath,
        process.platform === 'win32' ? [path.join(__dirname, '../../node_modules/ungit/bin/ungit')] : [],
        {
          env: {
            ...process.env,
            UNGIT_PORT: ungitPort.toString(),
            UNGIT_ROOT_PATH: rootPath,
            UNGIT_AUTO_LAUNCH_BROWSER: 'false'
          },
          cwd: rootPath
        }
      )

      this.ungitProcess.stdout?.on('data', (data: Buffer) => {
        logger.info(`Ungit stdout: ${data.toString()}`)
      })

      this.ungitProcess.stderr?.on('data', (data: Buffer) => {
        logger.error(`Ungit stderr: ${data.toString()}`)
      })

      this.ungitProcess.on('error', (error: Error) => {
        logger.error('Failed to start Ungit', error)
        this.isRunning = false
      })

      this.ungitProcess.on('exit', (code: number) => {
        logger.info(`Ungit process exited with code ${code}`)
        this.isRunning = false
      })

      this.port = ungitPort
      this.isRunning = true

      // Wait a bit for the server to start
      await new Promise((resolve) => setTimeout(resolve, 2000))

      return { success: true, port: this.port }
    } catch (error) {
      logger.error('Failed to start Ungit', error as Error)
      return {
        success: false,
        port: this.port,
        error: (error as Error).message
      }
    }
  }

  /**
   * Stop Ungit server
   */
  async stop(_event: IpcMainInvokeEvent): Promise<{ success: boolean }> {
    if (!this.isRunning || !this.ungitProcess) {
      logger.info('Ungit is not running')
      return { success: true }
    }

    try {
      logger.info('Stopping Ungit server')
      this.ungitProcess.kill()
      this.ungitProcess = null
      this.isRunning = false
      return { success: true }
    } catch (error) {
      logger.error('Failed to stop Ungit', error as Error)
      return { success: false }
    }
  }

  /**
   * Get Ungit status
   */
  async getStatus(_event: IpcMainInvokeEvent): Promise<{ isRunning: boolean; port: number }> {
    return {
      isRunning: this.isRunning,
      port: this.port
    }
  }

  /**
   * Change repository path
   */
  async changeRepo(_event: IpcMainInvokeEvent, repoPath: string): Promise<{ success: boolean }> {
    try {
      // Restart Ungit with new root path
      if (this.isRunning) {
        await this.stop(_event)
      }
      await this.start(_event, { rootPath: repoPath })
      return { success: true }
    } catch (error) {
      logger.error('Failed to change repository', error as Error)
      return { success: false }
    }
  }
}

export const UngitService = new UngitServiceClass()
