export type NotificationType = 'progress' | 'success' | 'error' | 'warning' | 'info' | 'action'

/** Feature that raised the notification. */
export type NotificationSource = 'aiTask' | 'assistant' | 'references' | 'update'

/** An in-app or system notification; `meta` carries source-specific data. */
export interface Notification<T = any> {
  id: string
  type: NotificationType
  title: string
  message: string
  timestamp: number
  /** 0-100 for `progress` notifications. */
  progress?: number
  meta?: T
  actionKey?: string
  silent?: boolean
  channel?: 'system' | 'in-app'
  onClick?: () => void
  source: NotificationSource
}
