/**
 * Electron wiring for "open a .docx with EasyIdea" requests: validates paths on disk, pushes them to
 * the main window's renderer (IpcChannel.DocxOpen_Request) once it has consumed the queue, and brings
 * the main window to the front. See DocxOpenRequestQueue for the ordering rules.
 */
import fs from 'node:fs'

import { loggerService } from '@logger'
import { IpcChannel } from '@shared/IpcChannel'
import { app, type WebContents, webContents as electronWebContents } from 'electron'

import { extractDocxPathsFromArgv, isDocxCandidateName, leadingNonDocumentArgCount } from '../utils/docxOpenArgs'
import { DocxOpenRequestQueue } from './DocxOpenRequestQueue'
import { windowService } from './WindowService'

const logger = loggerService.withContext('DocxOpenRequestService')

function validateDocxFile(filePath: string): string | null {
  if (!isDocxCandidateName(filePath)) return null
  try {
    return fs.statSync(filePath).isFile() ? filePath : null
  } catch {
    return null
  }
}

function revealMainWindow(): void {
  if (!app.isReady()) return
  const mainWindow = windowService.getMainWindow()
  if (!mainWindow || mainWindow.isDestroyed()) {
    // macOS keeps running without windows; the new window's renderer consumes the queue on mount
    windowService.createMainWindow()
    return
  }
  windowService.showMainWindow()
}

function deliverToRenderer(targetId: number, paths: string[]): boolean {
  const target = electronWebContents.fromId(targetId)
  // no isLoading() check: it is also true while an iframe loads; reloads detach the target instead
  if (!target || target.isDestroyed()) return false
  target.send(IpcChannel.DocxOpen_Request, paths)
  return true
}

class DocxOpenRequestService {
  private readonly queue = new DocxOpenRequestQueue({
    validate: validateDocxFile,
    deliver: deliverToRenderer,
    reveal: revealMainWindow
  })
  private readonly watchedTargets = new Set<number>()

  /** Cold start (process.argv) or a second launch (`second-instance` argv + its working directory). */
  enqueueFromArgv(argv: readonly string[], cwd?: string): string[] {
    const paths = extractDocxPathsFromArgv(argv, {
      cwd,
      skipLeading: leadingNonDocumentArgCount(Boolean(process.defaultApp))
    })
    return this.enqueue(paths, 'argv')
  }

  /** macOS `open-file`. */
  enqueuePaths(paths: readonly string[], source = 'open-file'): string[] {
    return this.enqueue(paths, source)
  }

  /** IPC: the renderer can open documents now. Returns what was queued before it was ready. */
  consume(sender: WebContents): string[] {
    this.watch(sender)
    const paths = this.queue.consume(sender.id)
    if (paths.length) logger.info('Handing queued DOCX open requests to the renderer', { count: paths.length })
    return paths
  }

  /** IPC: the renderer's handler unmounted (e.g. the setup wizard took over the window). */
  detach(sender: WebContents): void {
    this.queue.detach(sender.id)
  }

  private enqueue(paths: readonly string[], source: string): string[] {
    if (!paths.length) return []
    const accepted = this.queue.enqueue(paths)
    logger.info('DOCX open request', {
      source,
      requested: paths.length,
      accepted: accepted.length,
      rendererReady: this.queue.isRendererReady
    })
    return accepted
  }

  private watch(sender: WebContents): void {
    if (this.watchedTargets.has(sender.id)) return
    const id = sender.id
    this.watchedTargets.add(id)
    const reset = () => this.queue.detach(id)
    // a reload of the page (not hash-router navigation, not iframes) drops the renderer's handler
    sender.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) reset()
    })
    sender.on('render-process-gone', reset)
    sender.once('destroyed', () => {
      reset()
      this.watchedTargets.delete(id)
    })
  }
}

export const docxOpenRequestService = new DocxOpenRequestService()
