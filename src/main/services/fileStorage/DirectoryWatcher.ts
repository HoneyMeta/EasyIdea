/**
 * Watches one folder tree for the file tree panels and reports changes to the window that asked.
 *
 * - File events are debounced (only the last one in a burst is sent); folder events go out at once.
 * - Only listed extensions are reported (all, when the list is empty).
 * - While paused nothing is sent; resuming sends one 'refresh' so the tree reloads.
 * - Running out of watch handles (EMFILE/ENFILE/ENOSPC) triggers a delayed restart.
 */
import fs from 'node:fs'
import path from 'node:path'

import { loggerService } from '@logger'
import type { FSWatcher } from 'chokidar'
import chokidar from 'chokidar'

const log = loggerService.withContext('FileWatcher')

const WATCH_DEFAULTS = {
  watchExtensions: ['.md', '.markdown', '.txt'],
  ignoredPatterns: [/(^|[/\\])\../, '**/node_modules/**', '**/.git/**', '**/*.tmp', '**/*.temp', '**/.DS_Store'] as (
    | string
    | RegExp
  )[],
  debounceMs: 1000,
  maxDepth: 10,
  usePolling: false,
  retryOnError: true,
  retryDelayMs: 5000,
  stabilityThreshold: 500,
  /** Renderer channel the events are sent on. */
  eventChannel: 'file-change'
}

/** Watch options as the renderer sends them; anything left out takes the default above. */
export type WatchSettings = Partial<typeof WATCH_DEFAULTS>

const FS_EVENTS = ['add', 'change', 'unlink', 'addDir', 'unlinkDir'] as const
const RECOVERABLE_CODES = ['EMFILE', 'ENFILE', 'ENOSPC']

export class DirectoryWatcher {
  private watcher?: FSWatcher
  private recipient?: Electron.WebContents
  private root?: string
  private settings = WATCH_DEFAULTS
  private debounce?: NodeJS.Timeout
  private paused = false

  async watch(recipient: Electron.WebContents, dirPath: string, overrides?: WatchSettings): Promise<void> {
    // New settings apply even when the same folder is already watched.
    this.settings = { ...WATCH_DEFAULTS, ...overrides }
    try {
      const root = this.validatedRoot(dirPath)
      if (this.watcher && this.root === root) {
        this.recipient = recipient
        log.debug('Already watching directory, updated sender', { path: root })
        return
      }

      await this.stop()
      log.info('Starting file watcher', {
        path: root,
        config: {
          extensions: this.settings.watchExtensions,
          debounceMs: this.settings.debounceMs,
          maxDepth: this.settings.maxDepth
        }
      })
      this.root = root
      this.recipient = recipient
      this.watcher = this.createWatcher(root)
      log.info('File watcher started successfully')
    } catch (error) {
      log.error('Failed to start file watcher', error as Error)
      this.forgetTarget()
      throw error
    }
  }

  async stop(): Promise<void> {
    const active = this.watcher
    this.watcher = undefined
    try {
      if (active) {
        log.info('Stopping file watcher', { path: this.root })
        await active.close()
      }
    } catch (error) {
      log.error('Failed to stop file watcher', error as Error)
    } finally {
      this.forgetTarget()
    }
  }

  pause(): void {
    if (!this.watcher) return
    this.paused = true
    this.cancelDebounce()
  }

  resume(): void {
    if (!this.watcher || !this.root) return
    this.paused = false
    this.deliver('refresh', this.root)
  }

  // -------------------------------------------------------------------------

  private validatedRoot(dirPath: string): string {
    if (!dirPath?.trim()) throw new Error('Directory path is required')
    const root = path.resolve(dirPath.trim())
    if (!fs.existsSync(root)) throw new Error(`Directory does not exist: ${root}`)
    if (!fs.statSync(root).isDirectory()) throw new Error(`Path is not a directory: ${root}`)
    return root
  }

  private createWatcher(root: string): FSWatcher {
    const s = this.settings
    const watcher = chokidar.watch(root, {
      ignored: s.ignoredPatterns,
      persistent: true,
      ignoreInitial: true,
      depth: s.maxDepth,
      usePolling: s.usePolling,
      awaitWriteFinish: { stabilityThreshold: s.stabilityThreshold, pollInterval: 100 },
      alwaysStat: false,
      atomic: true
    })
    for (const kind of FS_EVENTS) {
      watcher.on(kind, (changed: string) => this.onChange(kind, changed))
    }
    watcher.on('error', (error: unknown) => {
      log.error('File watcher error', { error: error as Error, path: root })
      if (this.settings.retryOnError) this.restartLater(error as Error)
    })
    watcher.on('ready', () => log.debug('File watcher ready', { path: root }))
    return watcher
  }

  private onChange(kind: string, changed: string): void {
    if (this.paused) return
    if (!kind.endsWith('Dir') && !this.isWatchedExtension(changed)) return

    if (kind === 'addDir' || kind === 'unlinkDir') {
      this.deliver(kind, changed)
      return
    }
    this.cancelDebounce()
    this.debounce = setTimeout(() => {
      this.debounce = undefined
      this.deliver(kind, changed)
    }, this.settings.debounceMs)
  }

  private isWatchedExtension(file: string): boolean {
    const wanted = this.settings.watchExtensions
    return !wanted || wanted.length === 0 || wanted.includes(path.extname(file).toLowerCase())
  }

  private deliver(eventType: string, filePath: string): void {
    const recipient = this.recipient
    if (!recipient || recipient.isDestroyed()) {
      log.warn('Sender destroyed, stopping watcher')
      void this.stop()
      return
    }
    try {
      recipient.send(this.settings.eventChannel, { eventType, filePath, watchPath: this.root })
    } catch (error) {
      log.error('Failed to send notification', error as Error)
    }
  }

  private restartLater(error: Error): void {
    const recoverable = RECOVERABLE_CODES.some((code) => error.message.includes(code))
    if (!recoverable || !this.root || !this.recipient || this.recipient.isDestroyed()) return

    log.warn('Attempting restart due to recoverable error', { error: error.message })
    setTimeout(async () => {
      const { root, recipient, settings } = this
      if (!root || !recipient || recipient.isDestroyed()) return
      // Close the failed watcher first, otherwise watch() would see the same folder and keep it.
      await this.stop()
      await this.watch(recipient, root, settings).catch((retryError) =>
        log.error('Restart failed', retryError as Error)
      )
    }, this.settings.retryDelayMs)
  }

  private cancelDebounce(): void {
    if (this.debounce) clearTimeout(this.debounce)
    this.debounce = undefined
  }

  /** Drops the folder and recipient (the paused flag is kept until resume). */
  private forgetTarget(): void {
    this.root = undefined
    this.recipient = undefined
    this.cancelDebounce()
  }
}
