/** Fetching a web page (a cited source) and reducing it to its readable article. */
import { loggerService } from '@logger'
import { Readability } from '@mozilla/readability'
import { nanoid } from '@reduxjs/toolkit'
import type { WebSearchProviderResult } from '@renderer/types'
import { createAbortPromise } from '@renderer/utils/abortController'
import { isAbortError } from '@renderer/utils/error'
import TurndownService from 'turndown'

const log = loggerService.withContext('Utils:fetch')

const toMarkdown = new TurndownService()

/** Content of a result whose page could not be read. */
export const noContent = 'No content found'

type PageFormat = 'markdown' | 'html' | 'text'

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const FETCH_TIMEOUT_MS = 30000

const isHttpUrl = (candidate: string): boolean => {
  try {
    return ['http:', 'https:'].includes(new URL(candidate).protocol)
  } catch {
    return false
  }
}

/** Page HTML through a hidden browser window (renders JavaScript), racing the caller's abort signal. */
function htmlViaBrowserWindow(url: string, signal?: AbortSignal | null): Promise<string> {
  const loading = window.api.searchService.openUrlInSearchWindow(`search-window-${nanoid()}`, url)
  return signal ? Promise.race([loading, createAbortPromise(signal, loading)]) : loading
}

/** Page HTML through fetch with a desktop user agent and a 30 s timeout (combined with any caller signal). */
async function htmlViaFetch(url: string, init: RequestInit): Promise<string> {
  const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS)
  const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout
  const reply = await fetch(url, { headers: { 'User-Agent': BROWSER_UA }, ...init, signal })
  if (!reply.ok) throw new Error(`HTTP error: ${reply.status}`)
  return reply.text()
}

/**
 * Downloads a page and returns its main article (Readability) as markdown,
 * HTML or plain text. Never fails except on abort: unreadable pages come
 * back with the URL as title and {@link noContent}.
 */
export const fetchWebContent = async (
  url: string,
  format: PageFormat = 'markdown',
  usingBrowser = false,
  init: RequestInit = {}
): Promise<WebSearchProviderResult> => {
  try {
    if (!isHttpUrl(url)) throw new Error(`Invalid URL format: ${url}`)
    const html = usingBrowser ? await htmlViaBrowserWindow(url, init?.signal) : await htmlViaFetch(url, init)
    const article = new Readability(new DOMParser().parseFromString(html, 'text/html')).parse()
    const body =
      format === 'markdown'
        ? toMarkdown.turndown(article?.content || '')
        : format === 'html'
          ? article?.content
          : article?.textContent
    return { title: article?.title || url, url, content: body || noContent }
  } catch (failure) {
    if (isAbortError(failure)) throw failure
    log.error(`Failed to fetch ${url}`, failure as Error)
    return { title: url, url, content: noContent }
  }
}
