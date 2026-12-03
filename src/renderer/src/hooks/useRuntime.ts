import i18n from '@renderer/i18n'
import store, { useAppSelector } from '@renderer/store'

/** The session-only runtime state. */
export const useRuntime = () => useAppSelector((state) => state.runtime)

/**
 * Resolves when no reply is being generated; otherwise tells the user that switching is not
 * possible right now and rejects.
 */
export function modelGenerating(): Promise<void> {
  if (!store.getState().runtime.generating) return Promise.resolve()
  window.toast.warning(i18n.t('message.switch.disabled'))
  return Promise.reject()
}
