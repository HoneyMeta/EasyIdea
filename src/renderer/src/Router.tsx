import '@renderer/databases'

import RouteViews from '@renderer/routes/RouteViews'
import { useAppSelector } from '@renderer/store'
import type { FC } from 'react'
import { useEffect, useState } from 'react'
import { HashRouter, Navigate, useLocation } from 'react-router-dom'

import TabsContainer from './components/Tab/TabContainer'
import DocxOpenRequestHandler from './handler/DocxOpenRequestHandler'
import NavigationHandler from './handler/NavigationHandler'
import {
  getInitializationWizardSkippedForSession,
  INITIALIZATION_WIZARD_SKIP_EVENT,
  shouldShowInitializationWizard
} from './pages/wizard/utils'

const AppRouterShell: FC = () => {
  const location = useLocation()
  const llm = useAppSelector((state) => state.llm)
  const [initializationWizardDismissed, setInitializationWizardDismissed] = useState(
    getInitializationWizardSkippedForSession
  )

  useEffect(() => {
    const syncWizardSkipState = () => {
      setInitializationWizardDismissed(getInitializationWizardSkippedForSession())
    }

    window.addEventListener(INITIALIZATION_WIZARD_SKIP_EVENT, syncWizardSkipState)

    return () => {
      window.removeEventListener(INITIALIZATION_WIZARD_SKIP_EVENT, syncWizardSkipState)
    }
  }, [])

  const shouldDisplayWizard = shouldShowInitializationWizard({
    initializationWizardDismissed,
    defaultModel: llm.defaultModel,
    providers: llm.providers
  })

  const isWizardRoute = location.pathname.startsWith('/wizard')

  if (shouldDisplayWizard && !isWizardRoute) {
    return <Navigate to="/wizard" replace />
  }

  if (isWizardRoute && !shouldDisplayWizard) {
    return <Navigate to="/" replace />
  }

  if (isWizardRoute) {
    return (
      <>
        <NavigationHandler />
        <RouteViews />
      </>
    )
  }

  return (
    <>
      <NavigationHandler />
      <DocxOpenRequestHandler />
      <TabsContainer>
        <RouteViews />
      </TabsContainer>
    </>
  )
}

const Router: FC = () => {
  return (
    <HashRouter>
      <AppRouterShell />
    </HashRouter>
  )
}

export default Router
