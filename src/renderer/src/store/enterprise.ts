import type { PayloadAction } from '@reduxjs/toolkit'
import { createSlice } from '@reduxjs/toolkit'
import type { EnterpriseState } from '@renderer/types'

export const initialEnterpriseState: EnterpriseState = {
  easyideaMode: 'personal',
  activationStatus: 'inactive',
  licenseStatus: 'none',
  organizationSummary: null,
  seatBinding: null,
  managedModels: [],
  expiresAt: null,
  activatedAt: null,
  loading: false,
  lastSyncedAt: null
}

const enterpriseSlice = createSlice({
  name: 'enterprise',
  initialState: initialEnterpriseState,
  reducers: {
    setEnterpriseLoading(state, action: PayloadAction<boolean>) {
      state.loading = action.payload
    },
    setEnterpriseState(state, action: PayloadAction<Omit<EnterpriseState, 'loading'>>) {
      return {
        ...state,
        ...action.payload,
        loading: false
      }
    },
    clearEnterpriseState() {
      return initialEnterpriseState
    }
  }
})

export const { setEnterpriseLoading, setEnterpriseState, clearEnterpriseState } = enterpriseSlice.actions

export default enterpriseSlice.reducer
