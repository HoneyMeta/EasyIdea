/**
 * From an EasyIdea provider to the settings of an AI SDK provider.
 *
 * adaptProvider() re-dresses the provider for the model (modelRouting) and normalises its host;
 * providerToAiSdkConfig() picks the AI SDK provider id and builds its settings (key, base URL, headers,
 * API mode and the per-family extras); prepareSpecialProviderConfig() adds what needs an await (the
 * Copilot session token).
 */
import { formatPrivateKey, hasProviderConfig, ProviderConfigFactory } from '@easyidea/ai-core/provider'
import { API_BASE_URL } from '@renderer/config/api'
import { isOpenAIChatCompletionOnlyModel, isOpenAIReasoningModel } from '@renderer/config/models'
import * as bedrock from '@renderer/hooks/useAwsBedrock'
import { createVertexProvider, isVertexAIConfigured } from '@renderer/hooks/useVertexAI'
import { getProviderByModel } from '@renderer/services/AssistantService'
import { getStoredAccessToken } from '@renderer/services/AuthStorage'
import { getProviderById } from '@renderer/services/ProviderService'
import store from '@renderer/store'
import { type Model, type Provider, SystemProviderIds } from '@renderer/types'
import * as hosts from '@renderer/utils/api'
import * as kind from '@renderer/utils/provider'
import { defaultAppHeaders } from '@shared/utils'
import { cloneDeep, isEmpty } from 'lodash'

import type { AiSdkConfig } from '../types'
import { COPILOT_DEFAULT_HEADERS } from './constants'
import { getAiSdkProviderId } from './factory'
import { routeProviderForModel } from './modelRouting'

/** The EasyIdea server's model API, used for the personal (signed-in) mode. */
const EASYIDEA_PERSONAL_HOST = `${API_BASE_URL}/api/easyidea`

type Settings = Record<string, any>

// ---------------------------------------------------------------------------------------------
// The provider's host

/** The provider's API host(s) in the form its AI SDK client expects; a trailing '#' keeps them as typed. */
function withNormalisedHost(provider: Provider): Provider {
  const next = { ...provider }
  const versioned = !hosts.isWithTrailingSharp(provider.apiHost)
  if (next.anthropicApiHost) next.anthropicApiHost = hosts.formatApiHost(next.anthropicApiHost, versioned)

  if (kind.isAnthropicProvider(provider)) {
    // the AI SDK wants the version in the base URL
    next.apiHost = hosts.formatApiHost(next.anthropicApiHost || next.apiHost, versioned)
    next.anthropicApiHost ||= next.apiHost
    return next
  }
  if (next.id === SystemProviderIds.copilot || next.id === SystemProviderIds.github) {
    next.apiHost = hosts.formatApiHost(next.apiHost, false)
  } else if (kind.isOllamaProvider(next)) {
    next.apiHost = hosts.formatOllamaApiHost(next.apiHost)
  } else if (kind.isGeminiProvider(next)) {
    next.apiHost = hosts.formatApiHost(next.apiHost, versioned, 'v1beta')
  } else if (kind.isAzureOpenAIProvider(next)) {
    next.apiHost = hosts.formatAzureOpenAIApiHost(next.apiHost)
  } else if (kind.isVertexProvider(next)) {
    next.apiHost = hosts.formatVertexApiHost(next)
  } else if (kind.isEasyIdeaProvider(next) || kind.isPerplexityProvider(next)) {
    next.apiHost = hosts.formatApiHost(next.apiHost, false)
  } else {
    next.apiHost = hosts.formatApiHost(next.apiHost, versioned)
  }
  return next
}

/**
 * A copy of the provider ready for requests: routed for the model when one is given (see
 * modelRouting), then with its host normalised.
 */
export function adaptProvider(input: { provider: Provider; model?: Model }): Provider {
  const copy = cloneDeep(input.provider)
  return withNormalisedHost(input.model ? routeProviderForModel(copy, input.model) : copy)
}

/** The model's own provider, adapted for it. */
export const getActualProvider = (model: Model): Provider =>
  adaptProvider({ provider: getProviderByModel(model), model })

// ---------------------------------------------------------------------------------------------
// Settings for the AI SDK provider

/**
 * Some OpenAI-compatible servers reject the `developer` role the AI SDK uses for system prompts of
 * reasoning models; this fetch sends such messages as `system` (Chat Completions `messages` and
 * Responses `input`). Bodies that are not JSON pass unchanged.
 */
function sendDeveloperAsSystem(inner: typeof fetch): typeof fetch {
  const demote = (list: unknown) => {
    if (!Array.isArray(list)) return { list, changed: false }
    let changed = false
    const next = list.map((message: { role?: string }) => {
      if (message?.role !== 'developer') return message
      changed = true
      return { ...message, role: 'system' }
    })
    return { list: next, changed }
  }
  return (input, init) => {
    if (typeof init?.body !== 'string') return inner(input, init)
    let body: Settings
    try {
      body = JSON.parse(init.body)
    } catch {
      return inner(input, init)
    }
    const responsesInput = demote(body?.input)
    const chatMessages = demote(body?.messages)
    if (!responsesInput.changed && !chatMessages.changed) return inner(input, init)
    if (responsesInput.changed) body.input = responsesInput.list
    if (chatMessages.changed) body.messages = chatMessages.list
    return inner(input, { ...init, body: JSON.stringify(body) })
  }
}

/** Chat Completions or Responses, where the AI SDK provider offers both. */
function apiModeFor(provider: Provider, model: Model, sdkId: string): 'responses' | 'chat' | undefined {
  if (sdkId === 'azure-responses') return 'responses'
  if (provider.type === 'openai-response' && !isOpenAIChatCompletionOnlyModel(model)) return 'responses'
  if (sdkId === 'openai' || sdkId === 'azure') return 'chat'
  if (sdkId === 'easyidea' && provider.type === 'openai') return 'chat'
  return undefined
}

/** Azure OpenAI: dated API versions address deployments; 'v1' and 'preview' use the v1 routes. */
function azureExtras(provider: Provider): Settings {
  const apiVersion = provider.apiVersion?.trim()
  const dated = Boolean(apiVersion) && apiVersion !== 'v1' && apiVersion !== 'preview'
  return { apiVersion, useDeploymentBasedUrls: dated ? true : undefined }
}

/** Bedrock signs with the app's IAM keys, or sends its API key. */
function bedrockExtras(): Settings {
  const region = bedrock.getAwsBedrockRegion()
  if (bedrock.getAwsBedrockAuthType() === 'apiKey') return { region, apiKey: bedrock.getAwsBedrockApiKey() }
  return {
    region,
    accessKeyId: bedrock.getAwsBedrockAccessKeyId(),
    secretAccessKey: bedrock.getAwsBedrockSecretAccessKey()
  }
}

/** Vertex AI uses the app's project, region and service account. */
function vertexExtras(provider: Provider): Settings {
  if (!isVertexAIConfigured()) {
    throw new Error('VertexAI is not configured. Please configure project, location and service account credentials.')
  }
  const vertex = createVertexProvider(provider)
  const credentials = { ...vertex.googleCredentials, privateKey: formatPrivateKey(vertex.googleCredentials.privateKey) }
  return { project: vertex.project, location: vertex.location, googleCredentials: credentials }
}

/**
 * The EasyIdea provider routes each model to an OpenAI, Anthropic or Gemini style endpoint of the
 * same server; the hosts come from the personal host, the enterprise provider itself, or the stored
 * EasyIdea provider.
 */
function easyIdeaExtras(provider: Provider, model: Model): Settings {
  let source: { apiHost: string; anthropicApiHost?: string } | undefined
  if (provider.easyideaMode === 'personal') {
    source = { apiHost: EASYIDEA_PERSONAL_HOST, anthropicApiHost: EASYIDEA_PERSONAL_HOST }
  } else {
    source = provider.easyideaMode === 'enterprise' ? provider : getProviderById(SystemProviderIds.easyidea)
  }
  const urls = source && {
    anthropicBaseURL: `${source.anthropicApiHost || source.apiHost}/v1`,
    geminiBaseURL: `${source.apiHost}/v1beta/models`
  }
  return {
    endpointType: model.endpoint_type,
    anthropicBaseURL: urls?.anthropicBaseURL,
    geminiBaseURL: urls?.geminiBaseURL
  }
}

/** Per-family settings, chosen by provider type or AI SDK id. */
function familyExtras(provider: Provider, model: Model, sdkId: string): Settings {
  if (kind.isAzureOpenAIProvider(provider)) return azureExtras(provider)
  if (sdkId === 'bedrock') return bedrockExtras()
  if (sdkId === 'google-vertex' || sdkId === 'google-vertex-anthropic') return vertexExtras(provider)
  if (sdkId === 'easyidea') return easyIdeaExtras(provider, model)
  return {}
}

/**
 * The AI SDK provider id and settings for a provider (adapted with adaptProvider) and model.
 * Throws when Vertex AI is used without its project, region and service account.
 */
export function providerToAiSdkConfig(provider: Provider, model: Model): AiSdkConfig {
  const sdkId = getAiSdkProviderId(provider)
  const managed = provider.easyideaMode === 'personal' || provider.easyideaMode === 'enterprise'
  // signed-in EasyIdea modes authenticate with the login token
  const apiKey = managed ? getStoredAccessToken() || '' : provider.apiKey
  const host = provider.easyideaMode === 'personal' ? EASYIDEA_PERSONAL_HOST : provider.apiHost
  const { baseURL, endpoint } = hosts.routeToEndpoint(host)
  const connection = { baseURL, apiKey }
  const streamOptions = store.getState().settings.openAI?.streamOptions
  const includeUsage = kind.isSupportStreamOptionsProvider(provider) ? streamOptions?.includeUsage : undefined

  if (provider.id === SystemProviderIds.copilot) {
    const copilotId = 'github-copilot-openai-compatible'
    const stored = store.getState().copilot.defaultHeaders
    const headers = { ...COPILOT_DEFAULT_HEADERS, ...stored, ...provider.extra_headers }
    const options = ProviderConfigFactory.fromProvider(copilotId, connection, {
      headers,
      name: provider.id,
      includeUsage
    })
    return { providerId: copilotId, options }
  }

  if (kind.isOllamaProvider(provider)) {
    const headers = { ...provider.extra_headers, Authorization: isEmpty(apiKey) ? undefined : `Bearer ${apiKey}` }
    return { providerId: 'ollama', options: { ...connection, headers } }
  }

  const headers: Record<string, string> = { ...defaultAppHeaders(), ...provider.extra_headers }
  if (managed && apiKey) headers.Authorization = `Bearer ${apiKey}`
  if (sdkId === 'openai' && provider.extra_headers?.['X-Api-Key'] === undefined) headers['X-Api-Key'] = apiKey

  // only providers known to accept `developer` keep it, and only for reasoning models
  const keepsDeveloperRole = kind.isSupportDeveloperRoleProvider(provider) && isOpenAIReasoningModel(model)
  const settings: Settings = {
    fetch: keepsDeveloperRole ? undefined : sendDeveloperAsSystem(fetch),
    endpoint,
    mode: apiModeFor(provider, model, sdkId),
    headers,
    ...familyExtras(provider, model, sdkId)
  }
  if (sdkId === 'google-vertex') connection.baseURL += '/publishers/google'
  if (sdkId === 'google-vertex-anthropic') connection.baseURL += '/publishers/anthropic/models'

  if (sdkId !== 'openai-compatible' && hasProviderConfig(sdkId)) {
    return { providerId: sdkId, options: ProviderConfigFactory.fromProvider(sdkId, connection, settings) }
  }
  // anything else is spoken to as a generic OpenAI-compatible API
  const generic = ProviderConfigFactory.createOpenAICompatible(connection.baseURL, connection.apiKey)
  return { providerId: 'openai-compatible', options: { ...generic, name: provider.id, ...settings, includeUsage } }
}

/** Whether ai-core can create an AI SDK provider for this provider (Vertex AI also needs its setup). */
export const isModernSdkSupported = (provider: Provider): boolean =>
  (provider.type !== 'vertexai' || isVertexAIConfigured()) && hasProviderConfig(getAiSdkProviderId(provider))

/**
 * Finishes a config with what has to be fetched first, in place: GitHub Copilot exchanges its stored
 * login for a session token.
 */
export async function prepareSpecialProviderConfig(provider: Provider, config: AiSdkConfig): Promise<AiSdkConfig> {
  const options = config.options as Settings
  if (provider.id === SystemProviderIds.copilot) {
    const headers = { ...COPILOT_DEFAULT_HEADERS, ...store.getState().copilot.defaultHeaders }
    const session = await window.api.copilot.getToken(headers)
    options.apiKey = session.token
    options.headers = { ...headers, ...options.headers }
  }
  return config
}
