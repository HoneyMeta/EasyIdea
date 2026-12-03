/**
 * The update dialog. `available`: an update was found and can be downloaded. `downloaded` (the
 * default): it can be installed, which saves the data, shows the "installing" state and hands
 * over to the installer. When the installer then reports an error (UpdateError), the dialog leaves
 * the "installing" state, shows the error and offers the install again. `installFailed`: the last
 * automatic install did not finish, so only the manual install is offered (reveal the downloaded
 * installer after the user quits the app).
 */
import {
  CheckCircleFilled,
  CloseCircleFilled,
  ReloadOutlined,
  SafetyCertificateFilled,
  SyncOutlined
} from '@ant-design/icons'
import { loggerService } from '@logger'
import { TopView } from '@renderer/components/TopView'
import { isWin } from '@renderer/config/constant'
import { handleSaveData, useAppDispatch } from '@renderer/store'
import { setUpdateState } from '@renderer/store/runtime'
import { extractReleaseFeatures, normalizeReleaseNotesMarkdown } from '@renderer/utils/updateReleaseNotes'
import { IpcChannel } from '@shared/IpcChannel'
import { Button, Modal } from 'antd'
import type { UpdateInfo } from 'builder-util-runtime'
import type { TFunction } from 'i18next'
import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import Markdown from 'react-markdown'

import * as S from './updateDialogStyles'

const log = loggerService.withContext('UpdateDialog')
const TOP_VIEW_ID = 'UpdateDialogPopup'
/** Pause between showing "installing" and quitting, so the user sees what is about to happen. */
const HANDOVER_DELAY_MS = isWin ? 900 : 500

type Mode = 'available' | 'downloaded' | 'installFailed'

interface ShowParams {
  installerPath?: string | null
  releaseInfo: UpdateInfo | null
  mode?: Mode
}

/** The three steps shown while installing: icon, title and detail (Windows has its own wording). */
function installSteps(t: TFunction): Array<[ReactNode, string, string]> {
  return [
    [
      <SafetyCertificateFilled key="ready" />,
      t('update.installingStepReadyTitle', '更新包校验完成'),
      t('update.installingStepReady', '已完成更新包校验，正在准备安装')
    ],
    [
      <ReloadOutlined key="install" />,
      isWin
        ? t('update.installingStepInstallTitleWindows', '正在切换到 Windows 安装器')
        : t('update.installingStepInstallTitle', '正在切换到系统安装器'),
      isWin
        ? t('update.installingStepWindows', 'Windows 将静默安装更新，安装期间请勿重复启动旧版本')
        : t('update.installingStepGeneric', '应用关闭后将继续完成安装，请勿中途强制结束安装进程')
    ],
    [
      <CheckCircleFilled key="restart" />,
      t('update.installingStepRestartTitle', '安装完成后自动恢复工作'),
      t('update.installingStepRestart', '安装完成后，EasyIdea 将自动重新打开')
    ]
  ]
}

function InstallingView({ version }: { version?: string }) {
  const { t } = useTranslation()
  return (
    <S.Installing>
      <S.Hero>
        <S.StatusBadge>
          <SyncOutlined spin />
          <span>{t('update.installingBadge', '更新安装中')}</span>
        </S.StatusBadge>
        <S.Orb>
          <S.OrbSpinner size="large" />
          <S.OrbCore>
            <ReloadOutlined />
          </S.OrbCore>
        </S.Orb>
        {version && (
          <S.VersionPill>
            <CheckCircleFilled />
            <span>{t('update.installingPackageReady', { version, defaultValue: `v${version} 更新包已准备完成` })}</span>
          </S.VersionPill>
        )}
        <S.Headline>{t('update.installingHeadline', '正在安装，安装完成后将自动重启')}</S.Headline>
        <S.Description>
          {isWin
            ? t(
                'update.installingWindowsDescription',
                'EasyIdea 即将关闭并交给 Windows 安装器完成升级。此过程无需重复下载，也无需手动再次点击重启。'
              )
            : t('update.installingDescription', 'EasyIdea 即将关闭并完成升级，请保持等待。')}
        </S.Description>
        <S.Track>
          <S.TrackBar />
        </S.Track>
      </S.Hero>
      <S.Steps>
        {installSteps(t).map(([icon, title, detail]) => (
          <S.Step key={title}>
            <S.StepIcon>{icon}</S.StepIcon>
            <S.StepText>
              <strong>{title}</strong>
              <span>{detail}</span>
            </S.StepText>
          </S.Step>
        ))}
      </S.Steps>
      <Note icon={<SafetyCertificateFilled />} title={t('update.installingNoticeTitle', '升级提示')}>
        {isWin
          ? t(
              'update.installingNoticeWindows',
              '接下来应用窗口会自动关闭，这是正常现象。请等待系统安装完成，EasyIdea 会自动重新打开。'
            )
          : t('update.installingNoticeGeneric', '接下来应用会关闭并继续安装，请保持等待，安装完成后会自动重新打开。')}
      </Note>
    </S.Installing>
  )
}

function Note({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <S.Notice>
      <S.NoticeTitle>
        {icon}
        <span>{title}</span>
      </S.NoticeTitle>
      <S.NoticeText>{children}</S.NoticeText>
    </S.Notice>
  )
}

/** Title and line under it for the dialog's state. */
function heading(t: TFunction, mode: Mode, installing: boolean, installError: string | null, version: string) {
  if (installing) {
    return {
      title: t('update.installingTitle', '正在安装更新'),
      message: t('update.installingMessage', '更新包已准备完成，应用即将关闭并开始安装。安装完成后将自动重启。')
    }
  }
  if (installError !== null) {
    return { title: t('update.installErrorTitle'), message: t('update.installErrorMessage') }
  }
  if (mode === 'installFailed') {
    return {
      title: t('update.installFailedTitle', '自动安装未完成'),
      message: t(
        'update.installFailedMessage',
        '检测到上次自动安装未成功完成。请改用手动安装：先彻底退出 EasyIdea，再从打开的文件夹中运行安装包。'
      )
    }
  }
  return { title: t('update.title'), message: t('update.message').replace('{{version}}', version) }
}

/** Closes the dialog that was rendered last (with its animation). */
let closeShownDialog: (() => void) | null = null

function UpdateDialog({
  installerPath,
  releaseInfo,
  mode = 'downloaded',
  onClosed
}: ShowParams & { onClosed: () => void }) {
  const { t } = useTranslation()
  const dispatch = useAppDispatch()
  const [open, setOpen] = useState(true)
  const [busy, setBusy] = useState(false)
  const [installing, setInstalling] = useState(false)
  /** What the installer reported when it failed after the hand-off; null while there is no such error. */
  const [installError, setInstallError] = useState<string | null>(null)
  const [installer, setInstaller] = useState<string | null>(installerPath || null)
  const handover = useRef<number | null>(null)

  useEffect(() => {
    if (releaseInfo) log.info('Update dialog opened', { version: releaseInfo.version, mode })
  }, [mode, releaseInfo])

  useEffect(
    () => () => {
      if (handover.current) window.clearTimeout(handover.current)
    },
    []
  )

  // An installer that rejects the update after the hand-off (Squirrel.Mac refusing it, an NSIS
  // installer that does not start) is only reported through UpdateError, and the app keeps running:
  // leave the "installing" state, say what failed and let the user close the dialog or try again.
  useEffect(() => {
    if (!installing || !window.electron?.ipcRenderer) return
    return window.electron.ipcRenderer.on(IpcChannel.UpdateError, (_event, error?: { message?: string }) => {
      log.error('Update installation failed', { message: error?.message })
      if (handover.current) window.clearTimeout(handover.current)
      handover.current = null
      setInstalling(false)
      setBusy(false)
      setInstallError(error?.message?.trim() || '')
    })
  }, [installing])

  // a downloaded update: find its installer for the manual fallback
  useEffect(() => {
    if (installer || mode === 'available') return
    window.api
      .getDownloadedInstallerInfo()
      .then((found) => found?.installerPath && setInstaller(found.installerPath))
      .catch((error) => log.warn('Failed to resolve downloaded installer info', error as Error))
  }, [mode, installer])

  const manualInstall = () => {
    if (!installer) {
      window.toast.error(t('update.manualInstallUnavailable', '未找到已下载的安装包，请先重新下载更新'))
      return
    }
    window.modal.confirm({
      title: t('update.manualInstallTitle', '手动安装更新'),
      content: t('update.manualInstallContent', '请先彻底退出 EasyIdea，然后在打开的文件夹中双击安装包完成升级。'),
      okText: t('update.manualInstall', '手动安装'),
      cancelText: t('common.cancel', '取消'),
      centered: true,
      onOk: async () => {
        try {
          await window.api.file.showInFolder(installer)
          window.toast.success(t('update.manualInstallOpened', '已打开安装包所在文件夹'))
          setOpen(false)
        } catch (error) {
          log.error('Failed to reveal installer in folder', error as Error)
          window.toast.error(t('update.manualInstallOpenError', '打开安装包所在文件夹失败'))
        }
      }
    })
  }

  const download = async () => {
    try {
      await window.api.downloadUpdate()
      setOpen(false)
    } catch (error) {
      log.error('Failed to start update download', error as Error)
      setBusy(false)
      window.toast.error(t('settings.about.updateError'))
    }
  }

  const install = async () => {
    try {
      await handleSaveData()
    } catch (error) {
      log.error('Failed to save data before update', error as Error)
      setBusy(false)
      window.toast.error(t('update.saveDataError'))
      return
    }
    setInstallError(null)
    setInstalling(true)
    setBusy(false)
    handover.current = window.setTimeout(async () => {
      try {
        await window.api.quitAndInstall({ version: releaseInfo?.version })
      } catch (error) {
        log.error('Failed to start update installation', error as Error)
        setInstalling(false)
        setBusy(false)
        window.toast.error(t('update.installStartError', '启动安装失败，请稍后重试'))
      }
    }, HANDOVER_DELAY_MS)
  }

  const primary = async () => {
    setBusy(true)
    if (mode === 'available') return download()
    if (mode === 'downloaded') return install()
    setBusy(false)
    manualInstall()
  }

  const dismiss = () => {
    if (!installing) setOpen(false)
  }
  closeShownDialog = dismiss

  const later = () => {
    if (installing) return
    if (mode === 'downloaded') dispatch(setUpdateState({ ignore: true }))
    setOpen(false)
  }

  const notes = releaseInfo?.releaseNotes
  const highlights = extractReleaseFeatures(notes)
  const { title, message } = heading(t, mode, installing, installError, releaseInfo?.version || '')
  const canInstallByHand = mode !== 'available' && Boolean(installer)
  const manualHint = canInstallByHand && (
    <Note icon={<ReloadOutlined />} title={t('update.manualInstallHintTitle', '手动安装备用方案')}>
      {t(
        'update.manualInstallHintContent',
        '如果自动安装没有成功，请点击“手动安装”，彻底退出 EasyIdea 后，在打开的文件夹中双击安装包继续升级。'
      )}
    </Note>
  )

  const buttons = [
    <Button key="later" onClick={later} disabled={busy}>
      {t('update.later')}
    </Button>
  ]
  if (canInstallByHand) {
    buttons.push(
      <Button key="manual-install" onClick={manualInstall} disabled={busy}>
        {t('update.manualInstall', '手动安装')}
      </Button>
    )
  }
  if (mode !== 'installFailed') {
    buttons.push(
      <Button key="primary" type="primary" onClick={primary} loading={busy}>
        {mode === 'available'
          ? t('button.download')
          : installError !== null
            ? t('update.retryInstall')
            : t('update.install')}
      </Button>
    )
  }

  const errorNote = installError !== null && (
    <Note icon={<CloseCircleFilled />} title={t('update.installErrorDetail')}>
      {installError || t('update.installErrorUnknown')}
    </Note>
  )

  let content: ReactNode
  if (installing) content = <InstallingView version={releaseInfo?.version} />
  else if (highlights.length > 0) {
    content = (
      <S.Summary>
        {errorNote}
        {manualHint}
        <S.SectionTitle>{t('update.featuresTitle', '新版本特性')}</S.SectionTitle>
        <S.Features>
          {highlights.map((feature) => (
            <S.Feature key={feature}>
              <S.FeatureDot />
              <span>{feature}</span>
            </S.Feature>
          ))}
        </S.Features>
      </S.Summary>
    )
  } else {
    content = (
      <S.Summary>
        {errorNote}
        {manualHint}
        <S.Notes className="markdown">
          <Markdown>{normalizeReleaseNotesMarkdown(notes) || t('update.noReleaseNotes')}</Markdown>
        </S.Notes>
      </S.Summary>
    )
  }

  return (
    <Modal
      open={open}
      title={
        <S.Header>
          <h3>{title}</h3>
          <p>{message}</p>
        </S.Header>
      }
      onCancel={dismiss}
      afterClose={onClosed}
      transitionName="animation-move-down"
      centered
      width={720}
      closable={!installing}
      maskClosable={!installing}
      keyboard={!installing}
      footer={installing ? null : buttons}>
      <S.Body>{content}</S.Body>
    </Modal>
  )
}

const UpdateDialogPopup = {
  /** Closes the open dialog, or drops it from TopView when none has rendered. */
  hide: () => (closeShownDialog ? closeShownDialog() : TopView.hide(TOP_VIEW_ID)),
  /** Opens the dialog; resolves (with an empty object) once it has closed. */
  show: (params: ShowParams) =>
    new Promise<Record<string, never>>((resolve) => {
      const closed = () => {
        resolve({})
        TopView.hide(TOP_VIEW_ID)
      }
      TopView.show(<UpdateDialog {...params} onClosed={closed} />, TOP_VIEW_ID)
    })
}

export default UpdateDialogPopup
