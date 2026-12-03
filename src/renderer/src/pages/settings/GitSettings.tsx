import { useSettings } from '@renderer/hooks/useSettings'
import { useAppDispatch } from '@renderer/store'
import { setGitEnabled, setGitShowInSidebar } from '@renderer/store/settings'
import type { GitPathInfo } from '@shared/config/constant'
import { Button, Input, Space, Switch, Tag } from 'antd'
import type { FC } from 'react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  SettingContainer as Page,
  SettingDivider,
  SettingGroup as Group,
  SettingHelpText,
  SettingHelpTextRow as HelpRow,
  SettingRow,
  SettingRowTitle,
  SettingSubtitle,
  SettingTitle
} from '.'

const EMPTY_GIT_PATH_INFO: GitPathInfo = { path: null, source: null }
const GITIGNORE_TEMPLATE_KEY = 'gitIgnoreTemplate'
const DEFAULT_GIT_SETTINGS = { enabled: true, showInSidebar: true }

const GitSettings: FC = () => {
  const { t } = useTranslation()
  const dispatch = useAppDispatch()
  const settings = useSettings()
  const git = settings?.git ?? DEFAULT_GIT_SETTINGS
  const [gitPathInfo, setGitPathInfo] = useState<GitPathInfo>(EMPTY_GIT_PATH_INFO)
  const [checkingPath, setCheckingPath] = useState(false)
  const [gitignoreTemplate, setGitignoreTemplate] = useState('')
  const [savedGitignoreTemplate, setSavedGitignoreTemplate] = useState('')
  const [savingTemplate, setSavingTemplate] = useState(false)

  const platform = window.electron?.process?.platform
  const isWindows = platform === 'win32'
  const isMac = platform === 'darwin'

  const sourceLabel = useMemo(() => {
    if (gitPathInfo.source === 'manual') return t('settings.git.source_manual')
    if (gitPathInfo.source === 'auto') return t('settings.git.source_auto')
    return t('settings.git.source_none')
  }, [gitPathInfo.source, t])

  const refreshGitPathInfo = useCallback(async () => {
    setCheckingPath(true)
    try {
      const info = await window.api.system.getGitPathInfo()
      setGitPathInfo(info ?? EMPTY_GIT_PATH_INFO)
    } catch {
      setGitPathInfo(EMPTY_GIT_PATH_INFO)
    } finally {
      setCheckingPath(false)
    }
  }, [])

  const loadGitignoreTemplate = useCallback(async () => {
    try {
      const value = await window.api.config.get(GITIGNORE_TEMPLATE_KEY)
      const template = typeof value === 'string' ? value : ''
      setGitignoreTemplate(template)
      setSavedGitignoreTemplate(template)
    } catch {
      setGitignoreTemplate('')
      setSavedGitignoreTemplate('')
    }
  }, [])

  useEffect(() => {
    refreshGitPathInfo()
    loadGitignoreTemplate()
  }, [loadGitignoreTemplate, refreshGitPathInfo])

  const handleEnableGitChange = useCallback(
    (checked: boolean) => {
      dispatch(setGitEnabled(checked))
    },
    [dispatch]
  )

  const handleShowInSidebarChange = useCallback(
    (checked: boolean) => {
      dispatch(setGitShowInSidebar(checked))
    },
    [dispatch]
  )

  const handlePickGitPath = useCallback(async () => {
    const selectedPath = await window.api.select({
      title: t('settings.git.select_title'),
      properties: ['openFile'],
      filters: isWindows ? [{ name: 'Git', extensions: ['exe'] }] : undefined
    })

    if (!selectedPath) {
      return
    }

    try {
      const ok = await window.api.system.setGitPath(selectedPath)
      if (!ok) {
        window.toast.error(t('settings.git.invalid_path'))
        return
      }

      window.toast.success(t('settings.git.set_path_success'))
      await refreshGitPathInfo()
    } catch {
      window.toast.error(t('settings.git.set_path_failed'))
    }
  }, [isWindows, refreshGitPathInfo, t])

  const handleClearGitPath = useCallback(async () => {
    try {
      const ok = await window.api.system.setGitPath(null)
      if (!ok) {
        window.toast.error(t('settings.git.set_path_failed'))
        return
      }

      await refreshGitPathInfo()
    } catch {
      window.toast.error(t('settings.git.set_path_failed'))
    }
  }, [refreshGitPathInfo, t])

  const handleSaveGitignoreTemplate = useCallback(async () => {
    setSavingTemplate(true)
    try {
      const normalized = gitignoreTemplate.replace(/\r\n/g, '\n')
      const nextValue = normalized.trim() ? normalized : null
      await window.api.config.set(GITIGNORE_TEMPLATE_KEY, nextValue, true)
      const savedValue = nextValue ?? ''
      setGitignoreTemplate(savedValue)
      setSavedGitignoreTemplate(savedValue)
      window.toast.success(t('settings.git.gitignore_template_saved'))
    } catch {
      window.toast.error(t('settings.git.gitignore_template_save_failed'))
    } finally {
      setSavingTemplate(false)
    }
  }, [gitignoreTemplate, t])

  const handleResetGitignoreTemplate = useCallback(async () => {
    setSavingTemplate(true)
    try {
      await window.api.config.set(GITIGNORE_TEMPLATE_KEY, null, true)
      setGitignoreTemplate('')
      setSavedGitignoreTemplate('')
      window.toast.success(t('settings.git.gitignore_template_reset'))
    } catch {
      window.toast.error(t('settings.git.gitignore_template_save_failed'))
    } finally {
      setSavingTemplate(false)
    }
  }, [t])

  const hasTemplateChanges = gitignoreTemplate !== savedGitignoreTemplate

  return (
    <Page>
      <SettingTitle>
        <span>{t('settings.git.title')}</span>
      </SettingTitle>

      <Group>
        <SettingSubtitle>{t('settings.git.general')}</SettingSubtitle>
        <SettingRow>
          <SettingRowTitle>{t('settings.git.enable')}</SettingRowTitle>
          <Switch checked={git.enabled} onChange={handleEnableGitChange} />
        </SettingRow>
        <SettingDivider />
        <SettingRow>
          <SettingRowTitle>{t('settings.git.show_in_sidebar')}</SettingRowTitle>
          <Switch checked={git.showInSidebar} onChange={handleShowInSidebarChange} />
        </SettingRow>
      </Group>

      <Group>
        <SettingSubtitle>{t('settings.git.integration')}</SettingSubtitle>
        <SettingRow>
          <SettingRowTitle>{t('settings.git.status')}</SettingRowTitle>
          <Tag color={gitPathInfo.path ? 'green' : 'red'}>
            {gitPathInfo.path ? t('settings.git.status_found') : t('settings.git.status_missing')}
          </Tag>
        </SettingRow>
        <SettingDivider />
        <SettingRow>
          <SettingRowTitle>{t('settings.git.source')}</SettingRowTitle>
          <div>{sourceLabel}</div>
        </SettingRow>
        <SettingDivider />
        <SettingRow>
          <SettingRowTitle>{t('settings.git.path')}</SettingRowTitle>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 420 }}>
            <Input value={gitPathInfo.path ?? ''} readOnly placeholder={t('settings.git.path_placeholder')} />
            <Space wrap>
              <Button size="small" onClick={handlePickGitPath}>
                {t('settings.git.select_path')}
              </Button>
              <Button size="small" onClick={refreshGitPathInfo} loading={checkingPath}>
                {t('settings.git.recheck')}
              </Button>
              {gitPathInfo.source === 'manual' && (
                <Button size="small" onClick={handleClearGitPath}>
                  {t('settings.git.clear_custom_path')}
                </Button>
              )}
            </Space>
          </div>
        </SettingRow>
        <HelpRow>
          <SettingHelpText>{t('settings.git.integration_description')}</SettingHelpText>
        </HelpRow>
        {isWindows && <SettingHelpText>{t('settings.git.help_windows')}</SettingHelpText>}
        {isMac && <SettingHelpText>{t('settings.git.help_macos')}</SettingHelpText>}
        {!isWindows && !isMac && <SettingHelpText>{t('settings.git.help_linux')}</SettingHelpText>}
      </Group>

      <Group>
        <SettingSubtitle>{t('settings.git.gitignore_template')}</SettingSubtitle>
        <HelpRow>
          <SettingHelpText>{t('settings.git.gitignore_template_description')}</SettingHelpText>
        </HelpRow>
        <Input.TextArea
          rows={12}
          value={gitignoreTemplate}
          onChange={(event) => setGitignoreTemplate(event.target.value)}
          placeholder={t('settings.git.gitignore_template_placeholder')}
          spellCheck={false}
        />
        <div style={{ marginTop: 8 }}>
          <Space>
            <Button
              size="small"
              type="primary"
              loading={savingTemplate}
              onClick={handleSaveGitignoreTemplate}
              disabled={!hasTemplateChanges}>
              {t('settings.git.gitignore_template_save')}
            </Button>
            <Button
              size="small"
              onClick={handleResetGitignoreTemplate}
              disabled={!savedGitignoreTemplate || savingTemplate}>
              {t('settings.git.gitignore_template_reset_button')}
            </Button>
          </Space>
        </div>
      </Group>
    </Page>
  )
}

export default GitSettings
