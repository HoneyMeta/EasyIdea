import { defaultLanguage } from '@shared/config/constant'
import type { StartupLanguagePreference } from '@shared/config/languages'
import { normalizeLanguage } from '@shared/config/languages'
import type { LanguageVarious } from '@types'

type ResolveLanguagePreferenceOptions = {
  navigatorLanguage?: string | null
  startupLanguagePreference?: StartupLanguagePreference
  storedLanguage?: string | null
}

export function getStartupLanguagePreference(): StartupLanguagePreference | undefined {
  if (typeof window === 'undefined') {
    return undefined
  }

  try {
    return window.api?.getStartupLanguagePreference?.()
  } catch {
    return undefined
  }
}

export function getStoredLanguagePreference(): LanguageVarious | undefined {
  if (typeof localStorage === 'undefined') {
    return undefined
  }

  const storedLanguage = localStorage.getItem('language')

  return storedLanguage ? normalizeLanguage(storedLanguage) : undefined
}

export function resolvePreferredAppLanguage(options: ResolveLanguagePreferenceOptions = {}): LanguageVarious {
  const storedLanguage = 'storedLanguage' in options ? options.storedLanguage : getStoredLanguagePreference()
  if (storedLanguage) {
    return normalizeLanguage(storedLanguage)
  }

  if (options.startupLanguagePreference?.language) {
    return normalizeLanguage(options.startupLanguagePreference.language)
  }

  const navigatorLanguage =
    'navigatorLanguage' in options
      ? options.navigatorLanguage
      : typeof navigator === 'undefined'
        ? undefined
        : navigator.language

  return normalizeLanguage(navigatorLanguage || defaultLanguage)
}
