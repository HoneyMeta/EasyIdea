import type { PayloadAction } from '@reduxjs/toolkit'
import { createSlice } from '@reduxjs/toolkit'
import type {
  ResearchClawChannelDisplayConfig,
  ResearchClawChannelKey,
  ResearchClawConnectionStatus
} from '@shared/researchClaw'

export type ResearchClawRuntimeStatus = 'not_installed' | 'installing' | 'ready' | 'starting' | 'running' | 'error'

export type ResearchClawTaskStatus = 'idle' | 'running' | 'waiting_confirmation' | 'completed' | 'error'
export type ResearchClawContextScope = 'currentStay' | 'global' | 'system'

export type ResearchClawTaskPhase =
  | 'idle'
  | 'greeting'
  | 'exploring'
  | 'creating_project'
  | 'building_idea_map'
  | 'writing'
  | 'coding'
  | 'browser_research'
  | 'datahub'
  | 'report'
  | 'waiting_confirmation'
  | 'completed'
  | 'error'

export interface ResearchClawChannelConfig extends ResearchClawChannelDisplayConfig {
  connectionStatus: ResearchClawConnectionStatus
}

export interface ResearchClawRecommendationState {
  launchCount: number
  nextPromptLaunch: number
  permanentlyDismissed: boolean
  lastPromptLaunch: number | null
}

export interface ResearchClawTaskState {
  status: ResearchClawTaskStatus
  phase: ResearchClawTaskPhase
  currentProjectId: string | null
  boundProjectName: string | null
  currentRoute: string | null
  currentStayRoute: string | null
  currentStayLabel: string | null
  currentStayContext: string | null
  activeModule:
    | 'idea'
    | 'coding'
    | 'writing'
    | 'report'
    | 'browser_research'
    | 'datahub'
    | 'references'
    | 'authors'
    | 'journals'
    | 'skills'
    | null
  consoleMessages: string[]
  pendingConfirmation: string | null
  autoRunEnabled: boolean
  deepThinkEnabled: boolean
  selectedResourceIds: string[]
  compressionSnapshot: string | null
  foregroundTakeoverActive: boolean
}

export interface ResearchClawSessionMessage {
  id: string
  role: 'assistant' | 'user' | 'system'
  content: string
  createdAt: string
}

export interface ResearchDirectionSuggestionDatasetLink {
  label: string
  url: string
}

export interface ResearchDirectionSuggestion {
  id: string
  title: string
  category: 'hot' | 'cold'
  researchStatus: string
  gap: string
  approach: string
  scenarioCombos: string[]
  pros: string[]
  cons: string[]
  references: string[]
  datasetLinks: ResearchDirectionSuggestionDatasetLink[]
}

export interface ResearchClawState {
  enabled: boolean
  contextScope: ResearchClawContextScope
  floatingBubbleEnabled: boolean
  silentModeEnabled: boolean
  runtimeStatus: ResearchClawRuntimeStatus
  runtimeVersion: string | null
  recommendPromptState: ResearchClawRecommendationState
  fullAccessEnabled: boolean
  feishuConfig: ResearchClawChannelConfig
  dingtalkConfig: ResearchClawChannelConfig
  lastHealthCheck: string | null
  sessionId: string | null
  sessionMessages: ResearchClawSessionMessage[]
  directionSuggestions: ResearchDirectionSuggestion[]
  selectedDirectionId: string | null
  task: ResearchClawTaskState
}

const createDefaultChannelConfig = (): ResearchClawChannelConfig => ({
  enabled: false,
  bound: false,
  connectionStatus: 'unknown',
  lastError: null,
  lastSyncTime: null
})

const createInitialTaskState = (
  preferences?: Partial<Pick<ResearchClawTaskState, 'autoRunEnabled' | 'deepThinkEnabled' | 'selectedResourceIds'>>
): ResearchClawTaskState => ({
  status: 'idle',
  phase: 'idle',
  currentProjectId: null,
  boundProjectName: null,
  currentRoute: null,
  currentStayRoute: null,
  currentStayLabel: null,
  currentStayContext: null,
  activeModule: null,
  consoleMessages: [],
  pendingConfirmation: null,
  autoRunEnabled: preferences?.autoRunEnabled ?? false,
  deepThinkEnabled: preferences?.deepThinkEnabled ?? false,
  selectedResourceIds: preferences?.selectedResourceIds ?? [],
  compressionSnapshot: null,
  foregroundTakeoverActive: false
})

export const initialState: ResearchClawState = {
  enabled: true,
  contextScope: 'currentStay',
  floatingBubbleEnabled: true,
  silentModeEnabled: false,
  runtimeStatus: 'not_installed',
  runtimeVersion: null,
  recommendPromptState: {
    launchCount: 0,
    nextPromptLaunch: 1,
    permanentlyDismissed: false,
    lastPromptLaunch: null
  },
  fullAccessEnabled: true,
  feishuConfig: createDefaultChannelConfig(),
  dingtalkConfig: createDefaultChannelConfig(),
  lastHealthCheck: null,
  sessionId: null,
  sessionMessages: [],
  directionSuggestions: [],
  selectedDirectionId: null,
  task: createInitialTaskState()
}

function areArrayValuesEqual(left: unknown[], right: unknown[]) {
  return left.length === right.length && left.every((value, index) => Object.is(value, right[index]))
}

function isResearchClawTaskPatchUnchanged(task: ResearchClawTaskState, patch: Partial<ResearchClawTaskState>) {
  return (Object.keys(patch) as Array<keyof ResearchClawTaskState>).every((key) => {
    const currentValue = task[key] as unknown
    const nextValue = patch[key] as unknown

    if (Array.isArray(currentValue) && Array.isArray(nextValue)) {
      return areArrayValuesEqual(currentValue, nextValue)
    }

    return Object.is(currentValue, nextValue)
  })
}

const researchClawSlice = createSlice({
  name: 'researchClaw',
  initialState,
  reducers: {
    setResearchClawEnabled: (state) => {
      state.enabled = true
    },
    setResearchClawContextScope: (state, action: PayloadAction<ResearchClawContextScope>) => {
      state.contextScope = action.payload
    },
    setResearchClawFloatingBubbleEnabled: (state, action: PayloadAction<boolean>) => {
      state.floatingBubbleEnabled = action.payload
    },
    setResearchClawSilentModeEnabled: (state, action: PayloadAction<boolean>) => {
      state.silentModeEnabled = action.payload
    },
    setRuntimeSummary: (
      state,
      action: PayloadAction<{
        runtimeStatus?: ResearchClawRuntimeStatus
        runtimeVersion?: string | null
        lastHealthCheck?: string | null
      }>
    ) => {
      if (action.payload.runtimeStatus) {
        state.runtimeStatus = action.payload.runtimeStatus
      }
      if (action.payload.runtimeVersion !== undefined) {
        state.runtimeVersion = action.payload.runtimeVersion
      }
      if (action.payload.lastHealthCheck !== undefined) {
        state.lastHealthCheck = action.payload.lastHealthCheck
      }
    },
    setRecommendPromptState: (state, action: PayloadAction<Partial<ResearchClawRecommendationState>>) => {
      state.recommendPromptState = { ...state.recommendPromptState, ...action.payload }
    },
    incrementRecommendLaunchCount: (state) => {
      state.recommendPromptState.launchCount += 1
    },
    resetRecommendPromptPreferences: (state) => {
      state.recommendPromptState = {
        launchCount: state.recommendPromptState.launchCount,
        nextPromptLaunch: state.recommendPromptState.launchCount + 1,
        permanentlyDismissed: false,
        lastPromptLaunch: null
      }
    },
    setFullAccessEnabled: (state, action: PayloadAction<boolean>) => {
      state.fullAccessEnabled = action.payload
    },
    setChannelConfig: (
      state,
      action: PayloadAction<{ channel: ResearchClawChannelKey; config: Partial<ResearchClawChannelConfig> }>
    ) => {
      const target = action.payload.channel === 'feishu' ? state.feishuConfig : state.dingtalkConfig
      Object.assign(target, action.payload.config)
    },
    clearResearchClawSession: (state) => {
      state.sessionId = null
      state.sessionMessages = []
      state.directionSuggestions = []
      state.selectedDirectionId = null
      state.task = createInitialTaskState({
        autoRunEnabled: state.task.autoRunEnabled,
        deepThinkEnabled: state.task.deepThinkEnabled,
        selectedResourceIds: []
      })
    },
    setResearchClawTaskState: (state, action: PayloadAction<Partial<ResearchClawTaskState>>) => {
      if (isResearchClawTaskPatchUnchanged(state.task, action.payload)) {
        return
      }

      state.task = { ...state.task, ...action.payload }
    },
    clearResearchClawConsoleMessages: (state) => {
      state.task.consoleMessages = []
    }
  }
})

export const {
  clearResearchClawConsoleMessages,
  clearResearchClawSession,
  incrementRecommendLaunchCount,
  resetRecommendPromptPreferences,
  setChannelConfig,
  setResearchClawContextScope,
  setFullAccessEnabled,
  setRecommendPromptState,
  setResearchClawFloatingBubbleEnabled,
  setResearchClawSilentModeEnabled,
  setResearchClawEnabled,
  setResearchClawTaskState,
  setRuntimeSummary
} = researchClawSlice.actions

export default researchClawSlice.reducer
