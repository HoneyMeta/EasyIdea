/**
 * General settings › Shortcuts: the global screenshot shortcut (screenshot to copy, save or ask AI). The
 * keys can be recorded anew or switched off; the row says when another application holds them.
 *
 * While recording, the current shortcut is released so pressing the same keys is recorded instead of
 * starting a capture; afterwards the stored setting is handed to the main process again.
 */
import { isMac } from '@renderer/config/constant'
import { applyScreenshotShortcut, useScreenshotShortcutStatus } from '@renderer/services/screenshot/shortcutStatus'
import { useAppDispatch, useAppSelector } from '@renderer/store'
import { updateShortcut } from '@renderer/store/shortcuts'
import type { ThemeMode } from '@renderer/types'
import { formatShortcut, recordShortcut, shortcutSignature } from '@renderer/utils/shortcutKeys'
import { DEFAULT_SCREENSHOT_SHORTCUT, SCREENSHOT_SHORTCUT_KEY } from '@shared/screenshot'
import { Button, Switch } from 'antd'
import type { FC } from 'react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import {
  SettingDivider as Line,
  SettingGroup as Group,
  SettingHelpText as Help,
  SettingHelpTextRow as HelpRow,
  SettingRow as Row,
  SettingRowTitle as RowTitle,
  SettingTitle as Title
} from '.'

/** Keys EasyIdea uses itself whatever the stored list says. */
const RESERVED = [
  ['CommandOrControl', '='],
  ['CommandOrControl', '-'],
  ['CommandOrControl', '0'],
  ['CommandOrControl', ','],
  ['Alt', 'O']
]

type Notice = 'invalid' | 'duplicate' | null

const ScreenshotShortcutSetting: FC<{ theme?: ThemeMode }> = ({ theme }) => {
  const { t } = useTranslation()
  const dispatch = useAppDispatch()
  const shortcuts = useAppSelector((state) => state.shortcuts.shortcuts)
  const stored = shortcuts.find((shortcut) => shortcut.key === SCREENSHOT_SHORTCUT_KEY)
  const keys = useMemo(() => stored?.shortcut ?? [...DEFAULT_SCREENSHOT_SHORTCUT], [stored])
  const enabled = !!stored?.enabled && keys.length > 0
  const status = useScreenshotShortcutStatus()
  const [recording, setRecording] = useState(false)
  const [notice, setNotice] = useState<Notice>(null)

  const taken = useMemo(() => {
    const others = shortcuts
      .filter((shortcut) => shortcut.key !== SCREENSHOT_SHORTCUT_KEY && shortcut.enabled && shortcut.shortcut.length)
      .map((shortcut) => shortcut.shortcut)
    return new Set([...others, ...RESERVED].map((other) => shortcutSignature(other, isMac)))
  }, [shortcuts])

  const isDefault = shortcutSignature(keys, isMac) === shortcutSignature(DEFAULT_SCREENSHOT_SHORTCUT, isMac)

  /** Hands the given keys to the main process (also when the store did not change). */
  const apply = useCallback((next: string[], on: boolean) => {
    void applyScreenshotShortcut({ keys: next, enabled: on })
  }, [])

  const save = useCallback(
    (next: string[], on: boolean) => {
      dispatch(updateShortcut({ key: SCREENSHOT_SHORTCUT_KEY, shortcut: next, enabled: on }))
      apply(next, on)
    },
    [apply, dispatch]
  )

  const stopRecording = useCallback(() => {
    setRecording(false)
    apply(keys, enabled)
  }, [apply, enabled, keys])

  const startRecording = () => {
    setNotice(null)
    setRecording(true)
    // released while recording, so pressing the same keys does not start a capture
    apply(keys, false)
  }

  useEffect(() => {
    if (!recording) return
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
      const result = recordShortcut(event, isMac)
      if (result.kind === 'pending') return
      if (result.kind === 'cancel') {
        stopRecording()
        return
      }
      if (result.kind === 'invalid') {
        setNotice('invalid')
        return
      }
      if (taken.has(shortcutSignature(result.keys, isMac))) {
        setNotice('duplicate')
        return
      }
      setNotice(null)
      setRecording(false)
      save(result.keys, true)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [recording, save, stopRecording, taken])

  const heldByOtherApp = enabled && !recording && status !== null && status.enabled && !status.registered
  const problem =
    notice === 'invalid'
      ? t('screenshot.settings.invalid')
      : notice === 'duplicate'
        ? t('screenshot.settings.duplicate')
        : heldByOtherApp
          ? t('screenshot.settings.taken')
          : null

  return (
    <Group theme={theme}>
      <Title>{t('screenshot.settings.title')}</Title>
      <Line />
      <Row>
        <RowTitle>{t('screenshot.settings.row')}</RowTitle>
        <Controls>
          {!isDefault && !recording && (
            <Button type="link" size="small" onClick={() => save([...DEFAULT_SCREENSHOT_SHORTCUT], true)}>
              {t('screenshot.settings.reset')}
            </Button>
          )}
          <KeysButton
            size="small"
            type={recording ? 'primary' : 'default'}
            $muted={!enabled && !recording}
            onClick={recording ? stopRecording : startRecording}
            onBlur={() => recording && stopRecording()}>
            {recording ? t('screenshot.settings.recording') : formatShortcut(keys, isMac)}
          </KeysButton>
          <Switch
            checked={enabled}
            disabled={recording}
            aria-label={t('screenshot.settings.row')}
            onChange={(on) => save(keys.length ? keys : [...DEFAULT_SCREENSHOT_SHORTCUT], on)}
          />
        </Controls>
      </Row>
      <HelpRow>
        <Help>{t('screenshot.settings.help')}</Help>
      </HelpRow>
      {problem && (
        <HelpRow>
          <Problem role="alert">{problem}</Problem>
        </HelpRow>
      )}
    </Group>
  )
}

const Controls = styled.div`
  display: flex;
  align-items: center;
  gap: 10px;
`

const KeysButton = styled(Button)<{ $muted?: boolean }>`
  min-width: 112px;
  font-variant-numeric: tabular-nums;
  opacity: ${({ $muted }) => ($muted ? 0.55 : 1)};
`

const Problem = styled.div`
  color: var(--color-error, #ff4d4f);
  font-size: 12px;
`

export default ScreenshotShortcutSetting
