/**
 * Session-only UI state (never persisted): avatar, busy flags, app paths, update progress and
 * topic renaming.
 */
import type { PayloadAction } from '@reduxjs/toolkit'
import { createSlice } from '@reduxjs/toolkit'
import { AppLogo, UserAvatar } from '@renderer/config/env'
import type { UpdateInfo } from 'builder-util-runtime'

/**
 * Topic renaming: the topics whose automatic rename is running, and those renamed a moment ago
 * (for a highlight).
 */
export type ChatState = Record<'renamingTopics' | 'newlyRenamedTopics', string[]>

type UpdateFlag = 'checking' | 'downloading' | 'downloaded' | 'available' | 'ignore'

/** Auto-update progress as reported by the main process. */
export type UpdateState = Record<UpdateFlag, boolean> & { info: UpdateInfo | null; downloadProgress: number }

export type ExportState = { isExporting: boolean }

type BusyFlag = 'generating' | 'translating' | 'searching'

export interface RuntimeState extends Record<BusyFlag, boolean>, Record<'filesPath' | 'resourcesPath', string> {
  avatar: string
  /** Key of the running translation, used to abort it. */
  translateAbortKey?: string
  update: UpdateState
  export: ExportState
  chat: ChatState
}

const allOff = <K extends string>(keys: K[]) =>
  Object.fromEntries(keys.map((key) => [key, false])) as Record<K, boolean>

const startState: RuntimeState = {
  avatar: UserAvatar,
  ...allOff<BusyFlag>(['generating', 'translating', 'searching']),
  ...{ filesPath: '', resourcesPath: '' },
  update: {
    ...allOff<UpdateFlag>(['checking', 'downloading', 'downloaded', 'available', 'ignore']),
    ...{ info: null, downloadProgress: 0 }
  },
  export: { isExporting: false },
  chat: { renamingTopics: [], newlyRenamedTopics: [] }
}

type Field = 'generating' | 'translating' | 'searching' | 'translateAbortKey' | 'filesPath' | 'resourcesPath'

const assign =
  <K extends Field>(key: K) =>
  (state: RuntimeState, { payload }: PayloadAction<RuntimeState[K]>) => {
    state[key] = payload
  }

const assignChat =
  <K extends keyof ChatState>(key: K) =>
  (state: RuntimeState, { payload }: PayloadAction<ChatState[K]>) => {
    state.chat[key] = payload
  }

const slice = createSlice({
  name: 'runtime',
  initialState: startState,
  reducers: {
    /** No avatar means the app logo. */
    setAvatar: (state, { payload }: PayloadAction<string | null>) => {
      state.avatar = payload || AppLogo
    },
    setGenerating: assign('generating'),
    setTranslating: assign('translating'),
    setTranslateAbortKey: (state, { payload }: PayloadAction<string>) => {
      state.translateAbortKey = payload
    },
    setSearching: assign('searching'),
    setFilesPath: assign('filesPath'),
    setResourcesPath: assign('resourcesPath'),
    setUpdateState: (state, { payload }: PayloadAction<Partial<UpdateState>>) => {
      state.update = { ...state.update, ...payload }
    },
    setExportState: (state, { payload }: PayloadAction<Partial<ExportState>>) => {
      state.export = { ...state.export, ...payload }
    },

    // topic renaming
    setRenamingTopics: assignChat('renamingTopics'),
    setNewlyRenamedTopics: assignChat('newlyRenamedTopics')
  }
})

const { actions } = slice
export const { setAvatar, setGenerating, setTranslating, setTranslateAbortKey, setSearching } = actions
export const { setFilesPath, setResourcesPath, setUpdateState, setExportState } = actions
export const { setRenamingTopics, setNewlyRenamedTopics } = actions

export default slice.reducer
