/**
 * In-app updates on top of electron-updater.
 *
 * - Nothing downloads or installs by itself: the renderer (or the background check, when the user
 *   enabled auto update) asks for a check, then a download, then quit-and-install.
 * - Before every check the feed is chosen from the remote update manifest (see feedRoute.ts), with a
 *   fixed production feed as fallback for versions new enough to take it.
 * - Each install attempt is remembered in the config store so that, after a failed NSIS install, the
 *   renderer can offer the downloaded installer again on next start.
 *
 * Renderer events: UpdateAvailable / UpdateDownloaded (UpdateInfo with localized notes),
 * UpdateNotAvailable, DownloadProgress (ProgressInfo), DownloadUpdate (download started), UpdateError.
 */
import fs from 'node:fs'
import path from 'node:path'

import { loggerService } from '@logger'
import { isWin } from '@main/constant'
import { getIpCountry } from '@main/utils/ipService'
import { generateUserAgent } from '@main/utils/systemInfo'
import { UpdateConfigUrl, UpdateMirror, UpgradeChannel } from '@shared/config/constant'
import { IpcChannel } from '@shared/IpcChannel'
import type { UpdateInfo } from 'builder-util-runtime'
import { CancellationToken } from 'builder-util-runtime'
import { app, net } from 'electron'
import type { AppUpdater as ElectronAppUpdater, Logger, NsisUpdater, UpdateCheckResult } from 'electron-updater'
import { autoUpdater } from 'electron-updater'
import semver from 'semver'

import { configManager } from '../ConfigManager'
import { windowService } from '../WindowService'
import {
  fallbackFeedFor,
  genericFeedOptions,
  resolveRoute,
  testProgrammeChannel,
  type UpdateManifest
} from './feedRoute'
import { localizeUpdateInfo } from './releaseNotes'

const log = loggerService.withContext('AppUpdater')

/** ConfigManager key; the value shape is part of the stored-data contract. */
const INSTALL_ATTEMPT_KEY = 'updateInstallAttempt'
/** The first background check comes soon after the start, the next ones a few hours apart. */
const FIRST_BACKGROUND_CHECK_MS = 2 * 60 * 1000
const BACKGROUND_CHECK_INTERVAL_MS = 3 * 60 * 60 * 1000

export interface UpdateInstallAttempt {
  attemptedAt: number
  installerPath: string
  sourceVersion: string
  targetVersion: string
}

export interface UpdateCheckOutcome {
  currentVersion: unknown
  updateInfo: UpdateInfo | null
}

/** The Windows portable build cannot update itself. */
const isPortableBuild = () => isWin && 'PORTABLE_EXECUTABLE_DIR' in process.env

function notifyRenderer(channel: IpcChannel, payload?: unknown): void {
  const target = windowService.getMainWindow()
  if (payload === undefined) target?.webContents.send(channel)
  else target?.webContents.send(channel, payload)
}

/** Headers sent with the manifest request and with every electron-updater request. */
function clientHeaders(): Record<string, string> {
  return {
    'User-Agent': generateUserAgent(),
    'X-Client-Id': configManager.getClientId(),
    'Cache-Control': 'no-cache'
  }
}

export default class AppUpdater {
  /** The electron-updater singleton (exposed for tests). */
  readonly updater: ElectronAppUpdater = autoUpdater
  private cancelToken = new CancellationToken()
  private lastCheck: UpdateCheckResult | null = null
  private pendingDownload: Promise<unknown> | null = null
  private backgroundTimer: NodeJS.Timeout | null = null
  private backgroundCheckBusy = false
  /** An update is on disk and waits for the user to install it. */
  private updateReady = false
  /** quitAndInstall was asked for and the installer has not taken over (or failed) yet. */
  private installRequested = false

  constructor() {
    const updater = this.updater
    updater.logger = log as Logger
    updater.forceDevUpdateConfig = !app.isPackaged
    updater.autoDownload = false
    updater.autoInstallOnAppQuit = false
    updater.requestHeaders = { ...updater.requestHeaders, ...clientHeaders() }
    if (isWin) {
      ;(updater as NsisUpdater).installDirectory = path.dirname(app.getPath('exe'))
    }

    updater.on('error', (error) => {
      this.pendingDownload = null
      if (this.installRequested) {
        // the installer refused the update (Squirrel.Mac) or did not start (NSIS): the app keeps running,
        // so closing its windows must not quit it as if the install were under way
        this.installRequested = false
        app.isQuitting = false
      }
      log.error('update error', error as Error)
      notifyRenderer(IpcChannel.UpdateError, error)
    })
    updater.on('update-available', (info: UpdateInfo) => {
      log.info('update available', info)
      notifyRenderer(IpcChannel.UpdateAvailable, this.localize(info))
    })
    updater.on('update-not-available', () => notifyRenderer(IpcChannel.UpdateNotAvailable))
    updater.on('download-progress', (progress) => notifyRenderer(IpcChannel.DownloadProgress, progress))
    updater.on('update-downloaded', (info: UpdateInfo) => {
      this.pendingDownload = null
      this.updateReady = true
      const localized = this.localize(info)
      notifyRenderer(IpcChannel.UpdateDownloaded, localized)
      log.info('update downloaded', localized)
    })

    this.forgetAttemptIfInstalled()
  }

  // ---------------------------------------------------------------- checking

  async checkForUpdates(): Promise<UpdateCheckOutcome> {
    if (isPortableBuild()) {
      return { currentVersion: app.getVersion(), updateInfo: null }
    }

    try {
      await this.chooseFeed()
      this.lastCheck = await this.updater.checkForUpdates()
      const found = this.lastCheck?.isUpdateAvailable ? this.lastCheck.updateInfo : null
      log.info(
        `update check result: ${this.lastCheck?.isUpdateAvailable}, channel: ${this.updater.channel}, currentVersion: ${this.updater.currentVersion}`
      )
      return { currentVersion: this.updater.currentVersion, updateInfo: found ? this.localize(found) : null }
    } catch (error) {
      log.error('Failed to check for update:', error as Error)
      return { currentVersion: app.getVersion(), updateInfo: null }
    }
  }

  /**
   * Shortly after the start and then every few hours, when auto update is on: check, and start downloading
   * whatever was found. Overlapping runs are skipped, and nothing is checked once an update is downloaded.
   */
  startBackgroundChecks(
    firstMs: number = FIRST_BACKGROUND_CHECK_MS,
    intervalMs: number = BACKGROUND_CHECK_INTERVAL_MS
  ): void {
    if (this.backgroundTimer) return
    this.backgroundTimer = setTimeout(() => {
      void this.runBackgroundCheck()
      this.backgroundTimer = setInterval(() => void this.runBackgroundCheck(), intervalMs)
    }, firstMs)
  }

  async runBackgroundCheck(): Promise<void> {
    if (this.backgroundCheckBusy) {
      log.info('Skip auto update check because a previous check is still running')
      return
    }
    if (!configManager.getAutoUpdate()) {
      log.info('Skip auto update check because auto update is disabled')
      return
    }
    if (this.updateReady) {
      log.info('Skip auto update check because an update is already downloaded')
      return
    }

    this.backgroundCheckBusy = true
    try {
      const { updateInfo } = await this.checkForUpdates()
      if (updateInfo) {
        log.info('Auto update found; starting background download', { version: updateInfo.version })
        await this.downloadUpdate()
      }
    } catch (error) {
      log.error('Auto update check failed', error as Error)
    } finally {
      this.backgroundCheckBusy = false
    }
  }

  // ------------------------------------------------------------- downloading

  /** Start downloading the update found by the last check (checking first if needed). */
  async downloadUpdate(): Promise<boolean> {
    if (isPortableBuild()) return false

    if (this.pendingDownload) {
      log.info('downloadUpdate skipped because download is already in progress')
      return true
    }

    if (!this.lastCheck?.isUpdateAvailable) await this.checkForUpdates()
    if (!this.lastCheck?.isUpdateAvailable) {
      log.warn('downloadUpdate skipped because no update is available')
      return false
    }

    log.info('downloadUpdate triggered manually', {
      version: this.lastCheck.updateInfo?.version,
      currentVersion: this.updater.currentVersion
    })
    notifyRenderer(IpcChannel.DownloadUpdate)

    const download: Promise<unknown> = this.updater
      .downloadUpdate(this.cancelToken)
      .catch((error) => log.error('Failed to download update:', error as Error))
      .finally(() => {
        if (this.pendingDownload === download) this.pendingDownload = null
      })
    this.pendingDownload = download
    return true
  }

  cancelDownload(): void {
    this.cancelToken.cancel()
    this.cancelToken = new CancellationToken()
    this.pendingDownload = null
    if (this.updater.autoDownload) {
      this.lastCheck?.cancellationToken?.cancel()
    }
  }

  /** The auto-update setting only gates the background check; electron-updater itself never auto-downloads. */
  keepAutoDownloadOff(): void {
    this.updater.autoDownload = false
    this.updater.autoInstallOnAppQuit = false
  }

  // -------------------------------------------------------------- installing

  quitAndInstall(targetVersion?: string): void {
    this.rememberAttempt(targetVersion)
    const silent = false
    const relaunchAfterInstall = isWin
    log.info('quitAndInstall requested', { isSilent: silent, isForceRunAfter: relaunchAfterInstall })
    this.installRequested = true
    app.isQuitting = true
    setImmediate(() => this.updater.quitAndInstall(silent, relaunchAfterInstall))
  }

  /** The installer on disk: from this session's download, else from the last remembered attempt. */
  getDownloadedInstallerInfo(): { installerPath: string; version: string } | null {
    const installerPath = this.installerOnDisk()
    const version = this.lastCheck?.updateInfo?.version?.trim()
    if (installerPath && version && fs.existsSync(installerPath)) {
      return { installerPath, version }
    }

    const attempt = this.readAttempt()
    if (attempt && fs.existsSync(attempt.installerPath)) {
      return { installerPath: attempt.installerPath, version: attempt.targetVersion }
    }
    return null
  }

  /**
   * Hand the renderer an install attempt that did not take effect (we are still below its target and
   * the installer still exists). The record is cleared either way, so it is reported at most once.
   */
  consumeFailedInstallAttempt(): UpdateInstallAttempt | null {
    const attempt = this.readAttempt()
    if (!attempt) return null
    this.writeAttempt(null)
    const stillOld = semver.lt(app.getVersion(), attempt.targetVersion)
    return stillOld && fs.existsSync(attempt.installerPath) ? attempt : null
  }

  // ----------------------------------------------------------------- private

  private localize(info: UpdateInfo): UpdateInfo {
    return localizeUpdateInfo(info, () => configManager.getLanguage())
  }

  /** Point electron-updater at the right channel and feed for this install. */
  private async chooseFeed(): Promise<void> {
    const currentVersion = app.getVersion()
    const testPlan = configManager.getTestPlan()
    const wanted = testPlan
      ? testProgrammeChannel(currentVersion, configManager.getTestChannel())
      : UpgradeChannel.LATEST
    const country = await getIpCountry()
    const mirror = country.toLowerCase() === 'cn' ? UpdateMirror.GITCODE : UpdateMirror.GITHUB
    log.info(
      `Setting feed URL for version ${currentVersion}, testPlan: ${testPlan}, requested channel: ${wanted}, mirror: ${mirror} (IP country: ${country})`
    )

    const manifest = await this.fetchManifest(mirror)
    const route = manifest ? resolveRoute(currentVersion, wanted, manifest) : null
    if (route) {
      const feedUrl = route.config.feedUrls[mirror]
      log.info(`Using config-based feed URL: ${feedUrl} for channel ${route.channel} (requested: ${wanted})`)
      this.useFeed(route.channel, feedUrl)
      return
    }

    const fallback = fallbackFeedFor(currentVersion)
    if (!fallback) {
      throw new Error(
        `No safe fallback update route available for current version ${currentVersion}. Update config is required to avoid incompatible upgrades.`
      )
    }
    log.warn(`No compatible update config, using fallback feed ${fallback} for currentVersion: ${currentVersion}`)
    this.useFeed(UpgradeChannel.LATEST, fallback)
  }

  private useFeed(channel: UpgradeChannel, feedUrl: string): void {
    this.updater.channel = channel
    this.updater.setFeedURL(genericFeedOptions(channel, feedUrl))
    this.updater.allowDowngrade = false
    this.updater.disableDifferentialDownload = false
  }

  private async fetchManifest(mirror: UpdateMirror): Promise<UpdateManifest | null> {
    const url = mirror === UpdateMirror.GITCODE ? UpdateConfigUrl.GITCODE : UpdateConfigUrl.GITHUB
    try {
      log.info(`Fetching update config from ${url} (mirror: ${mirror})`)
      const response = await net.fetch(url, { headers: { ...clientHeaders(), Accept: 'application/json' } })
      if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`)
      const manifest = (await response.json()) as UpdateManifest
      log.info(`Update config fetched successfully, last updated: ${manifest.lastUpdated}`)
      return manifest
    } catch (error) {
      log.error('Failed to fetch update config:', error as Error)
      return null
    }
  }

  /** electron-updater keeps the installer path in internal fields that differ per platform updater. */
  private installerOnDisk(): string | null {
    const internals = this.updater as unknown as {
      installerPath?: unknown
      downloadedUpdateHelper?: { file?: unknown }
    }
    const candidate = internals.installerPath || internals.downloadedUpdateHelper?.file
    return typeof candidate === 'string' && candidate.trim() ? candidate : null
  }

  private rememberAttempt(targetVersion?: string): void {
    const installerPath = this.installerOnDisk()
    const target = targetVersion?.trim() || this.lastCheck?.updateInfo?.version?.trim()
    if (!installerPath || !target) return
    this.writeAttempt({
      attemptedAt: Date.now(),
      installerPath,
      sourceVersion: app.getVersion(),
      targetVersion: target
    })
  }

  /** Once the app runs the target version (or newer), the attempt record is no longer needed. */
  private forgetAttemptIfInstalled(): void {
    const attempt = this.readAttempt()
    if (attempt && semver.gte(app.getVersion(), attempt.targetVersion)) this.writeAttempt(null)
  }

  private readAttempt(): UpdateInstallAttempt | null {
    return configManager.get<UpdateInstallAttempt | null>(INSTALL_ATTEMPT_KEY, null)
  }

  private writeAttempt(attempt: UpdateInstallAttempt | null): void {
    configManager.set(INSTALL_ATTEMPT_KEY, attempt)
  }
}
