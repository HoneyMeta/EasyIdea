import { isMac } from '@main/constant'
import { windowService } from '@main/services/WindowService'
import { t } from '@main/utils/locales'
import { IpcChannel } from '@shared/IpcChannel'
import type { MenuItemConstructorOptions } from 'electron'
import { app, Menu, shell } from 'electron'

import { configManager } from './ConfigManager'

type MenuRole = NonNullable<MenuItemConstructorOptions['role']>

// appMenu.* translation key for each role whose label is just the translated role name
const ROLE_LABEL_KEY: Partial<Record<MenuRole, string>> = { togglefullscreen: 'toggleFullscreen' }

const SITE = 'https://officialsite.honeymeta.com'

/** Menu items for Electron roles; '-' becomes a separator. */
function roleItems(...roles: Array<MenuRole | '-'>): MenuItemConstructorOptions[] {
  return roles.map((role) =>
    role === '-' ? { type: 'separator' } : { role, label: t(`appMenu.${ROLE_LABEL_KEY[role] ?? role}`) }
  )
}

function linkItem(labelKey: string, url: string): MenuItemConstructorOptions {
  return { label: t(`appMenu.${labelKey}`), click: () => void shell.openExternal(url) }
}

/** The macOS menu bar (EasyIdea / File / Edit / View / Window / Help), rebuilt when the language changes. */
export class AppMenuService {
  private readonly rebuild = () => this.setupApplicationMenu()

  constructor() {
    configManager.subscribe('language', this.rebuild)
  }

  destroy(): void {
    configManager.unsubscribe('language', this.rebuild)
  }

  setupApplicationMenu(): void {
    const name = app.name
    const openAbout = () => {
      const main = windowService.getMainWindow()
      if (!main || main.isDestroyed()) return
      main.webContents.send(IpcChannel.Windows_NavigateToAbout)
      windowService.showMainWindow()
    }

    const bar: MenuItemConstructorOptions[] = [
      {
        label: name,
        submenu: [
          { label: `${t('appMenu.about')} ${name}`, click: openAbout },
          ...roleItems('-', 'services', '-'),
          { role: 'hide', label: `${t('appMenu.hide')} ${name}` },
          ...roleItems('hideOthers', 'unhide', '-'),
          { role: 'quit', label: `${t('appMenu.quit')} ${name}` }
        ]
      },
      { label: t('appMenu.file'), submenu: roleItems('close') },
      {
        label: t('appMenu.edit'),
        submenu: roleItems('undo', 'redo', '-', 'cut', 'copy', 'paste', 'delete', 'selectAll')
      },
      {
        label: t('appMenu.view'),
        submenu: roleItems(
          'reload',
          'forceReload',
          'toggleDevTools',
          '-',
          'resetZoom',
          'zoomIn',
          'zoomOut',
          '-',
          'togglefullscreen'
        )
      },
      { label: t('appMenu.window'), submenu: roleItems('minimize', 'zoom', '-', 'front') },
      {
        label: t('appMenu.help'),
        submenu: [
          linkItem('website', SITE),
          linkItem('documentation', `${SITE}/docs`),
          linkItem('feedback', `${SITE}/feedback`),
          linkItem('releases', `${SITE}/releases`)
        ]
      }
    ]

    Menu.setApplicationMenu(Menu.buildFromTemplate(bar))
  }
}

/** Only macOS has an application menu bar; elsewhere this is null. */
export const appMenuService = isMac ? new AppMenuService() : null
