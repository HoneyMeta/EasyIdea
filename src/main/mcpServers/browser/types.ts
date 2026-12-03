import { loggerService } from '@logger'
import type { BrowserView, BrowserWindow } from 'electron'

export const logger = loggerService.withContext('MCP:Browser')

/** Pages see an ordinary desktop Chrome rather than Electron. */
export const userAgent = [
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
  'AppleWebKit/537.36 (KHTML, like Gecko)',
  'Chrome/131.0.0.0 Safari/537.36'
].join(' ')

/** One page shown inside a browser window. */
export interface BrowserTab {
  id: string
  view: BrowserView
  url: string
  title: string
  lastActive: number
}

/**
 * One browser window. There are at most two: the normal one (persistent `persist:default` storage) and the
 * private one (in-memory `private` storage).
 */
export interface BrowserSession {
  key: 'default' | 'private'
  win: BrowserWindow
  tabs: Map<string, BrowserTab>
  /** The tab whose view is shown under the strip. */
  visibleTabId: string | null
  lastActive: number
  strip?: BrowserView
}
