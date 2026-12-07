/**
 * Screenshots: starting a capture from a chat panel, the global shortcut's keys and status, the capture
 * overlay pages and the main window's answer to "which chat panel is on screen".
 */
import { IpcChannel } from '@shared/IpcChannel'

import { screenshotService } from '../services/screenshot/ScreenshotService'
import { applyScreenshotShortcut, screenshotShortcutStatus } from '../services/ShortcutService'
import { handle, listen } from './registry'

export function registerScreenshotChannels(): void {
  handle(IpcChannel.Screenshot_Start, (event, request) => screenshotService.startFromButton(event.sender, request))
  handle(IpcChannel.Screenshot_SetShortcut, (_e, setting) => applyScreenshotShortcut(setting))
  handle(IpcChannel.Screenshot_GetShortcutStatus, () => screenshotShortcutStatus())
  listen(IpcChannel.Screenshot_VisiblePanelReply, (_e, reply) => screenshotService.receiveVisiblePanel(reply))

  handle(IpcChannel.Screenshot_OverlayGetInit, (event) => screenshotService.overlayInit(event.sender))
  listen(IpcChannel.Screenshot_OverlayReady, (event) => screenshotService.overlayReady(event.sender))
  listen(IpcChannel.Screenshot_OverlaySelectionStarted, (event) =>
    screenshotService.overlaySelectionStarted(event.sender)
  )
  listen(IpcChannel.Screenshot_OverlayFinish, (event, result) => screenshotService.overlayFinish(event.sender, result))

  screenshotService.scheduleCleanup()
}
