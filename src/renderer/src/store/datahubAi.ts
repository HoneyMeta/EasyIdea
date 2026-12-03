import type { PayloadAction } from '@reduxjs/toolkit'
import { createSlice } from '@reduxjs/toolkit'

export interface DatahubAiState {
  imageModeSettings: DatahubImageModeSettings
  imageModeEnabled: boolean
  reportImagePptModeEnabled: boolean
}

export type DatahubImageModeSettingKey = 'style' | 'tone' | 'complexity' | 'illustrationRichness'

export interface DatahubImageModeSettingValue {
  preset: string
  custom: string
}

export type DatahubImageModeSettings = Record<DatahubImageModeSettingKey, DatahubImageModeSettingValue>

export const DATAHUB_IMAGE_MODE_AUTO_VALUE = 'ai_auto'

export const DEFAULT_DATAHUB_IMAGE_MODE_SETTINGS: DatahubImageModeSettings = {
  style: { preset: DATAHUB_IMAGE_MODE_AUTO_VALUE, custom: '' },
  tone: { preset: DATAHUB_IMAGE_MODE_AUTO_VALUE, custom: '' },
  complexity: { preset: DATAHUB_IMAGE_MODE_AUTO_VALUE, custom: '' },
  illustrationRichness: { preset: DATAHUB_IMAGE_MODE_AUTO_VALUE, custom: '' }
}

const initialState: DatahubAiState = {
  imageModeSettings: DEFAULT_DATAHUB_IMAGE_MODE_SETTINGS,
  imageModeEnabled: false,
  reportImagePptModeEnabled: false
}

const datahubAiSlice = createSlice({
  name: 'datahubAi',
  initialState,
  reducers: {
    setImageModeEnabled: (state, action: PayloadAction<boolean>) => {
      state.imageModeEnabled = action.payload
    },
    setImageModeSetting: (
      state,
      action: PayloadAction<{ key: DatahubImageModeSettingKey; value: DatahubImageModeSettingValue }>
    ) => {
      state.imageModeSettings = {
        ...DEFAULT_DATAHUB_IMAGE_MODE_SETTINGS,
        ...state.imageModeSettings,
        [action.payload.key]: action.payload.value
      }
    },
    setImageModeSettings: (state, action: PayloadAction<Partial<DatahubImageModeSettings>>) => {
      state.imageModeSettings = {
        ...DEFAULT_DATAHUB_IMAGE_MODE_SETTINGS,
        ...state.imageModeSettings,
        ...action.payload
      }
    },
    toggleImageModeEnabled: (state) => {
      state.imageModeEnabled = !state.imageModeEnabled
    },
    setReportImagePptModeEnabled: (state, action: PayloadAction<boolean>) => {
      state.reportImagePptModeEnabled = action.payload
    },
    toggleReportImagePptModeEnabled: (state) => {
      state.reportImagePptModeEnabled = !state.reportImagePptModeEnabled
    }
  }
})

export const {
  setImageModeEnabled,
  setImageModeSetting,
  setImageModeSettings,
  setReportImagePptModeEnabled,
  toggleImageModeEnabled,
  toggleReportImagePptModeEnabled
} = datahubAiSlice.actions

export default datahubAiSlice.reducer
