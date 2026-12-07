/**
 * macOS Screen Recording permission. Without it macOS hands out pictures of the wallpaper only, so a
 * capture is not started; a dialog explains where to allow EasyIdea and that macOS applies the permission
 * only after EasyIdea restarts.
 *
 * The first request also makes macOS list EasyIdea under Screen Recording (macOS asks itself at most once
 * per app). The guide is shown once per attempt, never in a loop, and never twice at the same time.
 */
import { loggerService } from '@logger'
import { isMac } from '@main/constant'
import { t } from '@main/utils/locales'
import { app, desktopCapturer, dialog, shell, systemPreferences } from 'electron'

import { ConfigKeys, configManager } from '../ConfigManager'

const log = loggerService.withContext('ScreenshotAccess')

export const SCREEN_RECORDING_SETTINGS_URL =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'

let guideOpen = false

/**
 * For runtime tests of unpackaged builds on a Mac that has not granted the permission:
 * EASYIDEA_SCREENSHOT_SKIP_PERMISSION=1 continues with whatever macOS returns. Packaged builds ignore it.
 */
const skipForTests = () => !app.isPackaged && process.env.EASYIDEA_SCREENSHOT_SKIP_PERMISSION === '1'

/** True when screens may be captured; otherwise shows the guide (on macOS) and answers false. */
export async function ensureScreenAccess(): Promise<boolean> {
  if (!isMac) return true
  const status = systemPreferences.getMediaAccessStatus('screen')
  if (status === 'granted') return true
  log.warn('Screen Recording permission is missing', { status })
  if (skipForTests()) return true
  if (guideOpen) return false

  guideOpen = true
  try {
    if (!configManager.get<boolean>(ConfigKeys.ScreenshotAccessRequested, false)) {
      configManager.set(ConfigKeys.ScreenshotAccessRequested, true)
      await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } }).catch(() => [])
    }
    log.info('Showing the Screen Recording guide')
    const { response } = await dialog.showMessageBox({
      type: 'info',
      message: t('screenshot.permission.title'),
      detail: t('screenshot.permission.detail'),
      buttons: [t('screenshot.permission.open_settings'), t('screenshot.permission.later')],
      defaultId: 0,
      cancelId: 1,
      noLink: true
    })
    if (response === 0) await shell.openExternal(SCREEN_RECORDING_SETTINGS_URL)
  } catch (error) {
    log.warn('Screen Recording guide failed', error as Error)
  } finally {
    guideOpen = false
  }
  return false
}
