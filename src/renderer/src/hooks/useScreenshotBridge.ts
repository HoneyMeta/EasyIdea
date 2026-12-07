import { loggerService } from '@logger'
import { installScreenshotBridge } from '@renderer/services/screenshot/screenshotPanels'
import { applyScreenshotShortcut } from '@renderer/services/screenshot/shortcutStatus'
import { useAppSelector } from '@renderer/store'
import { SCREENSHOT_SHORTCUT_KEY } from '@shared/screenshot'
import { useEffect } from 'react'

const log = loggerService.withContext('useScreenshotBridge')

/**
 * Main window, once: hands the stored screenshot shortcut to the main process (at start-up and after every
 * change) and answers its "ask AI" requests for the chat panels.
 */
export function useScreenshotBridge() {
  const stored = useAppSelector((state) =>
    state.shortcuts.shortcuts.find((shortcut) => shortcut.key === SCREENSHOT_SHORTCUT_KEY)
  )
  const keys = stored?.shortcut.join('+') ?? ''
  const enabled = !!stored?.enabled

  useEffect(() => installScreenshotBridge(), [])

  useEffect(() => {
    if (!stored) return
    applyScreenshotShortcut({ keys: stored.shortcut, enabled: stored.enabled }).catch((error) =>
      log.warn('Could not hand the screenshot shortcut to the main process', error as Error)
    )
    // the keys and the switch are what matter, not the object's identity
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys, enabled])
}
