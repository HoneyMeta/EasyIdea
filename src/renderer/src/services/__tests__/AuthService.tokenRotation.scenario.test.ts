/**
 * Scenario: the main process refreshes the EasyIdea session before the renderer does.
 *
 * Runs the real renderer AuthService against the real main-process broker, joined by a stand-in for
 * the preload bridge, and a fake EasyIdea server that rotates refresh tokens like the real one: the
 * previous token stays usable for 30 seconds, and any later use of it deletes the session.
 *
 * With the renderer following main's refreshes it stays signed in. Without that subscription (the
 * wiring before this fix) the renderer refreshes with the token main already spent and is signed out.
 */
import AuthService, { AUTH_SESSION_EXPIRED_EVENT } from '@renderer/services/AuthService'
import store from '@renderer/store'
import { clearAuth } from '@renderer/store/auth'
import type {
  EasyIdeaAuthSyncPayload,
  EasyIdeaAuthUpdatedPayload,
  EasyIdeaReauthRequiredPayload
} from '@shared/easyideaAuth'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { EasyIdeaAuthBrokerService } from '../../../../main/services/EasyIdeaAuthBrokerService'

vi.mock('@renderer/services/BillingService', () => ({ default: { syncBillingState: vi.fn() } }))
vi.mock('@renderer/services/EnterpriseService', () => ({ default: { syncEnterpriseState: vi.fn() } }))

const MINUTE = 60_000
const ACCESS_LIFETIME = 15 * MINUTE
const GRACE = 30_000
const user = { id: 'u-alice', username: 'alice' }

const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** One user, one session, rotation with a grace period and deletion on reuse (the account server's behaviour). */
function createFakeAuthServer() {
  let issued = 0
  const accessExpiry = new Map<string, number>()
  let session: { current: string; previous: string | null; previousUntil: number } | null = null
  const log: string[] = []

  const issuePair = () => {
    issued += 1
    const pair = { accessToken: `access-${issued}`, refreshToken: `refresh-${issued}` }
    accessExpiry.set(pair.accessToken, Date.now() + ACCESS_LIFETIME)
    return pair
  }

  const refresh = (token: string) => {
    if (!session) return answer(401, { message: 'SESSION_NOT_FOUND' })
    const usable = token === session.current || (token === session.previous && Date.now() < session.previousUntil)
    if (!usable) {
      session = null
      log.push(`reuse of ${token}: session deleted`)
      return answer(401, { message: 'INVALID_REFRESH_TOKEN' })
    }
    const pair = issuePair()
    session = { current: pair.refreshToken, previous: session.current, previousUntil: Date.now() + GRACE }
    log.push(`${token} -> ${pair.refreshToken}`)
    return answer(200, { ...pair, user })
  }

  const fetch = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const path = new URL(typeof input === 'string' ? input : input instanceof URL ? input : input.url).pathname
    if (path === '/api/auth/login') {
      const pair = issuePair()
      session = { current: pair.refreshToken, previous: null, previousUntil: 0 }
      return answer(200, { ...pair, user })
    }
    if (path === '/api/auth/refresh') return refresh(JSON.parse(String(init.body)).refreshToken)

    const token = new Headers(init.headers).get('Authorization')?.replace(/^Bearer /, '') ?? ''
    const valid = session !== null && (accessExpiry.get(token) ?? 0) > Date.now()
    return valid ? answer(200, { success: true }) : answer(401, { message: 'Invalid or expired token' })
  })

  const endSession = () => {
    session = null
  }

  return { fetch, log, endSession, sessionAlive: () => session !== null }
}

/** The preload bridge between AuthService and the broker, as the main window sees it. */
function connect(broker: EasyIdeaAuthBrokerService) {
  const updated = new Set<(payload: EasyIdeaAuthUpdatedPayload) => void>()
  const reauth = new Set<(payload: EasyIdeaReauthRequiredPayload) => void>()
  const subscribe =
    <T>(listeners: Set<(payload: T) => void>) =>
    (callback: (payload: T) => void) => {
      listeners.add(callback)
      return () => void listeners.delete(callback)
    }
  broker.connectRenderer({
    sendTokens: (payload) => updated.forEach((listener) => listener(copy(payload))),
    requestReauth: (payload) => reauth.forEach((listener) => listener(copy(payload)))
  })
  const easyidea = {
    syncAuth: vi.fn(async (payload: EasyIdeaAuthSyncPayload) => broker.syncAuth(copy(payload))),
    clearAuthSync: vi.fn(async () => broker.clearAuth()),
    onAuthUpdated: subscribe(updated),
    onReauthRequired: subscribe(reauth)
  }
  Object.assign(window, { api: { ...(window as any).api, getAppInfo: vi.fn(async () => ({})), easyidea } })
  return easyidea
}

/** What crossing the process boundary does to a payload. */
const copy = <T>(payload: T): T => JSON.parse(JSON.stringify(payload))

const later = (ms: number) => vi.setSystemTime(Date.now() + ms)

async function mainProcessOcr(broker: EasyIdeaAuthBrokerService) {
  const response = await broker.authorizedFetch('/api/easyidea/v1/ocr/text-regions', { method: 'POST' })
  return response.status
}

describe('token rotation between the main process and the renderer', () => {
  let broker: EasyIdeaAuthBrokerService
  let server: ReturnType<typeof createFakeAuthServer>
  let expired: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-28T09:00:00Z'))
    localStorage.clear()
    store.dispatch(clearAuth())
    server = createFakeAuthServer()
    vi.stubGlobal('fetch', server.fetch)
    broker = new EasyIdeaAuthBrokerService()
    expired = vi.fn()
    window.addEventListener(AUTH_SESSION_EXPIRED_EVENT, expired)
  })

  afterEach(() => {
    window.removeEventListener(AUTH_SESSION_EXPIRED_EVENT, expired)
    AuthService.stopHeartbeat()
    broker.clearAuth()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  /** Signs in, lets main refresh first, and has the renderer refresh more than 30 seconds later. */
  async function mainRefreshesFirst(options: { rendererFollowsMain: boolean }) {
    const bridge = connect(broker)
    const askToSignIn = vi.fn()
    const unfollow = options.rendererFollowsMain ? AuthService.followMainProcessAuth(askToSignIn) : () => undefined

    expect(await AuthService.login('alice@example.test', 'secret')).toEqual({ success: true })
    AuthService.stopHeartbeat() // the scenario sends every request itself
    expect(broker.getAuthState()?.refreshToken).toBe('refresh-1')

    // the access token runs out; an OCR request in the main process is the first to notice
    later(ACCESS_LIFETIME + MINUTE)
    expect(await mainProcessOcr(broker)).toBe(200)
    expect(server.log).toEqual(['refresh-1 -> refresh-2'])

    // well past the 30-second grace, the renderer refreshes
    later(GRACE + 15_000)
    const refreshed = await AuthService.refreshToken()
    const profile = await AuthService.authFetch('/api/user/profile')
    unfollow()
    return { refreshed, profile: profile.status, askToSignIn, bridge }
  }

  it('stays signed in when the renderer follows main’s refresh', async () => {
    const run = await mainRefreshesFirst({ rendererFollowsMain: true })

    expect(run.refreshed).toBe(true)
    expect(run.profile).toBe(200)
    expect(server.log).toEqual(['refresh-1 -> refresh-2', 'refresh-2 -> refresh-3'])
    expect(server.sessionAlive()).toBe(true)
    expect(store.getState().auth.isLoggedIn).toBe(true)
    expect(localStorage.getItem('auth_refresh_token')).toBe('refresh-3')
    // main got the renderer's newer pair and keeps working
    expect(broker.getAuthState()?.refreshToken).toBe('refresh-3')
    expect(await mainProcessOcr(broker)).toBe(200)
    expect(run.askToSignIn).not.toHaveBeenCalled()
    expect(expired).not.toHaveBeenCalled()
  })

  it('signs the user out on the old wiring, where nothing in the renderer follows main', async () => {
    const run = await mainRefreshesFirst({ rendererFollowsMain: false })

    expect(run.refreshed).toBe(false)
    expect(server.log).toEqual(['refresh-1 -> refresh-2', 'reuse of refresh-1: session deleted'])
    expect(server.sessionAlive()).toBe(false)
    expect(store.getState().auth.isLoggedIn).toBe(false)
    expect(localStorage.getItem('auth_refresh_token')).toBeNull()
    expect(expired).toHaveBeenCalledTimes(1)
  })

  it('asks the renderer to sign in again when the server refuses main’s refresh', async () => {
    connect(broker)
    const askToSignIn = vi.fn()
    const unfollow = AuthService.followMainProcessAuth(askToSignIn)
    await AuthService.login('alice@example.test', 'secret')
    AuthService.stopHeartbeat()

    // the session ends on the server (signed out elsewhere); main is the first to find out
    server.endSession()
    later(ACCESS_LIFETIME + MINUTE)
    expect(await mainProcessOcr(broker)).toBe(401)

    await vi.waitFor(() => expect(askToSignIn).toHaveBeenCalledWith(true))
    expect(askToSignIn).toHaveBeenCalledTimes(1)
    expect(store.getState().auth.isLoggedIn).toBe(false)
    expect(localStorage.getItem('auth_refresh_token')).toBeNull()
    expect(broker.getAuthState()).toBeNull()
    unfollow()
  })
})
