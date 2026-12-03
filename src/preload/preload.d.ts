import type { ElectronAPI } from '@electron-toolkit/preload'

import type { WindowApiType } from './index'

/** The globals the preload script puts on every window (see index.ts). */
declare global {
  interface Window {
    /** The toolkit's raw ipcRenderer wrapper, for the few places that listen on a channel directly. */
    electron: ElectronAPI
    api: WindowApiType
  }
}
