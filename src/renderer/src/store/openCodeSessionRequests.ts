import type { PayloadAction } from '@reduxjs/toolkit'
import { createSlice } from '@reduxjs/toolkit'

export type OpenCodeQuestionOption = {
  description?: string
  label: string
}

export type OpenCodeQuestionPrompt = {
  header?: string
  multiple?: boolean
  options?: OpenCodeQuestionOption[]
  question: string
}

export type OpenCodeSessionQuestionRequest = {
  easyidea?: {
    kind?: 'plan-decision'
    planText?: string
    targetAgent?: 'build'
  }
  id: string
  questions: OpenCodeQuestionPrompt[]
  sessionID: string
  sourceSessionID?: string
  tool?: {
    callID?: string
    messageID?: string
  }
}

export type OpenCodeSessionPermissionRequest = {
  always?: string[]
  id: string
  metadata?: Record<string, unknown>
  patterns?: string[]
  permission: string
  sessionID: string
  sourceSessionID?: string
  tool?: {
    callID?: string
    messageID?: string
  }
}

export type ResolvedPlanDecision = {
  feedback?: string
  kind: 'adjust' | 'custom' | 'implement'
}

export type OpenCodeSessionRunPhase =
  | 'awaiting-permission'
  | 'awaiting-plan-decision'
  | 'awaiting-question'
  | 'cancelling'
  | 'running'

export type OpenCodeSessionRunState = {
  conversationRequestId?: string
  conversationKey?: string
  phase: OpenCodeSessionRunPhase
  requestId: string
}

export type OpenCodeSessionTodoStatus = 'pending' | 'in_progress' | 'completed'

export type OpenCodeSessionTodoItem = {
  activeForm: string
  content: string
  status: OpenCodeSessionTodoStatus
}

export interface OpenCodeSessionRequestsState {
  activeRuns: Record<string, OpenCodeSessionRunState | undefined>
  permissions: Record<string, OpenCodeSessionPermissionRequest[] | undefined>
  questions: Record<string, OpenCodeSessionQuestionRequest[] | undefined>
  todos: Record<string, OpenCodeSessionTodoItem[] | undefined>
}

export const initialState: OpenCodeSessionRequestsState = {
  activeRuns: {},
  permissions: {},
  questions: {},
  todos: {}
}

const EMPTY_SESSION_QUESTION_QUEUE: OpenCodeSessionQuestionRequest[] = []
const EMPTY_SESSION_PERMISSION_QUEUE: OpenCodeSessionPermissionRequest[] = []
const EMPTY_SESSION_TODOS: OpenCodeSessionTodoItem[] = []

function toTodoText(value: unknown): string {
  if (typeof value === 'string') {
    return value
  }

  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value)
  }

  return ''
}

function normalizeTodoStatus(status: unknown): OpenCodeSessionTodoStatus {
  const normalized = toTodoText(status).trim()
  return normalized === 'completed' || normalized === 'in_progress' || normalized === 'pending' ? normalized : 'pending'
}

export function normalizeOpenCodeSessionTodos(value: unknown): OpenCodeSessionTodoItem[] {
  if (!Array.isArray(value)) {
    return []
  }

  return value
    .map((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return undefined
      }

      const record = item as Record<string, unknown>
      const todo = {
        activeForm: toTodoText(record.activeForm ?? record.active_form),
        content: toTodoText(record.content),
        status: normalizeTodoStatus(record.status)
      }

      return todo.activeForm.trim() || todo.content.trim() || record.status !== undefined ? todo : undefined
    })
    .filter((item): item is OpenCodeSessionTodoItem => !!item)
}

function pushUniqueById<T extends { id: string }>(items: T[] | undefined, item: T): T[] {
  const next = items ? [...items] : []
  const index = next.findIndex((entry) => entry.id === item.id)
  if (index >= 0) {
    next[index] = item
    return next
  }
  return [...next, item]
}

function isOpenCodeConversationRequestId(requestId: string): boolean {
  return (
    requestId.startsWith('oc-') || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)
  )
}

const openCodeSessionRequestsSlice = createSlice({
  name: 'openCodeSessionRequests',
  initialState,
  reducers: {
    runStarted: (state, action: PayloadAction<{ conversationKey?: string; requestId: string; sessionId: string }>) => {
      state.activeRuns[action.payload.sessionId] = {
        conversationRequestId: action.payload.requestId,
        conversationKey: action.payload.conversationKey,
        phase: 'running',
        requestId: action.payload.requestId
      }
      delete state.questions[action.payload.sessionId]
      delete state.permissions[action.payload.sessionId]
      delete state.todos[action.payload.sessionId]
    },
    runPhaseUpdated: (
      state,
      action: PayloadAction<{ phase: OpenCodeSessionRunPhase; requestId: string; sessionId: string }>
    ) => {
      const current = state.activeRuns[action.payload.sessionId]
      state.activeRuns[action.payload.sessionId] = {
        conversationRequestId: current?.conversationRequestId,
        conversationKey: current?.conversationKey,
        phase: action.payload.phase,
        requestId: action.payload.requestId
      }
    },
    runFinished: (state, action: PayloadAction<{ requestId?: string; sessionId: string }>) => {
      const currentRun = state.activeRuns[action.payload.sessionId]
      const currentConversationRequestId =
        currentRun?.conversationRequestId ||
        (currentRun && isOpenCodeConversationRequestId(currentRun.requestId) ? currentRun.requestId : undefined)
      if (action.payload.requestId) {
        if (!currentConversationRequestId || currentConversationRequestId !== action.payload.requestId) {
          return
        }
      }

      delete state.activeRuns[action.payload.sessionId]
      delete state.questions[action.payload.sessionId]
      delete state.permissions[action.payload.sessionId]
      delete state.todos[action.payload.sessionId]
    },
    todosUpdated: (state, action: PayloadAction<{ sessionId: string; todos: unknown }>) => {
      const todos = normalizeOpenCodeSessionTodos(action.payload.todos)
      if (todos.length > 0) {
        state.todos[action.payload.sessionId] = todos
      } else {
        delete state.todos[action.payload.sessionId]
      }
    },
    todosCleared: (state, action: PayloadAction<{ sessionId: string }>) => {
      delete state.todos[action.payload.sessionId]
    },
    questionAsked: (state, action: PayloadAction<OpenCodeSessionQuestionRequest>) => {
      const request = action.payload
      const currentQuestions = state.questions[request.sessionID]
      const nextQuestions = isPlanDecisionRequest(request)
        ? (currentQuestions || []).filter((item) => !isPlanDecisionRequest(item))
        : currentQuestions
      state.questions[request.sessionID] = pushUniqueById(nextQuestions, request)
      state.activeRuns[request.sessionID] = {
        conversationRequestId: state.activeRuns[request.sessionID]?.conversationRequestId,
        conversationKey: state.activeRuns[request.sessionID]?.conversationKey,
        phase: request.easyidea?.kind === 'plan-decision' ? 'awaiting-plan-decision' : 'awaiting-question',
        requestId: state.activeRuns[request.sessionID]?.requestId || request.id
      }
    },
    questionResolved: (state, action: PayloadAction<{ questionId: string; sessionId: string }>) => {
      const remaining = (state.questions[action.payload.sessionId] || []).filter(
        (item) => item.id !== action.payload.questionId
      )
      if (remaining.length > 0) {
        state.questions[action.payload.sessionId] = remaining
      } else {
        delete state.questions[action.payload.sessionId]
        const current = state.activeRuns[action.payload.sessionId]
        if (current) {
          state.activeRuns[action.payload.sessionId] = { ...current, phase: 'running' }
        }
      }
    },
    permissionAsked: (state, action: PayloadAction<OpenCodeSessionPermissionRequest>) => {
      const request = action.payload
      state.permissions[request.sessionID] = pushUniqueById(state.permissions[request.sessionID], request)
      state.activeRuns[request.sessionID] = {
        conversationRequestId: state.activeRuns[request.sessionID]?.conversationRequestId,
        conversationKey: state.activeRuns[request.sessionID]?.conversationKey,
        phase: 'awaiting-permission',
        requestId: state.activeRuns[request.sessionID]?.requestId || request.id
      }
    },
    permissionResolved: (state, action: PayloadAction<{ permissionId: string; sessionId: string }>) => {
      const remaining = (state.permissions[action.payload.sessionId] || []).filter(
        (item) => item.id !== action.payload.permissionId
      )
      if (remaining.length > 0) {
        state.permissions[action.payload.sessionId] = remaining
      } else {
        delete state.permissions[action.payload.sessionId]
        const current = state.activeRuns[action.payload.sessionId]
        if (current) {
          state.activeRuns[action.payload.sessionId] = { ...current, phase: 'running' }
        }
      }
    },
    sessionCleared: (state, action: PayloadAction<{ sessionId: string }>) => {
      delete state.activeRuns[action.payload.sessionId]
      delete state.permissions[action.payload.sessionId]
      delete state.questions[action.payload.sessionId]
      delete state.todos[action.payload.sessionId]
    }
  }
})

export const openCodeSessionRequestsActions = openCodeSessionRequestsSlice.actions

export const selectSessionQuestionQueue = (
  state: OpenCodeSessionRequestsState,
  sessionId?: string | null
): OpenCodeSessionQuestionRequest[] => {
  if (!sessionId) return EMPTY_SESSION_QUESTION_QUEUE
  return state.questions[sessionId] || EMPTY_SESSION_QUESTION_QUEUE
}

export const selectSessionQuestionRequest = (
  state: OpenCodeSessionRequestsState,
  sessionId?: string | null
): OpenCodeSessionQuestionRequest | undefined => {
  return selectSessionQuestionQueue(state, sessionId)[0]
}

export const selectSessionQuestionQueueCount = (
  state: OpenCodeSessionRequestsState,
  sessionId?: string | null
): number => {
  return selectSessionQuestionQueue(state, sessionId).length
}

export const selectSessionPermissionQueue = (
  state: OpenCodeSessionRequestsState,
  sessionId?: string | null
): OpenCodeSessionPermissionRequest[] => {
  if (!sessionId) return EMPTY_SESSION_PERMISSION_QUEUE
  return state.permissions[sessionId] || EMPTY_SESSION_PERMISSION_QUEUE
}

export const selectSessionPermissionRequest = (
  state: OpenCodeSessionRequestsState,
  sessionId?: string | null
): OpenCodeSessionPermissionRequest | undefined => {
  return selectSessionPermissionQueue(state, sessionId)[0]
}

export const selectSessionPermissionQueueCount = (
  state: OpenCodeSessionRequestsState,
  sessionId?: string | null
): number => {
  return selectSessionPermissionQueue(state, sessionId).length
}

export const selectSessionRunState = (
  state: OpenCodeSessionRequestsState,
  sessionId?: string | null
): OpenCodeSessionRunState | undefined => {
  if (!sessionId) return undefined
  return state.activeRuns[sessionId]
}

export const selectSessionTodos = (
  state: OpenCodeSessionRequestsState,
  sessionId?: string | null
): OpenCodeSessionTodoItem[] => {
  if (!sessionId) return EMPTY_SESSION_TODOS
  return state.todos[sessionId] || EMPTY_SESSION_TODOS
}

export const LOCAL_PLAN_DECISION_REQUEST_ID_PREFIX = 'local-plan-decision:'
export const PLAN_DECISION_IMPLEMENT_LABEL = '开始实施（Recommended）'
export const PLAN_DECISION_ADJUST_LABEL = '继续调整'
export const PLAN_DECISION_CUSTOM_LABEL = '自定义意见'

export function createLocalPlanDecisionRequest(sessionID: string, planText?: string): OpenCodeSessionQuestionRequest {
  return {
    easyidea: {
      kind: 'plan-decision',
      planText: planText?.trim() || undefined,
      targetAgent: 'build'
    },
    id: `${LOCAL_PLAN_DECISION_REQUEST_ID_PREFIX}${sessionID}:${Date.now()}`,
    questions: [
      {
        header: '计划确认',
        options: [
          {
            label: PLAN_DECISION_IMPLEMENT_LABEL,
            description: '切换到实施模式，并按照当前计划开始执行'
          },
          {
            label: PLAN_DECISION_ADJUST_LABEL,
            description: '继续停留在计划模式，补充或调整当前计划'
          }
        ],
        question: '当前计划已经整理完成。你希望现在开始实施，还是继续调整计划？'
      }
    ],
    sessionID
  }
}

export function isLocalPlanDecisionRequest(request?: OpenCodeSessionQuestionRequest | null): boolean {
  return (
    !!request &&
    (request.easyidea?.kind === 'plan-decision' || request.id.startsWith(LOCAL_PLAN_DECISION_REQUEST_ID_PREFIX))
  )
}

export function isPlanDecisionRequest(request?: OpenCodeSessionQuestionRequest | null): boolean {
  if (!request) {
    return false
  }

  if (isLocalPlanDecisionRequest(request)) {
    return true
  }

  const firstQuestion = request.questions[0]
  const labels = (firstQuestion?.options || []).map((item) => item.label)
  return labels.includes(PLAN_DECISION_IMPLEMENT_LABEL) && labels.includes(PLAN_DECISION_ADJUST_LABEL)
}

export function resolvePlanDecisionAction(
  request: OpenCodeSessionQuestionRequest,
  answers: string[][]
): 'adjust' | 'implement' | null {
  const resolved = resolvePlanDecisionResponse(request, answers)
  if (!resolved || resolved.kind === 'custom') {
    return null
  }

  return resolved.kind
}

export function resolvePlanDecisionResponse(
  request: OpenCodeSessionQuestionRequest,
  answers: string[][]
): ResolvedPlanDecision | null {
  if (!isPlanDecisionRequest(request)) {
    return null
  }

  const firstAnswer = answers[0]?.[0]?.trim() || ''
  if (!firstAnswer) {
    return null
  }

  if (
    firstAnswer === PLAN_DECISION_IMPLEMENT_LABEL ||
    /^(开始实施|开始执行|implement|start implementation)/i.test(firstAnswer)
  ) {
    return { kind: 'implement' }
  }

  if (
    firstAnswer === PLAN_DECISION_ADJUST_LABEL ||
    /^(继续调整|调整计划|adjust|continue adjusting)/i.test(firstAnswer)
  ) {
    return { kind: 'adjust' }
  }

  return {
    feedback: firstAnswer,
    kind: 'custom'
  }
}

export function buildPlanImplementationPrompt(planText?: string): string {
  const normalizedPlan = sanitizePlanTextForImplementation(planText)
  if (!normalizedPlan) {
    return '当前计划已获批准，请进入实施阶段，直接开始执行，不要重复规划。必要时先读取现有内容，再逐步完成修改与验证。'
  }

  return [
    '当前计划已获批准，请进入实施阶段，直接开始执行，不要重复规划。必要时先读取现有内容，再逐步完成修改与验证。',
    '以下是已批准的计划，请严格按照它实施：',
    normalizedPlan
  ].join('\n\n')
}

export function sanitizePlanTextForImplementation(planText?: string): string {
  const normalizedPlan = planText?.trim()
  if (!normalizedPlan) {
    return ''
  }

  return normalizedPlan
    .replace(/(?:^|\n)\s*接下来你可以选择：[\s\S]*$/u, '')
    .replace(/(?:^|\n)\s*已确认开始实施。[\s\S]*$/u, '')
    .trim()
}

export default openCodeSessionRequestsSlice.reducer
