import type { PayloadAction } from '@reduxjs/toolkit'
import { createSlice } from '@reduxjs/toolkit'
import type { RootState } from '@renderer/store/index'

export interface ProjectState {
  activeProjectId: string | undefined
  activeModule: string
}

const initialState: ProjectState = {
  activeProjectId: undefined,
  activeModule: 'idea'
}

const projectSlice = createSlice({
  name: 'project',
  initialState,
  reducers: {
    setActiveProject(state, action: PayloadAction<string | undefined>) {
      state.activeProjectId = action.payload
    },
    setActiveModule(state, action: PayloadAction<string>) {
      state.activeModule = action.payload
    }
  }
})

export const { setActiveProject, setActiveModule } = projectSlice.actions
export const selectActiveProjectId = (state: RootState) => state.project.activeProjectId
export const selectActiveModule = (state: RootState) => state.project.activeModule

export default projectSlice.reducer
