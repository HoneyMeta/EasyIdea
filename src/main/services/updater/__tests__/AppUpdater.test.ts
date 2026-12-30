import type * as NodeFs from 'node:fs'
import fs from 'node:fs'
import type * as NodeOs from 'node:os'
import os from 'node:os'
import type * as NodePath from 'node:path'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  const listeners = new Map<string, (...args: any[]) => void>()
  const updater = {
    logger: null as unknown,
    forceDevUpdateConfig: false,
    autoDownload: false,
    autoInstallOnAppQuit: false,
    requestHeaders: { Existing: 'header' } as Record<string, string>,
    channel: '',
    allowDowngrade: true,
    disableDifferentialDownload: true,
    currentVersion: '2.0.40',
    on: vi.fn((event: string, cb: (...args: any[]) => void) => listeners.set(event, cb)),
    setFeedURL: vi.fn(),
    checkForUpdates: vi.fn(),
    downloadUpdate: vi.fn(),
    quitAndInstall: vi.fn(),
    downloadedUpdateHelper: undefined as undefined | { file?: string }
  }
  const store = new Map<string, unknown>()
  const config = {
    getLanguage: vi.fn(() => 'en-US'),
    getAutoUpdate: vi.fn(() => true),
    getTestPlan: vi.fn(() => false),
    getTestChannel: vi.fn(() => undefined),
    getClientId: vi.fn(() => 'client-1'),
    get: vi.fn((key: string, fallback?: unknown) => (store.has(key) ? store.get(key) : fallback)),
    set: vi.fn((key: string, value: unknown) => store.set(key, value))
  }
  const send = vi.fn()
  return {
    listeners,
    updater,
    store,
    config,
    send,
    app: { isPackaged: true, isQuitting: false, getVersion: vi.fn(() => '2.0.40'), getPath: vi.fn(() => '/x/app.exe') },
    fetch: vi.fn(),
    country: vi.fn(async () => 'US')
  }
})

// The shared main-process setup stubs these; installer bookkeeping needs real files.
vi.mock('node:fs', async () => {
  const actual = await vi.importActual<typeof NodeFs>('node:fs')
  return { ...actual, default: actual }
})
vi.mock('node:os', async () => {
  const actual = await vi.importActual<typeof NodeOs>('node:os')
  return { ...actual, default: actual }
})
vi.mock('node:path', async () => {
  const actual = await vi.importActual<typeof NodePath>('node:path')
  return { ...actual, default: actual }
})
vi.mock('electron-updater', () => ({ autoUpdater: h.updater }))
vi.mock('electron', () => ({ app: h.app, net: { fetch: h.fetch } }))
vi.mock('@main/constant', () => ({ isWin: false }))
vi.mock('@main/utils/ipService', () => ({ getIpCountry: h.country }))
vi.mock('@main/utils/systemInfo', () => ({ generateUserAgent: () => 'ua-test' }))
vi.mock('../../ConfigManager', () => ({ configManager: h.config }))
vi.mock('../../WindowService', () => ({
  windowService: { getMainWindow: () => ({ webContents: { send: h.send } }) }
}))

import { IpcChannel } from '@shared/IpcChannel'

import AppUpdater from '../AppUpdater'

const manifest = {
  lastUpdated: '2026-11-01',
  versions: {
    '2.0.46': {
      minCompatibleVersion: '2.0.0',
      description: '',
      channels: {
        latest: {
          version: '2.0.46',
          feedUrls: { github: 'https://feed.example/gh/', gitcode: 'https://feed.example/cn' }
        },
        rc: null,
        beta: null
      }
    }
  }
}

const manifestResponse = () => ({ ok: true, json: async () => manifest })

const available = (version = '2.0.46', releaseNotes: string | null = null) => ({
  isUpdateAvailable: true,
  updateInfo: { version, files: [], path: '', sha512: '', releaseDate: '', releaseNotes }
})

describe('AppUpdater', () => {
  let tmp: string

  beforeEach(() => {
    vi.clearAllMocks()
    h.listeners.clear()
    h.store.clear()
    h.updater.downloadedUpdateHelper = undefined
    h.app.getVersion.mockReturnValue('2.0.40')
    h.config.getLanguage.mockReturnValue('en-US')
    h.config.getAutoUpdate.mockReturnValue(true)
    h.fetch.mockResolvedValue(manifestResponse())
    h.country.mockResolvedValue('US')
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ei-updater-'))
  })

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  describe('setup', () => {
    it('turns off electron-updater auto download/install and adds client headers', () => {
      new AppUpdater()
      expect(h.updater.autoDownload).toBe(false)
      expect(h.updater.autoInstallOnAppQuit).toBe(false)
      expect(h.updater.forceDevUpdateConfig).toBe(false)
      expect(h.updater.requestHeaders).toMatchObject({
        Existing: 'header',
        'User-Agent': 'ua-test',
        'X-Client-Id': 'client-1',
        'Cache-Control': 'no-cache'
      })
    })

    it('forwards updater events to the main window with localized notes', () => {
      h.config.getLanguage.mockReturnValue('zh-CN')
      new AppUpdater()
      const notes = '<!--LANG:en-->EN<!--LANG:zh-CN-->中文<!--LANG:END-->'

      h.listeners.get('update-available')!({ version: '2.0.46', releaseNotes: notes })
      h.listeners.get('update-not-available')!()
      h.listeners.get('download-progress')!({ percent: 50 })
      h.listeners.get('update-downloaded')!({ version: '2.0.46', releaseNotes: notes })
      const failure = new Error('boom')
      h.listeners.get('error')!(failure)

      expect(h.send.mock.calls).toEqual([
        [IpcChannel.UpdateAvailable, { version: '2.0.46', releaseNotes: '中文' }],
        [IpcChannel.UpdateNotAvailable],
        [IpcChannel.DownloadProgress, { percent: 50 }],
        [IpcChannel.UpdateDownloaded, { version: '2.0.46', releaseNotes: '中文' }],
        [IpcChannel.UpdateError, failure]
      ])
    })
  })

  describe('checkForUpdates', () => {
    it('uses the manifest feed for the mirror and returns localized info', async () => {
      h.config.getLanguage.mockReturnValue('zh-CN')
      h.updater.checkForUpdates.mockResolvedValue(
        available('2.0.46', '<!--LANG:en-->EN<!--LANG:zh-CN-->中<!--LANG:END-->')
      )
      const updater = new AppUpdater()

      const result = await updater.checkForUpdates()

      expect(h.fetch).toHaveBeenCalledWith(
        'https://officialsite.honeymeta.com/EasyIdeaUpdate.json',
        expect.objectContaining({
          headers: expect.objectContaining({ Accept: 'application/json', 'X-Client-Id': 'client-1' })
        })
      )
      expect(h.updater.setFeedURL).toHaveBeenCalledWith({
        provider: 'generic',
        url: 'https://feed.example/gh',
        channel: 'latest',
        useMultipleRangeRequest: true
      })
      expect(h.updater.channel).toBe('latest')
      expect(h.updater.allowDowngrade).toBe(false)
      expect(h.updater.disableDifferentialDownload).toBe(false)
      expect(result.updateInfo?.releaseNotes).toBe('中')
    })

    it('picks the gitcode feed for users in China', async () => {
      h.country.mockResolvedValue('CN')
      h.updater.checkForUpdates.mockResolvedValue({ isUpdateAvailable: false })
      await new AppUpdater().checkForUpdates()
      expect(h.updater.setFeedURL).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://feed.example/cn' }))
    })

    it.each([
      ['an HTTP error', () => h.fetch.mockResolvedValue({ ok: false, status: 404 })],
      ['a network error', () => h.fetch.mockRejectedValue(new Error('offline'))]
    ])('falls back to the production feed after %s', async (_label, breakFetch) => {
      breakFetch()
      h.updater.checkForUpdates.mockResolvedValue({ isUpdateAvailable: false })
      await new AppUpdater().checkForUpdates()
      expect(h.updater.setFeedURL).toHaveBeenCalledWith(
        expect.objectContaining({ url: 'https://releases.honeymeta.com', channel: 'latest' })
      )
    })

    it('does not check at all when an old version has no safe route', async () => {
      h.app.getVersion.mockReturnValue('1.6.0')
      h.fetch.mockRejectedValue(new Error('offline'))
      const result = await new AppUpdater().checkForUpdates()
      expect(h.updater.checkForUpdates).not.toHaveBeenCalled()
      expect(result).toEqual({ currentVersion: '1.6.0', updateInfo: null })
    })

    it('reports no update when none is available', async () => {
      h.updater.checkForUpdates.mockResolvedValue({ isUpdateAvailable: false, updateInfo: { version: '2.0.40' } })
      const result = await new AppUpdater().checkForUpdates()
      expect(result.updateInfo).toBeNull()
    })
  })

  describe('downloadUpdate', () => {
    it('starts one download even when asked twice', async () => {
      h.updater.checkForUpdates.mockResolvedValue(available())
      h.updater.downloadUpdate.mockReturnValue(new Promise(() => undefined))
      const updater = new AppUpdater()

      expect(await updater.downloadUpdate()).toBe(true)
      expect(await updater.downloadUpdate()).toBe(true)
      expect(h.updater.downloadUpdate).toHaveBeenCalledTimes(1)
      expect(h.send).toHaveBeenCalledWith(IpcChannel.DownloadUpdate)
    })

    it('allows a new download once the previous one is cancelled', async () => {
      h.updater.checkForUpdates.mockResolvedValue(available())
      h.updater.downloadUpdate.mockReturnValue(new Promise(() => undefined))
      const updater = new AppUpdater()

      await updater.downloadUpdate()
      updater.cancelDownload()
      await updater.downloadUpdate()
      expect(h.updater.downloadUpdate).toHaveBeenCalledTimes(2)
    })

    it('returns false when the check finds nothing', async () => {
      h.updater.checkForUpdates.mockResolvedValue({ isUpdateAvailable: false })
      expect(await new AppUpdater().downloadUpdate()).toBe(false)
      expect(h.updater.downloadUpdate).not.toHaveBeenCalled()
    })
  })

  describe('background checks', () => {
    it('downloads what the check finds when auto update is on', async () => {
      h.updater.checkForUpdates.mockResolvedValue(available())
      h.updater.downloadUpdate.mockResolvedValue([])
      await new AppUpdater().runBackgroundCheck()
      expect(h.updater.downloadUpdate).toHaveBeenCalledTimes(1)
    })

    it('does nothing when auto update is off', async () => {
      h.config.getAutoUpdate.mockReturnValue(false)
      await new AppUpdater().runBackgroundCheck()
      expect(h.updater.checkForUpdates).not.toHaveBeenCalled()
    })

    it('leaves an update that is already downloaded alone', async () => {
      h.updater.checkForUpdates.mockResolvedValue(available())
      h.updater.downloadUpdate.mockResolvedValue([])
      const updater = new AppUpdater()
      await updater.runBackgroundCheck()
      h.listeners.get('update-downloaded')!(available().updateInfo)
      await updater.runBackgroundCheck()
      expect(h.updater.checkForUpdates).toHaveBeenCalledTimes(1)
      // asking on the About page still checks
      await updater.checkForUpdates()
      expect(h.updater.checkForUpdates).toHaveBeenCalledTimes(2)
    })

    it('runs soon after the start and then on the interval', async () => {
      vi.useFakeTimers()
      try {
        h.updater.checkForUpdates.mockResolvedValue({ isUpdateAvailable: false })
        const updater = new AppUpdater()
        const run = vi.spyOn(updater, 'runBackgroundCheck')
        updater.startBackgroundChecks(100, 1000)
        updater.startBackgroundChecks(100, 1000)
        await vi.advanceTimersByTimeAsync(150)
        expect(run).toHaveBeenCalledTimes(1)
        updater.startBackgroundChecks(100, 1000)
        await vi.advanceTimersByTimeAsync(2000)
        expect(run).toHaveBeenCalledTimes(3)
      } finally {
        vi.useRealTimers()
      }
    })
  })

  describe('install attempts', () => {
    const installer = () => {
      const file = path.join(tmp, 'EasyIdea-Setup-2.0.46.exe')
      fs.writeFileSync(file, 'x')
      return file
    }

    it('remembers the attempt and quits through electron-updater', async () => {
      const file = installer()
      h.updater.downloadedUpdateHelper = { file }
      const updater = new AppUpdater()

      updater.quitAndInstall('2.0.46')
      await new Promise((resolve) => setImmediate(resolve))

      expect(h.store.get('updateInstallAttempt')).toEqual({
        attemptedAt: expect.any(Number),
        installerPath: file,
        sourceVersion: '2.0.40',
        targetVersion: '2.0.46'
      })
      expect(h.app.isQuitting).toBe(true)
      expect(h.updater.quitAndInstall).toHaveBeenCalledWith(false, false)
    })

    it('stays open when the installer then reports an error', async () => {
      h.updater.downloadedUpdateHelper = { file: installer() }
      h.app.isQuitting = false
      const updater = new AppUpdater()

      updater.quitAndInstall('2.0.46')
      await new Promise((resolve) => setImmediate(resolve))
      expect(h.app.isQuitting).toBe(true)
      const rejected = new Error('Code signature at URL did not pass validation')
      h.listeners.get('error')?.(rejected)

      expect(h.app.isQuitting).toBe(false)
      expect(h.send).toHaveBeenCalledWith(IpcChannel.UpdateError, rejected)
    })

    it('leaves quitting alone for an error outside an install', () => {
      h.app.isQuitting = true
      new AppUpdater()

      h.listeners.get('error')?.(new Error('offline'))

      expect(h.app.isQuitting).toBe(true)
      h.app.isQuitting = false
    })

    it('reports a failed attempt once', () => {
      const file = installer()
      h.store.set('updateInstallAttempt', {
        attemptedAt: 1,
        installerPath: file,
        sourceVersion: '2.0.40',
        targetVersion: '2.0.46'
      })
      const updater = new AppUpdater()

      expect(updater.consumeFailedInstallAttempt()).toMatchObject({ targetVersion: '2.0.46' })
      expect(updater.consumeFailedInstallAttempt()).toBeNull()
    })

    it('drops the record once the target version is running', () => {
      h.app.getVersion.mockReturnValue('2.0.46')
      h.store.set('updateInstallAttempt', {
        attemptedAt: 1,
        installerPath: 'x',
        sourceVersion: '2.0.40',
        targetVersion: '2.0.46'
      })
      new AppUpdater()
      expect(h.store.get('updateInstallAttempt')).toBeNull()
    })

    it('does not report an attempt whose installer is gone', () => {
      h.store.set('updateInstallAttempt', {
        attemptedAt: 1,
        installerPath: path.join(tmp, 'missing.exe'),
        sourceVersion: '2.0.40',
        targetVersion: '2.0.46'
      })
      expect(new AppUpdater().consumeFailedInstallAttempt()).toBeNull()
    })

    it('finds the downloaded installer from this session or from the stored attempt', async () => {
      const file = installer()
      h.updater.checkForUpdates.mockResolvedValue(available('2.0.46'))
      h.updater.downloadedUpdateHelper = { file }
      const updater = new AppUpdater()
      expect(updater.getDownloadedInstallerInfo()).toBeNull()

      await updater.checkForUpdates()
      expect(updater.getDownloadedInstallerInfo()).toEqual({ installerPath: file, version: '2.0.46' })

      h.updater.downloadedUpdateHelper = undefined
      const fresh = new AppUpdater()
      h.store.set('updateInstallAttempt', {
        attemptedAt: 1,
        installerPath: file,
        sourceVersion: '2.0.40',
        targetVersion: '2.0.46'
      })
      expect(fresh.getDownloadedInstallerInfo()).toEqual({ installerPath: file, version: '2.0.46' })
    })
  })
})
