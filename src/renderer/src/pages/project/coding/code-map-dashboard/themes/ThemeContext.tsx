import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState
} from 'react'

import { getPreset } from './presets'
import { applyTheme } from './theme-engine'
import type { HeadingFont, PresetId, ThemeConfig, ThemePreset } from './types'
import { DEFAULT_THEME_CONFIG } from './types'

const STORAGE_KEY = 'ua-theme'

interface ThemeContextValue {
  config: ThemeConfig
  preset: ThemePreset
  setPreset: (presetId: PresetId) => void
  setAccent: (accentId: string) => void
  setHeadingFont: (font: HeadingFont) => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

function loadFromLocalStorage(): ThemeConfig | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed.presetId === 'string' && typeof parsed.accentId === 'string') {
      return parsed as ThemeConfig
    }
    return null
  } catch {
    return null
  }
}

function saveToLocalStorage(config: ThemeConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config))
  } catch {
    // Storage full or unavailable — ignore
  }
}

function resolveInitialTheme(
  metaTheme?: ThemeConfig | null,
  controlledTheme?: ThemeConfig | null,
  persist = true
): ThemeConfig {
  return controlledTheme ?? (persist ? loadFromLocalStorage() : null) ?? metaTheme ?? DEFAULT_THEME_CONFIG
}

interface ThemeProviderProps {
  metaTheme?: ThemeConfig | null
  controlledTheme?: ThemeConfig | null
  persist?: boolean
  children: ReactNode
}

export function ThemeProvider({ metaTheme, controlledTheme, persist = true, children }: ThemeProviderProps) {
  const isControlled = Boolean(controlledTheme)
  const [config, setConfig] = useState<ThemeConfig>(() => resolveInitialTheme(metaTheme, controlledTheme, persist))
  const effectiveConfig = controlledTheme ?? config
  const initialized = useRef(false)

  // Apply theme before paint so EasyIdea's controlled light/dark mode never flashes through the dashboard default.
  useLayoutEffect(() => {
    applyTheme(effectiveConfig)
    if (persist && !isControlled && initialized.current) {
      saveToLocalStorage(effectiveConfig)
    }
    initialized.current = true
  }, [effectiveConfig, isControlled, persist])

  // EasyIdea controls this integration's theme from the app-level light/dark mode.
  useEffect(() => {
    if (controlledTheme) {
      setConfig(controlledTheme)
    }
  }, [controlledTheme])

  // Update if metaTheme arrives later (async fetch) and no localStorage preference exists.
  useEffect(() => {
    if (!isControlled && metaTheme && (!persist || !loadFromLocalStorage())) {
      setConfig(metaTheme)
    }
  }, [isControlled, metaTheme, persist])

  const setPreset = useCallback(
    (presetId: PresetId) => {
      setConfig((prev) => {
        if (isControlled) return prev
        const newPreset = getPreset(presetId)
        return { presetId, accentId: newPreset.defaultAccentId }
      })
    },
    [isControlled]
  )

  const setAccent = useCallback(
    (accentId: string) => {
      setConfig((prev) => (isControlled ? prev : { ...prev, accentId }))
    },
    [isControlled]
  )

  const setHeadingFont = useCallback(
    (font: HeadingFont) => {
      setConfig((prev) => (isControlled ? prev : { ...prev, headingFont: font }))
    },
    [isControlled]
  )

  const preset = getPreset(effectiveConfig.presetId)

  return (
    <ThemeContext.Provider value={{ config: effectiveConfig, preset, setPreset, setAccent, setHeadingFont }}>
      {children}
    </ThemeContext.Provider>
  )
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider')
  return ctx
}
