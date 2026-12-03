import { NotificationQueue } from '@renderer/queue/NotificationQueue'
import type { Notification } from '@renderer/types/notification'
import { isFocused } from '@renderer/utils/window'
import { notification as antdNotification } from 'antd'
import { type ReactNode, useEffect } from 'react'

type AntdKind = 'info' | 'success' | 'warning' | 'error'

/** antd style per notification type; progress, action and anything else show as info. */
const KIND: Partial<Record<string, AntdKind>> = { error: 'error', success: 'success', warning: 'warning' }

const MAX_DESCRIPTION = 50

const shorten = (text: string) => (text.length > MAX_DESCRIPTION ? `${text.slice(0, MAX_DESCRIPTION - 3)}...` : text)

/**
 * Shows queued notifications. While the window has focus they appear in the top-right corner,
 * one after another; otherwise, or when a notification asks for the system channel, the OS
 * shows them.
 */
export function NotificationProvider({ children }: { children: ReactNode }) {
  const [api, holder] = antdNotification.useNotification({ stack: { threshold: 3 }, showProgress: true })

  useEffect(() => {
    const queue = NotificationQueue.getInstance()

    const show = (item: Notification): Promise<void> | void => {
      if (item.channel === 'system' || !isFocused()) {
        window.api.notification.send(item)
        return
      }
      // settles when the toast closes, which keeps the queue on this item until then
      return new Promise<void>((settle) => {
        api.open({
          key: item.id,
          type: KIND[item.type] ?? 'info',
          message: item.title,
          description: shorten(item.message),
          placement: 'topRight',
          duration: 3,
          onClose: () => settle()
        })
      })
    }

    queue.subscribe(show)
    return () => queue.unsubscribe(show)
  }, [api])

  return (
    <>
      {holder}
      {children}
    </>
  )
}
