/**
 * The renderer's side of the main process's token refreshes and re-auth requests: what an update
 * stores (and that it never syncs back), when it is ignored, and that a re-auth request expires the
 * session and opens the login dialog once.
 */
import { useSignIn } from '@renderer/hooks/useSignIn'
import AuthService from '@renderer/services/AuthService'
import store from '@renderer/store'
import { clearAuth, setAuthUser, setLoginSkipped } from '@renderer/store/auth'
import type { EasyIdeaAuthUpdatedPayload, EasyIdeaReauthRequiredPayload } from '@shared/easyideaAuth'
import { renderHook, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { Provider } from 'react-redux'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const loginModal = vi.hoisted(() => ({ show: vi.fn() }))
vi.mock('@renderer/components/Auth/LoginModal', () => ({ default: loginModal }))
vi.mock('@renderer/services/BillingService', () => ({ default: { syncBillingState: vi.fn() } }))
vi.mock('@renderer/services/EnterpriseService', () => ({ default: { syncEnterpriseState: vi.fn() } }))

const alice = { id: 'u-alice', username: 'alice' }

const easyidea = {
  syncAuth: vi.fn(async () => undefined),
  clearAuthSync: vi.fn(async () => undefined),
  onAuthUpdated: vi.fn<(callback: (payload: EasyIdeaAuthUpdatedPayload) => void) => () => void>(() => vi.fn()),
  onReauthRequired: vi.fn<(callback: (payload: EasyIdeaReauthRequiredPayload) => void) => () => void>(() => vi.fn())
}

function signIn(user = alice, tokens = { access: 'A0', refresh: 'R0' }) {
  localStorage.setItem('auth_access_token', tokens.access)
  localStorage.setItem('auth_refresh_token', tokens.refresh)
  localStorage.setItem('auth_user', JSON.stringify(user))
  store.dispatch(setAuthUser(user))
}

const update = (over: Partial<EasyIdeaAuthUpdatedPayload> = {}): EasyIdeaAuthUpdatedPayload => ({
  accessToken: 'A1',
  refreshToken: 'R1',
  replacesRefreshToken: 'R0',
  user: alice,
  ...over
})

const stored = () => [localStorage.getItem('auth_access_token'), localStorage.getItem('auth_refresh_token')]

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  store.dispatch(clearAuth())
  Object.assign(window, { api: { ...(window as any).api, getAppInfo: vi.fn(async () => ({})), easyidea } })
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }))
  )
})

afterEach(() => {
  AuthService.stopHeartbeat()
  vi.unstubAllGlobals()
})

describe('AuthService.applyMainProcessTokens', () => {
  it('stores the tokens main refreshed and does not sync them back', () => {
    signIn()

    expect(AuthService.applyMainProcessTokens(update())).toBe(true)

    expect(stored()).toEqual(['A1', 'R1'])
    expect(easyidea.syncAuth).not.toHaveBeenCalled()
    expect(store.getState().auth.isLoggedIn).toBe(true)
  })

  it('ignores an update while signed out', () => {
    expect(AuthService.applyMainProcessTokens(update())).toBe(false)
    expect(stored()).toEqual([null, null])
  })

  it('ignores an update for another account', () => {
    signIn()
    expect(AuthService.applyMainProcessTokens(update({ user: { id: 'u-bob', username: 'bob' } }))).toBe(false)
    expect(stored()).toEqual(['A0', 'R0'])
  })

  it('keeps its own pair when it already replaced the token main refreshed from', () => {
    signIn(alice, { access: 'A2', refresh: 'R2' })
    expect(AuthService.applyMainProcessTokens(update())).toBe(false)
    expect(stored()).toEqual(['A2', 'R2'])
  })
})

describe('a re-auth request from the main process', () => {
  const wrapper = ({ children }: { children: ReactNode }) => createElement(Provider, { store, children })
  const request: EasyIdeaReauthRequiredPayload = { reason: 'refresh_failed', message: 'sign in again' }

  it('expires the session and opens the login dialog once', async () => {
    signIn()
    loginModal.show.mockReturnValue(new Promise(() => undefined)) // the dialog stays open
    const view = renderHook(() => useSignIn(), { wrapper })
    await waitFor(() => expect(easyidea.syncAuth).toHaveBeenCalled()) // the start-up restore
    expect(easyidea.onReauthRequired).toHaveBeenCalledTimes(1)
    const onReauth = easyidea.onReauthRequired.mock.calls[0][0]

    onReauth(request)
    onReauth(request)

    await waitFor(() => expect(loginModal.show).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(store.getState().auth.isLoggedIn).toBe(false))
    expect(stored()).toEqual([null, null])
    expect(localStorage.getItem('auth_user')).toBeNull()
    expect(easyidea.clearAuthSync).toHaveBeenCalled()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(loginModal.show).toHaveBeenCalledTimes(1)
    view.unmount()
  })

  it('subscribes to both main-process events once and unsubscribes on unmount', () => {
    store.dispatch(setLoginSkipped(true))
    const stopTokens = vi.fn()
    const stopReauth = vi.fn()
    easyidea.onAuthUpdated.mockReturnValueOnce(stopTokens)
    easyidea.onReauthRequired.mockReturnValueOnce(stopReauth)

    const view = renderHook(() => useSignIn(), { wrapper })
    view.rerender()
    expect(easyidea.onAuthUpdated).toHaveBeenCalledTimes(1)
    expect(easyidea.onReauthRequired).toHaveBeenCalledTimes(1)

    view.unmount()
    expect(stopTokens).toHaveBeenCalledTimes(1)
    expect(stopReauth).toHaveBeenCalledTimes(1)
    store.dispatch(setLoginSkipped(false))
  })
})
