import { loggerService } from '@logger'
import { API_BASE_URL } from '@renderer/config/api'
import { EMPTY_MODEL } from '@renderer/config/models/default'
import store from '@renderer/store'
import { type AuthUser, clearAuth, setAuthUser } from '@renderer/store/auth'
import { clearBillingState } from '@renderer/store/billing'
import { setDefaultModel, setQuickModel, setTranslateModel, updateProvider } from '@renderer/store/llm'
import { setNotificationSummary } from '@renderer/store/notifications'
import type { NotificationSummary } from '@renderer/types/growth'
import type { EasyIdeaAuthUpdatedPayload, EasyIdeaReauthRequiredPayload } from '@shared/easyideaAuth'

import { NotificationService } from './NotificationService'
const logger = loggerService.withContext('AuthService')
export const AUTH_SESSION_EXPIRED_EVENT = 'easyidea:auth-session-expired'

const TOKEN_KEYS = {
  access: 'auth_access_token',
  refresh: 'auth_refresh_token',
  user: 'auth_user',
  visitor: 'activity_visitor_id'
}

let heartbeatTimer: ReturnType<typeof setInterval> | null = null
const HEARTBEAT_INTERVAL_MS = 60 * 1000
let sessionExpiredNotificationDispatched = false

export type AuthSessionExpiredReason = 'refresh_failed' | 'request_unauthorized'

export type AuthSessionExpiredEventDetail = {
  message?: string
  reason: AuthSessionExpiredReason
}

export class AuthSessionExpiredError extends Error {
  readonly reason: AuthSessionExpiredReason

  constructor(message: string = 'Invalid or expired token', reason: AuthSessionExpiredReason = 'request_unauthorized') {
    super(message)
    this.name = 'AuthSessionExpiredError'
    this.reason = reason
  }
}

export function isAuthSessionExpiredError(error: unknown): error is AuthSessionExpiredError {
  return error instanceof Error && error.name === 'AuthSessionExpiredError'
}

type AppInfoPayload = {
  arch?: string
  clientId?: string
  cpuName?: string
  deviceType?: string
  hostname?: string
  platform?: string
}

type VerificationCodeType = 'REGISTER' | 'LOGIN' | 'PASSWORD_RESET' | 'BIND_PHONE' | 'BIND_EMAIL'

type AuthResponsePayload = {
  accessToken: string
  refreshToken: string
  user: {
    id: string
    email?: string | null
    phone?: string | null
    username: string
    avatar?: string | null
  }
}

type UserProfileResponsePayload = {
  success: boolean
  data: {
    id: string
    email?: string | null
    phone?: string | null
    username: string
    avatar?: string | null
  }
}

export async function getDevicePayload(): Promise<{ deviceId?: string; deviceInfo?: string }> {
  try {
    const appInfo = (await window.api.getAppInfo()) as AppInfoPayload
    const deviceInfo = [appInfo.hostname, appInfo.platform, appInfo.arch, appInfo.deviceType, appInfo.cpuName]
      .filter(Boolean)
      .join(' | ')

    return {
      deviceId: appInfo.clientId,
      deviceInfo: deviceInfo || undefined
    }
  } catch (err) {
    logger.warn('Failed to collect device payload', err as Error)
    return {}
  }
}

function getAccessToken(): string | null {
  return localStorage.getItem(TOKEN_KEYS.access)
}

function getRefreshToken(): string | null {
  return localStorage.getItem(TOKEN_KEYS.refresh)
}

function saveTokens(accessToken: string, refreshToken: string) {
  sessionExpiredNotificationDispatched = false
  localStorage.setItem(TOKEN_KEYS.access, accessToken)
  localStorage.setItem(TOKEN_KEYS.refresh, refreshToken)
}

function saveUser(user: AuthUser) {
  localStorage.setItem(TOKEN_KEYS.user, JSON.stringify(user))
}

function clearTokens() {
  localStorage.removeItem(TOKEN_KEYS.access)
  localStorage.removeItem(TOKEN_KEYS.refresh)
  localStorage.removeItem(TOKEN_KEYS.user)
}

function hasStoredSession(): boolean {
  return Boolean(getRefreshToken() && getSavedUser())
}

function hasClientAuthState(): boolean {
  const authState = store.getState().auth
  return Boolean(getAccessToken() || getRefreshToken() || getSavedUser() || authState.isLoggedIn)
}

function hasActiveStoredSession(): boolean {
  const authState = store.getState().auth
  return Boolean(getAccessToken() && getRefreshToken() && getSavedUser() && authState.isLoggedIn)
}

function notifySessionExpired(detail: AuthSessionExpiredEventDetail): void {
  if (sessionExpiredNotificationDispatched) {
    return
  }

  sessionExpiredNotificationDispatched = true
  window.dispatchEvent(new CustomEvent<AuthSessionExpiredEventDetail>(AUTH_SESSION_EXPIRED_EVENT, { detail }))
}

function clearManagedEasyIdeaDefaults() {
  const llmState = store.getState().llm

  store.dispatch(
    updateProvider({
      id: 'easyidea',
      enabled: false,
      models: []
    })
  )

  if (llmState.defaultModel?.provider === 'easyidea') {
    store.dispatch(setDefaultModel({ model: { ...EMPTY_MODEL } }))
  }

  if (llmState.quickModel?.provider === 'easyidea') {
    store.dispatch(setQuickModel({ model: { ...EMPTY_MODEL } }))
  }

  if (llmState.translateModel?.provider === 'easyidea') {
    store.dispatch(setTranslateModel({ model: { ...EMPTY_MODEL } }))
  }
}

async function clearLocalAuthState(): Promise<void> {
  stopHeartbeat()
  clearTokens()
  await clearAuthStateFromMain()
  clearManagedEasyIdeaDefaults()
  store.dispatch(clearBillingState())
  store.dispatch(clearAuth())
}

async function expireStoredSession(
  detail: AuthSessionExpiredEventDetail,
  options: { notify?: boolean } = {}
): Promise<void> {
  const shouldNotify = options.notify ?? true
  const hadClientAuthState = hasClientAuthState()

  await clearLocalAuthState()

  if (shouldNotify && hadClientAuthState) {
    notifySessionExpired(detail)
  }
}

async function getResponseMessage(response: Response): Promise<string | undefined> {
  try {
    const payload = (await response.clone().json()) as { message?: unknown }
    return typeof payload.message === 'string' ? payload.message : undefined
  } catch {
    return undefined
  }
}

function buildAuthUser(user: AuthResponsePayload['user'] | UserProfileResponsePayload['data']): AuthUser {
  return {
    id: user.id,
    email: user.email,
    phone: user.phone,
    username: user.username,
    avatar: user.avatar || undefined
  }
}

async function syncManagedEasyIdeaStateAfterAuth(): Promise<void> {
  try {
    const { default: BillingService } = await import('./BillingService')
    await BillingService.syncBillingState()
  } catch (err) {
    logger.warn('Failed to sync managed EasyIdea state after auth', err as Error)
  }

  try {
    const { default: EnterpriseService } = await import('./EnterpriseService')
    await EnterpriseService.syncEnterpriseState({ enableProviderIfActive: true })
  } catch (err) {
    logger.warn('Failed to sync enterprise state after auth', err as Error)
  }
}

async function applyAuthResult(data: AuthResponsePayload): Promise<AuthUser> {
  saveTokens(data.accessToken, data.refreshToken)
  const user = buildAuthUser(data.user)
  saveUser(user)
  store.dispatch(setAuthUser(user))
  await syncAuthStateToMain(data.accessToken, data.refreshToken, user)
  await syncManagedEasyIdeaStateAfterAuth()
  startHeartbeat()
  return user
}

async function syncAuthStateToMain(accessToken: string, refreshToken: string, user?: AuthUser | null): Promise<void> {
  try {
    await window.api.easyidea.syncAuth({
      accessToken,
      refreshToken,
      apiBaseUrl: API_BASE_URL,
      user: user ?? undefined
    })
  } catch (err) {
    logger.warn('Failed to sync EasyIdea auth state to main process', err as Error)
  }
}

async function clearAuthStateFromMain(): Promise<void> {
  try {
    await window.api.easyidea.clearAuthSync()
  } catch (err) {
    logger.warn('Failed to clear EasyIdea auth state in main process', err as Error)
  }
}

function getSavedUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(TOKEN_KEYS.user)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function generateVisitorId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '')
  }

  return `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`
}

function getVisitorId(): string {
  const existing = localStorage.getItem(TOKEN_KEYS.visitor)
  if (existing && /^[A-Za-z0-9_-]{8,128}$/.test(existing)) {
    return existing
  }

  const created = generateVisitorId()
  localStorage.setItem(TOKEN_KEYS.visitor, created)
  return created
}

async function authFetch(
  url: string,
  options: RequestInit = {},
  authOptions: { notifyOnAuthFailure?: boolean } = {}
): Promise<Response> {
  const token = getAccessToken()
  const notifyOnAuthFailure = authOptions.notifyOnAuthFailure ?? true
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>)
  }
  if (token) {
    headers['Authorization'] = `Bearer ${token}`
  }

  let res = await fetch(`${API_BASE_URL}${url}`, { ...options, headers })
  let refreshInvalidatedSession = false
  let refreshFailedWithoutInvalidatingSession = false

  if (res.status === 401 && getRefreshToken()) {
    const refreshed = await refreshToken({ notifyOnFailure: notifyOnAuthFailure })
    if (refreshed) {
      headers['Authorization'] = `Bearer ${getAccessToken()}`
      res = await fetch(`${API_BASE_URL}${url}`, { ...options, headers })
    } else if (!getRefreshToken()) {
      refreshInvalidatedSession = true
    } else if (getRefreshToken()) {
      refreshFailedWithoutInvalidatingSession = true
    }
  }

  if (
    res.status === 401 &&
    notifyOnAuthFailure &&
    !refreshInvalidatedSession &&
    !refreshFailedWithoutInvalidatingSession &&
    hasClientAuthState()
  ) {
    await expireStoredSession({
      message: await getResponseMessage(res),
      reason: 'request_unauthorized'
    })
  }

  return res
}

async function refreshToken(options: { notifyOnFailure?: boolean } = {}): Promise<boolean> {
  try {
    const rt = getRefreshToken()
    if (!rt) return false

    const res = await fetch(`${API_BASE_URL}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: rt })
    })

    if (!res.ok) {
      if (res.status !== 401 && res.status !== 403) {
        logger.warn('Token refresh request failed', {
          status: res.status,
          message: await getResponseMessage(res)
        })
        return false
      }

      await expireStoredSession(
        {
          message: await getResponseMessage(res),
          reason: 'refresh_failed'
        },
        { notify: options.notifyOnFailure ?? true }
      )
      return false
    }

    const data = await res.json()
    saveTokens(data.accessToken, data.refreshToken)
    await syncAuthStateToMain(data.accessToken, data.refreshToken, getSavedUser())
    return true
  } catch (err) {
    logger.error('Token refresh failed', err as Error)
    return false
  }
}

async function login(identifier: string, password: string): Promise<{ success: boolean; message?: string }> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, password })
    })
    const data = await res.json()
    if (!res.ok) return { success: false, message: data.message || 'Login failed' }

    const user = await applyAuthResult(data as AuthResponsePayload)
    logger.info('Login successful', { userId: user.id })
    return { success: true }
  } catch (err) {
    logger.error('Login error', err as Error)
    return { success: false, message: 'Network error' }
  }
}

async function register(params: {
  email: string
  username: string
  password: string
  code: string
  inviteCode?: string
}): Promise<{ success: boolean; message?: string }> {
  try {
    const { code, ...rest } = params
    const normalizedInviteCode = rest.inviteCode?.trim()
    const res = await fetch(`${API_BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...rest,
        ...(normalizedInviteCode ? { inviteCode: normalizedInviteCode } : { inviteCode: undefined }),
        verificationCode: code
      })
    })
    const data = await res.json()
    if (!res.ok) return { success: false, message: data.message || 'Register failed' }

    const user = await applyAuthResult(data as AuthResponsePayload)
    logger.info('Register successful', { userId: user.id })
    return { success: true }
  } catch (err) {
    logger.error('Register error', err as Error)
    return { success: false, message: 'Network error' }
  }
}

/** A picture whose characters the server wants to have read before it sends another code. */
export type PictureCode = { id: string; image: string }
type SendCodeResult = { success: boolean; message?: string }
/** A sent (or refused) code, or the picture to read first; `wrong` when it replaces one that was misread. */
export type SendCodeReply = SendCodeResult & { pictureCode?: PictureCode; wrong?: boolean }

async function sendCode(identifier: string, type: VerificationCodeType = 'REGISTER'): Promise<SendCodeResult> {
  const request = async (pictureCode?: { id: string; answer: string }): Promise<SendCodeReply> => {
    const res = await fetch(`${API_BASE_URL}/api/auth/code/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, type, app: 'easyidea', pictureCode })
    })
    const data = await res.json()
    if (res.ok) return { success: true }
    if (data.error === 'PICTURE_CODE_REQUIRED' && data.pictureCode) {
      return { success: false, pictureCode: data.pictureCode, wrong: data.reason === 'WRONG' }
    }
    return { success: false, message: data.message || 'Send code failed' }
  }

  try {
    const reply = await request()
    if (!reply.pictureCode) return reply
    const { askPictureCode } = await import('@renderer/components/Auth/PictureCodeDialog')
    return await askPictureCode(reply.pictureCode, request)
  } catch (err) {
    logger.error('Send code error', err as Error)
    return { success: false, message: 'Network error' }
  }
}

async function sendResetCode(identifier: string): Promise<{ success: boolean; message?: string }> {
  return sendCode(identifier, 'PASSWORD_RESET')
}

async function loginByCode(
  identifier: string,
  verificationCode: string,
  inviteCode?: string
): Promise<{ success: boolean; message?: string }> {
  try {
    const devicePayload = await getDevicePayload()
    const normalizedInviteCode = inviteCode?.trim()
    const res = await fetch(`${API_BASE_URL}/api/auth/login/code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier,
        verificationCode,
        ...(normalizedInviteCode ? { inviteCode: normalizedInviteCode } : {}),
        ...devicePayload
      })
    })
    const data = await res.json()
    if (!res.ok) return { success: false, message: data.message || 'Code login failed' }

    const user = await applyAuthResult(data as AuthResponsePayload)
    logger.info('Code login successful', { userId: user.id })
    return { success: true }
  } catch (err) {
    logger.error('Code login error', err as Error)
    return { success: false, message: 'Network error' }
  }
}

async function registerEnterprise(params: {
  identifier: string
  username: string
  password: string
  code: string
  licenseKey: string
}): Promise<{ success: boolean; message?: string }> {
  try {
    const { code, ...rest } = params
    const normalizedIdentifier = rest.identifier.trim()
    const contactPayload = normalizedIdentifier.includes('@')
      ? { email: normalizedIdentifier.toLowerCase() }
      : { phone: normalizedIdentifier }
    const devicePayload = await getDevicePayload()
    const res = await fetch(`${API_BASE_URL}/api/auth/register-enterprise`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...rest,
        ...contactPayload,
        ...devicePayload,
        verificationCode: code
      })
    })
    const data = await res.json()
    if (!res.ok) return { success: false, message: data.message || 'Enterprise activation failed' }

    const user = await applyAuthResult(data as AuthResponsePayload)
    logger.info('Enterprise register successful', { userId: user.id })
    return { success: true }
  } catch (err) {
    logger.error('Enterprise register error', err as Error)
    return { success: false, message: 'Network error' }
  }
}

async function updateUsername(username: string): Promise<{ success: boolean; message?: string }> {
  try {
    const res = await authFetch('/api/user/profile', {
      method: 'PUT',
      body: JSON.stringify({ username })
    })
    const data = (await res.json().catch(() => ({}))) as Partial<UserProfileResponsePayload> & { message?: string }
    if (!res.ok) return { success: false, message: data.message || 'Failed to update username' }
    if (!data.data) return { success: false, message: 'Failed to update username' }

    const user = buildAuthUser(data.data)
    saveUser(user)
    store.dispatch(setAuthUser(user))
    await syncAuthStateToMain(getAccessToken() || '', getRefreshToken() || '', user)
    return { success: true }
  } catch (err) {
    logger.error('Update username error', err as Error)
    return { success: false, message: 'Network error' }
  }
}

async function resetPassword(params: {
  email: string
  code: string
  newPassword: string
}): Promise<{ success: boolean; message?: string }> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/auth/password/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: params.email,
        verificationCode: params.code,
        newPassword: params.newPassword
      })
    })
    const data = await res.json()
    if (!res.ok) return { success: false, message: data.message || 'Reset password failed' }
    return { success: true }
  } catch (err) {
    logger.error('Reset password error', err as Error)
    return { success: false, message: 'Network error' }
  }
}

async function logout(): Promise<void> {
  try {
    // authFetch sends JSON; the server rejects a JSON request without a body (400) and keeps the session
    await authFetch('/api/auth/logout', { method: 'POST', body: '{}' }, { notifyOnAuthFailure: false })
  } catch (err) {
    logger.error('Logout request error', err as Error)
  } finally {
    await clearLocalAuthState()
    sessionExpiredNotificationDispatched = false
    logger.info('User logged out')
  }
}

async function sendActivityHeartbeat(): Promise<void> {
  const visitorId = getVisitorId()
  const lastNotificationSyncAt = store.getState().notifications.lastSyncAt
  const response = await authFetch('/api/activity/heartbeat', {
    method: 'POST',
    body: JSON.stringify({
      visitorId,
      ...(lastNotificationSyncAt ? { lastNotificationSyncAt } : {})
    })
  })
  const payload = (await response.json().catch(() => null)) as {
    data?: {
      notificationSync?: NotificationSummary | null
    }
  } | null

  const notificationSync = payload?.data?.notificationSync
  if (!notificationSync) {
    return
  }

  store.dispatch(setNotificationSummary(notificationSync))

  if (lastNotificationSyncAt) {
    const notificationService = NotificationService.getInstance()
    for (const item of notificationSync.latest) {
      void notificationService.send({
        id: item.id,
        type: 'info',
        title: item.title,
        message: item.body,
        source: 'update',
        timestamp: Date.now()
      })
    }
  }
}

function startHeartbeat() {
  stopHeartbeat()

  void sendActivityHeartbeat().catch((err) => {
    logger.error('Initial heartbeat failed', err as Error)
  })

  heartbeatTimer = setInterval(async () => {
    try {
      await sendActivityHeartbeat()
    } catch (err) {
      logger.error('Heartbeat failed', err as Error)
    }
  }, HEARTBEAT_INTERVAL_MS)
}

function stopHeartbeat() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer)
    heartbeatTimer = null
  }
}

async function tryRestoreSession(): Promise<boolean> {
  const currentAccessToken = getAccessToken()
  const currentRefreshToken = getRefreshToken()
  const currentUser = getSavedUser()

  if (currentAccessToken) {
    await syncAuthStateToMain(currentAccessToken, currentRefreshToken || '', currentUser)
    if (currentUser) {
      store.dispatch(setAuthUser(currentUser))
      await syncManagedEasyIdeaStateAfterAuth()
      if (!hasActiveStoredSession()) {
        return false
      }
      startHeartbeat()
      logger.info('Auth session synchronized from local storage', { userId: currentUser.id })
      return true
    }
  }

  const rt = getRefreshToken()
  if (!rt) return false

  const refreshed = await refreshToken()
  if (!refreshed) return false

  const user = getSavedUser()
  if (user) {
    store.dispatch(setAuthUser(user))
    await syncAuthStateToMain(getAccessToken() || '', getRefreshToken() || '', user)
    await syncManagedEasyIdeaStateAfterAuth()
    if (!hasActiveStoredSession()) {
      return false
    }
    startHeartbeat()
    logger.info('Session restored', { userId: user.id })
    return true
  }

  return false
}

// ---------------------------------------------------------------------------------------------
// The main process's side of the session (main window only)
// ---------------------------------------------------------------------------------------------

/**
 * Tokens the main process got from a refresh of its own. They are stored the way this renderer's own
 * refresh stores them, and not synced back. Ignored when nobody is signed in here, when they belong
 * to another account, and when this renderer no longer holds the refresh token they replace: it
 * refreshed by itself meanwhile, synced the result, and keeps it.
 */
function applyMainProcessTokens(update: EasyIdeaAuthUpdatedPayload): boolean {
  const user = getSavedUser()
  const current = getRefreshToken()
  let ignored: string | null = null
  if (!store.getState().auth.isLoggedIn || !user || !current) ignored = 'signed out'
  else if (update.user?.id !== user.id) ignored = 'another account'
  else if (current !== update.replacesRefreshToken) ignored = 'already replaced here'

  if (ignored) {
    logger.info('Ignored EasyIdea tokens from the main process', { why: ignored })
    return false
  }
  saveTokens(update.accessToken, update.refreshToken)
  logger.info('Stored EasyIdea tokens refreshed by the main process', { userId: user?.id })
  return true
}

/**
 * The main process's copy of the session stopped working. A session held here is expired the way a
 * failed refresh expires it, minus the session-expired event: the caller asks to sign in itself.
 * Answers whether there was a session to expire.
 */
async function expireSessionForMainProcess(request: EasyIdeaReauthRequiredPayload): Promise<boolean> {
  logger.warn('Main process requested EasyIdea reauthentication', { reason: request.reason })
  if (!hasClientAuthState()) return false
  await expireStoredSession({ message: request.message, reason: 'refresh_failed' }, { notify: false })
  return true
}

/**
 * Subscribes to the main process's token refreshes and re-auth requests; returns the unsubscribe.
 * `askToSignIn` runs after a re-auth request, told whether a session expired because of it.
 */
function followMainProcessAuth(askToSignIn: (sessionExpired: boolean) => void): () => void {
  const stopTokens = window.api.easyidea.onAuthUpdated((update) => {
    applyMainProcessTokens(update)
  })
  const stopReauth = window.api.easyidea.onReauthRequired((request) => {
    void expireSessionForMainProcess(request).then(askToSignIn)
  })
  return () => {
    stopTokens()
    stopReauth()
  }
}

const AuthService = {
  authFetch,
  login,
  loginByCode,
  register,
  registerEnterprise,
  sendCode,
  sendResetCode,
  updateUsername,
  resetPassword,
  logout,
  refreshToken,
  tryRestoreSession,
  startHeartbeat,
  stopHeartbeat,
  getDevicePayload,
  getAccessToken,
  getSavedUser,
  hasStoredSession,
  applyMainProcessTokens,
  expireSessionForMainProcess,
  followMainProcessAuth
}

export default AuthService
