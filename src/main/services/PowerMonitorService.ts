import { loggerService } from '@logger'
import { isLinux, isMac, isWin } from '@main/constant'
import ElectronShutdownHandler from '@paymoapp/electron-shutdown-handler'
import { BrowserWindow, powerMonitor } from 'electron'

const log = loggerService.withContext('PowerMonitorService')

type ShutdownTask = () => void | Promise<void>

/**
 * Gives other services a chance to save state when the OS shuts down or logs off with the app still
 * open. Windows needs a native helper (and a hidden window handle) to delay the shutdown until the
 * tasks are done; macOS and Linux get Electron's powerMonitor 'shutdown' event.
 */
class PowerMonitorService {
  private readonly tasks: ShutdownTask[] = []
  private started = false

  registerShutdownHandler(handler: ShutdownTask): void {
    this.tasks.push(handler)
    log.info('Shutdown task added', { totalHandlers: this.tasks.length })
  }

  init(): void {
    if (this.started) {
      log.warn('init() called twice; ignoring')
      return
    }
    if (isWin) this.listenOnWindows()
    else if (isMac || isLinux) this.listenWithPowerMonitor()
    this.started = true
    log.info('Listening for system shutdown', { platform: process.platform })
  }

  /** Runs the tasks one after another; one failing does not stop the rest. */
  private async runTasks(): Promise<void> {
    log.info('Running shutdown tasks', { count: this.tasks.length })
    for (const task of this.tasks) {
      try {
        await task()
      } catch (error) {
        log.error('A shutdown task failed', error as Error)
      }
    }
  }

  private listenOnWindows(): void {
    try {
      // The helper hooks WM_QUERYENDSESSION on a window of ours; an invisible one is enough.
      const anchor = new BrowserWindow({ show: false })
      ElectronShutdownHandler.setWindowHandle(anchor.getNativeWindowHandle())
      ElectronShutdownHandler.on('shutdown', async () => {
        log.info('Windows is shutting down')
        await this.runTasks()
        ElectronShutdownHandler.releaseShutdown()
      })
    } catch (error) {
      log.error('Could not hook Windows shutdown', error as Error)
    }
  }

  private listenWithPowerMonitor(): void {
    try {
      powerMonitor.on('shutdown', async () => {
        log.info('System is shutting down', { platform: process.platform })
        await this.runTasks()
      })
    } catch (error) {
      log.error('Could not listen to powerMonitor shutdown', error as Error)
    }
  }
}

export default new PowerMonitorService()
