import { loggerService } from '@logger'
import { API_BASE_URL } from '@renderer/config/api'
import { easyideaExpertAgentModel, easyideaTopImageModel, EMPTY_MODEL } from '@renderer/config/models'
import store from '@renderer/store'
import { clearBillingState, setBillingLoading, setBillingPlans, setBillingSummary } from '@renderer/store/billing'
import { setDefaultModel, setImageModel, setQuickModel, setTranslateModel, updateProvider } from '@renderer/store/llm'
import type {
  BillingCycleValue,
  BillingOrder,
  BillingPlanAction,
  BillingPlanCodeValue,
  BillingPlansData,
  BillingSummary,
  BillingUpgradePreview
} from '@renderer/types/billing'

import AuthService, { AuthSessionExpiredError, getDevicePayload, isAuthSessionExpiredError } from './AuthService'
import { type ManagedEasyIdeaOptions, shouldApplyManagedEasyIdeaModel } from './billingModelSelection'

type ApiEnvelope<T> = {
  success: boolean
  data: T
}

const logger = loggerService.withContext('BillingService')

const MANAGED_EASYIDEA_API_HOST = `${API_BASE_URL}/api/easyidea`

function cloneEasyIdeaExpertAgent() {
  return { ...easyideaExpertAgentModel }
}

function cloneEasyIdeaTopImageModel() {
  return { ...easyideaTopImageModel }
}

function cloneManagedEasyIdeaModels() {
  return [{ ...easyideaExpertAgentModel }, { ...easyideaTopImageModel }]
}

function hasManagedEasyIdeaAccess(summary: BillingSummary | null | undefined): boolean {
  return (
    summary?.accessStatus === 'trial' ||
    summary?.accessStatus === 'subscription' ||
    summary?.accessStatus === 'day_card'
  )
}

function applyManagedEasyIdeaDefaults(options?: ManagedEasyIdeaOptions) {
  const llmState = store.getState().llm
  store.dispatch(
    updateProvider({
      id: 'easyidea',
      enabled: true,
      easyideaMode: 'personal',
      type: 'openai',
      apiKey: '',
      apiHost: MANAGED_EASYIDEA_API_HOST,
      anthropicApiHost: MANAGED_EASYIDEA_API_HOST,
      models: cloneManagedEasyIdeaModels()
    })
  )

  if (shouldApplyManagedEasyIdeaModel(llmState.defaultModel, options)) {
    store.dispatch(setDefaultModel({ model: cloneEasyIdeaExpertAgent() }))
  }

  if (shouldApplyManagedEasyIdeaModel(llmState.quickModel, options)) {
    store.dispatch(setQuickModel({ model: cloneEasyIdeaExpertAgent() }))
  }

  if (shouldApplyManagedEasyIdeaModel(llmState.imageModel, options)) {
    store.dispatch(setImageModel({ model: cloneEasyIdeaTopImageModel() }))
  }
}

function ensureManagedEasyIdeaProvider(summary: BillingSummary | null | undefined, options?: ManagedEasyIdeaOptions) {
  if (hasManagedEasyIdeaAccess(summary)) {
    applyManagedEasyIdeaDefaults(options)
  }
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await AuthService.authFetch(url, options)
  const payload = await readApiEnvelope<T>(response)
  if (!response.ok) {
    if (response.status === 401) {
      throw new AuthSessionExpiredError(payload.message || 'Invalid or expired token')
    }

    throw new Error(payload.message || 'Billing request failed')
  }
  return payload.data
}

async function readApiEnvelope<T>(response: Response): Promise<ApiEnvelope<T> & { message?: string }> {
  try {
    return (await response.json()) as ApiEnvelope<T> & { message?: string }
  } catch {
    return {
      success: false,
      data: undefined as T,
      message: undefined
    }
  }
}

async function getPlans(force: boolean = false): Promise<BillingPlansData> {
  const state = store.getState().billing
  if (state.plans && !force) {
    return state.plans
  }

  const plans = await request<BillingPlansData>('/api/billing/plans')
  store.dispatch(setBillingPlans(plans))
  return plans
}

async function getSummary(force: boolean = false, options?: ManagedEasyIdeaOptions): Promise<BillingSummary | null> {
  const authState = store.getState().auth
  if (!authState.isLoggedIn) {
    store.dispatch(setBillingSummary(null))
    return null
  }

  const state = store.getState().billing
  if (state.summary && !force) {
    ensureManagedEasyIdeaProvider(state.summary, options ?? { preserveUserSelection: true })
    return state.summary
  }

  const summary = await request<BillingSummary>('/api/billing/summary')
  store.dispatch(setBillingSummary(summary))
  ensureManagedEasyIdeaProvider(summary, options ?? { preserveUserSelection: true })
  return summary
}

async function syncBillingState(options?: ManagedEasyIdeaOptions): Promise<void> {
  const authState = store.getState().auth

  store.dispatch(setBillingLoading(true))
  try {
    const plansPromise = getPlans(true)
    if (!authState.isLoggedIn) {
      await plansPromise
      store.dispatch(setBillingSummary(null))
      return
    }

    await Promise.all([plansPromise, getSummary(true, options)])
  } catch (error) {
    if (!isAuthSessionExpiredError(error)) {
      throw error
    }

    store.dispatch(setBillingSummary(null))
  } finally {
    store.dispatch(setBillingLoading(false))
  }
}

/** A refresh nobody waits for, when a page or menu opens. Offline it changes nothing and leaves a line in the log. */
function refreshInBackground(): void {
  syncBillingState().catch((error) => logger.warn('Could not refresh the plan state', error as Error))
}

async function activateTrial(): Promise<BillingSummary> {
  const devicePayload = await getDevicePayload()

  if (!devicePayload.deviceId?.trim()) {
    throw new Error('当前设备机器码获取失败，请稍后重试。')
  }

  const summary = await request<BillingSummary>('/api/billing/trial/activate', {
    method: 'POST',
    body: JSON.stringify(devicePayload)
  })

  ensureManagedEasyIdeaProvider(summary)
  store.dispatch(setBillingSummary(summary))
  return summary
}

async function resetDailyQuota(): Promise<BillingSummary> {
  const summary = await request<BillingSummary>('/api/billing/daily-quota/reset', {
    method: 'POST',
    body: JSON.stringify({})
  })

  ensureManagedEasyIdeaProvider(summary, { preserveUserSelection: true })
  store.dispatch(setBillingSummary(summary))
  await getPlans(true).catch(() => undefined)
  return summary
}

async function createMockOrder(planCode: BillingPlanCodeValue, cycle: BillingCycleValue): Promise<BillingOrder> {
  const order = await request<BillingOrder>('/api/billing/orders/mock', {
    method: 'POST',
    body: JSON.stringify({ planCode, cycle })
  })
  return order
}

async function createOrder(planCode: BillingPlanCodeValue, cycle: BillingCycleValue): Promise<BillingOrder> {
  const order = await request<BillingOrder>('/api/billing/orders', {
    method: 'POST',
    body: JSON.stringify({ planCode, cycle })
  })
  return order
}

async function createMockDayCardOrder(planCode: BillingPlanCodeValue): Promise<BillingOrder> {
  return request<BillingOrder>('/api/billing/day-card/orders/mock', {
    method: 'POST',
    body: JSON.stringify({ planCode })
  })
}

async function createDayCardOrder(planCode: BillingPlanCodeValue): Promise<BillingOrder> {
  return request<BillingOrder>('/api/billing/day-card/orders', {
    method: 'POST',
    body: JSON.stringify({ planCode })
  })
}

async function mockPayOrder(orderId: string): Promise<BillingOrder> {
  const order = await request<BillingOrder>(`/api/billing/orders/${orderId}/mock-pay`, {
    method: 'POST'
  })
  await syncBillingState()
  return order
}

async function getOrderStatus(orderId: string): Promise<BillingOrder> {
  return request<BillingOrder>(`/api/billing/orders/${orderId}/status`)
}

async function getUpgradePreview(
  planCode: BillingPlanCodeValue,
  cycle: BillingCycleValue
): Promise<BillingUpgradePreview> {
  return request<BillingUpgradePreview>('/api/billing/upgrade-preview', {
    method: 'POST',
    body: JSON.stringify({ planCode, cycle })
  })
}

async function upgrade(
  planCode: BillingPlanCodeValue,
  cycle: BillingCycleValue
): Promise<{
  mode: 'immediate'
  action?: BillingPlanAction
  message?: string
  effectiveAt?: string
  order?: BillingOrder
}> {
  const result = await request<{
    mode: 'immediate'
    action?: BillingPlanAction
    message?: string
    effectiveAt?: string
    order?: BillingOrder
  }>('/api/billing/upgrade', {
    method: 'POST',
    body: JSON.stringify({ planCode, cycle })
  })

  return result
}

function clearManagedEasyIdeaDefaults() {
  const llmState = store.getState().llm

  store.dispatch(
    updateProvider({
      id: 'easyidea',
      enabled: false
    })
  )

  if (llmState.defaultModel?.provider === 'easyidea') {
    store.dispatch(setDefaultModel({ model: { ...EMPTY_MODEL } }))
  }

  if (llmState.quickModel?.provider === 'easyidea') {
    store.dispatch(setQuickModel({ model: { ...EMPTY_MODEL } }))
  }

  if (llmState.translateModel?.provider === 'easyidea') {
    store.dispatch(setTranslateModel({ model: { ...EMPTY_MODEL } }))
  }

  if (llmState.imageModel?.provider === 'easyidea') {
    store.dispatch(setImageModel({ model: { ...EMPTY_MODEL } }))
  }
}

function clearState() {
  clearManagedEasyIdeaDefaults()
  store.dispatch(clearBillingState())
}

const BillingService = {
  activateTrial,
  clearState,
  createOrder,
  createMockOrder,
  createDayCardOrder,
  createMockDayCardOrder,
  getOrderStatus,
  getPlans,
  getSummary,
  getUpgradePreview,
  mockPayOrder,
  refreshInBackground,
  resetDailyQuota,
  syncBillingState,
  upgrade
}

export default BillingService
