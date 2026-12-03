import { CheckCircleFilled, DownloadOutlined, SafetyCertificateFilled, SyncOutlined } from '@ant-design/icons'
import { Buildings, Envelope, Globe } from '@phosphor-icons/react'
import CompanyLogoImg from '@renderer/assets/images/companyLogo.png'
import UpdateDialogPopup from '@renderer/components/Popups/UpdateDialogPopup'
import { APP_NAME, AppLogo } from '@renderer/config/env'
import { useTheme } from '@renderer/context/ThemeProvider'
import { useRuntime } from '@renderer/hooks/useRuntime'
import { useSettings } from '@renderer/hooks/useSettings'
import { useAppDispatch } from '@renderer/store'
import { setUpdateState } from '@renderer/store/runtime'
import { runAsyncFunction } from '@renderer/utils'
import { extractReleaseFeatures, normalizeReleaseNotesMarkdown } from '@renderer/utils/updateReleaseNotes'
import { Avatar, Button, Progress, Row, Switch, Tag } from 'antd'
import { debounce } from 'lodash'
import type { FC, ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import Markdown from 'react-markdown'
import styled from 'styled-components'

import { SettingContainer as Page, SettingDivider, SettingGroup as Group, SettingRow, SettingTitle } from '.'
import { notice } from './notify'

const SITE = 'https://officialsite.honeymeta.com'
const RELEASES = `${SITE}/releases`
type Stage = 'available' | 'downloading' | 'downloaded'
const success = 'var(--color-success, #52c41a)'
/** The accent of an update card: green once the update is downloaded. */
const accent = (stage: Stage) => (stage === 'downloaded' ? success : 'var(--color-primary)')

const LOGO = { minHeight: 80 }
const VERSION_TAG = { marginTop: 8, cursor: 'pointer' }
/** Asks again at most once in two seconds; the first click counts. */
const FIRST_CLICK = { leading: true, trailing: false }
const RING = { type: 'circle', size: 84, showInfo: false, strokeLinecap: 'butt', strokeColor: '#67ad5b' } as const

/** The app, its version and the update check; then the state of an update; then the company. */
const About: FC = () => {
  const { t } = useTranslation()
  const theme = useTheme().theme
  const send = useAppDispatch()
  const update = useRuntime().update
  const { autoCheckUpdate: autoCheck, setAutoCheckUpdate: setAutoCheck } = useSettings()
  // two plain values: setting an unchanged one does not render again (the effect below would loop)
  const [version, setVersion] = useState<string>('')
  const [portable, setPortable] = useState(false)
  const notes = update.info?.releaseNotes
  const highlights = extractReleaseFeatures(notes)
  const notesMarkdown = normalizeReleaseNotesMarkdown(notes)
  let stage: Stage | null = null
  if (update.downloading) stage = 'downloading'
  else if (update.downloaded) stage = 'downloaded'
  else if (update.available) stage = 'available'
  const percent = Math.max(0, Math.min(100, Math.round(update.downloadProgress || 0)))
  const visit = (url: string) => window.api.openWebsite(url)

  const showDialog = () => {
    if (update.info)
      UpdateDialogPopup.show({ releaseInfo: update.info, mode: update.downloaded ? 'downloaded' : 'available' })
  }

  // a downloaded or known update opens its dialog; otherwise ask for one (at most once in two seconds)
  const checkNow = debounce(
    async () => {
      if (update.checking || update.downloading) return
      if (update.downloaded) {
        UpdateDialogPopup.show({ releaseInfo: update.info || null, mode: 'downloaded' })
        return
      }
      if (update.available && update.info) {
        UpdateDialogPopup.show({ releaseInfo: update.info, mode: 'available' })
        return
      }
      send(setUpdateState({ checking: true }))
      try {
        const found = (await window.api.checkForUpdate()).updateInfo
        if (found) {
          send(setUpdateState({ checking: false, info: found, available: true, ignore: false }))
          UpdateDialogPopup.show({ releaseInfo: found, mode: 'available' })
          return
        }
      } catch {
        notice.failed('settings.about.updateError')
      }
      send(setUpdateState({ checking: false }))
    },
    2000,
    FIRST_CLICK
  )

  // also hands the stored choice to the main process again, each time the setting or its setter changes
  useEffect(() => {
    runAsyncFunction(async () => {
      const info = await window.api.getAppInfo()
      setVersion(info.version)
      setPortable(info.isPortable)
    })
    setAutoCheck(autoCheck)
  }, [autoCheck, setAutoCheck])

  let checkLabel = t('settings.about.checkUpdate.label')
  if (update.downloaded) checkLabel = t('update.install')
  else if (update.downloading) checkLabel = t('settings.about.downloading')
  else if (update.available) checkLabel = t('settings.about.checkUpdate.available')

  const autoCheckTitle = t('settings.general.auto_check_update.title')
  const contact = (icon: ReactNode, label: string, value: ReactNode) => (
    <SettingRow>
      <RowTitle>
        {icon}
        {label}
      </RowTitle>
      {value}
    </SettingRow>
  )

  return (
    <Page theme={theme}>
      <Group theme={theme}>
        <SettingTitle>{t('settings.about.title')}</SettingTitle>
        <SettingDivider />
        <div className="flex w-full flex-row items-center justify-between py-[5px]">
          <Row wrap align="middle">
            <div className="relative mr-[15px] cursor-pointer" onClick={() => visit(SITE)}>
              {update.downloadProgress > 0 ? <Ring {...RING} percent={update.downloadProgress} /> : null}
              <Avatar src={AppLogo} size={80} style={LOGO} />
            </div>
            <div className="flex min-h-[80px] flex-col items-start justify-center">
              <div className="mb-[5px] font-bold text-[20px] text-[var(--color-text-1)]">{APP_NAME}</div>
              <div className="text-center text-[14px] text-[var(--color-text-2)]">
                {t('settings.about.description')}
              </div>
              <Tag color="cyan" style={VERSION_TAG} onClick={() => visit(RELEASES)}>
                v{version}
              </Tag>
            </div>
          </Row>
          {portable ? null : (
            <Button loading={update.checking} disabled={update.downloading || update.checking} onClick={checkNow}>
              {checkLabel}
            </Button>
          )}
        </div>
        {portable ? null : (
          <>
            <SettingDivider />
            <SettingRow>
              <RowTitle>{autoCheckTitle}</RowTitle>
              <Switch value={autoCheck} onChange={(on) => setAutoCheck(on)} />
            </SettingRow>
          </>
        )}
      </Group>
      {!portable && stage && update.info ? (
        <Group theme={theme}>
          <UpdateCard stage={stage} version={update.info.version} percent={percent} onOpen={showDialog}>
            {highlights.length > 0 ? (
              <Highlights>
                <div className="highlights-title">{t('update.featuresTitle', '新版本特性')}</div>
                {highlights.map((item) => (
                  <div className="highlights-item" key={item}>
                    <span className="highlights-dot" />
                    <span>{item}</span>
                  </div>
                ))}
              </Highlights>
            ) : (
              <Notes className="markdown">
                <Markdown>{notesMarkdown || t('update.noReleaseNotes')}</Markdown>
              </Notes>
            )}
          </UpdateCard>
        </Group>
      ) : null}

      <Group theme={theme}>
        <SettingTitle>{t('settings.about.aboutUs.title', '关于我们')}</SettingTitle>
        <SettingDivider />
        <div className="flex flex-row items-start gap-[16px] py-[12px]">
          <CompanyLogo src={CompanyLogoImg} />
          <div className="flex flex-1 flex-col gap-[4px]">
            <div className="font-medium text-[16px] text-[var(--color-text-1)]">
              {t('settings.about.aboutUs.companyName', '蜂元科技（郑州）有限责任公司')}
            </div>
            <div className="text-[12px] text-[var(--color-text-3)] italic">
              Fengyuan Technology (Zhengzhou) Co., Ltd.
            </div>
            <div className="mt-[8px] text-[13px] text-[var(--color-text-2)] leading-[1.6]">
              {t(
                'settings.about.aboutUs.description',
                '蜂元科技专注于人工智能与科研工具开发，致力于为科研工作者提供高效、智能的研究辅助工具。EasyIdea 是我们打造的一款集灵感管理、文献管理、学术写作、PPT生成于一体的一站式科研助手。'
              )}
            </div>
          </div>
        </div>
        <SettingDivider />
        {contact(
          <Globe size={18} />,
          t('settings.about.aboutUs.officialWebsite', '官方网站'),
          <Button onClick={() => visit(SITE)}>officialsite.honeymeta.com</Button>
        )}
        <SettingDivider />
        {contact(
          <Envelope size={18} />,
          t('settings.about.aboutUs.businessEmail', '商务邮箱'),
          <span className="text-[13px] text-[var(--color-text-2)]">dev@honeymeta.com</span>
        )}
        <SettingDivider />
        {contact(
          <Buildings size={18} />,
          t('settings.about.aboutUs.address', '公司地址'),
          <span className="text-[13px] text-[var(--color-text-2)]">
            {t('settings.about.aboutUs.addressValue', '中国·郑州')}
          </span>
        )}
      </Group>
    </Page>
  )
}

interface CardProps {
  stage: Stage
  version: string
  percent: number
  onOpen: () => void
  children: ReactNode
}

/** An update that is available, downloading or downloaded: what it is, its progress, and how to go on. */
function UpdateCard({ stage, version, percent, onOpen, children }: CardProps) {
  const { t } = useTranslation()
  const texts: Record<Stage, { badge: string; title: string; description: string; action: string; icon: ReactNode }> = {
    available: {
      icon: <DownloadOutlined />,
      badge: t('settings.about.checkUpdate.available'),
      title: t('settings.about.updateAvailable', { version }),
      description: t('update.downloadReadyDescription', '发现可用新版本，支持后台下载和快速安装。'),
      action: t('button.download')
    },
    downloading: {
      icon: <SyncOutlined spin />,
      badge: t('settings.about.downloading'),
      title: t('update.downloadActiveTitle', '更新包正在后台下载'),
      description: t('update.downloadActiveDescription', '你可以继续正常使用 EasyIdea；下载完成后会自动出现安装入口。'),
      action: t('update.viewUpdate', '查看更新')
    },
    downloaded: {
      icon: <CheckCircleFilled />,
      badge: t('update.installingPackageReady', { version, defaultValue: `v${version} 更新包已准备完成` }),
      title: t('update.downloadedTitle', '更新已下载完成，可立即安装'),
      description: t('update.downloadedDescription', '安装过程无需再次下载，完成后应用会自动重启并进入新版本。'),
      action: t('update.install')
    }
  }
  const shown = texts[stage]
  return (
    <Card $stage={stage}>
      <div className="flex items-start justify-between gap-[16px]">
        <div className="flex min-w-0 flex-col gap-[10px]">
          <Badge $stage={stage}>
            {shown.icon}
            <span>{shown.badge}</span>
          </Badge>
          <div className="font-bold text-[22px] text-[var(--color-text-1)] leading-[1.4]">{shown.title}</div>
          <div className="text-[14px] text-[var(--color-text-2)] leading-[1.7]">{shown.description}</div>
        </div>
        <div className="flex shrink-0 items-center">
          <Button type={stage === 'downloaded' ? 'primary' : 'default'} onClick={onOpen}>
            {shown.action}
          </Button>
        </div>
      </div>
      {stage === 'downloading' ? (
        <div className="flex flex-col gap-[10px]">
          <div className="flex items-center justify-between gap-[12px] text-[13px] text-[var(--color-text-2)]">
            <span>{t('update.downloadProgressLabel', '下载进度')}</span>
            <strong className="text-[14px] text-[var(--color-text-1)]">{percent}%</strong>
          </div>
          <Track>
            <div className="track-bar" style={{ width: `${Math.max(percent, 6)}%` }} />
          </Track>
        </div>
      ) : null}
      {stage === 'downloaded' ? (
        <div className="flex flex-col gap-[10px]">
          <Ready>
            <SafetyCertificateFilled />
            <span>{t('update.downloadedReadyCheck', '更新包已校验完成，无需再次下载')}</span>
          </Ready>
          <Ready>
            <CheckCircleFilled />
            <span>{t('update.downloadedRestartCheck', '点击安装后将自动完成升级，并在结束后自动重新打开')}</span>
          </Ready>
        </div>
      ) : null}
      {children}
    </Card>
  )
}

/** The row title of this page: a little looser than the shared one, with room for an icon. */
const RowTitle = styled.div`
  display: flex; flex-direction: row; align-items: center; gap: 10px;
  color: var(--color-text-1); font-size: 14px; line-height: 18px;
  .anticon { color: var(--color-text-1); font-size: 16px; }
`

const Ring = styled(Progress)`
  position: absolute; top: -2px; left: -2px;
`

const Notes = styled.div`
  margin: 8px 0; padding: 12px 0; border-radius: 2px; background-color: var(--color-bg-2);
  color: var(--color-text-2); font-size: 14px;
  p { margin: 0; }
`

const Card = styled.div<{ $stage: Stage }>`
  display: flex; flex-direction: column; gap: 16px; padding: 18px; border-radius: 18px;
  background: radial-gradient(circle at top right, color-mix(in srgb, var(--color-primary) 12%, transparent) 0%, transparent 42%),
    linear-gradient(180deg, var(--color-bg-2) 0%, color-mix(in srgb, var(--color-bg-2) 94%, var(--color-primary) 6%) 100%);
  border: 1px solid color-mix(in srgb, ${({ $stage }) => accent($stage)} ${({ $stage }) => ($stage === 'downloaded' ? '34%' : '24%')}, var(--color-border) ${({ $stage }) => ($stage === 'downloaded' ? '66%' : '76%')});
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.06);
`

const Badge = styled.div<{ $stage: Stage }>`
  display: inline-flex; align-items: center; gap: 8px; width: fit-content; padding: 6px 12px; border-radius: 999px;
  font-size: 12px; font-weight: 700; letter-spacing: 0.02em; color: ${({ $stage }) => accent($stage)};
  background: color-mix(in srgb, ${({ $stage }) => accent($stage)} 12%, var(--color-bg-1) 88%);
  border: 1px solid color-mix(in srgb, ${({ $stage }) => accent($stage)} 26%, transparent);
`

const Track = styled.div`
  width: 100%; height: 8px; overflow: hidden; border-radius: 999px;
  background: color-mix(in srgb, var(--color-primary) 10%, var(--color-bg-3) 90%);
  .track-bar {
    height: 100%; border-radius: inherit; transition: width 240ms ease;
    background: linear-gradient(90deg, color-mix(in srgb, var(--color-primary) 64%, white 36%) 0%, var(--color-primary) 100%);
  }
`

const Ready = styled.div`
  display: flex; align-items: flex-start; gap: 10px; padding: 12px 14px; border-radius: 12px;
  background: color-mix(in srgb, ${success} 8%, var(--color-bg-2) 92%);
  border: 1px solid color-mix(in srgb, ${success} 20%, transparent);
  color: var(--color-text-1); font-size: 13px; line-height: 1.7;
  .anticon { margin-top: 3px; color: ${success}; }
`

const CompanyLogo = styled.img`
  width: 64px; height: 64px; padding: 8px; border-radius: 4px; object-fit: contain;
  background: linear-gradient(135deg, #d4af37 0%, #f4e5b0 50%, #d4af37 100%);
  box-shadow: 0 2px 8px rgba(212, 175, 55, 0.3);
`

const Highlights = styled.div`
  display: flex; flex-direction: column; gap: 10px; padding: 12px 14px; border-radius: 12px;
  background: var(--color-bg-2);
  .highlights-title { color: var(--color-text-2); font-size: 13px; font-weight: 700; letter-spacing: 0.02em; text-transform: uppercase; }
  .highlights-item { display: flex; align-items: flex-start; gap: 10px; color: var(--color-text-1); font-size: 14px; line-height: 1.6; }
  .highlights-dot {
    flex-shrink: 0; width: 8px; height: 8px; margin-top: 8px; border-radius: 999px; background: var(--color-primary);
    box-shadow: 0 0 0 4px color-mix(in srgb, var(--color-primary) 16%, transparent);
  }
`

export { RowTitle as SettingRowTitle }
export default About
