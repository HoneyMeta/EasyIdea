/**
 * The EasyIdea session as the main window's renderer and the main process share it. The renderer
 * owns the session (sign-in, sign-out, its own token refreshes) and syncs it to main; main refreshes
 * on its own when one of its requests gets a 401 and then hands the new tokens back. The server
 * rotates refresh tokens and deletes the session when a spent one is used later than 30 seconds
 * after its rotation, so both sides must always hold the newest pair.
 */
export type EasyIdeaAuthUser = {
  id: string
  email?: string | null
  phone?: string | null
  username: string
  avatar?: string
}

/** Renderer → main (EasyIdea_AuthSync): the session after a sign-in, a restore or a renderer refresh. */
export type EasyIdeaAuthSyncPayload = {
  accessToken: string
  refreshToken: string
  apiBaseUrl: string
  user?: EasyIdeaAuthUser | null
}

/** Main → main window (EasyIdea_AuthUpdated): tokens main got from a refresh of its own. */
export type EasyIdeaAuthUpdatedPayload = {
  accessToken: string
  refreshToken: string
  /**
   * The refresh token main held when these arrived, which is the one the window should hold too.
   * A window holding a different one has moved on by itself and keeps what it has.
   */
  replacesRefreshToken: string
  user?: EasyIdeaAuthUser | null
}

/** Main → main window (EasyIdea_ReauthRequired): main's copy of the session no longer works. */
export type EasyIdeaReauthRequiredPayload = {
  reason: 'missing_auth_state' | 'refresh_failed' | 'unauthorized'
  message: string
}
