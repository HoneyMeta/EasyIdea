/**
 * The `window.toast` helpers: short notices shown with antd's message API. Each helper takes plain
 * text, or a title / description / icon with an optional timeout in milliseconds (3 s by default).
 */
import { message as staticMessage } from 'antd'
import type { ArgsProps, MessageInstance } from 'antd/es/message/interface'
import type { ReactNode } from 'react'

/** How long the "this turn failed" notices stay: long enough to read a quota or sign-in error. */
export const TURN_ERROR_TOAST_DURATION_MS = 10_000

const DEFAULT_SECONDS = 3

/** The message API of the mounted antd App; the static one until a window hands it over. */
let messages: MessageInstance | null = null

export function initMessageApi(api: MessageInstance) {
  messages = api
}

type Level = 'error' | 'success' | 'warning' | 'info'

type NoticeParts = Partial<Record<'title' | 'description' | 'icon', ReactNode>>

/** Options of a toast: its parts, the timeout in milliseconds, and what antd's message passes on. */
export type ToastOptions = NoticeParts &
  Pick<ArgsProps, 'key' | 'className' | 'style' | 'onClick' | 'onClose'> & { timeout?: number }

/** Tailwind classes of the notice: a column, a bold heading row with the icon, a smaller description. */
const NOTICE_CLASSES = { box: 'flex flex-col gap-1', heading: 'flex items-center gap-2 font-semibold', text: 'text-sm' }

function Notice({ title, description, icon }: NoticeParts) {
  return (
    <div className={NOTICE_CLASSES.box}>
      {(icon || title) && (
        <div className={NOTICE_CLASSES.heading}>
          {icon}
          {title}
        </div>
      )}
      {description && <div className={NOTICE_CLASSES.text}>{description}</div>}
    </div>
  )
}

/** A toast helper of one level; returns what antd returns for an options toast, else null. */
const toastOf =
  (level: Level) =>
  (notice: ToastOptions | string): string | null => {
    const api = messages ?? staticMessage
    if (typeof notice === 'string') {
      api[level](notice)
      return null
    }
    const { title, description, icon, timeout, ...rest } = notice
    const shown: ArgsProps = {
      type: level,
      content: <Notice title={title} description={description} icon={icon} />,
      duration: timeout === undefined ? DEFAULT_SECONDS : timeout / 1000,
      ...rest
    }
    return (api.open(shown) as unknown as string) || null
  }

const toastApi = {
  error: toastOf('error'),
  success: toastOf('success'),
  warning: toastOf('warning'),
  info: toastOf('info')
}

export type ToastApi = typeof toastApi

/** What a window installs as `window.toast`. */
export const getToastUtilities = (): ToastApi => toastApi
