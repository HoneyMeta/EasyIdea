import { useAppSelector } from '@renderer/store'
import type { UserTheme } from '@renderer/store/settings'
import Color from 'color'
import { useCallback, useMemo } from 'react'

/** Writes the accent colour and the user's fonts into the CSS variables the styles read. */
function applyUserTheme({ colorPrimary, userFontFamily, userCodeFontFamily }: UserTheme) {
  const accent = Color(colorPrimary)
  const accentVariables: Array<[string, ReturnType<typeof Color>]> = [
    ['--color-primary', accent],
    ['--primary', accent],
    ['--color-primary-soft', accent.alpha(0.6)],
    ['--color-primary-mute', accent.alpha(0.3)]
  ]
  for (const [name, value] of accentVariables) document.body.style.setProperty(name, value.toString())

  const root = document.documentElement.style
  root.setProperty('--user-font-family', `'${userFontFamily}'`)
  root.setProperty('--user-code-font-family', `'${userCodeFontFamily}'`)
}

/**
 * The user's accent colour and fonts. `initUserTheme` changes identity whenever the stored
 * theme changes, so an effect depending on it re-applies the variables.
 */
export default function useUserTheme() {
  const userTheme = useAppSelector((state) => state.settings.userTheme)

  const initUserTheme = useCallback((theme: UserTheme = userTheme) => applyUserTheme(theme), [userTheme])
  const colorPrimary = useMemo(() => Color(userTheme.colorPrimary), [userTheme.colorPrimary])

  return { colorPrimary, initUserTheme }
}
