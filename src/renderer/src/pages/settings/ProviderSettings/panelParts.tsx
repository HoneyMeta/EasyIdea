import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { SettingHelpLink, SettingHelpText as Help, SettingHelpTextRow as HelpRow } from '..'

const SPREAD = { justifyContent: 'space-between' }

/** A line of help text under a field. */
export const hintRow = (text: ReactNode) => (
  <HelpRow>
    <Help>{text}</Help>
  </HelpRow>
)

/** The "get an API key" link of a provider on the left, a hint about the field on the right. */
export function KeyPageRow({ href, hint }: { href: string; hint: ReactNode }) {
  const { t } = useTranslation()
  const linkText = t('settings.provider.get_api_key')
  return (
    <HelpRow style={SPREAD}>
      <div className="flex flex-row items-center">
        <SettingHelpLink target="_blank" href={href}>
          {linkText}
        </SettingHelpLink>
      </div>
      <Help>{hint}</Help>
    </HelpRow>
  )
}
