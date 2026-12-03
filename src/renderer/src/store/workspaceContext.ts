import type { PayloadAction } from '@reduxjs/toolkit'
import { createSlice } from '@reduxjs/toolkit'

export interface WorkspaceContextState {
  route: string | null
  moduleKey: string | null
  projectId: string | null
  projectLabel: string | null
  entityType: string | null
  entityId: string | null
  entityLabel: string | null
  label: string | null
  promptContext: string | null
}

export const initialState: WorkspaceContextState = {
  route: null,
  moduleKey: null,
  projectId: null,
  projectLabel: null,
  entityType: null,
  entityId: null,
  entityLabel: null,
  label: null,
  promptContext: null
}

const workspaceContextSlice = createSlice({
  name: 'workspaceContext',
  initialState,
  reducers: {
    setWorkspaceContext: (_state, action: PayloadAction<WorkspaceContextState>) => action.payload,
    patchWorkspaceContext: (state, action: PayloadAction<Partial<WorkspaceContextState>>) => {
      Object.assign(state, action.payload)
    },
    clearWorkspaceContextEntity: (state) => {
      state.entityType = null
      state.entityId = null
      state.entityLabel = null
    }
  }
})

export const { setWorkspaceContext, patchWorkspaceContext, clearWorkspaceContextEntity } = workspaceContextSlice.actions

export default workspaceContextSlice.reducer
