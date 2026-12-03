import type { AuthUser } from '@renderer/store/auth'

export const AUTH_TOKEN_KEYS = {
  access: 'auth_access_token',
  refresh: 'auth_refresh_token',
  user: 'auth_user'
} as const

export function getStoredAccessToken(): string | null {
  return localStorage.getItem(AUTH_TOKEN_KEYS.access)
}

export function getStoredRefreshToken(): string | null {
  return localStorage.getItem(AUTH_TOKEN_KEYS.refresh)
}

export function saveStoredTokens(accessToken: string, refreshToken: string) {
  localStorage.setItem(AUTH_TOKEN_KEYS.access, accessToken)
  localStorage.setItem(AUTH_TOKEN_KEYS.refresh, refreshToken)
}

export function saveStoredUser(user: AuthUser) {
  localStorage.setItem(AUTH_TOKEN_KEYS.user, JSON.stringify(user))
}

export function clearStoredAuth() {
  localStorage.removeItem(AUTH_TOKEN_KEYS.access)
  localStorage.removeItem(AUTH_TOKEN_KEYS.refresh)
  localStorage.removeItem(AUTH_TOKEN_KEYS.user)
}

export function getStoredUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(AUTH_TOKEN_KEYS.user)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}
