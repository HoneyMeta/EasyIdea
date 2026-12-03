import { createSlice, type PayloadAction } from '@reduxjs/toolkit'
import type { InAppNotification, NotificationSummary } from '@renderer/types/growth'

export interface NotificationsState {
  unreadCount: number
  latest: InAppNotification[]
  lastSyncAt: string | null
}

const initialState: NotificationsState = {
  unreadCount: 0,
  latest: [],
  lastSyncAt: null
}

const notificationsSlice = createSlice({
  name: 'notifications',
  initialState,
  reducers: {
    setNotificationSummary(state, action: PayloadAction<NotificationSummary>) {
      state.unreadCount = action.payload.unreadCount
      state.latest = action.payload.latest
      state.lastSyncAt = action.payload.serverTime
    },
    clearNotificationState() {
      return initialState
    }
  }
})

export const { setNotificationSummary, clearNotificationState } = notificationsSlice.actions
export default notificationsSlice.reducer
