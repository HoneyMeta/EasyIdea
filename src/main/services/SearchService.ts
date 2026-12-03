/**
 * Hidden browser windows that load a page and hand back its HTML: local web search, journal site
 * lookups and the renderer's fetch fallback. Windows are kept per caller id until closed.
 */
import { is } from '@electron-toolkit/utils'
import { loggerService } from '@logger'
import { BrowserWindow } from 'electron'

const log = loggerService.withContext('SearchService')

/** A desktop Safari-like agent; some search engines serve a reduced page to unknown agents. */
const SEARCH_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)  Safari/537.36'
/** After loading, wait for one more load event (redirects, client-side navigation) up to this long. */
const SETTLE_LIMIT_MS = 10000
/** Extra time for scripts to run once that load event fires. */
const SCRIPT_GRACE_MS = 500

class SearchWindows {
  private readonly windows = new Map<string, BrowserWindow>()

  private create(uid: string, show = false): BrowserWindow {
    const page = new BrowserWindow({
      width: 1280,
      height: 768,
      show,
      webPreferences: { nodeIntegration: true, contextIsolation: false, devTools: is.dev }
    })
    page.webContents.userAgent = SEARCH_USER_AGENT
    page.on('closed', () => this.windows.delete(uid))
    this.windows.set(uid, page)
    return page
  }

  async openSearchWindow(uid: string, show: boolean = false): Promise<void> {
    const existing = this.windows.get(uid)
    if (!existing) {
      this.create(uid, show)
    } else if (show) {
      existing.show()
    }
  }

  async closeSearchWindow(uid: string): Promise<void> {
    const win = this.windows.get(uid)
    if (!win) return
    win.close()
    this.windows.delete(uid)
  }

  /** Load `url` in the caller's window (created hidden if needed) and return the page's HTML. */
  async openUrlInSearchWindow(uid: string, url: string): Promise<any> {
    log.debug(`Searching with URL: ${url}`)
    const win = this.windows.get(uid) ?? this.create(uid)
    await win.loadURL(url)

    await new Promise<void>((resolve) => {
      const limit = setTimeout(resolve, SETTLE_LIMIT_MS)
      win.webContents.once('did-finish-load', () => {
        clearTimeout(limit)
        setTimeout(resolve, SCRIPT_GRACE_MS)
      })
    })
    return win.webContents.executeJavaScript('document.documentElement.outerHTML')
  }
}

export const searchService = new SearchWindows()
