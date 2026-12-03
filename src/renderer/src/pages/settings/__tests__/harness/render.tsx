/**
 * Renders a settings screen the way the app does (Redux store, router, antd App, popups) and hands
 * back the recorders. A suite mocks react-i18next, @renderer/i18n, i18next, @renderer/store and
 * @renderer/components/TopView with the doubles from ./mocks and ./store before it imports a screen.
 */
import { act, cleanup, render } from '@testing-library/react'
import { App as AntdApp } from 'antd'
import type { ReactElement } from 'react'
import { Provider } from 'react-redux'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'

import { apiCalls, installWindowStubs, uiCalls } from './env'
import { resetTopView, settingsTable, TopViewHost } from './mocks'
import { outline } from './outline'
import { actionLog, resetStore, type StateOverrides } from './store'

type Options = {
  /** URL the router starts at. */
  route?: string
  /** Route pattern the screen is mounted under (e.g. `/settings/mcp/*`); none renders it directly. */
  path?: string
  state?: StateOverrides
  /** Runs after the recorders are reset and before the first render (to set onApi answers, say). */
  setup?: () => void
}

export const locationLog: string[] = []

function LocationRecorder() {
  const location = useLocation()
  const last = locationLog[locationLog.length - 1]
  const here = `${location.pathname}${location.search}`
  if (last !== here) locationLog.push(here)
  return null
}

/** Fresh store, stubs and popups; call it before rendering in each test. */
export function resetHarness(state?: StateOverrides) {
  installWindowStubs()
  resetTopView()
  settingsTable.clear()
  locationLog.length = 0
  return resetStore(state)
}

export function renderScreen(ui: ReactElement, { route = '/', path, state, setup }: Options = {}) {
  cleanup()
  const store = resetHarness(state)
  setup?.()
  const view = render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[route]}>
        <LocationRecorder />
        <AntdApp>
          {path ? (
            <Routes>
              <Route path={path} element={ui} />
            </Routes>
          ) : (
            ui
          )}
          <TopViewHost />
        </AntdApp>
      </MemoryRouter>
    </Provider>
  )
  return { ...view, store }
}

/** Lets pending promises, timers queued with 0 ms and React updates settle. */
export async function settle(rounds = 3) {
  for (let i = 0; i < rounds; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
}

/**
 * Copies a recording the way it leaves the process (persisted JSON, structured IPC): fields that
 * are undefined disappear, so `{ a: undefined }` and `{}` record the same.
 */
export const asSent = <T,>(value: T): T =>
  value === undefined
    ? value
    : JSON.parse(JSON.stringify(value, (_key, item) => (item instanceof File ? { file: item.name } : item)))

/** Everything a suite records after an interaction, ready for a snapshot. */
export function recorded() {
  return asSent({
    actions: [...actionLog],
    api: [...apiCalls],
    ui: [...uiCalls],
    locations: [...locationLog]
  })
}

/** Clears the recorders between two steps of one test. */
export function clearRecords() {
  actionLog.length = 0
  apiCalls.length = 0
  uiCalls.length = 0
}

export const screenOutline = () => outline(document.body)

/** The outline of the dialog opened last (antd modals render into document.body). */
export function dialogOutline(): string[] {
  const dialogs = document.querySelectorAll('.ant-modal-content')
  const last = dialogs[dialogs.length - 1]
  return last ? outline(last) : []
}
