/** Which interface language to start in: the saved choice, or the operating system's languages. */
import type { LanguageVarious } from '@types'

import { defaultLanguage } from './constant'

export type StartupLanguageSource = 'config' | 'system'

/** The language to start with, and whether it came from the saved setting or from the system. */
export interface StartupLanguagePreference {
  source: StartupLanguageSource
  language: LanguageVarious
}

/** `zh*` and `en*` tags (any case, `_` or `-`) map to the two interface languages; anything else to nothing. */
function supportedLanguageOf(tag?: string | null): LanguageVarious | undefined {
  const lowered = String(tag || '')
    .trim()
    .replaceAll('_', '-')
    .toLowerCase()
  if (lowered.startsWith('zh')) return 'zh-CN'
  if (lowered.startsWith('en')) return 'en-US'
  return undefined
}

/** The interface language for a tag; unsupported or empty tags give the default language. */
export function normalizeLanguage(input?: string | null): LanguageVarious {
  return supportedLanguageOf(input) || defaultLanguage
}

/**
 * The first supported language among the system locale and the user's preferred languages (locale first,
 * unless `preferPreferredLanguagesFirst`), or the default language.
 */
export function resolveSystemLanguage(options?: {
  locale?: string | null
  preferredLanguages?: Array<string | null | undefined>
  preferPreferredLanguagesFirst?: boolean
}): LanguageVarious {
  const preferred = options?.preferredLanguages || []
  const locale = options?.locale
  const ordered = options?.preferPreferredLanguagesFirst ? [...preferred, locale] : [locale, ...preferred]
  return ordered.map(supportedLanguageOf).find((language) => language !== undefined) ?? defaultLanguage
}
