/**
 * The emoji picker of the profile dialog (the emoji-picker-element web component), in the app's
 * language and theme, with its emoji data bundled (no CDN) and flag emojis drawn by a font on
 * Windows. Reports the picked emoji with its skin tone.
 */
import 'emoji-picker-element'

import TwemojiCountryFlagsWoff2 from '@renderer/assets/fonts/country-flag-fonts/TwemojiCountryFlags.woff2?url'
import { useTheme } from '@renderer/context/ThemeProvider'
import { polyfillCountryFlagEmojis } from 'country-flag-emoji-polyfill'
import en from 'emoji-picker-element/i18n/en'
import zh_CN from 'emoji-picker-element/i18n/zh_CN'
import type Picker from 'emoji-picker-element/picker'
import type { EmojiClickEvent, NativeEmoji } from 'emoji-picker-element/shared'
// CLDR data searches in the language it is in
import dataEN from 'emoji-picker-element-data/en/cldr/data.json?url'
import dataZH from 'emoji-picker-element-data/zh/cldr/data.json?url'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

/** The font family the flag polyfill registers. */
const FLAG_FONT = 'Twemoji Mozilla'

/** Per app language: the picker's texts, its data, and the data's locale (which keys its cache). */
const LOCALES: Record<string, { texts: typeof en; data: string; locale: string }> = {
  'en-US': { texts: en, data: dataEN, locale: 'en' },
  'zh-CN': { texts: zh_CN, data: dataZH, locale: 'zh' }
}

export default function EmojiPicker({ onEmojiClick }: { onEmojiClick: (emoji: string) => void }) {
  const dark = useTheme().theme === 'dark'
  const language = useTranslation().i18n.language
  const picker = useRef<Picker>(null)

  useEffect(() => {
    polyfillCountryFlagEmojis(FLAG_FONT, TwemojiCountryFlagsWoff2)
  }, [])

  useEffect(() => {
    if (!picker.current) return
    const { texts, data, locale } = LOCALES[language] ?? LOCALES['en-US']
    Object.assign(picker.current, { i18n: texts, dataSource: data, locale })
  }, [language])

  useEffect(() => {
    const element = picker.current
    if (!element) return
    const onPick = (event: EmojiClickEvent) => {
      event.stopPropagation()
      const { unicode, emoji } = event.detail
      onEmojiClick(unicode || ('unicode' in emoji ? (emoji as NativeEmoji).unicode : ''))
    }
    element.addEventListener('emoji-click', onPick)
    return () => element.removeEventListener('emoji-click', onPick)
  }, [onEmojiClick])

  // @ts-ignore the web component is not a known JSX element
  return <emoji-picker ref={picker} class={dark ? 'dark' : 'light'} style={{ border: 'none' }} />
}
