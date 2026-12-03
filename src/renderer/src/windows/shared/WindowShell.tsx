/**
 * What every secondary window (mini, PDF preview, reading note) wraps its content in: the shared store,
 * the theme and antd providers, a page that fills the window, and the bridge that makes `window.toast`
 * and `window.modal` work there as they do in the main window.
 */
import { getToastUtilities, initMessageApi } from '@renderer/components/TopView/toast'
import AntdProvider from '@renderer/context/AntdProvider'
import { ThemeProvider } from '@renderer/context/ThemeProvider'
import store from '@renderer/store'
import { App as AntdApp } from 'antd'
import type { ReactNode } from 'react'
import { useEffect } from 'react'
import { Provider } from 'react-redux'
import styled, { createGlobalStyle } from 'styled-components'

/** Points the app-wide toast and modal helpers at this window's antd App. */
export function WindowFeedbackBridge(): null {
  const { message, modal } = AntdApp.useApp()
  useEffect(() => {
    initMessageApi(message)
    window.toast = getToastUtilities()
    window.modal = modal
  }, [message, modal])
  return null
}

/** The document, the React root and antd's App wrappers all fill the window; the body never scrolls. */
const FillWindow = createGlobalStyle`
  html, body, #root, #root > .ant-app, #root > .ant-app > div {
    width: 100%; height: 100%; margin: 0; display: flex; min-width: 0; min-height: 0;
  }
  body { overflow: hidden; }
`

const Page = styled.div<{ $clip: boolean }>`
  display: flex; flex: 1; width: 100%; height: 100%; min-width: 0; min-height: 0;
  ${({ $clip }) => ($clip ? 'overflow: hidden;' : '')}
`

interface WindowShellProps {
  children: ReactNode
  /** Clips whatever overflows the page (the mini window). */
  clip?: boolean
  /** Placed inside the page around the content; the toast bridge sits innermost. */
  wrap?: (inner: ReactNode) => ReactNode
}

export function WindowShell({ children, clip = false, wrap = (inner) => inner }: WindowShellProps) {
  const inner = (
    <>
      <WindowFeedbackBridge />
      {children}
    </>
  )
  return (
    <Provider store={store}>
      <ThemeProvider>
        <AntdProvider>
          <FillWindow />
          <Page $clip={clip}>{wrap(inner)}</Page>
        </AntdProvider>
      </ThemeProvider>
    </Provider>
  )
}
