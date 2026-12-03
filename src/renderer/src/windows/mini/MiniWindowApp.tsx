/**
 * The mini window, where ResearchClaw's chat runs outside the main window.
 *
 * Inside the common window shell it adds the code-style and quick-panel providers the chat input needs,
 * waits for the persisted store (showing a "preparing" card meanwhile), puts the privacy lock in front,
 * and restores a stored sign-in from the saved user before the home view mounts.
 */
import '@renderer/databases'

import { ErrorBoundary } from '@renderer/components/ErrorBoundary'
import PrivacyLockGate from '@renderer/components/PrivacyLock/PrivacyLockGate'
import { QuickPanelProvider } from '@renderer/components/QuickPanel'
import ResearchClawLogo from '@renderer/components/ResearchClaw/ResearchClawLogo'
import { CodeStyleProvider } from '@renderer/context/CodeStyleProvider'
import AuthService from '@renderer/services/AuthService'
import { persistor, useAppDispatch, useAppSelector } from '@renderer/store'
import { setAuthUser } from '@renderer/store/auth'
import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PersistGate } from 'redux-persist/integration/react'
import styled from 'styled-components'

import { WindowShell } from '../shared/WindowShell'
import HomeWindow from './home/HomeWindow'

function PreparingCard() {
  const { t } = useTranslation()
  return (
    <Backdrop>
      <Card>
        <ResearchClawLogo size={44} />
        <CardTitle>{t('openclaw.miniview.app_name')}</CardTitle>
        <CardNote>{t('openclaw.miniview.preparing_window')}</CardNote>
      </Card>
    </Backdrop>
  )
}

/**
 * A stored session whose user is not in the store yet (the window opened before the main window
 * restored it) gets the saved user; the content waits for that one step.
 */
function SessionRestore({ children }: { children: ReactNode }) {
  const dispatch = useAppDispatch()
  const signedIn = useAppSelector((state) => state.auth.isLoggedIn)
  const [ready, setReady] = useState(() => signedIn || !AuthService.hasStoredSession())

  useEffect(() => {
    if (!signedIn && AuthService.hasStoredSession()) {
      const saved = AuthService.getSavedUser()
      if (saved) dispatch(setAuthUser(saved))
    }
    setReady(true)
  }, [dispatch, signedIn])

  return ready ? <>{children}</> : <PreparingCard />
}

const withChatProviders = (inner: ReactNode) => (
  <CodeStyleProvider>
    <QuickPanelProvider>{inner}</QuickPanelProvider>
  </CodeStyleProvider>
)

export default function MiniWindowApp() {
  return (
    <WindowShell clip wrap={withChatProviders}>
      <PersistGate loading={<PreparingCard />} persistor={persistor}>
        <PrivacyLockGate compact />
        <SessionRestore>
          <ErrorBoundary>
            <HomeWindow />
          </ErrorBoundary>
        </SessionRestore>
      </PersistGate>
    </WindowShell>
  )
}

const Backdrop = styled.div`
  display: flex; align-items: center; justify-content: center; width: 100%; height: 100vh; padding: 18px;
  background: linear-gradient(180deg, rgba(250, 252, 255, 0.98) 0%, rgba(245, 249, 247, 0.98) 100%);
  [theme-mode='dark'] & { background: linear-gradient(180deg, rgba(6, 11, 18, 0.98) 0%, rgba(10, 17, 27, 0.98) 100%); }
`

const Card = styled.div`
  display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 22px 24px; border-radius: 24px;
  background: rgba(255, 255, 255, 0.92); border: 1px solid rgba(52, 201, 123, 0.14);
  box-shadow: 0 18px 40px rgba(15, 23, 42, 0.08);
  [theme-mode='dark'] & {
    background: rgba(12, 18, 28, 0.94); border-color: rgba(74, 222, 128, 0.18); box-shadow: 0 18px 40px rgba(2, 6, 23, 0.36);
  }
`

const CardTitle = styled.div`
  color: var(--color-text-1); font-size: 15px; font-weight: 700;
`

const CardNote = styled.div`
  color: var(--color-text-2); font-size: 12px; line-height: 1.5;
`
