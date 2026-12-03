import { ThemeMode } from '@renderer/types'
import { IpcChannel } from '@shared/IpcChannel'
import { act, render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const env = vi.hoisted(() => ({
  theme: 'light' as string,
  language: 'en-US',
  navbarPosition: 'top',
  setTheme: vi.fn(),
  initUserTheme: vi.fn()
}))

vi.mock('@renderer/config/constant', () => ({ isMac: false, isWin: true }))
vi.mock('@renderer/hooks/useSettings', () => ({
  useSettings: () => ({ theme: env.theme, setTheme: env.setTheme, language: env.language }),
  useNavbarPosition: () => ({ navbarPosition: env.navbarPosition })
}))
vi.mock('@renderer/hooks/useUserTheme', () => ({ default: () => ({ initUserTheme: env.initUserTheme }) }))

import { ThemeProvider, useTheme } from '../ThemeProvider'

let themeListener: ((event: unknown, theme: ThemeMode) => void) | null = null
const unsubscribe = vi.fn()
const setMainTheme = vi.fn()

beforeEach(() => {
  Object.assign(env, { theme: 'light', language: 'en-US', navbarPosition: 'top' })
  env.setTheme.mockReset()
  env.initUserTheme.mockReset()
  themeListener = null
  unsubscribe.mockReset()
  setMainTheme.mockReset()
  ;(window as any).electron = {
    ipcRenderer: {
      on: vi.fn((channel: string, listener: any) => {
        if (channel === IpcChannel.ThemeUpdated) themeListener = listener
        return unsubscribe
      })
    }
  }
  ;(window as any).api = { setTheme: setMainTheme }
  document.body.className = ''
  document.documentElement.className = ''
})

function mount() {
  let context: ReturnType<typeof useTheme> | null = null
  const Probe = () => {
    context = useTheme()
    return null
  }
  const view = render(
    <ThemeProvider>
      <Probe />
    </ThemeProvider>
  )
  return { view, current: () => context! }
}

describe('ThemeProvider', () => {
  it('marks the page with the theme, platform, navbar position and language', () => {
    const { current } = mount()
    expect(current().theme).toBe(ThemeMode.light)
    expect(current().settedTheme).toBe(ThemeMode.light)
    expect(document.body.getAttribute('theme-mode')).toBe('light')
    expect(document.body.getAttribute('os')).toBe('windows')
    expect(document.body.getAttribute('navbar-position')).toBe('top')
    expect(document.body.classList.contains('light')).toBe(true)
    expect(document.documentElement.classList.contains('light')).toBe(true)
    expect(document.documentElement.lang).toBe('en-US')
    expect(env.initUserTheme).toHaveBeenCalled()
    expect(setMainTheme).toHaveBeenCalledWith(ThemeMode.light)
  })

  it('resolves the system setting from the OS preference (light in the test environment)', () => {
    env.theme = ThemeMode.system
    const { current } = mount()
    expect(current().theme).toBe(ThemeMode.light)
    expect(current().settedTheme).toBe(ThemeMode.system)
  })

  it('switches the page classes for dark mode', () => {
    document.body.classList.add('light')
    document.documentElement.classList.add('light')
    env.theme = ThemeMode.dark
    mount()
    expect(document.body.classList.contains('dark')).toBe(true)
    expect(document.body.classList.contains('light')).toBe(false)
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(document.documentElement.classList.contains('light')).toBe(false)
  })

  it('follows theme changes pushed by the main process', () => {
    env.theme = ThemeMode.system
    const { current } = mount()
    expect(current().theme).toBe(ThemeMode.light)
    act(() => themeListener!(null, ThemeMode.dark))
    expect(current().theme).toBe(ThemeMode.dark)
    expect(document.body.getAttribute('theme-mode')).toBe('dark')
  })

  it('cycles light, dark, system when toggled', () => {
    for (const [from, to] of [
      [ThemeMode.light, ThemeMode.dark],
      [ThemeMode.dark, ThemeMode.system],
      [ThemeMode.system, ThemeMode.light]
    ]) {
      env.theme = from
      env.setTheme.mockReset()
      const { current, view } = mount()
      act(() => current().toggleTheme())
      expect(env.setTheme).toHaveBeenCalledWith(to)
      expect(current().setTheme).toBe(env.setTheme)
      view.unmount()
    }
  })

  it('turns an old unknown setting such as "auto" into system', () => {
    env.theme = 'auto'
    mount()
    expect(env.setTheme).toHaveBeenCalledWith(ThemeMode.system)
  })

  it('stops listening to the main process when unmounted', () => {
    const { view } = mount()
    view.unmount()
    expect(unsubscribe).toHaveBeenCalled()
  })
})
