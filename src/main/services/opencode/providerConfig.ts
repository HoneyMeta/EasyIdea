import { easyIdeaAuthBrokerService } from '@main/services/EasyIdeaAuthBrokerService'
import { reduxService } from '@main/services/ReduxService'
import VertexAIService from '@main/services/VertexAIService'
import {
  hasAnthropicCompatibleHost,
  isAnthropicStyleModelEndpoint,
  isOpenAIResponseStyleModelEndpoint,
  isOpenCodeAnthropicProviderType
} from '@shared/config/opencode'
import {
  type OpenCodeEndpointClass,
  type ResolvedOpenCodeBinding,
  resolveOpenCodeBinding
} from '@shared/config/opencodeBinding'
import { withoutTrailingApiVersion } from '@shared/utils'
import type { Model, Provider } from '@types'

const ANTHROPIC_BETA_HEADER =
  'claude-code-20250219,interleaved-thinking-2025-05-14,fine-grained-tool-streaming-2025-05-14'

type AwsBedrockSettings = {
  accessKeyId?: string
  apiKey?: string
  authType?: 'apiKey' | 'iam'
  region?: string
  secretAccessKey?: string
}

type VertexSettings = {
  location?: string
  projectId?: string
  serviceAccount?: {
    clientEmail?: string
    privateKey?: string
  }
}

export type OpenCodeProviderConfig = {
  binding: ResolvedOpenCodeBinding
  modelName: string
  npm: string
  options: Record<string, any>
  providerKey: string
}

function isBindingOverrideSupported(input: {
  endpointClass: OpenCodeEndpointClass
  modelEndpointType?: string | null
  provider: Provider
}): boolean {
  switch (input.endpointClass) {
    case 'anthropic':
      return (
        isOpenCodeAnthropicProviderType(input.provider.type) ||
        isAnthropicStyleModelEndpoint(input.modelEndpointType) ||
        hasAnthropicCompatibleHost(input.provider)
      )
    case 'openai-response':
      return input.provider.type === 'openai-response' || isOpenAIResponseStyleModelEndpoint(input.modelEndpointType)
    case 'openai-chat':
      return input.provider.type !== 'anthropic' && input.provider.type !== 'vertex-anthropic'
  }
}

function withoutTrailingSlash(value?: string): string {
  return (value || '').trim().replace(/\/+$/u, '')
}

function hasApiVersion(value: string): boolean {
  return /\/v\d+(?:beta\d*)?(?:\/|$)/iu.test(value)
}

function formatApiHost(host?: string, supportApiVersion: boolean = true, apiVersion: string = 'v1'): string {
  const normalizedHost = withoutTrailingSlash(host)
  if (!normalizedHost) {
    return ''
  }

  const shouldAppendApiVersion = !(normalizedHost.endsWith('#') || !supportApiVersion || hasApiVersion(normalizedHost))
  if (shouldAppendApiVersion) {
    return `${normalizedHost}/${apiVersion}`
  }

  return normalizedHost.replace(/#$/u, '')
}

function formatOllamaApiHost(host?: string): string {
  const normalizedHost = withoutTrailingSlash(host)
    .replace(/\/v1$/iu, '')
    .replace(/\/api$/iu, '')
    .replace(/\/chat$/iu, '')

  return formatApiHost(`${normalizedHost}/api`, false)
}

function formatAzureOpenAIApiHost(host?: string): string {
  const normalizedHost = withoutTrailingSlash(host)
    .replace(/\/v1$/iu, '')
    .replace(/\/openai$/iu, '')

  return formatApiHost(`${normalizedHost}/openai`, false)
}

function formatGeminiBaseUrl(host?: string): string {
  const normalizedHost = withoutTrailingSlash(host)
    .replace(/\/v1beta\/openai$/iu, '')
    .replace(/\/v1beta$/iu, '')
    .replace(/\/v1$/iu, '')

  if (!normalizedHost) {
    return ''
  }

  return `${normalizedHost}/v1beta/openai`
}

function formatGatewayBaseUrl(host?: string): string {
  const normalizedHost = withoutTrailingSlash(host)
  if (normalizedHost.endsWith('/v1/ai')) {
    return normalizedHost.replace(/\/v1\/ai$/iu, '/v1')
  }

  return formatApiHost(normalizedHost)
}

function getProviderApiKey(provider: Provider, rotateCredential: boolean): string {
  const keys = (provider.apiKey || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)

  if (keys.length === 0) {
    return ''
  }

  if (!rotateCredential || keys.length === 1) {
    return keys[0]
  }

  return keys[Math.floor(Math.random() * keys.length)]
}

function isEasyIdeaManagedProvider(provider: Provider): boolean {
  return (
    (provider.id === 'easyidea' && provider.easyideaMode === 'personal') ||
    (provider.id === 'easyidea-enterprise' && provider.easyideaMode === 'enterprise')
  )
}

function resolveEasyIdeaApiBaseUrl(provider: Provider): string {
  const authState = easyIdeaAuthBrokerService.getAuthState()
  const fromAuth = authState?.apiBaseUrl?.trim()
  if (fromAuth) {
    const apiPrefix = provider.easyideaMode === 'enterprise' ? 'enterprise' : 'easyidea'
    return `${fromAuth.replace(/\/+$/u, '')}/api/${apiPrefix}`
  }

  return withoutTrailingSlash(provider.apiHost)
}

function getOpenCodeCredential(provider: Provider, rotateCredential: boolean): string {
  if (isEasyIdeaManagedProvider(provider)) {
    return easyIdeaAuthBrokerService.getAuthState()?.accessToken?.trim() || ''
  }

  return getProviderApiKey(provider, rotateCredential)
}

async function getVertexRuntime(input: { provider: Provider; rotateCredential: boolean }): Promise<{
  accessToken: string
  location: string
  projectId: string
}> {
  const vertexProvider = input.provider as Provider & {
    googleCredentials?: {
      clientEmail?: string
      privateKey?: string
    }
    location?: string
    project?: string
  }

  const settings = (await reduxService.select('state.llm.settings.vertexai')) as VertexSettings | undefined
  const projectId = vertexProvider.project || settings?.projectId || ''
  const location = vertexProvider.location || settings?.location || 'us-central1'
  const privateKey = vertexProvider.googleCredentials?.privateKey || settings?.serviceAccount?.privateKey || ''
  const clientEmail = vertexProvider.googleCredentials?.clientEmail || settings?.serviceAccount?.clientEmail || ''

  if (!projectId) {
    throw new Error(`Provider '${input.provider.id}' is missing a Vertex AI project ID`)
  }

  if (!privateKey || !clientEmail) {
    const fallbackApiKey = getProviderApiKey(input.provider, input.rotateCredential)
    if (fallbackApiKey) {
      return { accessToken: fallbackApiKey, location, projectId }
    }

    throw new Error(`Provider '${input.provider.id}' is missing Vertex AI service account credentials`)
  }

  const accessToken = await VertexAIService.getInstance().getAccessToken({
    projectId,
    serviceAccount: {
      clientEmail,
      privateKey
    }
  })

  if (!accessToken) {
    throw new Error(`Provider '${input.provider.id}' failed to produce a Vertex AI access token`)
  }

  return { accessToken, location, projectId }
}

function formatVertexOpenAICompatibleBaseUrl(
  provider: Provider,
  vertex: { location: string; projectId: string }
): string {
  const apiHost = withoutTrailingSlash(provider.apiHost)
  if (apiHost && !/aiplatform\.googleapis\.com$/iu.test(apiHost)) {
    return formatApiHost(apiHost)
  }

  const host =
    vertex.location === 'global'
      ? 'https://aiplatform.googleapis.com'
      : `https://${vertex.location}-aiplatform.googleapis.com`

  return `${formatApiHost(host)}/projects/${vertex.projectId}/locations/${vertex.location}/endpoints/openapi`
}

function mergeHeaders(...headersList: Array<Record<string, string> | undefined>): Record<string, string> | undefined {
  const merged = Object.assign({}, ...headersList.filter(Boolean)) as Record<string, string>
  return Object.keys(merged).length > 0 ? merged : undefined
}

function maybeOptions(options: Record<string, any>): Record<string, any> {
  return Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined && value !== ''))
}

function buildAnthropicHeaders(provider: Provider, credential: string): Record<string, string> {
  const headers: Record<string, string> = {
    'anthropic-beta': ANTHROPIC_BETA_HEADER,
    ...provider.extra_headers
  }

  if (isEasyIdeaManagedProvider(provider)) {
    headers.Authorization = `Bearer ${credential}`
  }

  return headers
}

async function buildBedrockOptions(provider: Provider): Promise<Record<string, any>> {
  const settings = (await reduxService.select('state.llm.settings.awsBedrock')) as AwsBedrockSettings | undefined
  const region = settings?.region?.trim()

  if (!region) {
    throw new Error(`Provider '${provider.id}' is missing an AWS Bedrock region`)
  }

  if (settings?.authType === 'apiKey') {
    if (!settings.apiKey?.trim()) {
      throw new Error(`Provider '${provider.id}' is missing an AWS Bedrock API key`)
    }

    return maybeOptions({
      apiKey: settings.apiKey.trim(),
      baseURL: withoutTrailingSlash(provider.apiHost),
      headers: mergeHeaders(provider.extra_headers),
      region
    })
  }

  if (!settings?.accessKeyId?.trim() || !settings?.secretAccessKey?.trim()) {
    throw new Error(`Provider '${provider.id}' is missing AWS Bedrock IAM credentials`)
  }

  return maybeOptions({
    accessKeyId: settings.accessKeyId.trim(),
    baseURL: withoutTrailingSlash(provider.apiHost),
    headers: mergeHeaders(provider.extra_headers),
    region,
    secretAccessKey: settings.secretAccessKey.trim()
  })
}

export async function buildOpenCodeProviderConfig(input: {
  bindingOverride?: OpenCodeEndpointClass
  model?: Model
  modelName: string
  provider: Provider
  providerKey: string
  rotateCredential?: boolean
}): Promise<OpenCodeProviderConfig> {
  const rotateCredential = input.rotateCredential ?? false
  const modelEndpointType = input.model?.endpoint_type
  const binding = resolveOpenCodeBinding({
    endpointClassOverride: input.bindingOverride,
    model: input.model,
    provider: input.provider
  })

  if (
    input.bindingOverride &&
    !isBindingOverrideSupported({
      endpointClass: input.bindingOverride,
      modelEndpointType,
      provider: input.provider
    })
  ) {
    throw new Error(
      `Provider '${input.provider.id}' does not support OpenCode endpoint override '${input.bindingOverride}'`
    )
  }

  const shouldUseAnthropicEndpoint =
    binding.endpointClass === 'anthropic' &&
    (isOpenCodeAnthropicProviderType(input.provider.type) ||
      isAnthropicStyleModelEndpoint(modelEndpointType) ||
      hasAnthropicCompatibleHost(input.provider))

  if (input.provider.type === 'vertex-anthropic') {
    const vertex = await getVertexRuntime({ provider: input.provider, rotateCredential })

    return {
      binding,
      modelName: input.modelName,
      npm: '@ai-sdk/google-vertex/anthropic',
      options: maybeOptions({
        headers: mergeHeaders(input.provider.extra_headers, { Authorization: `Bearer ${vertex.accessToken}` }),
        location: vertex.location || 'global',
        project: vertex.projectId
      }),
      providerKey: input.providerKey
    }
  }

  if (shouldUseAnthropicEndpoint) {
    const credential = getOpenCodeCredential(input.provider, rotateCredential)

    if (!credential?.trim()) {
      throw new Error(`Provider '${input.provider.id}' is missing credentials for OpenCode runtime`)
    }

    return {
      binding,
      modelName: input.modelName,
      npm: '@ai-sdk/anthropic',
      options: maybeOptions({
        apiKey: credential.trim(),
        baseURL: isEasyIdeaManagedProvider(input.provider)
          ? resolveEasyIdeaApiBaseUrl(input.provider)
          : withoutTrailingApiVersion((input.provider.anthropicApiHost || input.provider.apiHost || '').trim()),
        headers: buildAnthropicHeaders(input.provider, credential.trim())
      }),
      providerKey: input.providerKey
    }
  }

  if (input.provider.type === 'aws-bedrock') {
    return {
      binding,
      modelName: input.modelName,
      npm: '@ai-sdk/amazon-bedrock',
      options: await buildBedrockOptions(input.provider),
      providerKey: input.providerKey
    }
  }

  if (input.provider.type === 'azure-openai') {
    const credential = getOpenCodeCredential(input.provider, rotateCredential)
    if (!credential) {
      throw new Error(`Provider '${input.provider.id}' is missing credentials for OpenCode runtime`)
    }

    return {
      binding,
      modelName: input.modelName,
      npm: '@ai-sdk/azure',
      options: maybeOptions({
        apiKey: credential,
        apiVersion: input.provider.apiVersion,
        baseURL: formatAzureOpenAIApiHost(input.provider.apiHost),
        headers: mergeHeaders(
          input.provider.extra_headers,
          isEasyIdeaManagedProvider(input.provider) ? { Authorization: `Bearer ${credential}` } : undefined
        )
      }),
      providerKey: input.providerKey
    }
  }

  if (
    binding.endpointClass === 'openai-response' ||
    input.provider.type === 'openai-response' ||
    isOpenAIResponseStyleModelEndpoint(modelEndpointType)
  ) {
    const credential = getOpenCodeCredential(input.provider, rotateCredential)
    if (!credential) {
      throw new Error(`Provider '${input.provider.id}' is missing credentials for OpenCode runtime`)
    }

    return {
      binding,
      modelName: input.modelName,
      npm: '@ai-sdk/openai',
      options: maybeOptions({
        apiKey: credential,
        baseURL: isEasyIdeaManagedProvider(input.provider)
          ? resolveEasyIdeaApiBaseUrl(input.provider)
          : withoutTrailingSlash(input.provider.apiHost),
        headers: mergeHeaders(
          input.provider.extra_headers,
          isEasyIdeaManagedProvider(input.provider) ? { Authorization: `Bearer ${credential}` } : undefined
        )
      }),
      providerKey: input.providerKey
    }
  }

  if (input.provider.type === 'vertexai') {
    const vertex = await getVertexRuntime({ provider: input.provider, rotateCredential })
    const credential = getOpenCodeCredential(input.provider, rotateCredential)

    return {
      binding,
      modelName: input.modelName,
      npm: '@ai-sdk/openai-compatible',
      options: maybeOptions({
        apiKey: vertex.accessToken,
        baseURL: formatVertexOpenAICompatibleBaseUrl(input.provider, vertex),
        headers: mergeHeaders(
          input.provider.extra_headers,
          isEasyIdeaManagedProvider(input.provider) ? { Authorization: `Bearer ${credential}` } : undefined
        )
      }),
      providerKey: input.providerKey
    }
  }

  if (input.provider.type === 'gateway') {
    const credential = getOpenCodeCredential(input.provider, rotateCredential)

    return {
      binding,
      modelName: input.modelName,
      npm: '@ai-sdk/gateway',
      options: maybeOptions({
        apiKey: credential,
        baseURL: formatGatewayBaseUrl(input.provider.apiHost),
        headers: mergeHeaders(
          input.provider.extra_headers,
          isEasyIdeaManagedProvider(input.provider) ? { Authorization: `Bearer ${credential}` } : undefined
        )
      }),
      providerKey: input.providerKey
    }
  }

  if (input.provider.type === 'gemini') {
    const credential = getOpenCodeCredential(input.provider, rotateCredential)
    if (!credential) {
      throw new Error(`Provider '${input.provider.id}' is missing credentials for OpenCode runtime`)
    }

    return {
      binding,
      modelName: input.modelName,
      npm: '@ai-sdk/openai-compatible',
      options: maybeOptions({
        apiKey: credential,
        baseURL: formatGeminiBaseUrl(input.provider.apiHost),
        headers: mergeHeaders(
          input.provider.extra_headers,
          isEasyIdeaManagedProvider(input.provider) ? { Authorization: `Bearer ${credential}` } : undefined
        )
      }),
      providerKey: input.providerKey
    }
  }

  const credential = getOpenCodeCredential(input.provider, rotateCredential)
  if (!credential && input.provider.type !== 'ollama') {
    throw new Error(`Provider '${input.provider.id}' is missing credentials for OpenCode runtime`)
  }

  const baseURL = isEasyIdeaManagedProvider(input.provider)
    ? resolveEasyIdeaApiBaseUrl(input.provider)
    : input.provider.type === 'ollama'
      ? formatOllamaApiHost(input.provider.apiHost)
      : formatApiHost(input.provider.apiHost)

  return {
    binding,
    modelName: input.modelName,
    npm: '@ai-sdk/openai-compatible',
    options: maybeOptions({
      apiKey: credential,
      baseURL,
      headers: mergeHeaders(
        input.provider.extra_headers,
        isEasyIdeaManagedProvider(input.provider) ? { Authorization: `Bearer ${credential}` } : undefined
      )
    }),
    providerKey: input.providerKey
  }
}

export async function validateOpenCodeProviderReadiness(input: { model?: Model; provider: Provider }): Promise<void> {
  await buildOpenCodeProviderConfig({
    model: input.model,
    modelName: input.model?.name || input.model?.id || 'validation',
    provider: input.provider,
    providerKey: 'validation',
    rotateCredential: false
  })
}

export type OpenCodeReasoningEffortSetting = 'default' | 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

const REASONING_EFFORT_VALUES = new Set<OpenCodeReasoningEffortSetting>([
  'off',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max'
])

/** 读取客户端设置的 OpenCode 推理力度（默认 default = 不传 variant，沿用模型默认） */
export async function resolveOpenCodeReasoningEffortSetting(): Promise<OpenCodeReasoningEffortSetting> {
  try {
    const value = (await reduxService.select('state.llm.settings.openCodeReasoningEffort')) as
      | OpenCodeReasoningEffortSetting
      | undefined
    if (value && REASONING_EFFORT_VALUES.has(value)) {
      return value
    }
  } catch {
    // redux 不可用时按默认处理
  }
  return 'default'
}

/**
 * 把推理力度映射为 OpenCode 的模型 variant（随消息的 prompt 请求顶层 variant 字段传入）。
 * OpenCode 会按模型家族把 variant 翻译成正确的请求参数：GPT 系 → reasoningEffort
 * （none/minimal/low/medium/high/xhigh，按模型可用性）、Claude 系 → thinking budget 或
 * adaptive effort（含 max）、Gemini → thinkingLevel 等；配置文件里自定义的
 * OpenAI/Claude/OpenAI 兼容 provider 同样按其 npm 与模型 id 生效。
 * 模型不支持所选档位时该 variant 不存在，OpenCode 会自动忽略（等同默认），不会请求报错。
 */
export function resolveOpenCodeReasoningVariant(effort: OpenCodeReasoningEffortSetting): string | undefined {
  if (!effort || effort === 'default') {
    return undefined
  }
  // off 映射为 none：支持显式关闭推理的模型（GPT-5.1+、Groq 等）真正关闭，其余忽略
  return effort === 'off' ? 'none' : effort
}
