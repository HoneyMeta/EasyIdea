/**
 * The renderer's i18next instance. Both locale tables are bundled. The start-up language is the one
 * the user picked (localStorage), else the one the main process reported, else the system language.
 */
import 'dayjs/locale/zh-cn'

import { loggerService } from '@logger'
import { defaultLanguage } from '@shared/config/constant'
import dayjs from 'dayjs'
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'

import { getStartupLanguagePreference, resolvePreferredAppLanguage } from './languagePreference'
import enUS from './locales/en-US.json'
import zhCN from './locales/zh-CN.json'

const logger = loggerService.withContext('I18N')

/** dayjs spells its Chinese locale differently; every other language formats dates in English. */
const DAYJS_LOCALE = new Map([['zh-CN', 'zh-cn']])

export function setDayjsLocale(language: string): void {
  dayjs.locale(DAYJS_LOCALE.get(language) ?? 'en')
}

void i18n.use(initReactI18next).init({
  resources: {
    'en-US': { translation: enUS },
    'zh-CN': { translation: zhCN }
  },
  lng: resolvePreferredAppLanguage({ startupLanguagePreference: getStartupLanguagePreference() }),
  fallbackLng: defaultLanguage,
  // React escapes rendered text already.
  interpolation: { escapeValue: false },
  saveMissing: true,
  missingKeyHandler: (_languages, _namespace, key) => {
    logger.error(`No translation for key: ${key}`)
  }
})

export default i18n
