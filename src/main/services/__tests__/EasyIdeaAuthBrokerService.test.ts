import type { EasyIdeaAuthSyncPayload } from '@shared/easyideaAuth'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { EasyIdeaAuthBrokerService } from '../EasyIdeaAuthBrokerService'

const SERVER = 'https://api.example.test'
const alice = { id: 'u-alice', username: 'alice' }

const signedIn = (tokens: { access: string; refresh: string }, user = alice): EasyIdeaAuthSyncPayload => ({
  accessToken: tokens.access,
  refreshToken: tokens.refresh,
  apiBaseUrl: `${SERVER}/`,
  user
})

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** A server that accepts one access token and answers a refresh with `next`, or fails it with `refreshStatus`. */
function fakeServer(options: {
  validAccess: string
  next?: { access: string; refresh: string }
  refreshStatus?: number
}) {
  let validAccess = options.validAccess
  const refreshBodies: unknown[] = []
  let releaseRefresh: (() => void) | null = null
  let holdRefresh = false
  const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
    if (url.endsWith('/api/auth/refresh')) {
      refreshBodies.push(JSON.parse(String(init.body)))
      if (holdRefresh) await new Promise<void>((resolve) => (releaseRefresh = resolve))
      if (options.refreshStatus) return json(options.refreshStatus, { message: 'nope' })
      const next = options.next!
      validAccess = next.access
      return json(200, { accessToken: next.access, refreshToken: next.refresh, user: alice })
    }
    const auth = new Headers(init.headers).get('Authorization')
    return auth === `Bearer ${validAccess}` ? json(200, { ok: true }) : json(401, { message: 'expired' })
  })
  return {
    fetchMock,
    refreshBodies,
    holdNextRefresh: () => (holdRefresh = true),
    release: () => releaseRefresh?.()
  }
}

describe('EasyIdeaAuthBrokerService', () => {
  const sendTokens = vi.fn()
  const requestReauth = vi.fn()
  let broker: EasyIdeaAuthBrokerService

  beforeEach(() => {
    sendTokens.mockReset()
    requestReauth.mockReset()
    broker = new EasyIdeaAuthBrokerService()
    broker.connectRenderer({ sendTokens, requestReauth })
  })

  afterEach(() => {
    broker.clearAuth()
    vi.unstubAllGlobals()
  })

  it('sends nothing back when the renderer syncs its session', () => {
    broker.syncAuth(signedIn({ access: 'A0', refresh: 'R0' }))
    broker.syncAuth(signedIn({ access: 'A1', refresh: 'R1' }))

    expect(sendTokens).not.toHaveBeenCalled()
    expect(requestReauth).not.toHaveBeenCalled()
    expect(broker.getAuthState()).toMatchObject({ accessToken: 'A1', refreshToken: 'R1', apiBaseUrl: SERVER })
  })

  it('refreshes on a 401, retries with the new token and sends the new pair to the renderer once', async () => {
    const server = fakeServer({ validAccess: 'A-other', next: { access: 'A1', refresh: 'R1' } })
    vi.stubGlobal('fetch', server.fetchMock)
    broker.syncAuth(signedIn({ access: 'A0', refresh: 'R0' }))

    const response = await broker.authorizedFetch('/api/easyidea/v1/ocr/text-regions', { method: 'POST' })

    expect(response.status).toBe(200)
    expect(server.refreshBodies).toEqual([{ refreshToken: 'R0' }])
    expect(sendTokens).toHaveBeenCalledTimes(1)
    expect(sendTokens).toHaveBeenCalledWith({
      accessToken: 'A1',
      refreshToken: 'R1',
      replacesRefreshToken: 'R0',
      user: alice
    })
    expect(broker.getAuthState()).toMatchObject({ accessToken: 'A1', refreshToken: 'R1' })
    const retried = server.fetchMock.mock.calls.at(-1)!
    expect(new Headers(retried[1]?.headers).get('Authorization')).toBe('Bearer A1')
  })

  it('shares one refresh between concurrent 401s', async () => {
    const server = fakeServer({ validAccess: 'A-other', next: { access: 'A1', refresh: 'R1' } })
    vi.stubGlobal('fetch', server.fetchMock)
    broker.syncAuth(signedIn({ access: 'A0', refresh: 'R0' }))

    await Promise.all([broker.authorizedFetch('/a'), broker.authorizedFetch('/b')])

    expect(server.refreshBodies).toHaveLength(1)
    expect(sendTokens).toHaveBeenCalledTimes(1)
  })

  it('hands its newer pair back when a window syncs a refresh token main already rotated away', async () => {
    const server = fakeServer({ validAccess: 'A-other', next: { access: 'A1', refresh: 'R1' } })
    vi.stubGlobal('fetch', server.fetchMock)
    broker.syncAuth(signedIn({ access: 'A0', refresh: 'R0' }))
    await broker.authorizedFetch('/x')
    sendTokens.mockReset()

    // e.g. the window reloaded before it stored the update, and restores the old pair
    broker.syncAuth(signedIn({ access: 'A0', refresh: 'R0' }))

    expect(broker.getAuthState()).toMatchObject({ accessToken: 'A1', refreshToken: 'R1' })
    expect(sendTokens).toHaveBeenCalledTimes(1)
    expect(sendTokens).toHaveBeenCalledWith(expect.objectContaining({ refreshToken: 'R1', replacesRefreshToken: 'R0' }))
  })

  it('takes a pair the renderer syncs after its own refresh, without sending anything', async () => {
    const server = fakeServer({ validAccess: 'A-other', next: { access: 'A1', refresh: 'R1' } })
    vi.stubGlobal('fetch', server.fetchMock)
    broker.syncAuth(signedIn({ access: 'A0', refresh: 'R0' }))
    await broker.authorizedFetch('/x')
    sendTokens.mockReset()

    broker.syncAuth(signedIn({ access: 'A2', refresh: 'R2' }))

    expect(broker.getAuthState()).toMatchObject({ accessToken: 'A2', refreshToken: 'R2' })
    expect(sendTokens).not.toHaveBeenCalled()
  })

  it('drops a refresh that finishes after the renderer signed out', async () => {
    const server = fakeServer({ validAccess: 'A-other', next: { access: 'A1', refresh: 'R1' } })
    vi.stubGlobal('fetch', server.fetchMock)
    broker.syncAuth(signedIn({ access: 'A0', refresh: 'R0' }))
    server.holdNextRefresh()

    const pending = broker.authorizedFetch('/x')
    await vi.waitFor(() => expect(server.refreshBodies).toHaveLength(1))
    broker.clearAuth()
    server.release()
    const response = await pending

    expect(response.status).toBe(401)
    expect(broker.getAuthState()).toBeNull()
    expect(sendTokens).not.toHaveBeenCalled()
  })

  it('asks the renderer to sign in again once when its refresh is refused', async () => {
    const server = fakeServer({ validAccess: 'A-other', refreshStatus: 401 })
    vi.stubGlobal('fetch', server.fetchMock)
    broker.syncAuth(signedIn({ access: 'A0', refresh: 'R0' }))

    await broker.authorizedFetch('/x')
    await broker.authorizedFetch('/y')

    expect(requestReauth).toHaveBeenCalledTimes(1)
    expect(requestReauth).toHaveBeenCalledWith(expect.objectContaining({ reason: 'refresh_failed' }))
    expect(sendTokens).not.toHaveBeenCalled()
    expect(broker.getAuthState()).toBeNull()

    // a new session from the renderer allows the next request
    broker.syncAuth(signedIn({ access: 'A5', refresh: 'R5' }))
    await broker.authorizedFetch('/z')
    expect(requestReauth).toHaveBeenCalledTimes(2)
  })
})
