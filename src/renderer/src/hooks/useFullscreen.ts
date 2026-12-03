import { IpcChannel } from '@shared/IpcChannel'
import { useEffect, useState } from 'react'

/** Whether the window is in full screen: asked once at mount, then followed through the main process's events. */
export function useFullscreen() {
  const [fullscreen, setFullscreen] = useState(false)

  useEffect(() => {
    void window.api.isFullScreen().then(setFullscreen)
    return window.electron.ipcRenderer.on(IpcChannel.FullscreenStatusChanged, (_event, value: boolean) =>
      setFullscreen(value)
    )
  }, [])

  return fullscreen
}
