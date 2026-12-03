import { isMac, isWin } from '@renderer/config/constant'
import { useNavbarPosition, useSettings } from '@renderer/hooks/useSettings'
import useUserTheme from '@renderer/hooks/useUserTheme'
import { ThemeMode } from '@renderer/types'
import { IpcChannel } from '@shared/IpcChannel'
import { createContext, type PropsWithChildren, use, useCallback, useEffect, useMemo, useState } from 'react'

const ignore = () => {}

/**
 * What the context holds: `theme` is the theme in effect (light or dark), `settedTheme` the
 * user's setting (which may be "system"), and `toggleTheme` steps the setting light → dark →
 * system → light. Outside a provider: the values below, and the functions do nothing.
 */
const OUTSIDE_PROVIDER = {
  theme: ThemeMode.system,
  settedTheme: ThemeMode.dark,
  toggleTheme: ignore,
  setTheme: ignore as (theme: ThemeMode) => void
}

const ThemeContext = createContext<typeof OUTSIDE_PROVIDER>(OUTSIDE_PROVIDER)

/** The settings in the order the sidebar button steps through them. */
const SETTINGS = [ThemeMode.light, ThemeMode.dark, ThemeMode.system]

/** The setting after `current`; an unknown value goes to system. */
const nextSetting = (current: ThemeMode) => {
  const at = SETTINGS.indexOf(current)
  return at < 0 ? ThemeMode.system : SETTINGS[(at + 1) % SETTINGS.length]
}

const PLATFORM = isMac ? 'mac' : isWin ? 'windows' : 'linux'

const themeFor = (setting: ThemeMode): ThemeMode => {
  if (setting !== ThemeMode.system) return setting
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? ThemeMode.dark : ThemeMode.light
}

/** Marks the page: body attribute and classes for the app styles, root class for Tailwind. */
function paint(theme: ThemeMode) {
  const { body, documentElement: root } = document
  const dark = theme === ThemeMode.dark
  body.setAttribute('theme-mode', theme)
  body.classList.toggle('dark', dark)
  body.classList.toggle('light', !dark)
  root.classList.remove(ThemeMode.light, ThemeMode.dark)
  root.classList.add(theme)
}

export const ThemeProvider = ({ children }: PropsWithChildren) => {
  const { theme: setting, setTheme: setSetting, language } = useSettings()
  const { navbarPosition } = useNavbarPosition()
  const { initUserTheme } = useUserTheme()
  const [theme, setTheme] = useState(() => themeFor(setting))

  useEffect(() => {
    setTheme(themeFor(setting))
    // the main process applies it to native UI and reports the result through ThemeUpdated
    window.api.setTheme(setting)
  }, [setting])

  useEffect(() => {
    // settings from before "system" existed (such as "auto") become system
    if (!SETTINGS.includes(setting)) setSetting(ThemeMode.system)
  }, [setting, setSetting])

  useEffect(
    () => window.electron.ipcRenderer.on(IpcChannel.ThemeUpdated, (_event, next: ThemeMode) => setTheme(next)),
    []
  )

  useEffect(() => {
    paint(theme)
    initUserTheme()
  }, [theme, initUserTheme])

  useEffect(() => {
    document.body.setAttribute('os', PLATFORM)
    document.body.setAttribute('navbar-position', navbarPosition)
    document.documentElement.lang = language
  }, [navbarPosition, language])

  const toggleTheme = useCallback(() => setSetting(nextSetting(setting)), [setting, setSetting])

  const value = useMemo(
    () => ({ theme, settedTheme: setting, toggleTheme, setTheme: setSetting }),
    [theme, setting, toggleTheme, setSetting]
  )

  return <ThemeContext value={value}>{children}</ThemeContext>
}

export const useTheme = () => use(ThemeContext)
