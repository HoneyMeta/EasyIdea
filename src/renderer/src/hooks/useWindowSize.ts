import { MIN_WINDOW_HEIGHT, MIN_WINDOW_WIDTH } from '@shared/config/constant'
import { IpcChannel } from '@shared/IpcChannel'
import { debounce } from 'lodash'
import { useEffect, useMemo, useState } from 'react'

/**
 * Size of the main window. Resize events update it at once; a debounced query of the actual
 * size then corrects it (and gives the size at mount).
 */
export function useWindowSize() {
  const [size, setSize] = useState({ width: MIN_WINDOW_WIDTH, height: MIN_WINDOW_HEIGHT })

  const refresh = useMemo(
    () =>
      debounce(async () => {
        const [width, height] = await window.api.window.getSize()
        setSize({ width, height })
      }, 200),
    []
  )

  useEffect(() => {
    void refresh()
    const stop = window.electron.ipcRenderer.on(IpcChannel.Windows_Resize, (_event, [width, height]: number[]) => {
      setSize({ width, height })
      void refresh()
    })
    return () => {
      stop()
      refresh.cancel()
    }
  }, [refresh])

  return size
}
