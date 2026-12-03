/**
 * Windows: main window controls, the ResearchClaw mini window and bubble, the desktop pet,
 * auxiliary windows (PDF preview, reading notes), hidden search windows and webviews.
 */
import { MIN_WINDOW_HEIGHT, MIN_WINDOW_WIDTH } from '@shared/config/constant'
import { IpcChannel } from '@shared/IpcChannel'
import { BrowserWindow, shell, webContents } from 'electron'

import { desktopPetService } from '../services/DesktopPetService'
import { readingNoteWindowService } from '../services/ReadingNoteWindowService'
import { researchClawService } from '../services/ResearchClawService'
import { searchService } from '../services/SearchService'
import { printHTMLToPDF, setOpenLinkExternal } from '../services/WebviewService'
import { windowService } from '../services/WindowService'
import { writingPdfPreviewWindowService } from '../services/WritingPdfPreviewWindowService'
import { handle, listen, routeArgs, routeWithEvent } from './registry'

function registerMainWindowControls(mainWindow: BrowserWindow) {
  /** Window controls refuse to act once the main window is gone. */
  const live = () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      throw new Error('Main window does not exist or has been destroyed')
    }
    return mainWindow
  }
  const sizeOf = (win: BrowserWindow) => win.getSize() ?? [MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT]

  handle(IpcChannel.Windows_GetSize, () => {
    const [width, height] = sizeOf(live())
    return [width, height]
  })
  handle(IpcChannel.Windows_Minimize, () => live().minimize())
  handle(IpcChannel.Windows_Maximize, () => live().maximize())
  handle(IpcChannel.Windows_Unmaximize, () => live().unmaximize())
  handle(IpcChannel.Windows_Close, () => live().close())
  handle(IpcChannel.Windows_IsMaximized, () => live().isMaximized())

  mainWindow.on('maximize', () => mainWindow.webContents.send(IpcChannel.Windows_MaximizedChanged, true))
  mainWindow.on('unmaximize', () => mainWindow.webContents.send(IpcChannel.Windows_MaximizedChanged, false))

  handle(IpcChannel.App_QuoteToMain, (_e, text: string) => windowService.quoteToMainWindow(text))
}

function registerResearchClawWindows() {
  handle(IpcChannel.MiniWindow_Hide, () => windowService.hideMiniWindow())
  handle(IpcChannel.MiniWindow_Close, () => windowService.closeMiniWindow())
  handle(IpcChannel.MiniWindow_Maximize, () => windowService.maximizeMiniWindow())
  handle(IpcChannel.MiniWindow_Unmaximize, () => windowService.unmaximizeMiniWindow())
  handle(IpcChannel.MiniWindow_IsMaximized, () => windowService.isMiniWindowMaximized())
  handle(IpcChannel.MiniWindow_SetResearchClawHistoryExpanded, (_e, expanded) =>
    windowService.setResearchClawHistoryExpanded(!!expanded)
  )

  routeArgs(researchClawService, {
    [IpcChannel.ResearchClaw_ShowMiniWindow]: 'showDialogWindow',
    [IpcChannel.ResearchClaw_ResetMiniWindow]: 'resetDialogWindow',
    [IpcChannel.ResearchClaw_ShowBubbleWindow]: 'showFloatingBubble',
    [IpcChannel.ResearchClaw_HideBubbleWindow]: 'hideFloatingBubble',
    [IpcChannel.ResearchClaw_MoveBubbleWindow]: 'moveFloatingBubble',
    [IpcChannel.ResearchClaw_ShowBubbleContextMenu]: 'showFloatingBubbleContextMenu',
    [IpcChannel.ResearchClaw_SetBubbleEnabled]: 'setFloatingBubbleEnabled',
    [IpcChannel.ResearchClaw_GetWindowState]: 'getWindowState'
  })
  routeWithEvent(researchClawService, {
    [IpcChannel.ResearchClaw_NavigateMainWindow]: 'navigateMainWindow',
    [IpcChannel.ResearchClaw_StartLocalTask]: 'startLocalTask'
  })

  listen(IpcChannel.ResearchClaw_MiniViewReady, () => windowService.markResearchClawMiniViewReady())
  listen(IpcChannel.ResearchClaw_RemoteCommandResult, (_e, payload) =>
    windowService.resolveResearchClawRemoteCommandResult(payload)
  )
}

function registerDesktopPet() {
  handle(IpcChannel.DesktopPet_GetConfig, () => desktopPetService.getConfig())
  handle(IpcChannel.DesktopPet_SetConfig, (_e, patch) => desktopPetService.setConfig(patch))
  handle(IpcChannel.DesktopPet_ListSkins, () => desktopPetService.listSkins())
  handle(IpcChannel.DesktopPet_ImportSkin, () => desktopPetService.importSkin())
  handle(IpcChannel.DesktopPet_GetActivity, () => desktopPetService.getActivityState())
  handle(IpcChannel.DesktopPet_OpenSkinsFolder, () => {
    const folder = desktopPetService.openUserPetsDir()
    void shell.openPath(folder)
    return folder
  })
  // The pet window is click-through except over the pet itself.
  listen(IpcChannel.DesktopPet_SetMouseIgnore, (event, ignore: boolean) => {
    BrowserWindow.fromWebContents(event.sender)?.setIgnoreMouseEvents(!!ignore, { forward: true })
  })
  listen(IpcChannel.DesktopPet_AckActivity, () => desktopPetService.ackActivity())
}

function registerAuxiliaryWindows() {
  routeWithEvent(writingPdfPreviewWindowService, {
    [IpcChannel.Writing_OpenPdfPreviewWindow]: 'openWindow',
    [IpcChannel.Writing_SendPdfSelectionToAssistant]: 'sendSelectionToAssistant',
    [IpcChannel.Writing_RequestWorkspaceFocusFromWindow]: 'requestWorkspaceFocus'
  })
  routeWithEvent(readingNoteWindowService, {
    [IpcChannel.ReadingNote_OpenWindow]: 'openWindow',
    [IpcChannel.ReadingNote_RequestWorkspaceFocusFromWindow]: 'requestWorkspaceFocus'
  })
}

function registerWebContentsChannels() {
  handle(IpcChannel.SearchWindow_Close, async (_e, uid: string) => {
    await searchService.closeSearchWindow(uid)
  })
  handle(IpcChannel.SearchWindow_OpenUrl, (_e, uid: string, url: string) =>
    searchService.openUrlInSearchWindow(uid, url)
  )

  handle(
    IpcChannel.Webview_SetOpenLinkExternal,
    (_e, webviewId: number, isExternal: boolean, openMode?: 'same-window' | 'popup') =>
      setOpenLinkExternal(webviewId, isExternal, openMode)
  )
  handle(IpcChannel.Webview_SetSpellCheckEnabled, (_e, webviewId: number, enabled: boolean) => {
    webContents.fromId(webviewId)?.session.setSpellCheckerEnabled(enabled)
  })
  handle(IpcChannel.Webview_PrintHTMLToPDF, (_e, request) => printHTMLToPDF(request))
}

export function registerWindowChannels(mainWindow: BrowserWindow): void {
  registerMainWindowControls(mainWindow)
  registerResearchClawWindows()
  registerDesktopPet()
  registerAuxiliaryWindows()
  registerWebContentsChannels()
}
