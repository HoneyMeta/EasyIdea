import i18n from '@renderer/i18n'

/**
 * Toasts and error dialogs of the settings pages, translated here so the call sites only name the
 * message (the keys stay literal at the call sites).
 */
export const notice = {
  done: (key: string, values?: Record<string, unknown>) => window.toast.success(i18n.t(key, values)),
  failed: (key: string, values?: Record<string, unknown>) => window.toast.error(i18n.t(key, values)),
  hint: (key: string, fallback?: string) =>
    window.toast.info(fallback === undefined ? i18n.t(key) : i18n.t(key, fallback))
}

/** An error dialog with a translated title and the raw message below it. */
export const failureDialog = (titleKey: string, message: string) =>
  window.modal.error({ centered: true, title: i18n.t(titleKey), content: message })

/** The message of whatever was thrown. */
export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? error)
