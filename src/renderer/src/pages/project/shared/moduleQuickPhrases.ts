import type { TFunction } from 'i18next'

import type { ModuleQuickPhrase } from './ModuleChatPanel'

/**
 * Quick phrases with a `labelKey` get their label in the UI language. The prompt each one sends stays as
 * written: it is for the AI, not for the user.
 */
export function localizeQuickPhrases(phrases: readonly ModuleQuickPhrase[], t: TFunction): ModuleQuickPhrase[] {
  return phrases.map((phrase) => (phrase.labelKey ? { ...phrase, label: t(phrase.labelKey) } : phrase))
}
