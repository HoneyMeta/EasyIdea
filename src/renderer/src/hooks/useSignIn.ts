import { loggerService } from '@logger'
import AuthService, {
  AUTH_SESSION_EXPIRED_EVENT,
  type AuthSessionExpiredEventDetail
} from '@renderer/services/AuthService'
import { useAppSelector } from '@renderer/store'
import { useCallback, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

const log = loggerService.withContext('useSignIn')

/**
 * EasyIdea account, for the main window (mounted once, from useAppInit): restores the saved session
 * at start-up, asks to sign in when it has expired (or when the user never signed in nor skipped),
 * reacts to sessions expiring later, follows the main process's own token refreshes and re-auth
 * requests, and keeps the heartbeat running for signed-in and anonymous users alike.
 */
export function useSignIn() {
  const { t } = useTranslation()
  const { isLoggedIn, loginSkipped } = useAppSelector((state) => state.auth)
  const promptOpen = useRef(false)
  const checkedAtStart = useRef(false)

  const askToSignIn = useCallback(
    async (sessionExpired = false) => {
      if (promptOpen.current) return
      promptOpen.current = true
      try {
        if (sessionExpired) window.toast?.warning?.(t('auth.session_expired'))
        const { default: LoginModal } = await import('@renderer/components/Auth/LoginModal')
        await LoginModal.show()
      } finally {
        promptOpen.current = false
      }
    },
    [t]
  )

  // One subscription for the window's lifetime, declared before the start-up restore: main may
  // answer that restore's sync with newer tokens.
  const latestAskToSignIn = useRef(askToSignIn)
  useEffect(() => {
    latestAskToSignIn.current = askToSignIn
  }, [askToSignIn])
  useEffect(
    () => AuthService.followMainProcessAuth((sessionExpired) => void latestAskToSignIn.current(sessionExpired)),
    []
  )

  useEffect(() => {
    const onExpired = (event: Event) => {
      log.warn('EasyIdea auth session expired', (event as CustomEvent<AuthSessionExpiredEventDetail>).detail)
      void askToSignIn(true)
    }
    window.addEventListener(AUTH_SESSION_EXPIRED_EVENT, onExpired)
    return () => window.removeEventListener(AUTH_SESSION_EXPIRED_EVENT, onExpired)
  }, [askToSignIn])

  useEffect(() => {
    if (checkedAtStart.current) return
    checkedAtStart.current = true
    void (async () => {
      const hadSession =
        AuthService.hasStoredSession() || Boolean(AuthService.getAccessToken() && AuthService.getSavedUser())
      if (await AuthService.tryRestoreSession()) {
        log.info('Auth session restored')
      } else if (hadSession) {
        await askToSignIn(true)
      } else if (!isLoggedIn && !loginSkipped) {
        await askToSignIn()
      }
    })()
  }, [isLoggedIn, loginSkipped, askToSignIn])

  useEffect(() => {
    AuthService.startHeartbeat()
    return () => AuthService.stopHeartbeat()
  }, [])
}
