import { is } from '@electron-toolkit/utils'
import { loggerService } from '@logger'
import { resolvePreloadPath } from '@main/utils/preload'
import { IpcChannel } from '@shared/IpcChannel'
import type { PdfAnnotationApplyContext } from '@shared/writingPdfPreview'
import { app, BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import path from 'path'

import { LaTeXService } from './LaTeXService'
import { windowService } from './WindowService'

interface WritingPdfPreviewWindowPayload {
  projectId: string
  itemId: string
  pdfPath: string
  filePath?: string | null
}

interface WritingPdfSelectionAssistantPayload extends WritingPdfPreviewWindowPayload {
  pageNumber: number
  text: string
  x: number
  y: number
  prompt: string
}

interface WritingWorkspaceRequest {
  projectId: string
  itemId: string
  filePath?: string | null
  pdfPath?: string | null
  showPdfPreview?: boolean
  showCompileLog?: boolean
  assistantInput?: string | null
  assistantInternalSystemPrompt?: string | null
  assistantAutoSend?: boolean
  assistantMode?: 'vibe' | 'plan'
  lineNumber?: number | null
  pdfAnnotationApply?: PdfAnnotationApplyContext | null
  focusMainWindow?: boolean
}

const logger = loggerService.withContext('WritingPdfPreviewWindowService')

const AUXILIARY_WINDOW_URL_MARKERS = [
  'pdfPreviewWindow.html',
  'readingNoteWindow.html',
  'researchClawBubble.html',
  'miniWindow.html',
  'screenshotOverlay.html'
]

function isPrimaryRendererWindow(candidate: BrowserWindow): boolean {
  if (candidate.isDestroyed()) {
    return false
  }

  const currentUrl = candidate.webContents.getURL()
  if (!currentUrl) {
    return true
  }

  return !AUXILIARY_WINDOW_URL_MARKERS.some((marker) => currentUrl.includes(marker))
}

function findPrimaryRendererWindow(excludedWindow?: BrowserWindow | null): BrowserWindow | null {
  const mainWindow = windowService.getMainWindow()
  if (mainWindow && !mainWindow.isDestroyed()) {
    return mainWindow
  }

  const candidates = BrowserWindow.getAllWindows().filter(
    (candidate) => !candidate.isDestroyed() && candidate !== excludedWindow
  )

  return candidates.find((candidate) => isPrimaryRendererWindow(candidate)) || candidates[0] || null
}

function buildSelectionAssistantInput(sourceLabel: string, payload: WritingPdfSelectionAssistantPayload): string {
  const selectedText = payload.text.trim()
  const userPrompt = payload.prompt.trim()

  return [
    '请基于下面的 PDF 片段修改对应的 LaTeX 内容。',
    `来源：${sourceLabel}`,
    `PDF 页码：第 ${payload.pageNumber} 页`,
    '',
    '选中文本：',
    selectedText || '（未选中文本）',
    '',
    '修改要求：',
    userPrompt || '请根据上下文给出可直接替换的 LaTeX 修改方案。',
    '',
    '请在修改完成后重新编译 PDF，并在回复中清楚说明都改了什么。'
  ].join('\n')
}

class WritingPdfPreviewWindowService {
  private window: BrowserWindow | null = null
  private lastPayload: WritingPdfPreviewWindowPayload | null = null
  private suppressCloseWorkspaceSync = false

  private buildWindowSearch(payload: WritingPdfPreviewWindowPayload): string {
    const params = new URLSearchParams({
      projectId: payload.projectId,
      itemId: payload.itemId,
      pdfPath: payload.pdfPath
    })

    if (payload.filePath) {
      params.set('filePath', payload.filePath)
    }

    return `?${params.toString()}`
  }

  private loadWindowContent(targetWindow: BrowserWindow, payload: WritingPdfPreviewWindowPayload) {
    const search = this.buildWindowSearch(payload)

    if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
      targetWindow.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/pdfPreviewWindow.html${search}`)
      return
    }

    targetWindow.loadFile(path.join(__dirname, '../renderer/pdfPreviewWindow.html'), {
      search
    })
  }

  private ensureWindow(): BrowserWindow {
    if (this.window && !this.window.isDestroyed()) {
      return this.window
    }

    const previewWindow = new BrowserWindow({
      width: 1100,
      height: 820,
      minWidth: 720,
      minHeight: 520,
      autoHideMenuBar: true,
      title: 'PDF 预览',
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

    previewWindow.on('ready-to-show', () => {
      previewWindow.show()
      previewWindow.focus()
    })

    previewWindow.on('closed', () => {
      const payload = this.lastPayload
      const shouldSuppressCloseWorkspaceSync = this.suppressCloseWorkspaceSync
      this.window = null
      this.lastPayload = null
      this.suppressCloseWorkspaceSync = false

      if (!payload || shouldSuppressCloseWorkspaceSync) {
        return
      }
      // Quitting closes every window; bringing the writing page back here would re-create the main window
      // and keep the app running.
      if (app.isQuitting) {
        return
      }

      this.sendWorkspaceRequest(
        {
          projectId: payload.projectId,
          itemId: payload.itemId,
          filePath: payload.filePath,
          pdfPath: payload.pdfPath,
          showPdfPreview: true
        },
        true
      )
    })

    this.window = previewWindow
    return previewWindow
  }

  private sendWorkspaceRequest(request: WritingWorkspaceRequest, focusMainWindow: boolean): boolean {
    if (focusMainWindow) {
      windowService.navigateMainWindow(`/project/${request.projectId}/writing`, { focus: true })
    }

    const dispatchRequest = (attempt: number) => {
      const mainWindow = findPrimaryRendererWindow(this.window)
      if (!mainWindow || mainWindow.isDestroyed()) {
        if (attempt < 6) {
          setTimeout(() => dispatchRequest(attempt + 1), 120)
          return
        }
        logger.warn('Main writing window is not available for workspace focus request')
        return
      }

      if (focusMainWindow) {
        if (mainWindow.isMinimized()) {
          mainWindow.restore()
        }
        mainWindow.show()
        mainWindow.focus()
      }

      mainWindow.webContents.send(IpcChannel.Writing_RequestWorkspaceFocus, request)
    }

    setTimeout(() => dispatchRequest(0), focusMainWindow ? 180 : 0)
    return true
  }

  async openWindow(_: IpcMainInvokeEvent, payload: WritingPdfPreviewWindowPayload): Promise<boolean> {
    if (!payload?.projectId || !payload?.itemId || !payload?.pdfPath) {
      return false
    }

    this.lastPayload = payload

    const previewWindow = this.ensureWindow()
    this.loadWindowContent(previewWindow, payload)

    if (previewWindow.isMinimized()) {
      previewWindow.restore()
    }

    previewWindow.show()
    previewWindow.focus()

    return true
  }

  async sendSelectionToAssistant(
    _: IpcMainInvokeEvent,
    payload: WritingPdfSelectionAssistantPayload
  ): Promise<boolean> {
    if (!payload?.projectId || !payload?.itemId || !payload?.pdfPath) {
      return false
    }

    let sourceLabel = `${payload.pdfPath}:P${payload.pageNumber}`

    try {
      const candidates = [
        { x: payload.x, y: payload.y },
        { x: payload.x, y: Math.max(0, payload.y - 4) },
        { x: payload.x, y: payload.y + 4 },
        { x: Math.max(0, payload.x - 4), y: payload.y },
        { x: payload.x + 4, y: payload.y }
      ]

      for (const candidate of candidates) {
        const result = await LaTeXService.inverseSearch(
          {} as IpcMainInvokeEvent,
          payload.pdfPath,
          payload.pageNumber,
          candidate.x,
          candidate.y
        )
        if (result?.success && result.inputPath && result.line) {
          sourceLabel = `${result.inputPath}:L${result.line}`
          break
        }
      }
    } catch (error) {
      logger.warn('Failed to resolve PDF selection source', error as Error)
    }

    const assistantInternalSystemPrompt = buildSelectionAssistantInput(sourceLabel, payload)

    return this.sendWorkspaceRequest(
      {
        projectId: payload.projectId,
        itemId: payload.itemId,
        filePath: payload.filePath,
        pdfPath: payload.pdfPath,
        assistantInput: '请基于 PDF 选区修改对应的 LaTeX 内容',
        assistantInternalSystemPrompt,
        assistantAutoSend: true,
        assistantMode: 'vibe'
      },
      true
    )
  }

  async requestWorkspaceFocus(_: IpcMainInvokeEvent, request: WritingWorkspaceRequest): Promise<boolean> {
    if (!request?.projectId || !request?.itemId) {
      return false
    }

    const senderWindow = BrowserWindow.fromWebContents(_.sender)
    if (
      senderWindow &&
      this.window &&
      senderWindow === this.window &&
      request.focusMainWindow &&
      request.pdfAnnotationApply
    ) {
      const handoffRequest: WritingWorkspaceRequest = {
        ...request,
        pdfPath: request.pdfPath,
        showPdfPreview: request.showPdfPreview ?? Boolean(request.pdfPath)
      }

      this.suppressCloseWorkspaceSync = true
      const dispatched = this.sendWorkspaceRequest(handoffRequest, true)
      setTimeout(() => {
        if (!senderWindow.isDestroyed()) {
          senderWindow.close()
        }
      }, 260)
      return dispatched
    }

    return this.sendWorkspaceRequest(request, Boolean(request.focusMainWindow))
  }
}

export const writingPdfPreviewWindowService = new WritingPdfPreviewWindowService()
