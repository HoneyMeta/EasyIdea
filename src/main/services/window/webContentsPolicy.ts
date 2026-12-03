/**
 * Rules every EasyIdea window applies to its web contents: where it may navigate, what happens to
 * pop-ups, and which response headers are dropped so provider pages can be embedded.
 */
import { loggerService } from '@logger'
import { getFilesDir } from '@main/utils/file'
import type { BrowserWindow, HandlerDetails, WindowOpenHandlerResponse } from 'electron'
import { shell } from 'electron'

import { configManager } from '../ConfigManager'

const log = loggerService.withContext('WindowService')

/** Pages that stay inside the window: the dev renderer server and the local Ungit view. */
const IN_WINDOW_HOSTS = ['localhost:517', 'localhost:8448']

/**
 * Provider login and billing pages that must open as a real pop-up sharing the webview session,
 * so the login reaches the provider settings page.
 */
const PROVIDER_POPUP_PATHS: Record<string, string[]> = {
  'account.siliconflow.cn': ['/oauth'],
  'cloud.siliconflow.cn': ['/bills', '/expensebill'],
  'console.aihubmix.com': ['/token', '/topup', '/statistics'],
  'dash.302.ai': ['/sso/login', '/charge'],
  'www.aiionly.com': ['/login']
}
const PROVIDER_POPUP_PREFIXES = Object.entries(PROVIDER_POPUP_PATHS).flatMap(([host, paths]) =>
  paths.map((p) => `https://${host}${p}`)
)

/** Links of the form http://file/<stored name> open a managed file with the system app. */
const STORED_FILE_LINK = 'http://file/'

/** Headers that would stop pages from being framed. */
const FRAMING_HEADERS = ['X-Frame-Options', 'x-frame-options', 'Content-Security-Policy', 'content-security-policy']

function handleWindowOpen({ url }: HandlerDetails): WindowOpenHandlerResponse {
  if (PROVIDER_POPUP_PREFIXES.some((prefix) => url.startsWith(prefix))) {
    return { action: 'allow', overrideBrowserWindowOptions: { webPreferences: { partition: 'persist:webview' } } }
  }

  if (url.includes(STORED_FILE_LINK)) {
    const storedName = url.replace(STORED_FILE_LINK, '')
    shell.openPath(`${getFilesDir()}/${storedName}`).catch((error) => log.error('Failed to open file:', error))
  } else {
    void shell.openExternal(url)
  }
  return { action: 'deny' }
}

export function applyWebContentsPolicy(win: BrowserWindow): void {
  const contents = win.webContents

  // Electron can drop the zoom level on in-page (route) navigation; put it back.
  contents.on('did-navigate-in-page', () => contents.setZoomFactor(configManager.getZoomFactor()))

  // Anything that would replace the app page opens in the browser instead.
  contents.on('will-navigate', (event, url) => {
    if (IN_WINDOW_HOSTS.some((host) => url.includes(host))) return
    event.preventDefault()
    void shell.openExternal(url)
  })

  contents.setWindowOpenHandler(handleWindowOpen)

  contents.session.webRequest.onHeadersReceived({ urls: ['*://*/*'] }, (details, callback) => {
    const headers = details.responseHeaders
    if (headers) {
      for (const name of FRAMING_HEADERS) delete headers[name]
    }
    callback({ cancel: false, responseHeaders: headers })
  })
}
