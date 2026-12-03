import { createSlice, type PayloadAction } from '@reduxjs/toolkit'

export interface AuthUser {
  id: string
  email?: string | null
  phone?: string | null
  username: string
  avatar?: string
}

interface AuthState {
  user: AuthUser | null
  isLoggedIn: boolean
  loginSkipped: boolean
  loading: boolean
}

const initialState: AuthState = {
  user: null,
  isLoggedIn: false,
  loginSkipped: false,
  loading: false
}

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    setAuthUser(state, action: PayloadAction<AuthUser>) {
      state.user = action.payload
      state.isLoggedIn = true
      state.loading = false
    },
    clearAuth(state) {
      state.user = null
      state.isLoggedIn = false
    },
    setLoginSkipped(state, action: PayloadAction<boolean>) {
      state.loginSkipped = action.payload
    },
    setLoading(state, action: PayloadAction<boolean>) {
      state.loading = action.payload
    }
  }
})

export const { setAuthUser, clearAuth, setLoginSkipped, setLoading } = authSlice.actions
export default authSlice.reducer
