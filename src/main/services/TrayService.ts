import { isLinux, isMac, isWin } from '@main/constant'
import { t } from '@main/utils/locales'
import { app, Menu, nativeImage, nativeTheme, Tray } from 'electron'

import icon from '../../../build/tray_icon.png?asset'
import iconDark from '../../../build/tray_icon_dark.png?asset'
import iconLight from '../../../build/tray_icon_light.png?asset'
import { ConfigKeys, configManager } from './ConfigManager'
import { windowService } from './WindowService'

/**
 * The tray picture: the colour logo on macOS (18 px, not a monochrome template), otherwise a light or
 * dark glyph to suit the theme (16 px on Linux). Windows takes the file as is.
 */
function trayPicture(): { file: string; scaled?: Electron.NativeImage } {
  const file = isMac ? icon : nativeTheme.shouldUseDarkColors ? iconLight : iconDark
  if (isWin) return { file }
  const size = isMac ? 18 : 16
  const scaled = nativeImage.createFromPath(file).resize({ width: size, height: size })
  if (isMac) scaled.setTemplateImage(false)
  return { file, scaled }
}

/**
 * The tray icon: click shows the main window, right-click offers "show window" and "quit".
 * It follows the `tray` setting and rebuilds its menu when the language changes.
 */
export class TrayService {
  private static current: TrayService
  private icon: Tray | null = null
  private menu: Menu | null = null

  constructor() {
    configManager.subscribe(ConfigKeys.Tray, () => this.sync())
    configManager.subscribe(ConfigKeys.Language, () => this.rebuildMenu())
    this.sync()
    TrayService.current = this
  }

  static getInstance() {
    return TrayService.current
  }

  /** Shows or removes the icon according to the setting. */
  private sync(): void {
    if (configManager.getTray()) this.show()
    else this.remove()
  }

  private show(): void {
    this.remove()

    const { file, scaled } = trayPicture()
    const tray = new Tray(file)
    if (scaled) tray.setImage(scaled)
    this.icon = tray

    this.rebuildMenu()
    tray.setToolTip('EasyIdea')
    tray.on('click', () => windowService.showMainWindow())
    tray.on('right-click', () => {
      if (this.menu) tray.popUpContextMenu(this.menu)
    })
  }

  private rebuildMenu(): void {
    this.menu = Menu.buildFromTemplate([
      { label: t('tray.show_window'), click: () => windowService.showMainWindow() },
      { type: 'separator' },
      { label: t('tray.quit'), click: () => app.quit() }
    ])
    // Linux trays only open menus attached up front; re-attach so a language change shows up too.
    if (isLinux) this.icon?.setContextMenu(this.menu)
  }

  private remove(): void {
    this.icon?.destroy()
    this.icon = null
  }
}
