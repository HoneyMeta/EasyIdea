/// <reference types="vite/client" />

import type { HookAPI } from 'antd/es/modal/useModal'
import type { NavigateFunction } from 'react-router-dom'

import type { ToastApi } from './components/TopView/toast'
import type { WindowMemory } from './utils/windowMemory'

declare global {
  /** Build-time settings of the renderer (`VITE_*` variables), read through `import.meta.env`. */
  interface ImportMetaEnv {
    /** JSON of the model the renderer falls back to. */
    readonly VITE_RENDERER_INTEGRATED_MODEL: string
    readonly VITE_DRAWIO_BASE_URL?: string
  }

  /** Globals the renderer installs on `window` at start-up. */
  interface Window {
    root: HTMLElement
    /** antd's modal API of the mounted App (see TopView). */
    modal: HookAPI
    /** Per-window memory for view state (see utils/windowMemory). */
    keyv: WindowMemory
    store: any
    __easyideaReduxStoreReady?: boolean
    getEffectiveMCPServers?: () => unknown[]
    navigate: NavigateFunction
    /** Short notices (see TopView/toast). */
    toast: ToastApi
  }
}
