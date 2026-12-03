import { is } from '@electron-toolkit/utils'
import { loggerService } from '@logger'
import { resolvePreloadPath } from '@main/utils/preload'
import { IpcChannel } from '@shared/IpcChannel'
import { BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import path from 'path'

import { windowService } from './WindowService'

interface ReadingNoteWindowPayload {
  noteId: string
  projectId?: string
  referenceId?: string
}

interface ReadingNoteWorkspaceFocusPayload extends ReadingNoteWindowPayload {
  blockId?: string
}

const logger = loggerService.withContext('ReadingNoteWindowService')

class ReadingNoteWindowService {
  private windows = new Map<string, BrowserWindow>()

  private buildWindowSearch(payload: ReadingNoteWindowPayload): string {
    const params = new URLSearchParams({ noteId: payload.noteId })
    if (payload.projectId) {
      params.set('projectId', payload.projectId)
    }
    if (payload.referenceId) {
      params.set('referenceId', payload.referenceId)
    }
    return `?${params.toString()}`
  }

  private loadWindowContent(targetWindow: BrowserWindow, payload: ReadingNoteWindowPayload) {
    const search = this.buildWindowSearch(payload)

    if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
      targetWindow.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/readingNoteWindow.html${search}`)
      return
    }

    targetWindow.loadFile(path.join(__dirname, '../renderer/readingNoteWindow.html'), { search })
  }

  private ensureWindow(payload: ReadingNoteWindowPayload): BrowserWindow {
    const existingWindow = this.windows.get(payload.noteId)
    if (existingWindow && !existingWindow.isDestroyed()) {
      return existingWindow
    }

    const noteWindow = new BrowserWindow({
      width: 1100,
      height: 820,
      minWidth: 760,
      minHeight: 560,
      autoHideMenuBar: true,
      title: '阅读笔记',
      frame: true,
      maximizable: true,
      minimizable: true,
      resizable: true,
      show: false,
      webPreferences: {
        preload: resolvePreloadPath(),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        devTools: is.dev
      }
    })

    noteWindow.on('ready-to-show', () => {
      noteWindow.show()
      noteWindow.focus()
    })

    noteWindow.on('closed', () => {
      this.windows.delete(payload.noteId)
    })

    this.windows.set(payload.noteId, noteWindow)
    return noteWindow
  }

  async openWindow(_: IpcMainInvokeEvent, payload: ReadingNoteWindowPayload): Promise<boolean> {
    if (!payload?.noteId) {
      return false
    }

    const targetWindow = this.ensureWindow(payload)
    this.loadWindowContent(targetWindow, payload)

    if (targetWindow.isMinimized()) {
      targetWindow.restore()
    }

    targetWindow.show()
    targetWindow.focus()
    return true
  }

  async requestWorkspaceFocus(_: IpcMainInvokeEvent, payload: ReadingNoteWorkspaceFocusPayload): Promise<boolean> {
    if (!payload?.projectId || !payload?.referenceId) {
      logger.warn('Cannot focus reading note source without project/reference id', payload)
      return false
    }

    const route = `/project/${payload.projectId}/references/view/${payload.referenceId}`
    const navigated = windowService.navigateMainWindow(route, { focus: true })
    const mainWindow = windowService.getMainWindow()
    if (navigated && mainWindow && !mainWindow.isDestroyed()) {
      setTimeout(() => {
        if (!mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IpcChannel.ReadingNote_RequestWorkspaceFocus, payload)
        }
      }, 220)
    }
    return navigated
  }
}

export const readingNoteWindowService = new ReadingNoteWindowService()
