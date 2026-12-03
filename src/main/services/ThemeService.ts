/**
 * Light / dark / system theme. The choice is stored in the config and handed to Chromium; when the
 * effective colours change, every window's title bar overlay is updated and told the new theme.
 */
import { IpcChannel } from '@shared/IpcChannel'
import { ThemeMode } from '@types'
import { BrowserWindow, nativeTheme } from 'electron'

import { titleBarOverlayDark, titleBarOverlayLight } from '../config'
import { configManager } from './ConfigManager'

const KNOWN_MODES: ThemeMode[] = [ThemeMode.dark, ThemeMode.light, ThemeMode.system]

class ThemeController {
  private current: ThemeMode

  constructor() {
    const saved = configManager.getTheme()
    // Values from older versions that are no longer modes fall back to "system".
    this.current = KNOWN_MODES.includes(saved) ? saved : ThemeMode.system
    if (this.current !== saved) configManager.setTheme(ThemeMode.system)
    nativeTheme.themeSource = this.current
    nativeTheme.on('updated', () => this.broadcast())
  }

  private broadcast() {
    const dark = nativeTheme.shouldUseDarkColors
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed() && win.setTitleBarOverlay) {
        try {
          win.setTitleBarOverlay(dark ? titleBarOverlayDark : titleBarOverlayLight)
        } catch {
          // Windows without an overlay title bar refuse the call; that is expected.
        }
      }
      win.webContents.send(IpcChannel.ThemeUpdated, dark ? ThemeMode.dark : ThemeMode.light)
    }
  }

  setTheme(theme: ThemeMode) {
    if (theme === this.current) return
    this.current = theme
    nativeTheme.themeSource = theme
    configManager.setTheme(theme)
  }
}

export const themeService = new ThemeController()
