import { isWin } from '@renderer/config/constant'
import { IpcChannel } from '@shared/IpcChannel'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'

/** On Windows, entering full screen shows a short hint (how to leave it). */
export default function useFullScreenNotice() {
  const { t } = useTranslation()

  useEffect(
    () =>
      window.electron.ipcRenderer.on(IpcChannel.FullscreenStatusChanged, (_event, fullscreen: boolean) => {
        if (isWin && fullscreen) window.toast.info({ title: t('common.fullscreen'), timeout: 3000 })
      }),
    [t]
  )
}
