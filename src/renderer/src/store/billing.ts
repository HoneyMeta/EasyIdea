import { createSlice, type PayloadAction } from '@reduxjs/toolkit'
import type { BillingPlansData, BillingSummary } from '@renderer/types/billing'

interface BillingState {
  summary: BillingSummary | null
  plans: BillingPlansData | null
  loading: boolean
}

const initialState: BillingState = {
  summary: null,
  plans: null,
  loading: false
}

const billingSlice = createSlice({
  name: 'billing',
  initialState,
  reducers: {
    setBillingSummary(state, action: PayloadAction<BillingSummary | null>) {
      state.summary = action.payload
    },
    setBillingPlans(state, action: PayloadAction<BillingPlansData | null>) {
      state.plans = action.payload
    },
    setBillingLoading(state, action: PayloadAction<boolean>) {
      state.loading = action.payload
    },
    clearBillingState(state) {
      state.summary = null
      state.plans = null
      state.loading = false
    }
  }
})

export const { setBillingSummary, setBillingPlans, setBillingLoading, clearBillingState } = billingSlice.actions
export default billingSlice.reducer
