import type { StartupLanguagePreference } from '@shared/config/languages'
import { normalizeLanguage } from '@shared/config/languages'

type ReadStartupLanguagePreference = () => StartupLanguagePreference
type SetLanguageInvoker<T> = (language: StartupLanguagePreference['language']) => Promise<T>

export function createStartupLanguagePreferenceCache(readStartupLanguagePreference: ReadStartupLanguagePreference) {
  let startupLanguagePreferenceCache: StartupLanguagePreference | undefined

  return {
    get(): StartupLanguagePreference {
      startupLanguagePreferenceCache = startupLanguagePreferenceCache || readStartupLanguagePreference()

      return startupLanguagePreferenceCache
    },

    async setLanguage<T>(lang: string, invokeSetLanguage: SetLanguageInvoker<T>): Promise<T> {
      const previousStartupLanguagePreference = startupLanguagePreferenceCache
      const normalizedLanguage = normalizeLanguage(lang)
      startupLanguagePreferenceCache = {
        language: normalizedLanguage,
        source: 'config'
      }

      try {
        return await invokeSetLanguage(normalizedLanguage)
      } catch (error) {
        startupLanguagePreferenceCache = previousStartupLanguagePreference
        throw error
      }
    }
  }
}
