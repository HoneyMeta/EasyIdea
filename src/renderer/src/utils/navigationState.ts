export const EASYIDEA_OPEN_BILLING_PLAN_STATE_KEY = 'easyideaOpenBillingPlan' as const

type RouteState = Record<string, unknown>

function isRouteState(state: unknown): state is RouteState {
  return !!state && typeof state === 'object' && !Array.isArray(state)
}

export function buildEasyIdeaOpenBillingPlanState(): RouteState {
  return { [EASYIDEA_OPEN_BILLING_PLAN_STATE_KEY]: true }
}

export function hasEasyIdeaOpenBillingPlanState(state: unknown): boolean {
  return isRouteState(state) && Boolean(state[EASYIDEA_OPEN_BILLING_PLAN_STATE_KEY])
}

export function withoutEasyIdeaOpenBillingPlanState(state: unknown): RouteState | null {
  if (!isRouteState(state)) {
    return null
  }

  const nextState = { ...state }
  delete nextState[EASYIDEA_OPEN_BILLING_PLAN_STATE_KEY]

  return Object.keys(nextState).length > 0 ? nextState : null
}
