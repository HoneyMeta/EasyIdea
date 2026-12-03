import http from 'node:http'

import { loggerService } from '@logger'
import { t } from '@main/utils/locales'

const log = loggerService.withContext('MCP:OAuth')

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!)

/** The page the browser lands on once the authorization server has redirected back with a code. */
function landingPage(): string {
  const heading = escapeHtml(t('settings.mcp.oauth.callback.title'))
  const hint = escapeHtml(t('settings.mcp.oauth.callback.message'))
  const css = [
    'html,body{height:100%;margin:0}',
    'body{display:grid;place-items:center;background:#fff;font:14px system-ui,-apple-system,"Segoe UI",sans-serif}',
    'main{padding:32px;text-align:center}',
    'h1{margin:0 0 8px;font-size:24px;font-weight:600;color:#2d3748}',
    'p{margin:0;color:#718096}'
  ].join('')
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${heading}</title><style>${css}</style></head><body><main><h1>${heading}</h1><p>${hint}</p></main></body></html>`
}

/**
 * Listens on 127.0.0.1 for the browser coming back from the authorization server (`<path>?code=...`) and
 * yields the authorization code. One listener serves one sign-in.
 */
export class OAuthRedirectListener {
  private readonly http: http.Server
  private readonly listening: Promise<void>
  private readonly code: Promise<string>
  private deliver!: (code: string) => void

  constructor(port: number, callbackPath: string) {
    this.code = new Promise<string>((resolve) => (this.deliver = resolve))
    this.http = http.createServer((req, res) => {
      const answer = (status: number, body: string, type = 'text/plain') => {
        res.writeHead(status, { 'Content-Type': type })
        res.end(body)
      }
      if (!req.url?.startsWith(callbackPath)) return answer(404, 'Not Found')
      try {
        const code = new URL(req.url, `http://127.0.0.1:${port}`).searchParams.get('code')
        if (!code) return answer(400, 'Missing authorization code')
        this.deliver(code)
        answer(200, landingPage(), 'text/html; charset=utf-8')
      } catch (error) {
        log.error('The OAuth redirect could not be handled', error as Error)
        answer(500, 'Internal Server Error')
      }
    })
    this.listening = new Promise<void>((resolve, reject) => {
      this.http.once('error', reject)
      this.http.listen(port, '127.0.0.1', resolve)
    })
    this.listening.then(
      () => log.info(`Waiting for the OAuth redirect on 127.0.0.1:${port}`),
      (error) => log.error(`Could not listen for the OAuth redirect on port ${port}`, error as Error)
    )
  }

  /** The authorization code; rejects if the port cannot be opened or nothing arrives within `timeoutMs`. */
  nextCode(timeoutMs: number): Promise<string> {
    let timer: NodeJS.Timeout | undefined
    const expiry = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('OAuth flow timed out')), timeoutMs)
    })
    const code = this.listening.then(() => this.code)
    return Promise.race([code, expiry]).finally(() => clearTimeout(timer))
  }

  async close(): Promise<void> {
    const opened = await this.listening.then(
      () => true,
      () => false
    )
    if (opened) this.http.close()
  }
}
