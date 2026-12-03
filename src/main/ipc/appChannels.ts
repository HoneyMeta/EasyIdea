/**
 * App-level channels: info, settings toggles, updates, data folder copies, notifications,
 * system and git paths, and small utilities (zip, aes, disk info).
 */
import fs from 'node:fs'
import { arch, platform } from 'node:os'
import path from 'node:path'

import { loggerService } from '@logger'
import { isLinux, isPortable, isWin } from '@main/constant'
import {
  autoDiscoverGit,
  autoDiscoverGitBash,
  getGitBashPathInfo,
  getGitPathInfo,
  isBinaryExists,
  runInstallScript,
  validateGitBashPath,
  validateGitPath
} from '@main/utils/process'
import type { UpgradeChannel } from '@shared/config/constant'
import { IpcChannel } from '@shared/IpcChannel'
import type { Notification, ThemeMode } from '@types'
import checkDiskSpace from 'check-disk-space'
import type { ProxyConfig } from 'electron'
import { BrowserWindow, dialog, shell, webContents } from 'electron'

import appService from '../services/AppService'
import { ConfigKeys, configManager } from '../services/ConfigManager'
import NotificationService from '../services/NotificationService'
import powerMonitorService from '../services/PowerMonitorService'
import { proxyManager } from '../services/ProxyManager'
import { type RendererStartupSnapshot, startupDiagnosticService } from '../services/StartupDiagnosticService'
import { themeService } from '../services/ThemeService'
import AppUpdater from '../services/updater/AppUpdater'
import { windowService } from '../services/WindowService'
import { getResourcePath } from '../utils'
import { decrypt, encrypt } from '../utils/aes'
import { getConfigDir, getFilesDir, getNotesDir, hasWritePermission, isPathInside, untildify } from '../utils/file'
import { getCpuName, getDeviceType, getHostname } from '../utils/system'
import { compress, decompress } from '../utils/zip'
import { handle, listen } from './registry'

const log = loggerService.withContext('IPC')

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

function describeApp(app: Electron.App) {
  return {
    version: app.getVersion(),
    isPackaged: app.isPackaged,
    appPath: app.getAppPath(),
    filesPath: getFilesDir(),
    notesPath: getNotesDir(),
    configPath: getConfigDir(),
    appDataPath: app.getPath('userData'),
    resourcesPath: getResourcePath(),
    logsPath: log.getLogsDir(),
    startupDiagnosticsPath: startupDiagnosticService.getDiagnosticsPath(),
    arch: arch(),
    platform: platform(),
    clientId: configManager.getClientId(),
    hostname: getHostname(),
    cpuName: getCpuName(),
    deviceType: getDeviceType(),
    isPortable: isWin && 'PORTABLE_EXECUTABLE_DIR' in process.env,
    installPath: path.dirname(app.getPath('exe'))
  }
}

/** '' → direct, 'system' → OS proxy, anything else → fixed proxy rules. */
function toProxyConfig(proxy: string, bypassRules?: string): ProxyConfig {
  if (proxy === 'system') return { mode: 'system' }
  if (proxy) return { mode: 'fixed_servers', proxyRules: proxy, proxyBypassRules: bypassRules }
  return { mode: 'direct' }
}

/** AppImage and the Windows portable build must relaunch their wrapper, not the unpacked binary. */
function relaunchOptions(options?: Electron.RelaunchOptions): Electron.RelaunchOptions | undefined {
  if (isLinux && process.env.APPIMAGE) {
    log.info(`Relaunching app with options: ${process.env.APPIMAGE}`, options)
    const args = [...(options?.args ?? [])]
    args.unshift('--appimage-extract-and-run')
    return { ...options, execPath: process.env.APPIMAGE, args }
  }
  if (isWin && isPortable) {
    return { ...options, execPath: process.env.PORTABLE_EXECUTABLE_FILE, args: options?.args ?? [] }
  }
  return options
}

function registerUpdateChannels(updater: AppUpdater) {
  handle(IpcChannel.App_CheckForUpdate, () => updater.checkForUpdates())
  handle(IpcChannel.App_DownloadUpdate, () => updater.downloadUpdate())
  handle(IpcChannel.App_QuitAndInstall, (_e, payload?: { version?: string }) =>
    updater.quitAndInstall(payload?.version)
  )
  handle(IpcChannel.App_GetDownloadedInstallerInfo, () => updater.getDownloadedInstallerInfo())
  handle(IpcChannel.App_ConsumeFailedUpdateInstall, () => updater.consumeFailedInstallAttempt())
  handle(IpcChannel.App_SetAutoUpdate, (_e, enabled: boolean) => {
    updater.keepAutoDownloadOff()
    configManager.setAutoUpdate(enabled)
  })
  // Switching the test programme invalidates a download for the other channel.
  handle(IpcChannel.App_SetTestPlan, (_e, enabled: boolean) => {
    log.info(`set test plan: ${enabled}`)
    if (enabled === configManager.getTestPlan()) return
    updater.cancelDownload()
    configManager.setTestPlan(enabled)
  })
  handle(IpcChannel.App_SetTestChannel, (_e, channel: UpgradeChannel) => {
    log.info(`set test channel: ${channel}`)
    if (channel === configManager.getTestChannel()) return
    updater.cancelDownload()
    configManager.setTestChannel(channel)
  })
}

function registerPreferenceChannels() {
  handle(IpcChannel.App_SetLanguage, (_e, language) => {
    configManager.setLanguage(language)
  })
  handle(IpcChannel.App_SetEnableSpellCheck, (_e, enabled: boolean) => {
    for (const contents of webContents.getAllWebContents()) contents.session.setSpellCheckerEnabled(enabled)
  })
  handle(IpcChannel.App_SetSpellCheckLanguages, (_e, languages: string[]) => {
    if (languages.length === 0) return
    for (const win of BrowserWindow.getAllWindows()) win.webContents.session.setSpellCheckerLanguages(languages)
    configManager.set('spellCheckLanguages', languages)
  })
  handle(IpcChannel.App_SetLaunchOnBoot, (_e, enabled: boolean) => {
    appService.setAppLaunchOnBoot(enabled)
  })
  handle(IpcChannel.App_SetLaunchToTray, (_e, enabled: boolean) => configManager.setLaunchToTray(enabled))
  handle(IpcChannel.App_SetTray, (_e, enabled: boolean) => configManager.setTray(enabled))
  handle(IpcChannel.App_SetTrayOnClose, (_e, enabled: boolean) => configManager.setTrayOnClose(enabled))
  handle(IpcChannel.App_SetDisableHardwareAcceleration, (_e, disabled: boolean) => {
    configManager.setDisableHardwareAcceleration(disabled)
  })
  handle(IpcChannel.App_SetUseSystemTitleBar, (_e, enabled: boolean) => {
    configManager.setUseSystemTitleBar(enabled)
  })
  handle(IpcChannel.App_SetTheme, (_e, theme: ThemeMode) => {
    themeService.setTheme(theme)
  })

  handle(IpcChannel.Config_Get, (_e, key: string) => configManager.get(key))
  handle(IpcChannel.Config_Set, (_e, key: string, value: any, notify: boolean = false) => {
    configManager.set(key, value, notify)
    if (!notify) return
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send(IpcChannel.Config_Changed, key, value)
  })
}

function registerWindowStateChannels(mainWindow: BrowserWindow, app: Electron.App) {
  handle(IpcChannel.App_Reload, () => mainWindow.reload())
  handle(IpcChannel.App_Quit, () => app.quit())
  handle(IpcChannel.App_SetFullScreen, (_e, value: boolean) => {
    mainWindow.setFullScreen(value)
  })
  handle(IpcChannel.App_IsFullScreen, () => mainWindow.isFullScreen())
}

function registerDataFolderChannels(app: Electron.App) {
  handle(IpcChannel.App_Select, async (_e, options: Electron.OpenDialogOptions) => {
    try {
      const { canceled, filePaths } = await dialog.showOpenDialog(options)
      return canceled || filePaths.length === 0 ? null : filePaths[0]
    } catch (error) {
      log.error('Failed to select app data path:', error as Error)
      return null
    }
  })
  handle(IpcChannel.App_HasWritePermission, (_e, target: string) => hasWritePermission(target))
  handle(IpcChannel.App_ResolvePath, async (_e, target: string) => path.resolve(untildify(target)))
  handle(IpcChannel.App_IsPathInside, async (_e, child: string, parent: string) => isPathInside(child, parent))
  // Copy userData to a new location, skipping folders still held open by this process.
  handle(IpcChannel.App_Copy, async (_e, from: string, to: string, occupiedDirs: string[] = []) => {
    const skipped = occupiedDirs.map((dir) => path.resolve(dir))
    try {
      await fs.promises.cp(from, to, { recursive: true, filter: (src) => !skipped.some((dir) => src.startsWith(dir)) })
      return { success: true }
    } catch (error) {
      log.error('Failed to copy user data:', error as Error)
      return { success: false, error: errorMessage(error) }
    }
  })
  handle(IpcChannel.App_RelaunchApp, (_e, options?: Electron.RelaunchOptions) => {
    app.relaunch(relaunchOptions(options))
    app.exit(0)
  })
  handle(IpcChannel.App_GetDiskInfo, async (_e, dir: string) => {
    try {
      const { free, size } = await checkDiskSpace(dir)
      log.debug('disk space', { free, size })
      return { free, size }
    } catch (error) {
      log.error('check disk space error', error as Error)
      return null
    }
  })
}

function registerGitPathChannels() {
  handle(IpcChannel.System_CheckGitBash, () => {
    if (!isWin) return true
    try {
      const found = autoDiscoverGitBash()
      if (found) {
        log.info('Git Bash is available', { path: found })
        return true
      }
      log.warn('Git Bash not found. Please install Git for Windows from https://git-scm.com/downloads/win')
      return false
    } catch (error) {
      log.error('Unexpected error checking Git Bash', error as Error)
      return false
    }
  })
  handle(IpcChannel.System_GetGitBashPath, () =>
    isWin ? ((configManager.get(ConfigKeys.GitBashPath) as string | undefined) ?? null) : null
  )
  handle(IpcChannel.System_GetGitBashPathInfo, () => getGitBashPathInfo())
  handle(IpcChannel.System_GetGitPath, () => getGitPathInfo().path)
  handle(IpcChannel.System_GetGitPathInfo, () => getGitPathInfo())

  // A manual path is validated and stored with source 'manual'; clearing it re-runs auto-discovery.
  const pathSetter =
    (
      keys: { path: ConfigKeys; source: ConfigKeys },
      validate: (p: string) => string | null,
      rediscover: () => unknown
    ) =>
    (_e: Electron.IpcMainInvokeEvent, chosen: string | null) => {
      if (!chosen) {
        configManager.set(keys.path, null)
        configManager.set(keys.source, null)
        rediscover()
        return true
      }
      const valid = validate(chosen)
      if (!valid) return false
      configManager.set(keys.path, valid)
      configManager.set(keys.source, 'manual')
      return true
    }

  const setGitBashPath = pathSetter(
    { path: ConfigKeys.GitBashPath, source: ConfigKeys.GitBashPathSource },
    validateGitBashPath,
    autoDiscoverGitBash
  )
  handle(IpcChannel.System_SetGitBashPath, (event, chosen: string | null) =>
    isWin ? setGitBashPath(event, chosen) : false
  )
  handle(
    IpcChannel.System_SetGitPath,
    pathSetter({ path: ConfigKeys.GitPath, source: ConfigKeys.GitPathSource }, validateGitPath, autoDiscoverGit)
  )
}

function registerSystemChannels() {
  handle(IpcChannel.System_GetDeviceType, () => getDeviceType())
  handle(IpcChannel.System_GetHostname, () => getHostname())
  handle(IpcChannel.System_GetCpuName, () => getCpuName())
  handle(IpcChannel.System_ToggleDevTools, (event) => {
    BrowserWindow.fromWebContents(event.sender)?.webContents.toggleDevTools()
  })

  handle(IpcChannel.App_IsBinaryExist, (_e, name: string) => isBinaryExists(name))
  handle(IpcChannel.App_InstallUvBinary, () => runInstallScript('install-uv.js'))
  handle(IpcChannel.App_InstallBunBinary, () => runInstallScript('install-bun.js'))
  handle(IpcChannel.App_InstallOvmsBinary, () => runInstallScript('install-ovms.js'))

  handle(IpcChannel.Zip_Compress, (_e, text: string) => compress(text))
  handle(IpcChannel.Zip_Decompress, (_e, data: Buffer) => decompress(data))
  // Note the argument order differs between the two directions; it mirrors the preload API.
  handle(IpcChannel.Aes_Encrypt, (_e, text: string, secretKey: string, iv: string) => encrypt(text, secretKey, iv))
  handle(IpcChannel.Aes_Decrypt, (_e, encrypted: string, iv: string, secretKey: string) =>
    decrypt(encrypted, iv, secretKey)
  )
}

export function registerAppChannels(mainWindow: BrowserWindow, app: Electron.App): void {
  const updater = new AppUpdater()
  const notifier = new NotificationService()

  powerMonitorService.registerShutdownHandler(() => updater.cancelDownload())
  powerMonitorService.registerShutdownHandler(() => {
    const main = windowService.getMainWindow()
    if (main && !main.isDestroyed()) main.webContents.send(IpcChannel.App_SaveData)
  })
  updater.startBackgroundChecks()

  handle(IpcChannel.App_Info, () => describeApp(app))
  // Synchronous: the preload reads it before the renderer bundle loads.
  listen(IpcChannel.App_GetStartupLanguageSync, (event) => {
    event.returnValue = configManager.getStartupLanguagePreference()
  })
  handle(IpcChannel.App_Proxy, async (_e, proxy: string, bypassRules?: string) => {
    await proxyManager.configureProxy(toProxyConfig(proxy, bypassRules))
  })
  handle(IpcChannel.App_ReportStartupDiagnostics, (_e, snapshot: RendererStartupSnapshot) => {
    startupDiagnosticService.recordRendererStartup(snapshot)
  })
  handle(IpcChannel.Open_Website, (_e, url: string) => shell.openExternal(url))
  handle(IpcChannel.Open_Path, async (_e, target: string) => {
    await shell.openPath(target)
  })

  handle(IpcChannel.Notification_Send, async (event, notification: Notification) => {
    await notifier.sendNotification(notification, BrowserWindow.fromWebContents(event.sender))
  })

  registerUpdateChannels(updater)
  registerPreferenceChannels()
  registerWindowStateChannels(mainWindow, app)
  registerDataFolderChannels(app)
  registerGitPathChannels()
  registerSystemChannels()
}
