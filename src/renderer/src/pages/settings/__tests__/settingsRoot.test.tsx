/**
 * The settings shell and its own pages: the navigation and routes, General (language, proxy,
 * hardware acceleration, tours, notifications, launch at login), Interface (theme) and About
 * (version, update states, update check, links). Recorded on the code as it was before the rewrite.
 */
import { act, fireEvent, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'

// a whole screen per test: slower than the default 5 s when the full run keeps every core busy
vi.setConfig({ testTimeout: 30_000 })

const calls = vi.hoisted(() => ({ theme: [] as unknown[], updateDialog: [] as unknown[], tours: [] as unknown[] }))

vi.mock('react-i18next', async () => (await import('./harness/mocks')).reactI18next)
vi.mock('@renderer/i18n', async () => (await import('./harness/mocks')).rendererI18n)
vi.mock('i18next', async () => (await import('./harness/mocks')).i18next)
vi.mock('@renderer/store', async () => (await import('./harness/storeModule')).storeModule)
vi.mock('@renderer/components/TopView', async () => (await import('./harness/mocks')).topView)
vi.mock('@renderer/components/VirtualList', async () => (await import('./harness/mocks')).virtualList)
vi.mock('@renderer/components/ModelSelector', async () => (await import('./harness/mocks')).modelSelector)
vi.mock('@renderer/databases', async () => (await import('./harness/mocks')).databases)
vi.mock('@renderer/hooks/useTour', () => ({ useTour: () => undefined }))
vi.mock('@renderer/services/TourService', () => ({
  default: { resetAllTours: () => calls.tours.push('resetAllTours') }
}))
vi.mock('@renderer/components/Popups/UpdateDialogPopup', () => ({
  default: { show: (options: unknown) => calls.updateDialog.push(options) }
}))
vi.mock('@renderer/context/ThemeProvider', () => ({
  useTheme: () => ({ theme: 'light', settedTheme: 'light', setTheme: (mode: unknown) => calls.theme.push(mode) }),
  ThemeProvider: ({ children }: { children?: ReactNode }) => children
}))
vi.mock('@renderer/components/Selector', () => ({
  default: ({
    value,
    options,
    onChange
  }: {
    value?: string
    options: { label: ReactNode; value: string }[]
    onChange: (value: string) => void
  }) => (
    <select data-testid="selector" value={value} onChange={(event) => onChange(event.target.value)}>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {typeof option.label === 'string' ? option.label : option.value}
        </option>
      ))}
    </select>
  )
}))

import AboutSettings from '../AboutSettings'
import GeneralSettings from '../GeneralSettings'
import InterfaceSettings from '../InterfaceSettings'
import SettingsPage from '../SettingsPage'
import { onApi } from './harness/env'
import { clearRecords, recorded, renderScreen, screenOutline, settle } from './harness/render'

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
// SettingsPage paints the menu first and its section one animation frame later; a loaded machine
// can take longer for that frame than settle() waits, so the shell tests wait for it explicitly.
const nextFrame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))

describe('settings shell', () => {
  it('lists the sections and marks the open one', async () => {
    renderScreen(<SettingsPage />, { route: '/settings/interface', path: '/settings/*' })
    await nextFrame()
    await settle()
    expect(screenOutline()).toMatchSnapshot()
    const active = [...document.querySelectorAll('a .active')].map((item) => item.closest('a')?.getAttribute('href'))
    expect(active).toEqual(['/settings/interface'])
  })

  it('opens the provider settings when no section is given', async () => {
    renderScreen(<SettingsPage />, { route: '/settings', path: '/settings/*' })
    await nextFrame()
    await settle()
    expect(recorded().locations).toMatchSnapshot()
  })
})

describe('general settings', () => {
  async function open(settings: Record<string, unknown> = {}) {
    const view = renderScreen(<GeneralSettings />, { state: { settings } as never })
    await settle()
    clearRecords()
    return view
  }
  const selectors = () => screen.getAllByTestId('selector') as HTMLSelectElement[]
  const switches = () => [...document.querySelectorAll('button[role="switch"]')]

  it('shows the groups', async () => {
    await open()
    expect(screenOutline()).toMatchSnapshot()
  })

  it('changes the language everywhere', async () => {
    await open({ language: 'zh-CN' })
    localStorage.removeItem('language')
    fireEvent.change(selectors()[0], { target: { value: 'en-US' } })
    await settle()
    expect({ ...recorded(), stored: localStorage.getItem('language') }).toMatchSnapshot()
  })

  it('sets a custom proxy and refuses an invalid address', async () => {
    await open({ proxyMode: 'system' })
    fireEvent.change(selectors()[1], { target: { value: 'custom' } })
    await settle()
    expect(screenOutline().slice(0, 16)).toMatchSnapshot('custom fields')
    const address = document.querySelector('input[type="url"]') as HTMLInputElement
    fireEvent.change(address, { target: { value: 'not a url' } })
    fireEvent.blur(address)
    fireEvent.change(address, { target: { value: 'socks5://127.0.0.1:1080' } })
    fireEvent.blur(address)
    const bypass = [...document.querySelectorAll('input')].find(
      (input) => input.getAttribute('placeholder') !== 'socks5://127.0.0.1:6153' && input.type !== 'url'
    ) as HTMLInputElement
    fireEvent.change(bypass, { target: { value: 'localhost,*.lan' } })
    fireEvent.blur(bypass)
    await settle()
    expect(recorded()).toMatchSnapshot('changes')
  })

  it('confirms hardware acceleration and restarts the app', async () => {
    await open()
    fireEvent.click(switches()[0])
    await settle()
    await pause(600)
    await settle()
    expect(recorded()).toMatchSnapshot()
  })

  it('resets the guided tours after confirming', async () => {
    await open()
    calls.tours.length = 0
    fireEvent.click(screen.getByText('settings.tour.reset.button'))
    await settle()
    expect({ ...recorded(), tours: [...calls.tours] }).toMatchSnapshot()
  })

  it('switches task notifications and launch at login', async () => {
    await open()
    fireEvent.click(switches()[1])
    fireEvent.click(switches()[2])
    await settle()
    expect(recorded()).toMatchSnapshot()
  })
})

describe('interface settings', () => {
  it('shows the theme choice and switches to dark', async () => {
    renderScreen(<InterfaceSettings />)
    await settle()
    calls.theme.length = 0
    expect(screenOutline()).toMatchSnapshot('outline')
    fireEvent.click(screen.getByText('settings.interface.theme.dark'))
    await settle()
    expect([...calls.theme]).toMatchSnapshot('chosen')
  })
})

describe('about', () => {
  const info = { version: '2.1.0', releaseNotes: '## New\n- Faster search\n- Dark mode' }

  async function open(update: Record<string, unknown> = {}, portable = false) {
    calls.updateDialog.length = 0
    const view = renderScreen(<AboutSettings />, {
      state: { runtime: { update: { ...baseUpdate(), ...update } } } as never,
      setup: () => onApi('getAppInfo', async () => ({ version: '2.0.46', isPortable: portable }))
    })
    await settle()
    clearRecords()
    return view
  }

  it('shows the version, the update switch and the company', async () => {
    await open()
    expect(screenOutline()).toMatchSnapshot()
  })

  it('hides the update controls in the portable build', async () => {
    await open({}, true)
    expect(screenOutline().slice(0, 12)).toMatchSnapshot()
  })

  it.each([
    ['available', { available: true, info }],
    ['downloading', { available: true, downloading: true, downloadProgress: 42, info }],
    ['downloaded', { available: true, downloaded: true, info }]
  ])('shows an update that is %s', async (_name, update) => {
    await open(update)
    expect(screenOutline()).toMatchSnapshot()
  })

  it('checks for updates and opens the dialog when one is found', async () => {
    await open()
    onApi('checkForUpdate', async () => ({ updateInfo: info }))
    fireEvent.click(screen.getByText('settings.about.checkUpdate.label'))
    await settle()
    expect({ ...recorded(), dialog: [...calls.updateDialog] }).toMatchSnapshot()
  })

  it('checks for updates and finds none, or fails', async () => {
    await open()
    onApi('checkForUpdate', async () => ({ updateInfo: null }))
    fireEvent.click(screen.getByText('settings.about.checkUpdate.label'))
    await settle()
    const none = recorded()
    await pause(2100)
    clearRecords()
    onApi('checkForUpdate', async () => {
      throw new Error('offline')
    })
    fireEvent.click(screen.getByText('settings.about.checkUpdate.label'))
    await settle()
    expect({ none, failed: recorded(), dialog: [...calls.updateDialog] }).toMatchSnapshot()
  })

  it('opens the downloaded update and the links', async () => {
    await open({ available: true, downloaded: true, info })
    fireEvent.click(screen.getAllByText('update.install')[0])
    fireEvent.click(screen.getByText('v2.0.46'))
    fireEvent.click(screen.getByText('officialsite.honeymeta.com'))
    fireEvent.click(document.querySelector('.ant-avatar')!)
    await settle()
    expect({ ...recorded(), dialog: [...calls.updateDialog] }).toMatchSnapshot()
  })

  it('switches automatic update checks', async () => {
    await open()
    fireEvent.click(document.querySelector('button[role="switch"]')!)
    await settle()
    expect(recorded()).toMatchSnapshot()
  })
})

function baseUpdate() {
  return { info: null, checking: false, downloading: false, downloaded: false, downloadProgress: 0, available: false }
}
