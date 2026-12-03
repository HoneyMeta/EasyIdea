import { loggerService } from '@logger'
import NavigationService from '@renderer/services/NavigationService'
import store from '@renderer/store'
import type { Notification } from '@renderer/types/notification'

import { NotificationQueue } from '../queue/NotificationQueue'

const log = loggerService.withContext('NotificationService')

/** The route a clicked notification opens, from its `meta`; undefined when there is none. */
type ClickTarget = (meta: Record<string, unknown>, id: string) => string | undefined

/** Action keys whose click opens a route; other action notifications run their `onClick`. */
const CLICK_TARGETS = new Map<string, ClickTarget>([
  [
    'references.open-viewer',
    (meta, id) => {
      const projectId = String(meta.projectId || '').trim()
      const referenceId = String(meta.referenceId || '').trim()
      if (projectId && referenceId) return `/project/${projectId}/references/view/${referenceId}`
      log.warn('Missing navigation meta for reference notification', { notificationId: id })
      return undefined
    }
  ],
  // an AI task finished: the main process has raised the window, go back to the module that ran it
  ['ai-task.open-module', (meta) => String(meta.path || '').trim() || undefined]
])

/**
 * Notifications of this window: `send` queues one for display unless its source is switched off
 * in the settings; system notifications that are clicked come back on `notification-click`.
 */
export class NotificationService {
  private static shared: NotificationService | undefined
  private readonly queue = NotificationQueue.getInstance()

  /** The window's service; the first call also starts listening for notification clicks. */
  static getInstance(): NotificationService {
    NotificationService.shared ??= new NotificationService()
    return NotificationService.shared
  }

  private constructor() {
    const { ipcRenderer } = window.electron
    ipcRenderer.on('notification-click', (_event, clicked: Notification) => {
      if (clicked.type !== 'action') return
      const target = clicked.actionKey ? CLICK_TARGETS.get(clicked.actionKey) : undefined
      if (!target) {
        clicked.onClick?.()
        return
      }
      const path = target(clicked.meta ?? {}, clicked.id)
      if (path) NavigationService.navigate?.(path)
    })
  }

  async send(notification: Notification): Promise<void> {
    const switches: Partial<Record<string, boolean>> | undefined = store.getState().settings.notification
    const enabled = switches?.[notification.source] ?? true
    if (enabled) void this.queue.add(notification)
  }
}
