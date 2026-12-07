import { Info } from '@phosphor-icons/react'
import Selector from '@renderer/components/Selector'
import { useTheme } from '@renderer/context/ThemeProvider'
import { useSettings } from '@renderer/hooks/useSettings'
import { useTimer } from '@renderer/hooks/useTimer'
import i18n from '@renderer/i18n'
import tourService from '@renderer/services/TourService'
import { useAppDispatch, useAppSelector } from '@renderer/store'
import * as stored from '@renderer/store/settings'
import type { LanguageVarious } from '@renderer/types'
import { isValidProxyUrl } from '@renderer/utils'
import { formatErrorMessage } from '@renderer/utils/error'
import { defaultByPassRules, defaultLanguage } from '@shared/config/constant'
import { Button, Input, Switch, Tooltip } from 'antd'
import type { FC, ReactNode } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  SettingContainer as Page,
  SettingDivider as Line,
  SettingGroup as Group,
  SettingHelpText as Help,
  SettingHelpTextRow as HelpRow,
  SettingRow as Row,
  SettingRowTitle as RowTitle,
  SettingTitle as Title
} from '.'
import { notice } from './notify'
import PrivacyLockSettings from './PrivacyLockSettings'
import ScreenshotShortcutSetting from './ScreenshotShortcutSetting'

type ProxyMode = 'system' | 'custom' | 'none'

const LANGUAGES: { value: LanguageVarious; label: string }[] = [
  { value: 'zh-CN', label: '中文' },
  { value: 'en-US', label: 'English' }
]
const PROXY_MODES: ProxyMode[] = ['system', 'custom', 'none']
const SAMPLE_PROXY = 'socks5://127.0.0.1:6153'
const FIELD = { width: 180 }
const WITH_ICON = { display: 'flex', alignItems: 'center', gap: 4 }
const POINTER = { cursor: 'pointer' }
const SQUARE = { borderRadius: '2px' }
/** The app restarts this long after hardware acceleration is switched. */
const RESTART_DELAY = 500

/**
 * Language, proxy, hardware acceleration, tours, task notifications, launch at login, the screenshot shortcut
 * and the privacy lock.
 */
const General: FC = () => {
  const { t } = useTranslation()
  const theme = useTheme().theme
  const send = useAppDispatch()
  const later = useTimer().setTimeoutTimer
  const settings = useSettings()
  const { language, proxyMode, launchOnBoot, disableHardwareAcceleration } = settings
  const [proxyUrl, setProxyUrl] = useState<string | undefined>(settings.proxyUrl)
  const [bypassRules, setBypassRules] = useState<string | undefined>(settings.proxyBypassRules)
  const notification = useAppSelector((state) => state.settings.notification)
  // saved states from before the AI task switch have no aiTask field; they count as on
  const aiTaskNotifications = notification?.aiTask ?? true

  const chooseLanguage = (value: LanguageVarious) => {
    send(stored.setLanguage(value))
    // the stored language is read before the store is, at the next start
    localStorage.setItem('language', value)
    void window.api.setLanguage(value)
    void i18n.changeLanguage(value)
  }

  const commitProxyUrl = () => {
    if (!proxyUrl || isValidProxyUrl(proxyUrl)) send(stored.setProxyUrl(proxyUrl))
    else notice.failed('message.error.invalid.proxy.url')
  }

  const buttons = { okText: t('common.confirm'), cancelText: t('common.cancel') }
  /** A confirmation with the usual confirm / cancel buttons. */
  const confirm = (titleKey: string, contentKey: string, onOk: () => void) =>
    window.modal.confirm({ ...buttons, centered: true, title: t(titleKey), content: t(contentKey), onOk })

  const switchAcceleration = (off: boolean) =>
    confirm('settings.hardware_acceleration.confirm.title', 'settings.hardware_acceleration.confirm.content', () => {
      try {
        settings.setDisableHardwareAcceleration(off)
      } catch (failure) {
        window.toast.error(formatErrorMessage(failure))
        return
      }
      later('handleHardwareAccelerationChange', () => window.api.relaunchApp(), RESTART_DELAY)
    })

  const resetTours = () =>
    confirm('settings.tour.reset.title', 'settings.tour.reset.content', () => {
      tourService.resetAllTours()
      notice.done('settings.tour.reset.success')
    })

  const row = (title: ReactNode, control: ReactNode) => (
    <>
      <Line />
      <Row>
        <RowTitle>{title}</RowTitle>
        {control}
      </Row>
    </>
  )
  const proxyOptions = PROXY_MODES.map((value) => ({ value, label: t(`settings.proxy.mode.${value}`) }))
  const custom = proxyMode === 'custom'
  const bypassWords = { label: t('settings.proxy.bypass'), tip: t('settings.proxy.tip') }
  const bypassTitle = (
    <span style={WITH_ICON}>
      <span>{bypassWords.label}</span>
      <Tooltip placement="right" title={bypassWords.tip}>
        <Info style={POINTER} />
      </Tooltip>
    </span>
  )

  return (
    <Page theme={theme}>
      <Group theme={theme}>
        <Title>{t('settings.general.title')}</Title>
        {row(
          t('common.language'),
          <Selector size={14} value={language || defaultLanguage} options={LANGUAGES} onChange={chooseLanguage} />
        )}
        {row(
          t('settings.proxy.mode.title'),
          <Selector value={proxyMode} options={proxyOptions} onChange={(mode) => send(stored.setProxyMode(mode))} />
        )}
        {custom
          ? row(
              t('settings.proxy.address'),
              <Input
                type="url"
                spellCheck={false}
                placeholder={SAMPLE_PROXY}
                value={proxyUrl}
                style={FIELD}
                onChange={({ target }) => setProxyUrl(target.value)}
                onBlur={commitProxyUrl}
              />
            )
          : null}
        {custom
          ? row(
              bypassTitle,
              <Input
                spellCheck={false}
                placeholder={defaultByPassRules}
                value={bypassRules}
                style={FIELD}
                onChange={({ target }) => setBypassRules(target.value)}
                onBlur={() => send(stored.setProxyBypassRules(bypassRules))}
              />
            )
          : null}
        {row(
          t('settings.hardware_acceleration.title'),
          <Switch checked={disableHardwareAcceleration} onChange={switchAcceleration} />
        )}
        {row(
          t('settings.tour.reset.label'),
          <Button size="small" style={SQUARE} onClick={resetTours}>
            {t('settings.tour.reset.button')}
          </Button>
        )}
      </Group>
      <Group theme={theme}>
        <Title>{t('settings.notification.title')}</Title>
        {row(
          t('settings.notification.ai_task'),
          <Switch
            checked={aiTaskNotifications}
            onChange={(aiTask) => send(stored.setNotificationSettings({ ...notification, aiTask }))}
          />
        )}
        <HelpRow>
          <Help>{t('settings.notification.ai_task_help')}</Help>
        </HelpRow>
      </Group>
      <Group theme={theme}>
        <Title>{t('settings.launch.title')}</Title>
        {row(t('settings.launch.onboot'), <Switch checked={launchOnBoot} onChange={(on) => settings.setLaunch(on)} />)}
      </Group>
      <ScreenshotShortcutSetting theme={theme} />
      <PrivacyLockSettings theme={theme} />
    </Page>
  )
}

export default General
