import { Moon, Sun } from '@phosphor-icons/react'
import { useTheme } from '@renderer/context/ThemeProvider'
import { ThemeMode } from '@renderer/types'
import { Segmented } from 'antd'
import type { FC, MouseEvent } from 'react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import {
  SettingContainer as Page,
  SettingDivider,
  SettingGroup as Group,
  SettingRow,
  SettingRowTitle,
  SettingTitle
} from '.'

const WITH_ICON = { display: 'flex', alignItems: 'center', gap: 6 }
/** Texts shown until the locale has them. */
const FALLBACK = {
  zh: { title: '界面', light: '默认主题', dark: '深色主题' },
  en: { title: 'Interface', light: 'Default Theme', dark: 'Dark Theme' }
}

/** The theme: the default (light) one or the dark one. */
const Appearance: FC = () => {
  const { t, i18n } = useTranslation()
  const { theme, settedTheme, setTheme } = useTheme()
  const fallback = i18n.resolvedLanguage === 'zh-CN' ? FALLBACK.zh : FALLBACK.en
  const current = settedTheme === ThemeMode.dark ? ThemeMode.dark : ThemeMode.light

  const choices = useMemo(
    () =>
      [
        [ThemeMode.light, <Sun key="icon" size={16} />, t('settings.interface.theme.default', fallback.light)],
        [ThemeMode.dark, <Moon key="icon" size={16} />, t('settings.interface.theme.dark', fallback.dark)]
      ].map(([value, icon, label]) => ({
        value: value as ThemeMode,
        label: (
          <div style={WITH_ICON}>
            {icon}
            <span>{label}</span>
          </div>
        )
      })),
    [fallback, t]
  )

  // the switch sits in the draggable title area; pressing it must not start a window drag
  const keepPress = (event: MouseEvent) => event.stopPropagation()

  return (
    <Page theme={theme}>
      <Group theme={theme}>
        <SettingTitle>{t('settings.interface.title', fallback.title)}</SettingTitle>
        <SettingDivider />
        <SettingRow>
          <SettingRowTitle>{t('settings.theme.title')}</SettingRowTitle>
          <div
            className="nodrag pointer-events-auto flex items-center [-webkit-app-region:no-drag]"
            onMouseDown={keepPress}>
            <Segmented
              shape="round"
              value={current}
              options={choices}
              onChange={(value) => setTheme(value as ThemeMode)}
            />
          </div>
        </SettingRow>
      </Group>
    </Page>
  )
}

export default Appearance
