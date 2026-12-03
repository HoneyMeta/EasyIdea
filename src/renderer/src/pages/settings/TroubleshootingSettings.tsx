import { ChatCircleDots, Copy, DownloadSimple, WarningCircle } from '@phosphor-icons/react'
import { useTheme } from '@renderer/context/ThemeProvider'
import { ImagePreviewService } from '@renderer/services/ImagePreviewService'
import {
  listResearchClawTopics,
  RESEARCH_CLAW_ASSISTANT_ID,
  resetResearchClawSessions
} from '@renderer/services/ResearchClawSharedSession'
import { useAppDispatch } from '@renderer/store'
import { newMessagesActions } from '@renderer/store/newMessage'
import { clearResearchClawConsoleMessages, clearResearchClawSession } from '@renderer/store/researchClaw'
import type { AppInfo } from '@renderer/types'
import { Alert, Button, Space, Tag } from 'antd'
import type { FC } from 'react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import CommunityQrCode from '../../../../../QQ群二维码.jpg'
import {
  SettingContainer as Page,
  SettingGroup as Group,
  SettingHelpText,
  SettingHelpTextRow as HelpRow,
  SettingRow,
  SettingRowTitle,
  SettingSubtitle,
  SettingTitle
} from '.'

const COMMUNITY_GROUP = '1074069203'
const STARTUP_DIAGNOSTIC_FILE_NAME = 'startup-diagnostics.log'

const TroubleshootingSettings: FC = () => {
  const { theme } = useTheme()
  const { t } = useTranslation()
  const dispatch = useAppDispatch()
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)

  useEffect(() => {
    void window.api
      .getAppInfo()
      .then(setAppInfo)
      .catch(() => setAppInfo(null))
  }, [])

  const handleCopyCommunityGroup = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(COMMUNITY_GROUP)
      window.toast.success({ title: t('settings.troubleshooting.copy_success') })
    } catch {
      window.toast.error({ title: t('settings.troubleshooting.copy_failed') })
    }
  }, [t])

  const handleOpenCommunityQr = useCallback(() => {
    void ImagePreviewService.show(CommunityQrCode).catch(() => {
      window.toast.error({ title: t('settings.troubleshooting.preview_failed') })
    })
  }, [t])

  const handleDownloadCommunityQr = useCallback(() => {
    try {
      const link = document.createElement('a')
      link.href = CommunityQrCode
      link.download = t('settings.troubleshooting.qr_filename', { group: COMMUNITY_GROUP })
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      window.toast.success({ title: t('settings.troubleshooting.save_started') })
    } catch {
      window.toast.error({
        title: t('settings.troubleshooting.save_failed')
      })
    }
  }, [t])

  const handleOpenLogsFolder = useCallback(() => {
    if (!appInfo?.logsPath) {
      window.toast.error({
        title: t('settings.troubleshooting.logs_not_ready')
      })
      return
    }

    void window.api.openPath(appInfo.logsPath)
  }, [appInfo?.logsPath, t])

  const handleOpenStartupDiagnostics = useCallback(() => {
    if (!appInfo?.startupDiagnosticsPath) {
      window.toast.error({
        title: t('settings.troubleshooting.diagnostics_not_ready')
      })
      return
    }

    void window.api.openPath(appInfo.startupDiagnosticsPath)
  }, [appInfo?.startupDiagnosticsPath, t])

  const handleResetResearchClawHistory = useCallback(() => {
    window.modal.confirm({
      centered: true,
      title: t('settings.troubleshooting.reset_confirm_title'),
      content: t('settings.troubleshooting.reset_confirm_content'),
      okText: t('settings.troubleshooting.reset_confirm_ok'),
      cancelText: t('common.cancel'),
      okButtonProps: {
        danger: true
      },
      onOk: async () => {
        setBusyKey('history:reset')

        try {
          const topics = await listResearchClawTopics()
          await resetResearchClawSessions(RESEARCH_CLAW_ASSISTANT_ID, undefined, '')

          for (const topic of topics) {
            dispatch(newMessagesActions.clearTopicMessages(topic.id))
          }

          dispatch(clearResearchClawSession())
          dispatch(clearResearchClawConsoleMessages())
          await window.api.researchClaw.resetDialogWindow()
          window.toast.success(t('settings.troubleshooting.reset_success'))
        } catch (error: any) {
          window.toast.error(error?.message || t('settings.troubleshooting.reset_failed'))
        } finally {
          setBusyKey(null)
        }
      }
    })
  }, [dispatch, t])

  return (
    <Page theme={theme}>
      <SettingTitle>{t('settings.troubleshooting.title')}</SettingTitle>

      <SettingSubtitle>{t('settings.troubleshooting.support_subtitle')}</SettingSubtitle>
      <Group theme={theme}>
        <SupportLayout>
          <SupportMain>
            <SupportHeader>
              <SupportTitleRow>
                <ChatCircleDots size={18} />
                <span>{t('settings.troubleshooting.join_community')}</span>
              </SupportTitleRow>
              <Tag color="green">{t('settings.troubleshooting.qq_group', { group: COMMUNITY_GROUP })}</Tag>
            </SupportHeader>

            <SupportLead>{t('settings.troubleshooting.support_lead')}</SupportLead>

            <BenefitList>
              <BenefitItem>{t('settings.troubleshooting.benefit_newbie')}</BenefitItem>
              <BenefitItem>{t('settings.troubleshooting.benefit_feedback')}</BenefitItem>
              <BenefitItem>{t('settings.troubleshooting.benefit_version')}</BenefitItem>
            </BenefitList>

            <Space wrap>
              <Button type="primary" icon={<Copy size={16} />} onClick={() => void handleCopyCommunityGroup()}>
                {t('settings.troubleshooting.copy_group')}
              </Button>
              <Button onClick={handleOpenCommunityQr}>{t('settings.troubleshooting.preview_image')}</Button>
              <Button icon={<DownloadSimple size={16} />} onClick={handleDownloadCommunityQr}>
                {t('settings.troubleshooting.save_qr')}
              </Button>
            </Space>

            <HelpRow>
              <SettingHelpText>{t('settings.troubleshooting.community_help')}</SettingHelpText>
            </HelpRow>
          </SupportMain>

          <QrPanel type="button" onClick={handleOpenCommunityQr}>
            <QrLabel>{t('settings.troubleshooting.scan_to_join')}</QrLabel>
            <QrImage src={CommunityQrCode} alt={t('settings.troubleshooting.qr_alt')} />
            <QrHint>{t('settings.troubleshooting.click_preview')}</QrHint>
          </QrPanel>
        </SupportLayout>
      </Group>

      <SettingSubtitle>{t('settings.troubleshooting.repair_subtitle')}</SettingSubtitle>
      <Group theme={theme}>
        <Alert
          type="warning"
          showIcon
          icon={<WarningCircle size={16} />}
          style={{ marginBottom: 14 }}
          message={t('settings.troubleshooting.repair_alert')}
        />
        <SettingRow>
          <SettingRowTitle>{t('settings.troubleshooting.reset_row_title')}</SettingRowTitle>
          <Button danger loading={busyKey === 'history:reset'} onClick={handleResetResearchClawHistory}>
            {t('settings.troubleshooting.reset_button')}
          </Button>
        </SettingRow>
        <HelpRow>
          <SettingHelpText>{t('settings.troubleshooting.reset_help')}</SettingHelpText>
        </HelpRow>
      </Group>

      <SettingSubtitle>{t('settings.troubleshooting.diagnostics_subtitle')}</SettingSubtitle>
      <Group theme={theme}>
        <SettingRow>
          <SettingRowTitle>{t('settings.troubleshooting.diagnostics_row_title')}</SettingRowTitle>
          <Space wrap>
            <Button onClick={handleOpenLogsFolder}>{t('settings.troubleshooting.open_logs')}</Button>
            <Button onClick={handleOpenStartupDiagnostics}>{t('settings.troubleshooting.open_diagnostics')}</Button>
          </Space>
        </SettingRow>
        <HelpRow>
          <SettingHelpText>
            {t('settings.troubleshooting.diagnostics_help', { file: STARTUP_DIAGNOSTIC_FILE_NAME })}
          </SettingHelpText>
        </HelpRow>
      </Group>
    </Page>
  )
}

const SupportLayout = styled.div`
  display: grid; grid-template-columns: minmax(0, 1fr) 220px; gap: 18px;
  @media (max-width: 960px) {
    grid-template-columns: 1fr;
  }
`

const SupportMain = styled.div`
  display: flex; flex-direction: column; gap: 12px;
`

const SupportHeader = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
`

const SupportTitleRow = styled.div`
  display: flex; align-items: center; gap: 8px; font-size: 15px; font-weight: 600; color: var(--color-text-1);
`

const SupportLead = styled.div`
  color: var(--color-text-1); line-height: 1.7;
`

const BenefitList = styled.div`
  display: flex; flex-direction: column; gap: 8px;
`

const BenefitItem = styled.div`
  color: var(--color-text-2); line-height: 1.7;
`

const QrPanel = styled.button`
  display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 14px; border-radius: 14px;
  border: 1px solid var(--color-border); background: var(--color-background-soft); cursor: pointer;
`

const QrLabel = styled.div`
  font-size: 13px; font-weight: 600; color: var(--color-text-1);
`

const QrImage = styled.img`
  width: 160px; height: 160px; object-fit: cover; border-radius: 12px; background: white;
`

const QrHint = styled.div`
  font-size: 12px; color: var(--color-text-2);
`

export default TroubleshootingSettings
