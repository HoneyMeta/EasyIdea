import { configManager } from '@main/services/ConfigManager'

import enUS from '../../renderer/src/i18n/locales/en-US.json'
import zhCN from '../../renderer/src/i18n/locales/zh-CN.json'

// The main process reuses the renderer's translation files for menus, dialogs and the tray.
export const locales: Record<string, { translation: typeof enUS }> = {
  'en-US': { translation: enUS },
  'zh-CN': { translation: zhCN }
}

const FALLBACK_LANGUAGE = 'en-US'

/**
 * Looks up a dotted key ('dialog.save_file') in the current language, falling back to English
 * when the language has no table. Returns the key itself when nothing (or a non-string) is found.
 * `{{name}}` placeholders are filled from `values`, as i18next does in the renderer; a placeholder
 * without a value is left as it is.
 */
export function t(key: string, values?: Record<string, string | number>): string {
  const table = (locales[configManager.getLanguage()] ?? locales[FALLBACK_LANGUAGE]).translation
  const value = key
    .split('.')
    .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], table)
  if (typeof value !== 'string') return key
  if (!values) return value
  return value.replace(/\{\{\s*(\w+)\s*\}\}/g, (placeholder, name: string) =>
    name in values ? String(values[name]) : placeholder
  )
}
