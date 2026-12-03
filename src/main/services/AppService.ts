/**
 * "Launch on boot". Windows and macOS use the OS login items (on Windows the app then starts in
 * the tray); Linux gets an XDG autostart entry in ~/.config/autostart.
 */
import { loggerService } from '@logger'
import { isDev, isLinux, isMac, isWin } from '@main/constant'
import { AUTO_LAUNCH_TRAY_ARG } from '@main/utils/startupLaunch'
import { app } from 'electron'
import fs from 'fs'
import os from 'os'
import path from 'path'

const log = loggerService.withContext('AppService')

function linuxAutostartFile(): string {
  return path.join(os.homedir(), '.config', 'autostart', isDev ? 'easyidea-dev.desktop' : 'easyidea.desktop')
}

function linuxAutostartEntry(): string {
  // An AppImage must be started through the AppImage itself, not the unpacked binary.
  const executable = process.env.APPIMAGE || app.getPath('exe')
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=EasyIdea',
    'Comment=An all-in-one academic research platform.',
    `Exec="${executable}" ${AUTO_LAUNCH_TRAY_ARG}`,
    'Icon=easyidea',
    'Terminal=false',
    'StartupNotify=false',
    'Categories=Development;Utility;',
    'X-GNOME-Autostart-enabled=true',
    'Hidden=false'
  ].join('\n')
}

async function setLinuxAutostart(enabled: boolean): Promise<void> {
  const file = linuxAutostartFile()
  try {
    if (enabled) {
      await fs.promises.mkdir(path.dirname(file), { recursive: true })
      await fs.promises.writeFile(file, linuxAutostartEntry())
      log.info('Created autostart desktop file for Linux')
    } else if (fs.existsSync(file)) {
      await fs.promises.unlink(file)
      log.info('Removed autostart desktop file for Linux')
    }
  } catch (error) {
    log.error('Failed to set launch on boot for Linux:', error as Error)
  }
}

const appService = {
  async setAppLaunchOnBoot(enabled: boolean): Promise<void> {
    if (isWin) {
      app.setLoginItemSettings({ openAtLogin: enabled, args: enabled ? [AUTO_LAUNCH_TRAY_ARG] : [] })
    } else if (isMac) {
      app.setLoginItemSettings({ openAtLogin: enabled })
    } else if (isLinux) {
      await setLinuxAutostart(enabled)
    }
  }
}

export default appService
