/**
 * easyidea://providers/api-keys?v=1&data=<base64 JSON>
 *
 * Opens Settings → Providers with a provider to add, e.g.
 * { "id": "tokenflux", "baseUrl": "https://tokenflux.ai/v1", "apiKey": "sk-...", "name": "TokenFlux", "type": "openai" }
 * (name and type optional).
 */
import { loggerService } from '@logger'
import { isMac } from '@main/constant'

import { windowService } from '../WindowService'

const log = loggerService.withContext('DeepLink:addProvider')

const RETRY_MS = 1000

/**
 * The base64 payload. URLSearchParams would turn '+' into a space, so '+' and '/' are swapped for
 * '_' and '-' before parsing and swapped back afterwards. Single quotes are accepted for double
 * quotes and parentheses are ignored. Returns the normalised JSON text, or null.
 */
function readProviderPayload(search: string): { json: string | null; version: string | null } {
  const params = new URLSearchParams(search.replaceAll('+', '_').replaceAll('/', '-'))
  const encoded = (params.get('data') ?? '').replaceAll('_', '+').replaceAll('-', '/')
  try {
    const text = Buffer.from(encoded, 'base64').toString('utf-8').replaceAll("'", '"').replace(/[()]/g, '')
    return { json: JSON.stringify(JSON.parse(text)), version: params.get('v') }
  } catch (error) {
    log.error('ParseData error:', error as Error)
    return { json: null, version: params.get('v') }
  }
}

/** Wait until the main window's router is up (window.navigate exists), retrying every second. */
async function openAddProviderPage(json: string, retry: () => void): Promise<void> {
  const main = windowService.getMainWindow()
  const routerReady =
    !!main && !main.isDestroyed() && (await main.webContents.executeJavaScript(`typeof window.navigate === 'function'`))
  if (!routerReady) {
    setTimeout(retry, RETRY_MS)
    return
  }
  void main.webContents.executeJavaScript(
    `window.navigate('/settings/provider?addProviderData=${encodeURIComponent(json)}')`
  )
  if (isMac) windowService.showMainWindow()
}

export async function handleAddProviderLink(url: URL): Promise<void> {
  if (url.pathname !== '/api-keys') {
    log.error(`Unknown MCP protocol URL: ${url}`)
    return
  }

  const { json, version } = readProviderPayload(url.search)
  if (!json) {
    log.error('handleAddProviderLink data is null or invalid')
    return
  }
  // Only version 1 exists so far.
  if (version == '1') log.debug('handleAddProviderLink', { data: json, version })

  await openAddProviderPage(json, () => {
    log.debug('handleAddProviderLink timeout', { data: json, version })
    void handleAddProviderLink(url)
  })
}
