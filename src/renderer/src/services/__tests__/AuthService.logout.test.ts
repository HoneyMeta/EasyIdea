/**
 * Signing out tells the server to end the session. The request is JSON (authFetch sends
 * Content-Type: application/json), and the EasyIdea server, like any Fastify app, answers a JSON request
 * without a body with 400 before it looks at the session, so the request needs a body.
 */
import AuthService from '@renderer/services/AuthService'
import store from '@renderer/store'
import { clearAuth, setAuthUser } from '@renderer/store/auth'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@renderer/services/BillingService', () => ({ default: { syncBillingState: vi.fn() } }))
vi.mock('@renderer/services/EnterpriseService', () => ({ default: { syncEnterpriseState: vi.fn() } }))

const alice = { id: 'u-alice', username: 'alice' }
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  localStorage.clear()
  store.dispatch(clearAuth())
  Object.assign(window, {
    api: {
      ...(window as any).api,
      easyidea: { syncAuth: vi.fn(async () => undefined), clearAuthSync: vi.fn(async () => undefined) }
    }
  })
  fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    const isJson = new Headers(init?.headers).get('Content-Type') === 'application/json'
    if (isJson && (init?.body === undefined || init.body === '')) {
      return new Response(JSON.stringify({ code: 'FST_ERR_CTP_EMPTY_JSON_BODY' }), { status: 400 })
    }
    return new Response(JSON.stringify({ success: true }), { status: 200 })
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('AuthService.logout', () => {
  it('sends a JSON body the server accepts, then forgets the session here', async () => {
    localStorage.setItem('auth_access_token', 'A0')
    localStorage.setItem('auth_refresh_token', 'R0')
    localStorage.setItem('auth_user', JSON.stringify(alice))
    store.dispatch(setAuthUser(alice))

    await AuthService.logout()

    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/api/auth/logout'))
    expect(call).toBeDefined()
    const response = await fetchMock.mock.results[fetchMock.mock.calls.indexOf(call!)].value
    expect(response.status).toBe(200)
    expect(new Headers(call![1]?.headers).get('Authorization')).toBe('Bearer A0')
    expect(localStorage.getItem('auth_access_token')).toBeNull()
    expect(store.getState().auth.isLoggedIn).toBe(false)
  })
})
