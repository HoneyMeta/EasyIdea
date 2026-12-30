import { loggerService } from '@logger'
import UpdateDialogPopup from '@renderer/components/Popups/UpdateDialogPopup'
import { useAppDispatch } from '@renderer/store'
import { setUpdateState, type UpdateState } from '@renderer/store/runtime'
import { IpcChannel } from '@shared/IpcChannel'
import type { ProgressInfo, UpdateInfo } from 'builder-util-runtime'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

const log = loggerService.withContext('useUpdateHandler')

/** Nothing being checked or downloaded. */
const NOT_BUSY = { checking: false, downloading: false } as const

const onAboutPage = () => window.location.hash.includes('settings/about')

/**
 * Mirrors the auto-updater (main process) into runtime.update and opens the update dialog:
 * once per downloaded version, and at start-up when the last install attempt failed.
 */
export default function useUpdateHandler() {
  const dispatch = useAppDispatch()
  const { t } = useTranslation()
  const dialogsShown = useRef(new Set<string>())
  const errorDialog = useRef<{ destroy: () => void } | null>(null)

  useEffect(() => {
    if (!window.electron) return

    const report = (state: Partial<UpdateState>) => dispatch(setUpdateState(state))
    const showOnce = (key: string, open: () => Promise<unknown>) => {
      if (dialogsShown.current.has(key)) return
      dialogsShown.current.add(key)
      void open()
    }

    void window.api
      .consumeFailedUpdateInstall()
      .then((failed) => {
        if (!failed) return
        showOnce(`install-failed:${failed.targetVersion}:${failed.attemptedAt}`, () =>
          UpdateDialogPopup.show({
            installerPath: failed.installerPath,
            mode: 'installFailed',
            releaseInfo: { releaseNotes: '', version: failed.targetVersion } as UpdateInfo
          })
        )
      })
      .catch((error) => log.error('Failed to consume failed update install marker', error as Error))

    const handlers: Array<[IpcChannel, (...args: any[]) => void]> = [
      [
        IpcChannel.UpdateNotAvailable,
        () => {
          report({ ...NOT_BUSY, downloaded: false, downloadProgress: 0, available: false, info: null, ignore: false })
          if (onAboutPage()) window.toast.success(t('settings.about.updateNotAvailable'))
        }
      ],
      [
        IpcChannel.UpdateAvailable,
        (_event, info: UpdateInfo) =>
          report({ ...NOT_BUSY, downloaded: false, downloadProgress: 0, info, available: true, ignore: false })
      ],
      [
        IpcChannel.DownloadUpdate,
        () => report({ checking: false, downloading: true, downloaded: false, downloadProgress: 0 })
      ],
      [
        IpcChannel.DownloadProgress,
        (_event, { percent }: ProgressInfo) => report({ downloading: percent < 100, downloadProgress: percent })
      ],
      [
        IpcChannel.UpdateDownloaded,
        (_event, info: UpdateInfo) => {
          report({ ...NOT_BUSY, info, downloaded: true, available: true, ignore: false })
          showOnce(`downloaded:${info.version}`, () =>
            UpdateDialogPopup.show({ releaseInfo: info, mode: 'downloaded' })
          )
        }
      ],
      [
        IpcChannel.UpdateError,
        (_event, error?: Error) => {
          report({ ...NOT_BUSY, downloadProgress: 0 })
          if (!onAboutPage()) return
          const title = t('settings.about.updateError')
          // one at a time: a feed that keeps failing must not pile up dialogs
          errorDialog.current?.destroy()
          errorDialog.current = window.modal.info({ title, content: error?.message || title, icon: null })
        }
      ]
    ]

    const unsubscribe = handlers.map(([channel, handle]) => window.electron.ipcRenderer.on(channel, handle))
    return () => unsubscribe.forEach((stop) => stop())
  }, [dispatch, t])
}
