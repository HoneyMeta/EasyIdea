import '@renderer/databases'

import { loggerService } from '@logger'
import store, { persistor } from '@renderer/store'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Provider } from 'react-redux'
import { PersistGate } from 'redux-persist/integration/react'

import PrivacyLockGate from './components/PrivacyLock/PrivacyLockGate'
import ResearchClawSessionPrewarm from './components/ResearchClawSessionPrewarm'
import TopViewContainer from './components/TopView'
import AntdProvider from './context/AntdProvider'
import { CodeStyleProvider } from './context/CodeStyleProvider'
import { NotificationProvider } from './context/NotificationProvider'
import StyleSheetManager from './context/StyleSheetManager'
import { ThemeProvider } from './context/ThemeProvider'
import Router from './Router'

const logger = loggerService.withContext('App.tsx')
const STARTUP_PERSIST_FALLBACK_DELAY_MS = 45_000

// 创建 React Query 客户端
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000, // 5 minutes
      refetchOnWindowFocus: false
    }
  }
})

function removeStartupSpinner(): void {
  document.getElementById('spinner')?.remove()
}

function StartupPersistFallback(): React.ReactElement | null {
  const { t } = useTranslation()
  const [showRecovery, setShowRecovery] = useState(false)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      removeStartupSpinner()
      setShowRecovery(true)
    }, STARTUP_PERSIST_FALLBACK_DELAY_MS)

    return () => window.clearTimeout(timer)
  }, [])

  if (!showRecovery) {
    return null
  }

  return (
    <div
      style={{
        alignItems: 'center',
        background: 'var(--color-background)',
        color: 'var(--color-text)',
        display: 'flex',
        height: '100vh',
        justifyContent: 'center',
        padding: 24,
        width: '100vw'
      }}>
      <div
        style={{
          background: 'var(--color-background-soft)',
          border: '1px solid var(--color-border)',
          borderRadius: 8,
          boxShadow: '0 18px 48px rgba(15, 23, 42, 0.12)',
          maxWidth: 480,
          padding: 24,
          width: '100%'
        }}>
        <h1 style={{ fontSize: 18, fontWeight: 600, margin: 0 }}>{t('startup.persistFallback.title')}</h1>
        <p style={{ color: 'var(--color-text-2)', lineHeight: 1.7, margin: '12px 0 20px' }}>
          {t('startup.persistFallback.description')}
        </p>
        <button
          onClick={() => window.location.reload()}
          style={{
            background: 'var(--color-primary)',
            border: 0,
            borderRadius: 6,
            color: '#fff',
            cursor: 'pointer',
            fontSize: 14,
            fontWeight: 500,
            height: 36,
            padding: '0 16px'
          }}
          type="button">
          {t('startup.persistFallback.reload')}
        </button>
      </div>
    </div>
  )
}

function App(): React.ReactElement {
  logger.info('App initialized')

  return (
    <Provider store={store}>
      <QueryClientProvider client={queryClient}>
        <StyleSheetManager>
          <ThemeProvider>
            <AntdProvider>
              <NotificationProvider>
                <CodeStyleProvider>
                  <PersistGate loading={<StartupPersistFallback />} persistor={persistor}>
                    <ResearchClawSessionPrewarm />
                    <PrivacyLockGate />
                    <TopViewContainer>
                      <Router />
                    </TopViewContainer>
                  </PersistGate>
                </CodeStyleProvider>
              </NotificationProvider>
            </AntdProvider>
          </ThemeProvider>
        </StyleSheetManager>
      </QueryClientProvider>
    </Provider>
  )
}

export default App
