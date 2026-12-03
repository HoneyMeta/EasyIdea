/**
 * The main process's copy of the EasyIdea session. The main window's renderer owns the session and
 * syncs it here (EasyIdea_AuthSync / EasyIdea_AuthClear); main uses it for its own requests to the
 * EasyIdea server (OCR, the OpenCode provider, a 30-minute heartbeat) and refreshes it when one of
 * them gets a 401.
 *
 * The server rotates the refresh token on every refresh and keeps the previous one valid for 30
 * seconds; a later use of it deletes the session. So after a refresh of its own, main hands the new
 * pair to the main window (`sendTokens`), and when its copy stops working it asks the window to sign
 * in again (`requestReauth`, once until a new session arrives). Tokens that came from the renderer are
 * never sent back to it.
 *
 * This module only needs `fetch`; the IPC layer connects the main window with `connectRenderer`.
 */
import { loggerService } from '@logger'
import type {
  EasyIdeaAuthSyncPayload,
  EasyIdeaAuthUpdatedPayload,
  EasyIdeaReauthRequiredPayload
} from '@shared/easyideaAuth'

const logger = loggerService.withContext('EasyIdeaAuthBrokerService')

const HEARTBEAT_INTERVAL_MS = 30 * 60 * 1000
const HEARTBEAT_PATH = '/api/user/heartbeat'
const REFRESH_PATH = '/api/auth/refresh'
/** Refresh tokens main rotated away itself, remembered to recognise a window that syncs one of them. */
const SPENT_TOKENS_KEPT = 8

type Session = Required<Pick<EasyIdeaAuthSyncPayload, 'accessToken' | 'refreshToken' | 'apiBaseUrl'>> & {
  user: EasyIdeaAuthSyncPayload['user'] | null
}

type RefreshAnswer = {
  accessToken?: string
  refreshToken?: string
  user?: EasyIdeaAuthSyncPayload['user'] | null
}

type AuthorizedFetchOptions = {
  /** false: hand a 401 back as it is instead of refreshing and trying once more. */
  retryOnUnauthorized?: boolean
  /** Shown in the logs next to a refresh this request caused. */
  purpose?: string
}

/** How the broker reaches the renderer that owns the session. */
export type EasyIdeaAuthRendererLink = {
  sendTokens(payload: EasyIdeaAuthUpdatedPayload): void
  requestReauth(payload: EasyIdeaReauthRequiredPayload): void
}

const withoutTrailingSlashes = (url: string) => url.replace(/\/+$/, '')

/** The same account on the same server: a sync that only changes tokens or profile fields. */
const sameAccount = (a: Session, b: Session) => a.apiBaseUrl === b.apiBaseUrl && a.user?.id === b.user?.id

function unauthorized(message: string): Response {
  return new Response(JSON.stringify({ error: message, message }), {
    status: 401,
    headers: { 'Content-Type': 'application/json' }
  })
}

const describeError = (error: unknown) => (error instanceof Error ? error.message : String(error))

export class EasyIdeaAuthBrokerService {
  private session: Session | null = null
  private renderer: EasyIdeaAuthRendererLink | null = null
  private heartbeat: ReturnType<typeof setInterval> | null = null
  /** The refresh in flight; concurrent 401s share it. */
  private refreshing: Promise<boolean> | null = null
  /** A re-auth request went out and no new session has arrived since. */
  private reauthRequested = false
  private readonly spentTokens: string[] = []

  connectRenderer(link: EasyIdeaAuthRendererLink): void {
    this.renderer = link
  }

  syncAuth(payload: EasyIdeaAuthSyncPayload): void {
    const incoming: Session = {
      accessToken: payload.accessToken,
      refreshToken: payload.refreshToken,
      apiBaseUrl: withoutTrailingSlashes(payload.apiBaseUrl),
      user: payload.user ?? null
    }
    const held = this.session

    if (held && sameAccount(held, incoming) && this.spentTokens.includes(incoming.refreshToken)) {
      // The window missed one of main's refreshes (it reloaded, or was not listening yet) and syncs
      // the pair main already rotated away. Keep main's pair and offer it to the window again.
      this.session = { ...held, user: incoming.user ?? held.user }
      logger.info('Kept the newer EasyIdea tokens over a stale sync from the renderer')
      this.renderer?.sendTokens(this.updateFor(incoming.refreshToken))
      return
    }

    if (!held || !sameAccount(held, incoming)) this.spentTokens.length = 0
    this.session = incoming
    this.reauthRequested = false
    this.restartHeartbeat()
    logger.info('Synchronized EasyIdea auth state to main process', {
      hasUser: Boolean(incoming.user),
      apiBaseUrl: incoming.apiBaseUrl
    })
  }

  clearAuth(): void {
    this.forget()
    this.reauthRequested = false
    logger.info('Cleared EasyIdea auth state from main process')
  }

  getAuthState(): EasyIdeaAuthSyncPayload | null {
    return this.session ? { ...this.session } : null
  }

  /**
   * fetch() with the session's access token. A relative URL is resolved against the session's server.
   * On a 401 the tokens are refreshed once and the request is sent again.
   */
  async authorizedFetch(
    input: string | URL | Request,
    init: RequestInit = {},
    options: AuthorizedFetchOptions = {}
  ): Promise<Response> {
    const url = this.absoluteUrl(input)
    if (!url) {
      this.askToSignInAgain('missing_auth_state', 'EasyIdea authentication is not available in the main process.')
      return unauthorized('EasyIdea authentication is not available')
    }

    const send = () => {
      const token = this.session?.accessToken
      if (!token) return Promise.resolve(unauthorized('EasyIdea access token is missing'))
      const headers = new Headers(init.headers)
      headers.set('Authorization', `Bearer ${token}`)
      return fetch(url, { ...init, headers })
    }

    const first = await send()
    if (first.status !== 401 || options.retryOnUnauthorized === false) return first
    if (!(await this.refresh(options.purpose ?? 'authorized_fetch'))) return first

    const second = await send()
    if (second.status === 401) {
      this.askToSignInAgain('unauthorized', 'EasyIdea authentication expired. Please sign in again.')
    }
    return second
  }

  private absoluteUrl(input: string | URL | Request): string | null {
    if (input instanceof URL) return input.toString()
    if (typeof input !== 'string') return input.url
    if (/^https?:\/\//i.test(input)) return input
    return this.session ? new URL(input, `${this.session.apiBaseUrl}/`).toString() : null
  }

  private refresh(purpose: string): Promise<boolean> {
    this.refreshing ??= this.rotateTokens(purpose).finally(() => {
      this.refreshing = null
    })
    return this.refreshing
  }

  private async rotateTokens(purpose: string): Promise<boolean> {
    const started = this.session
    if (!started?.refreshToken || !started.apiBaseUrl) {
      this.askToSignInAgain('missing_auth_state', 'EasyIdea authentication state is incomplete. Please sign in again.')
      return false
    }

    let answer: RefreshAnswer
    try {
      const response = await fetch(new URL(REFRESH_PATH, `${started.apiBaseUrl}/`).toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: started.refreshToken })
      })
      if (!response.ok) {
        logger.warn('EasyIdea auth refresh failed', { status: response.status, source: purpose })
        if (response.status === 401 || response.status === 403) {
          this.askToSignInAgain('refresh_failed', 'EasyIdea authentication refresh failed. Please sign in again.')
        }
        return false
      }
      answer = (await response.json()) as RefreshAnswer
    } catch (error) {
      logger.error('Failed to refresh EasyIdea auth token', { source: purpose, error: describeError(error) })
      return false
    }

    if (!answer.accessToken || !answer.refreshToken) {
      logger.warn('EasyIdea auth refresh response is missing tokens', { source: purpose })
      this.askToSignInAgain('refresh_failed', 'EasyIdea authentication refresh returned an invalid response.')
      return false
    }

    // The renderer may have signed out, or into another account, while the request was out.
    const current = this.session
    if (!current || !sameAccount(current, started)) {
      logger.info('Dropped an EasyIdea token refresh that finished after the session changed', { source: purpose })
      return false
    }

    // `current` may hold a pair the renderer synced meanwhile; this answer came later, so it wins.
    const replaced = current.refreshToken
    this.session = {
      ...current,
      accessToken: answer.accessToken,
      refreshToken: answer.refreshToken,
      user: answer.user ?? current.user
    }
    this.rememberSpent(started.refreshToken)
    this.reauthRequested = false
    this.restartHeartbeat()
    logger.info('Refreshed EasyIdea auth token in main process', { source: purpose })
    this.renderer?.sendTokens(this.updateFor(replaced))
    return true
  }

  private updateFor(replacesRefreshToken: string): EasyIdeaAuthUpdatedPayload {
    const session = this.session as Session
    return {
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
      replacesRefreshToken,
      user: session.user
    }
  }

  private rememberSpent(token: string): void {
    if (this.spentTokens.includes(token)) return
    this.spentTokens.push(token)
    if (this.spentTokens.length > SPENT_TOKENS_KEPT) this.spentTokens.shift()
  }

  private restartHeartbeat(): void {
    this.stopHeartbeat()
    if (this.session) this.heartbeat = setInterval(() => void this.beat(), HEARTBEAT_INTERVAL_MS)
  }

  private stopHeartbeat(): void {
    if (this.heartbeat) clearInterval(this.heartbeat)
    this.heartbeat = null
  }

  private async beat(): Promise<void> {
    if (!this.session) return
    try {
      const response = await this.authorizedFetch(HEARTBEAT_PATH, { method: 'POST' }, { purpose: 'heartbeat' })
      if (!response.ok && response.status !== 401) {
        logger.warn('EasyIdea heartbeat returned a non-success status', { status: response.status })
      }
    } catch (error) {
      logger.warn('EasyIdea heartbeat failed', { error: describeError(error) })
    }
  }

  private forget(): void {
    this.stopHeartbeat()
    this.session = null
    this.refreshing = null
    this.spentTokens.length = 0
  }

  /**
   * Main's copy of the session no longer works: forget it and ask the main window to sign in again.
   * Asked once; a new session from the renderer (or a successful refresh) allows the next request.
   */
  private askToSignInAgain(reason: EasyIdeaReauthRequiredPayload['reason'], message: string): void {
    if (this.reauthRequested) return
    this.reauthRequested = true
    this.forget()
    logger.warn('EasyIdea reauthentication required', { reason })
    this.renderer?.requestReauth({ reason, message })
  }
}

export const easyIdeaAuthBrokerService = new EasyIdeaAuthBrokerService()
