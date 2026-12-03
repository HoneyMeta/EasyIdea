import { useTheme } from '@renderer/context/ThemeProvider'
import { startResearchClawLatexInstallTask } from '@renderer/services/ResearchClawLaTeXInstallService'
import { IpcChannel } from '@shared/IpcChannel'
import { Button, Input, Modal, Space, Tag } from 'antd'
import type { FC } from 'react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createGlobalStyle } from 'styled-components'

import {
  SettingContainer as Page,
  SettingGroup as Group,
  SettingHelpText,
  SettingHelpTextRow as HelpRow,
  SettingRow,
  SettingRowTitle,
  SettingTitle
} from '.'

type TeXDistribution = {
  name: string
  version: string
  path: string
}

const MIKTEX_URL = 'https://miktex.org/download'
const BASICTEX_URL = 'https://tug.org/mactex/morepackages.html'
const TEX_INSTALL_CONFIRM_ROOT_CLASS = 'tex-install-confirm'

const TeXInstallConfirmOverlayTheme = createGlobalStyle`
  body[theme-mode='dark'] .${TEX_INSTALL_CONFIRM_ROOT_CLASS}.ant-modal-confirm .ant-modal-content,
  body[theme-mode='dark'] .${TEX_INSTALL_CONFIRM_ROOT_CLASS} .ant-modal-confirm .ant-modal-content {
    border: 1px solid rgba(148, 163, 184, 0.18);
    border-radius: 18px;
    background:
      linear-gradient(
        180deg,
        color-mix(in srgb, var(--color-background-soft) 94%, rgba(255, 255, 255, 0.04) 6%) 0%,
        color-mix(in srgb, var(--color-background) 92%, rgba(255, 255, 255, 0.03) 8%) 100%
      ) !important;
    box-shadow:
      0 24px 64px rgba(0, 0, 0, 0.42),
      inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }

  body[theme-mode='dark'] .${TEX_INSTALL_CONFIRM_ROOT_CLASS}.ant-modal-confirm .ant-modal-confirm-title,
  body[theme-mode='dark'] .${TEX_INSTALL_CONFIRM_ROOT_CLASS} .ant-modal-confirm .ant-modal-confirm-title {
    color: rgba(248, 250, 252, 0.96);
  }

  body[theme-mode='dark'] .${TEX_INSTALL_CONFIRM_ROOT_CLASS}.ant-modal-confirm .ant-modal-confirm-content,
  body[theme-mode='dark'] .${TEX_INSTALL_CONFIRM_ROOT_CLASS} .ant-modal-confirm .ant-modal-confirm-content {
    color: rgba(226, 232, 240, 0.84);
  }

  body[theme-mode='dark'] .${TEX_INSTALL_CONFIRM_ROOT_CLASS}.ant-modal-confirm .ant-modal-confirm-body .anticon,
  body[theme-mode='dark'] .${TEX_INSTALL_CONFIRM_ROOT_CLASS} .ant-modal-confirm .ant-modal-confirm-body .anticon {
    color: #fbbf24;
  }

  body[theme-mode='dark'] .${TEX_INSTALL_CONFIRM_ROOT_CLASS}.ant-modal-confirm .ant-modal-confirm-btns .ant-btn:not(.ant-btn-primary),
  body[theme-mode='dark'] .${TEX_INSTALL_CONFIRM_ROOT_CLASS} .ant-modal-confirm .ant-modal-confirm-btns .ant-btn:not(.ant-btn-primary) {
    color: rgba(226, 232, 240, 0.88);
    border-color: rgba(148, 163, 184, 0.22);
    background: rgba(15, 23, 42, 0.84);
  }

  body[theme-mode='dark'] .${TEX_INSTALL_CONFIRM_ROOT_CLASS}.ant-modal-confirm .ant-modal-confirm-btns .ant-btn:not(.ant-btn-primary):hover,
  body[theme-mode='dark'] .${TEX_INSTALL_CONFIRM_ROOT_CLASS} .ant-modal-confirm .ant-modal-confirm-btns .ant-btn:not(.ant-btn-primary):hover {
    color: #f8fafc;
    border-color: rgba(148, 163, 184, 0.3);
    background: rgba(20, 29, 45, 0.96);
  }
`

const TeXSettings: FC = () => {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const [texInfo, setTexInfo] = useState<TeXDistribution | null>(null)
  const [pdflatexPath, setPdflatexPath] = useState<string>('')
  const [savedPath, setSavedPath] = useState<string>('')
  const [checking, setChecking] = useState(false)

  const platform = window.electron?.process?.platform
  const isWindows = platform === 'win32'
  const isMac = platform === 'darwin'
  const installTargetName = isMac ? 'BasicTeX' : 'MiKTeX'
  const manualDownloadUrl = isMac ? BASICTEX_URL : MIKTEX_URL
  const xelatexExecutableLabel = isWindows ? 'xelatex.exe' : 'xelatex'

  const loadConfigPath = useCallback(async () => {
    const configuredPath = await window.api.config.get('latexPdflatexPath')
    const nextPath = configuredPath || ''
    setPdflatexPath(nextPath)
    setSavedPath(nextPath)
  }, [])

  const detectTeX = useCallback(async () => {
    setChecking(true)
    try {
      const dist = (await window.api.latex.detect()) as TeXDistribution | null
      setTexInfo(dist)
    } finally {
      setChecking(false)
      await loadConfigPath()
    }
  }, [loadConfigPath])

  useEffect(() => {
    void loadConfigPath()
    void detectTeX()
  }, [loadConfigPath, detectTeX])

  useEffect(() => {
    const removeConfigChangedListener = window.electron.ipcRenderer.on(
      IpcChannel.Config_Changed,
      (_event, key: string) => {
        if (key === 'latexPdflatexPath') {
          void detectTeX()
        }
      }
    )

    const handleFocus = () => {
      void detectTeX()
    }

    window.addEventListener('focus', handleFocus)

    return () => {
      removeConfigChangedListener?.()
      window.removeEventListener('focus', handleFocus)
    }
  }, [detectTeX])

  const handlePickPath = useCallback(async () => {
    const filters = isWindows ? [{ name: 'xelatex', extensions: ['exe'] }] : undefined
    const selectedPath = await window.api.select({
      title: t('writing.texSelectTitle', '选择 xelatex 可执行文件'),
      properties: ['openFile'],
      filters
    })
    if (!selectedPath) return
    await window.api.config.set('latexPdflatexPath', selectedPath, true)
    setPdflatexPath(selectedPath)
    setSavedPath(selectedPath)
    await detectTeX()
  }, [detectTeX, isWindows, t])

  const handleSavePath = useCallback(async () => {
    const trimmed = pdflatexPath.trim()
    await window.api.config.set('latexPdflatexPath', trimmed ? trimmed : null, true)
    setSavedPath(trimmed)
    setPdflatexPath(trimmed)
    await detectTeX()
  }, [detectTeX, pdflatexPath])

  const handleClearPath = useCallback(async () => {
    await window.api.config.set('latexPdflatexPath', null, true)
    setPdflatexPath('')
    setSavedPath('')
    await detectTeX()
  }, [detectTeX])

  const handleInstallAndConfigure = useCallback(() => {
    Modal.confirm({
      rootClassName: TEX_INSTALL_CONFIRM_ROOT_CLASS,
      title: t('settings.tex.install.confirm_title', { target: installTargetName }),
      content: t('settings.tex.install.confirm_content', { executable: xelatexExecutableLabel }),
      okText: t('common.confirm'),
      cancelText: t('common.cancel'),
      onOk: async () => {
        await window.api.researchClaw.showDialogWindow()
        const started = await startResearchClawLatexInstallTask('settings')
        if (!started) {
          Modal.error({
            title: t('settings.tex.install.start_failed_title'),
            content: t('settings.tex.install.start_failed_content')
          })
        }
      }
    })
  }, [installTargetName, t, xelatexExecutableLabel])

  const hasPendingChange = pdflatexPath.trim() !== savedPath

  return (
    <Page theme={theme}>
      <TeXInstallConfirmOverlayTheme />
      <SettingTitle>{t('settings.tex.title', 'TeX 编译器')}</SettingTitle>
      <Group theme={theme}>
        <SettingRow>
          <SettingRowTitle>{t('settings.tex.status', '检测状态')}</SettingRowTitle>
          <Tag color={texInfo ? 'green' : 'red'}>
            {texInfo ? t('settings.tex.detected', '已检测到') : t('settings.tex.missing', '未检测到')}
          </Tag>
        </SettingRow>
        {!texInfo && (
          <>
            <div
              style={{
                margin: '12px 0 8px',
                padding: '14px 16px',
                borderRadius: 8,
                border: '1px solid var(--color-primary-soft)',
                background:
                  theme === 'dark'
                    ? 'rgba(var(--color-primary-rgb, 24, 144, 255), 0.12)'
                    : 'rgba(var(--color-primary-rgb, 24, 144, 255), 0.06)'
              }}>
              <div style={{ fontSize: 14, fontWeight: 500, color: 'var(--color-text-1)', marginBottom: 6 }}>
                {t('settings.tex.firstStepTitle', '第一次配置？推荐先点这里')}
              </div>
              <div style={{ fontSize: 12, lineHeight: '20px', color: 'var(--color-text-2)', marginBottom: 12 }}>
                {t(
                  'settings.tex.firstStepDescription',
                  '如果你还没安装 TeX，直接一键安装并配置；如果已经安装过，再手动选择 xelatex 路径。'
                )}
              </div>
              <Space size={8} wrap>
                <Button type="primary" onClick={handleInstallAndConfigure}>
                  {t('settings.tex.recommendedSetup', '一键安装并配置（推荐）')}
                </Button>
                <Button onClick={handlePickPath}>{t('settings.tex.selectInstalledPath', '我已安装，选择路径')}</Button>
              </Space>
            </div>
            <HelpRow>
              <SettingHelpText>
                {t('settings.tex.manualDownload', '如果一键安装不可用，也可以打开对应官网手动下载安装。')}
              </SettingHelpText>
              <Button type="link" size="small" onClick={() => window.api.openWebsite(manualDownloadUrl)}>
                {installTargetName}
              </Button>
            </HelpRow>
          </>
        )}
        {texInfo && (
          <>
            <SettingRow>
              <SettingRowTitle>{t('settings.tex.dist', '发行版')}</SettingRowTitle>
              <div>
                {texInfo.name} {texInfo.version ? `(${texInfo.version})` : ''}
              </div>
            </SettingRow>
            <SettingRow>
              <SettingRowTitle>{t('settings.tex.path', '执行文件')}</SettingRowTitle>
              <div style={{ maxWidth: 420, textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>
                {texInfo.path}
              </div>
            </SettingRow>
          </>
        )}
        <SettingRow style={{ alignItems: 'flex-start' }}>
          <SettingRowTitle>
            {texInfo
              ? t('settings.tex.pdflatexPath', 'xelatex 路径')
              : t('settings.tex.manualPath', '已安装后手动指定 xelatex')}
          </SettingRowTitle>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 420 }}>
            <Input
              value={pdflatexPath}
              placeholder={t('settings.tex.pathPlaceholder', '未选择')}
              onChange={(event) => setPdflatexPath(event.target.value)}
            />
            <Space>
              {texInfo ? (
                <Button size="small" onClick={handlePickPath}>
                  {t('settings.tex.selectPath', '选择路径')}
                </Button>
              ) : null}
              {hasPendingChange ? (
                <Button size="small" onClick={handleSavePath}>
                  {t('common.save', '保存')}
                </Button>
              ) : null}
              <Button size="small" onClick={detectTeX} loading={checking}>
                {t('settings.tex.recheck', '重新检测')}
              </Button>
              {pdflatexPath && (
                <Button size="small" onClick={handleClearPath}>
                  {t('common.reset', '重置')}
                </Button>
              )}
            </Space>
          </div>
        </SettingRow>
        <HelpRow>
          <SettingHelpText>
            {t(
              'settings.tex.help.afterInstall',
              '如果你在外部已经安装完成，请把 xelatex 可执行文件的完整路径发给 AI；AI 会调用 EasyIdea 配置工具写入 TeX 编译器设置。'
            )}
          </SettingHelpText>
        </HelpRow>
        {isWindows && (
          <>
            <HelpRow>
              <SettingHelpText>
                {t('settings.tex.help.windows', 'Windows 常见 xelatex 路径（供参考）：')}
              </SettingHelpText>
            </HelpRow>
            <SettingHelpText>MiKTeX: C:\Program Files\MiKTeX\miktex\bin\x64\xelatex.exe</SettingHelpText>
            <SettingHelpText>
              MiKTeX: C:\Program Files\MiKTeX {t('settings.tex.path_placeholder_version')}
              \miktex\bin\x64\xelatex.exe
            </SettingHelpText>
            <SettingHelpText>
              MiKTeX: C:\Users\{t('settings.tex.path_placeholder_username')}
              \AppData\Local\Programs\MiKTeX\miktex\bin\x64\xelatex.exe
            </SettingHelpText>
          </>
        )}
      </Group>
    </Page>
  )
}

export default TeXSettings
