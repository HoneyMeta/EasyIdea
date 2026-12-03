import { loggerService } from '@logger'
import { API_BASE_URL } from '@renderer/config/api'
import {
  EASYIDEA_ENTERPRISE_EXPERT_AGENT_MODEL_ID,
  EASYIDEA_ENTERPRISE_IMAGE_MODEL_ID,
  easyideaEnterpriseExpertAgentModel,
  easyideaEnterpriseImageModel,
  EMPTY_MODEL,
  isTextToImageModel,
  isValidModel
} from '@renderer/config/models'
import { EASYIDEA_ENTERPRISE_PROVIDER } from '@renderer/config/providers'
import { getStoredAccessToken } from '@renderer/services/AuthStorage'
import { waitForLocalApiReady } from '@renderer/services/LocalApiHealth'
import store from '@renderer/store'
import { clearEnterpriseState, setEnterpriseLoading, setEnterpriseState } from '@renderer/store/enterprise'
import { setDefaultModel, setImageModel, setQuickModel, setTranslateModel, updateProviders } from '@renderer/store/llm'
import type {
  EnterpriseManagedModel,
  EnterpriseMembersResult,
  EnterpriseRole,
  EnterpriseState,
  EnterpriseUsageSummary,
  Model
} from '@renderer/types'

const logger = loggerService.withContext('EnterpriseService')

type EnterpriseApiEnvelope<T> = {
  success: boolean
  data: T
  message?: string
}

type EnterpriseSnapshot = Omit<EnterpriseState, 'loading' | 'lastSyncedAt'>
type EnterpriseSyncOptions = {
  enableProvider?: boolean
  enableProviderIfActive?: boolean
}
type EnterprisePreferenceSyncOptions = {
  enableProvider?: boolean
  enterpriseProviderActive?: boolean
}

type OpenAIModelResponse = {
  data: Array<{
    id: string
    name?: string
    provider?: string
    group?: string
    description?: string
    owned_by?: string
    endpoint_type?: Model['endpoint_type']
    supported_endpoint_types?: Model['supported_endpoint_types']
    capabilities?: Model['capabilities']
    maxContextTokens?: number
    contextWindow?: number
    context_window?: number
    max_context_tokens?: number
    supported_text_delta?: boolean
  }>
}

function cloneModel(model: Model): Model {
  return { ...model }
}

function cloneProvider<T extends { models?: Model[] }>(provider: T): T {
  return {
    ...provider,
    models: Array.isArray(provider.models) ? provider.models.map(cloneModel) : []
  }
}

function getEnterpriseProviderModels(managedModels: EnterpriseManagedModel[]): Model[] {
  return managedModels.map((model) => ({
    id: model.id,
    name: model.name,
    provider: 'easyidea-enterprise',
    group: model.group,
    description: model.description ?? undefined,
    owned_by: model.ownedBy,
    endpoint_type: model.endpoint_type as Model['endpoint_type'],
    supported_endpoint_types: model.supported_endpoint_types as Model['supported_endpoint_types'],
    capabilities: model.capabilities as Model['capabilities'],
    maxContextTokens: model.maxContextTokens,
    contextWindow: model.contextWindow,
    supported_text_delta: model.supported_text_delta
  }))
}

function mergeModelMetadata(baseModel: Model, managedModel?: Model): Model {
  if (!managedModel) {
    return cloneModel(baseModel)
  }

  return {
    ...baseModel,
    ...managedModel,
    id: baseModel.id,
    provider: baseModel.provider,
    name: managedModel.name || baseModel.name,
    group: managedModel.group || baseModel.group
  }
}

function getEnterpriseTextModel(models: Model[]): Model {
  return mergeModelMetadata(
    easyideaEnterpriseExpertAgentModel,
    models.find((model) => model.id === EASYIDEA_ENTERPRISE_EXPERT_AGENT_MODEL_ID)
  )
}

function getEnterpriseImageModel(models: Model[]): Model {
  return mergeModelMetadata(
    easyideaEnterpriseImageModel,
    models.find((model) => model.id === EASYIDEA_ENTERPRISE_IMAGE_MODEL_ID)
  )
}

function hasEnterpriseTextModel(models: Model[]): boolean {
  return models.some((model) => model.id === EASYIDEA_ENTERPRISE_EXPERT_AGENT_MODEL_ID && isValidModel(model))
}

function hasEnterpriseImageModel(models: Model[]): boolean {
  return models.some((model) => model.id === EASYIDEA_ENTERPRISE_IMAGE_MODEL_ID && isTextToImageModel(model))
}

function isEnterpriseProviderModel(model: Pick<Model, 'provider'> | null | undefined): boolean {
  return model?.provider === EASYIDEA_ENTERPRISE_PROVIDER.id
}

function buildRequestHeaders(options: RequestInit = {}) {
  const accessToken = getStoredAccessToken()
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> | undefined)
  }

  if (options.body != null && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json'
  }

  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`
  }

  return headers
}

async function requestEnterpriseApi<T>(path: string, options: RequestInit = {}): Promise<T> {
  const doRequest = async () => {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers: buildRequestHeaders(options)
    })

    return response
  }

  let response: Response

  try {
    response = await doRequest()
  } catch (error) {
    const ready = await waitForLocalApiReady({ timeoutMs: 12000, intervalMs: 500 })
    if (!ready) {
      throw error
    }
    response = await doRequest()
  }

  let payload = await response.json().catch(() => null)
  if (response.status === 503) {
    const ready = await waitForLocalApiReady({ timeoutMs: 8000, intervalMs: 500 })
    if (ready) {
      response = await doRequest()
      payload = await response.json().catch(() => null)
    }
  }

  if (!response.ok) {
    throw new Error(payload?.message || `Enterprise request failed: ${response.status}`)
  }

  return payload as T
}

function upsertEnterpriseProvider(models: Model[], enabled: boolean) {
  const currentProviders = store.getState().llm?.providers
  const providers = Array.isArray(currentProviders) ? currentProviders.map(cloneProvider) : []
  const nextEnterpriseProvider = {
    ...cloneProvider(EASYIDEA_ENTERPRISE_PROVIDER),
    models: models.map(cloneModel),
    enabled
  }
  const enterpriseProviderIndex = providers.findIndex((provider) => provider.id === EASYIDEA_ENTERPRISE_PROVIDER.id)

  if (enterpriseProviderIndex >= 0) {
    providers[enterpriseProviderIndex] = {
      ...providers[enterpriseProviderIndex],
      ...nextEnterpriseProvider
    }
  } else {
    providers.unshift(nextEnterpriseProvider)
  }

  store.dispatch(updateProviders(providers))
}

function getFirstFallbackModel(): Model {
  const providers = store.getState().llm?.providers
  if (!Array.isArray(providers)) {
    return { ...EMPTY_MODEL }
  }

  for (const provider of providers) {
    if (!provider?.enabled || provider.id === EASYIDEA_ENTERPRISE_PROVIDER.id) {
      continue
    }

    const firstValidModel = provider.models?.find((model) => isValidModel(model))
    if (firstValidModel) {
      return cloneModel(firstValidModel)
    }
  }

  return { ...EMPTY_MODEL }
}

function getFirstFallbackImageModel(): Model {
  const providers = store.getState().llm?.providers
  if (!Array.isArray(providers)) {
    return { ...EMPTY_MODEL }
  }

  for (const provider of providers) {
    if (!provider?.enabled || provider.id === EASYIDEA_ENTERPRISE_PROVIDER.id) {
      continue
    }

    const firstImageModel = provider.models?.find((model) => isTextToImageModel(model))
    if (firstImageModel) {
      return cloneModel(firstImageModel)
    }
  }

  return { ...EMPTY_MODEL }
}

function syncEnterpriseModelPreferences(models: Model[], options?: EnterprisePreferenceSyncOptions) {
  const llmState = store.getState().llm
  const enterpriseTextModel = getEnterpriseTextModel(models)
  const enterpriseImageModel = getEnterpriseImageModel(models)

  if (options?.enableProvider && hasEnterpriseTextModel(models)) {
    store.dispatch(setDefaultModel({ model: cloneModel(enterpriseTextModel) }))
    store.dispatch(setQuickModel({ model: cloneModel(enterpriseTextModel) }))
    store.dispatch(setTranslateModel({ model: cloneModel(enterpriseTextModel) }))
    if (hasEnterpriseImageModel(models)) {
      store.dispatch(setImageModel({ model: cloneModel(enterpriseImageModel) }))
    }
    return
  }

  if (options?.enterpriseProviderActive) {
    if (hasEnterpriseTextModel(models)) {
      if (
        isEnterpriseProviderModel(llmState.defaultModel) &&
        llmState.defaultModel?.id !== EASYIDEA_ENTERPRISE_EXPERT_AGENT_MODEL_ID
      ) {
        store.dispatch(setDefaultModel({ model: cloneModel(enterpriseTextModel) }))
      }

      if (
        isEnterpriseProviderModel(llmState.quickModel) &&
        llmState.quickModel?.id !== EASYIDEA_ENTERPRISE_EXPERT_AGENT_MODEL_ID
      ) {
        store.dispatch(setQuickModel({ model: cloneModel(enterpriseTextModel) }))
      }

      if (
        isEnterpriseProviderModel(llmState.translateModel) &&
        llmState.translateModel?.id !== EASYIDEA_ENTERPRISE_EXPERT_AGENT_MODEL_ID
      ) {
        store.dispatch(setTranslateModel({ model: cloneModel(enterpriseTextModel) }))
      }
    }

    if (hasEnterpriseImageModel(models) && isEnterpriseProviderModel(llmState.imageModel)) {
      if (llmState.imageModel?.id !== EASYIDEA_ENTERPRISE_IMAGE_MODEL_ID) {
        store.dispatch(setImageModel({ model: cloneModel(enterpriseImageModel) }))
      }
    }

    return
  }

  const fallbackModel = getFirstFallbackModel()
  const fallbackImageModel = getFirstFallbackImageModel()

  if (llmState.defaultModel?.provider === EASYIDEA_ENTERPRISE_PROVIDER.id) {
    store.dispatch(setDefaultModel({ model: cloneModel(fallbackModel) }))
  }

  if (llmState.quickModel?.provider === EASYIDEA_ENTERPRISE_PROVIDER.id) {
    store.dispatch(setQuickModel({ model: cloneModel(fallbackModel) }))
  }

  if (llmState.translateModel?.provider === EASYIDEA_ENTERPRISE_PROVIDER.id) {
    store.dispatch(setTranslateModel({ model: cloneModel(fallbackModel) }))
  }

  if (llmState.imageModel?.provider === EASYIDEA_ENTERPRISE_PROVIDER.id) {
    store.dispatch(setImageModel({ model: cloneModel(fallbackImageModel) }))
  }
}
function writeEnterpriseState(state: Omit<EnterpriseState, 'loading'>, options?: EnterpriseSyncOptions) {
  const enterpriseModels = getEnterpriseProviderModels(state.managedModels)
  const canUseEnterpriseProvider = state.activationStatus === 'active' && state.licenseStatus === 'active'
  const currentProviders = store.getState().llm?.providers
  const currentProvider = Array.isArray(currentProviders)
    ? currentProviders.find((provider) => provider?.id === EASYIDEA_ENTERPRISE_PROVIDER.id)
    : undefined
  const shouldAutoEnable = canUseEnterpriseProvider && !!options?.enableProviderIfActive && !currentProvider?.enabled
  const nextEnabled = canUseEnterpriseProvider
    ? (options?.enableProvider ?? (shouldAutoEnable ? true : (currentProvider?.enabled ?? false)))
    : false
  const shouldApplyEnterpriseDefaults =
    canUseEnterpriseProvider && nextEnabled && (options?.enableProvider === true || shouldAutoEnable)

  upsertEnterpriseProvider(enterpriseModels, nextEnabled)
  syncEnterpriseModelPreferences(enterpriseModels, {
    enableProvider: shouldApplyEnterpriseDefaults,
    enterpriseProviderActive: canUseEnterpriseProvider && nextEnabled
  })
  store.dispatch(setEnterpriseState(state))
}

export function applyEnterpriseSnapshot(snapshot: EnterpriseSnapshot, options?: EnterpriseSyncOptions) {
  writeEnterpriseState(
    {
      ...snapshot,
      lastSyncedAt: new Date().toISOString()
    },
    options
  )
}

async function fetchEnterpriseStatus() {
  const payload = await requestEnterpriseApi<EnterpriseApiEnvelope<EnterpriseSnapshot>>('/api/enterprise/status')
  return payload.data
}

async function refreshManagedModels() {
  const payload = await requestEnterpriseApi<OpenAIModelResponse>('/api/enterprise/models')

  return payload.data.map((model) => ({
    id: model.id,
    name: model.name || model.id,
    provider: model.provider || 'easyidea-enterprise',
    group: model.group || 'Enterprise',
    description: model.description,
    ownedBy: model.owned_by || 'organization',
    endpoint_type: model.endpoint_type,
    supported_endpoint_types: model.supported_endpoint_types,
    capabilities: model.capabilities,
    maxContextTokens: model.maxContextTokens ?? model.max_context_tokens,
    contextWindow: model.contextWindow ?? model.context_window,
    context_window: model.context_window,
    max_context_tokens: model.max_context_tokens,
    supported_text_delta: model.supported_text_delta
  })) as EnterpriseManagedModel[]
}

async function syncEnterpriseState(options?: EnterpriseSyncOptions) {
  const accessToken = getStoredAccessToken()
  if (!accessToken) {
    clearEnterpriseStateAndProvider()
    return null
  }

  store.dispatch(setEnterpriseLoading(true))

  const attempts = [0, 800, 1800]

  for (let index = 0; index < attempts.length; index += 1) {
    try {
      if (index > 0) {
        await waitForLocalApiReady({ timeoutMs: attempts[index], intervalMs: 400 })
      }

      const status = await fetchEnterpriseStatus()
      const managedModels = status.activationStatus === 'active' ? await refreshManagedModels() : []
      const nextState = {
        ...status,
        managedModels,
        lastSyncedAt: new Date().toISOString()
      }

      writeEnterpriseState(nextState, options)
      return nextState
    } catch (error) {
      if (index === attempts.length - 1) {
        logger.error('Failed to sync enterprise state', error as Error)
        store.dispatch(setEnterpriseLoading(false))
        return null
      }
    }
  }

  store.dispatch(setEnterpriseLoading(false))
  return null
}

async function activateEnterprise(licenseKey: string) {
  await requestEnterpriseApi('/api/enterprise/activate', {
    method: 'POST',
    body: JSON.stringify({ licenseKey })
  })

  return syncEnterpriseState({ enableProvider: true })
}

async function unbindEnterprise() {
  await requestEnterpriseApi('/api/enterprise/unbind', {
    method: 'POST'
  })

  return syncEnterpriseState({ enableProvider: false })
}

async function getUsage(): Promise<EnterpriseUsageSummary> {
  const payload = await requestEnterpriseApi<EnterpriseApiEnvelope<EnterpriseUsageSummary>>('/api/enterprise/usage')
  return payload.data
}

async function getMembers(): Promise<EnterpriseMembersResult> {
  const payload = await requestEnterpriseApi<EnterpriseApiEnvelope<EnterpriseMembersResult>>('/api/enterprise/members')
  return payload.data
}

async function addMemberInvite(
  identifier: string,
  role: Exclude<EnterpriseRole, 'OWNER'> = 'MEMBER',
  profile?: { alias?: string | null; note?: string | null }
) {
  const payload = await requestEnterpriseApi<EnterpriseApiEnvelope<EnterpriseMembersResult>>(
    '/api/enterprise/members/invites',
    {
      method: 'POST',
      body: JSON.stringify({ identifier, role, alias: profile?.alias, note: profile?.note })
    }
  )
  return payload.data
}

async function revokeInvite(inviteId: string) {
  const payload = await requestEnterpriseApi<EnterpriseApiEnvelope<EnterpriseMembersResult>>(
    `/api/enterprise/members/invites/${encodeURIComponent(inviteId)}`,
    { method: 'DELETE' }
  )
  return payload.data
}

async function removeMember(memberId: string) {
  const payload = await requestEnterpriseApi<EnterpriseApiEnvelope<EnterpriseMembersResult>>(
    `/api/enterprise/members/${encodeURIComponent(memberId)}`,
    { method: 'DELETE' }
  )
  return payload.data
}

async function updateMemberProfile(memberId: string, profile: { alias?: string | null; note?: string | null }) {
  const payload = await requestEnterpriseApi<EnterpriseApiEnvelope<EnterpriseMembersResult>>(
    `/api/enterprise/members/${encodeURIComponent(memberId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(profile)
    }
  )
  return payload.data
}

async function updateInviteProfile(inviteId: string, profile: { alias?: string | null; note?: string | null }) {
  const payload = await requestEnterpriseApi<EnterpriseApiEnvelope<EnterpriseMembersResult>>(
    `/api/enterprise/members/invites/${encodeURIComponent(inviteId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(profile)
    }
  )
  return payload.data
}

function clearEnterpriseStateAndProvider() {
  upsertEnterpriseProvider([], false)
  syncEnterpriseModelPreferences([])
  store.dispatch(clearEnterpriseState())
}

const EnterpriseService = {
  syncEnterpriseState,
  refreshManagedModels,
  activateEnterprise,
  unbindEnterprise,
  getUsage,
  getMembers,
  addMemberInvite,
  revokeInvite,
  removeMember,
  updateMemberProfile,
  updateInviteProfile,
  clearEnterpriseStateAndProvider
}

export default EnterpriseService
