import { createSlice, type PayloadAction } from '@reduxjs/toolkit'

/** The GitHub account signed in for the Copilot provider, and the headers sent with its requests. */
interface CopilotState {
  username?: string
  avatar?: string
  defaultHeaders?: Record<string, string>
}

const signedOut = (): CopilotState => ({ username: '', avatar: '' })

const copilotSlice = createSlice({
  name: 'copilot',
  initialState: signedOut,
  reducers: {
    setDefaultHeaders(state, { payload }: PayloadAction<Record<string, string>>) {
      state.defaultHeaders = payload
    },
    /** Sign-in and sign-out set the account fields through this. */
    updateCopilotState: (state, { payload }: PayloadAction<Partial<CopilotState>>) => ({ ...state, ...payload })
  }
})

export const { setDefaultHeaders, updateCopilotState } = copilotSlice.actions

export default copilotSlice.reducer
