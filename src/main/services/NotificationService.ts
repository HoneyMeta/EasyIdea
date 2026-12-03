import type { Notification } from '@types'
import { type BrowserWindow, Notification as SystemNotification } from 'electron'

import { windowService } from './WindowService'

/**
 * Desktop notifications. Clicking one brings back the window that raised it (for example the
 * ResearchClaw mini window), or the main window, and tells that window which notification it was.
 */
export default class NotificationService {
  public async sendNotification(notification: Notification, sourceWindow?: BrowserWindow | null) {
    const toast = new SystemNotification({ title: notification.title, body: notification.message })

    toast.on('click', () => {
      const target = sourceWindow && !sourceWindow.isDestroyed() ? sourceWindow : windowService.getMainWindow()
      if (!target || target.isDestroyed()) return
      if (target.isMinimized()) target.restore()
      target.show()
      target.focus()
      target.webContents.send('notification-click', notification)
    })
    toast.show()
  }
}
