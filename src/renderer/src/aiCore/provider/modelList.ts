/**
 * Remote model lists for the "fetch models" screens (provider settings and the setup wizard).
 *
 * Every provider family answers in its own record shape (OpenAI `Model`, Anthropic `ModelInfo`,
 * Gemini `Model`, New API entries with endpoint types, Bedrock summaries). They are returned
 * unchanged apart from trimming ids and dropping unsupported entries; `normalizeSdkModels`
 * turns them into EasyIdea models. Failures are thrown; the caller decides what to show.
 */
import { BedrockClient, ListFoundationModelsCommand, ListInferenceProfilesCommand } from '@aws-sdk/client-bedrock'
import OpenAI, { AzureOpenAI } from '@easyidea/openai'
import { GoogleGenAI } from '@google/genai'
import { isSupportedModel } from '@renderer/config/models'
import * as bedrockSettings from '@renderer/hooks/useAwsBedrock'
import { createVertexProvider, isVertexAIConfigured } from '@renderer/hooks/useVertexAI'
import { getStoredAccessToken } from '@renderer/services/AuthStorage'
import store from '@renderer/store'
import type { Provider } from '@renderer/types'
import type { SdkModel } from '@renderer/types/sdk'
import { formatApiHost, withoutTrailingSlash } from '@renderer/utils/api'
import { isNewApiProvider, isOllamaProvider, isVertexProvider } from '@renderer/utils/provider'
import { getSdkClient } from '@shared/anthropic'
import { defaultAppHeaders, getTrailingApiVersion, withoutTrailingApiVersion } from '@shared/utils'

import { COPILOT_DEFAULT_HEADERS } from './constants'

type ModelRecord = Record<string, any>
type Lister = (provider: Provider) => Promise<SdkModel[]>

/** Model ids for providers without a usable list endpoint. */
const FIXED_LISTS: Record<string, { owner: string; ids: string }> = {
  easyidea: { owner: 'easyidea', ids: 'Qwen/Qwen3-8B Qwen/Qwen3-Next-80B-A3B-Instruct' },
  zhipu: {
    owner: 'zhipu',
    ids: `glm-4.7 glm-4.6 glm-4.6v glm-4.6v-flash glm-4.6v-flashx glm-4.5 glm-4.5-x glm-4.5-air glm-4.5-airx
      glm-4.5-flash glm-4.5v glm-z1-air glm-z1-airx cogview-3-flash cogview-4-250304 glm-4-long glm-4-plus
      glm-4-air-250414 glm-4-airx glm-4-flashx glm-4v glm-4v-flash glm-4v-plus-0111 glm-4.1v-thinking-flash
      glm-4-alltools embedding-3`
  }
}

/** What the user is told when a provider is not set up far enough to be asked for its models. */
const NOT_SET_UP = {
  vertexAI: 'VertexAI is not configured. Please configure project, location and service account credentials.',
  vertexSettings: 'Vertex AI settings are not configured',
  awsRegion: 'AWS region is required. Please configure AWS region in settings.',
  awsKeys: 'AWS credentials are required. Please configure Access Key ID and Secret Access Key.',
  awsApiKey: 'AWS Bedrock API Key is required. Please configure API Key in settings.'
}

const OPENROUTER_EMBEDDINGS_BASE = 'https://openrouter.ai/api/v1/embeddings'
const GITHUB_CATALOG_BASE = 'https://models.github.ai/catalog/'
const IN_BROWSER = { dangerouslyAllowBrowser: true } as const

/** Plain OpenAI-style records for `ids`, all stamped with the same creation time. */
function stamped(owner: string, ids: string[]): SdkModel[] {
  const at = Date.now()
  return ids.map((id) => ({ id, object: 'model' as const, owned_by: owner, created: at }))
}

const fixedList = ({ owner, ids }: { owner: string; ids: string }) => stamped(owner, ids.split(/\s+/).filter(Boolean))

const trimmedIds = <T extends ModelRecord>(records: T[]): T[] => {
  for (const record of records as ModelRecord[]) if (typeof record.id === 'string') record.id = record.id.trim()
  return records
}

const supportedOnly = <T extends ModelRecord>(records: T[]): T[] =>
  records.filter((record) => isSupportedModel(record as any))

// ---------------------------------------------------------------------------------------------
// OpenAI-style endpoints
// ---------------------------------------------------------------------------------------------

/** App headers, the provider's key and its own extra headers, after any `first` headers. */
function appHeaders(provider: Provider, first: Record<string, string> = {}): Record<string, string> {
  return Object.assign({}, first, defaultAppHeaders(), { 'X-Api-Key': provider.apiKey }, provider.extra_headers)
}

/**
 * The key and headers chat requests to this provider use: the login token for managed EasyIdea
 * providers, the Copilot token.
 */
async function credentialsFor(provider: Provider): Promise<{ apiKey: string; headers: Record<string, string> }> {
  const headers: Record<string, string> = { ...appHeaders(provider) }
  let apiKey = provider.apiKey
  if (provider.easyideaMode === 'enterprise') {
    apiKey = getStoredAccessToken() || ''
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`
  }
  if (provider.id !== 'copilot') return { apiKey, headers }
  const { token } = await window.api.copilot.getToken(store.getState().copilot.defaultHeaders)
  return { apiKey: token, headers: { ...headers, ...COPILOT_DEFAULT_HEADERS } }
}

/** An OpenAI SDK client (Azure's for Azure OpenAI) set up the way chat requests are. */
async function openAiClient(provider: Provider): Promise<OpenAI> {
  const { apiKey, headers } = await credentialsFor(provider)
  if (provider.id === 'azure-openai' || provider.type === 'azure-openai') {
    const endpoint = provider.apiHost.replace(/\/+$/, '').replace(/\/openai(?:\/v1)?$/i, '')
    return new AzureOpenAI({ ...IN_BROWSER, apiKey, apiVersion: provider.apiVersion, endpoint })
  }
  return new OpenAI({ ...IN_BROWSER, apiKey, baseURL: provider.apiHost, defaultHeaders: headers })
}

/** `data` of an OpenAI-style list response, or the body itself when the server sends a bare array. */
const entriesOf = (body: unknown): ModelRecord[] => {
  if (Array.isArray(body)) return body
  const data = (body as { data?: unknown } | null)?.data
  return Array.isArray(data) ? data : []
}

/** The supported models of a plain `/models` listing, ids trimmed. */
const plainListing = async (client: OpenAI) =>
  supportedOnly(trimmedIds(entriesOf(await client.get('/models')))) as SdkModel[]

/** Ollama's native tag list, read from the server root (without /v1 or /api). */
async function listOllamaTags(provider: Provider): Promise<SdkModel[]> {
  const root = withoutTrailingSlash(provider.apiHost).replace(/(?:\/api)?(?:\/v1)?$/, '')
  const headers = appHeaders(provider, { Authorization: `Bearer ${provider.apiKey}` })
  const reply = await fetch(`${root}/api/tags`, { headers })
  if (!reply.ok) throw new Error(`Ollama server returned ${reply.status} ${reply.statusText}`)
  const { models } = (await reply.json()) ?? {}
  if (!Array.isArray(models)) throw new Error('Invalid response from Ollama API: missing models array')
  return models.map(({ name }: { name: string }) => ({ id: name, object: 'model', owned_by: 'ollama' })) as SdkModel[]
}

const ppioEntry = (entry: ModelRecord) => ({
  id: entry.id || entry.name,
  description: entry.description || entry.display_name || entry.summary,
  object: 'model',
  owned_by: entry.owned_by || entry.publisher || entry.organization || 'ppio',
  created: entry.created || Date.now()
})

/** Providers whose OpenAI-style listing differs from a plain `/models`. */
const SPECIAL_LISTINGS = new Map<string, (client: OpenAI, provider: Provider) => Promise<SdkModel[]>>([
  [
    // chat models and embedding models live behind two list endpoints; a later duplicate wins
    'openrouter',
    async (client) => {
      const embeddings = client.withOptions({ baseURL: OPENROUTER_EMBEDDINGS_BASE })
      const bodies = await Promise.all([client.get('/models'), embeddings.get('/models')])
      const byId = new Map(bodies.flatMap(entriesOf).map((entry) => [entry.id, entry] as const))
      return supportedOnly([...byId.values()]) as SdkModel[]
    }
  ],
  [
    // the catalog has its own host and answers with a bare array
    'github',
    async (client) => {
      const catalog = entriesOf(await client.withOptions({ baseURL: GITHUB_CATALOG_BASE }).get('/models'))
      const toModel = (m: ModelRecord) => ({ id: m.id, description: m.summary, object: 'model', owned_by: m.publisher })
      return supportedOnly(catalog.map(toModel)) as SdkModel[]
    }
  ],
  [
    'together',
    async (client) => {
      const toModel = (m: ModelRecord) => ({
        id: m.id,
        description: m.display_name,
        object: 'model',
        owned_by: m.organization
      })
      return entriesOf(await client.get('/models')).map(toModel) as SdkModel[]
    }
  ],
  [
    // chat, embedding and reranker models are listed separately
    'ppio',
    async (client) => {
      const paths = ['/models', '/models?model_type=embedding', '/models?model_type=reranker']
      const listed = (await Promise.all(paths.map((path) => client.get(path)))).flatMap(entriesOf)
      return supportedOnly(trimmedIds(listed.map(ppioEntry))) as SdkModel[]
    }
  ],
  [
    // OpenVINO Model Server reports its models in /v1/config with per-version states
    'ovms',
    async (client, provider) => {
      const baseURL = formatApiHost(withoutTrailingApiVersion(provider.apiHost), true, 'v1')
      const config = ((await client.withOptions({ baseURL }).get('/config')) ?? {}) as Record<string, any>
      const available = (name: string) =>
        config[name]?.model_version_status?.some((version: { state?: string }) => version?.state === 'AVAILABLE')
      return supportedOnly(stamped('ovms', Object.keys(config).filter(available)))
    }
  ]
])

async function listOpenAiStyle(provider: Provider): Promise<SdkModel[]> {
  if (isOllamaProvider(provider)) return listOllamaTags(provider)
  const client = await openAiClient(provider)
  const special = SPECIAL_LISTINGS.get(provider.id)
  return special ? special(client, provider) : plainListing(client)
}

async function listNewApi(provider: Provider): Promise<SdkModel[]> {
  return plainListing(await openAiClient(provider))
}

// ---------------------------------------------------------------------------------------------
// Other families
// ---------------------------------------------------------------------------------------------

async function listAnthropic(provider: Provider): Promise<SdkModel[]> {
  // the base URL already ends with the API version, so ask for /models directly
  const page = await getSdkClient(provider).models.list({ path: '/models' } as never)
  return page.data
}

/** Every page of a Gemini model listing. */
async function collectGeminiModels(client: GoogleGenAI): Promise<SdkModel[]> {
  const found: SdkModel[] = []
  for await (const entry of await client.models.list()) found.push(entry)
  return found
}

const geminiApiVersion = (provider: Provider): string =>
  provider.isVertex ? 'v1' : getTrailingApiVersion(provider.apiHost || '') || ''

async function listGemini(provider: Provider): Promise<SdkModel[]> {
  const apiVersion = geminiApiVersion(provider)
  const baseUrl = withoutTrailingApiVersion(provider.apiHost)
  const httpOptions = { baseUrl, apiVersion, headers: { ...provider.extra_headers } }
  return collectGeminiModels(new GoogleGenAI({ vertexai: false, apiKey: provider.apiKey, apiVersion, httpOptions }))
}

async function listVertex(provider: Provider): Promise<SdkModel[]> {
  if (!isVertexAIConfigured()) throw new Error(NOT_SET_UP.vertexAI)
  // an adapted provider already carries the credentials; a stored one gets the app's Vertex settings
  const vertex = isVertexProvider(provider) && provider.googleCredentials ? provider : createVertexProvider(provider)
  const { project, location } = vertex
  const { privateKey, clientEmail } = vertex.googleCredentials
  if (!privateKey || !clientEmail || !project || !location) throw new Error(NOT_SET_UP.vertexSettings)
  const serviceAccount = { privateKey, clientEmail }
  const headers = await window.api.vertexAI.getAuthHeaders({ projectId: project, serviceAccount })
  const baseUrl = provider.apiHost.replace(/\/v1\/?$/, '') || undefined
  const httpOptions = { apiVersion: geminiApiVersion(provider), headers, baseUrl }
  return collectGeminiModels(new GoogleGenAI({ vertexai: true, project, location, httpOptions }))
}

/** A Bedrock client signed with IAM keys or with a Bedrock API key, per the AWS settings. */
function bedrockClient(): BedrockClient {
  const region = bedrockSettings.getAwsBedrockRegion()
  if (!region) throw new Error(NOT_SET_UP.awsRegion)
  if (bedrockSettings.getAwsBedrockAuthType() !== 'iam') {
    const token = bedrockSettings.getAwsBedrockApiKey()
    if (!token) throw new Error(NOT_SET_UP.awsApiKey)
    return new BedrockClient({ region, token: { token }, authSchemePreference: ['httpBearerAuth'] })
  }
  const credentials = {
    accessKeyId: bedrockSettings.getAwsBedrockAccessKeyId(),
    secretAccessKey: bedrockSettings.getAwsBedrockSecretAccessKey()
  }
  if (!credentials.accessKeyId || !credentials.secretAccessKey) throw new Error(NOT_SET_UP.awsKeys)
  return new BedrockClient({ region, credentials })
}

/** One Bedrock entry; `profile` marks an inference profile and carries its ids. */
function bedrockEntry(
  providerId: string,
  [id, name, description, owner, group]: [string, string, string, string, string],
  profile?: { inferenceProfileId?: string; inferenceProfileArn: string }
): ModelRecord {
  const entry = { id, name, display_name: name, description, owned_by: owner, provider: providerId, group }
  return { ...entry, isInferenceProfile: Boolean(profile), ...profile }
}

/** On-demand text models plus the account's inference profiles. */
async function listBedrock(provider: Provider): Promise<SdkModel[]> {
  const client = bedrockClient()
  const [foundation, profiles] = await Promise.all([
    client.send(new ListFoundationModelsCommand({ byInferenceType: 'ON_DEMAND', byOutputModality: 'TEXT' })),
    client.send(new ListInferenceProfilesCommand({}))
  ])
  const onDemand = (foundation.modelSummaries ?? []).flatMap(({ modelId, modelName, providerName }) => {
    if (!modelId || !modelName) return []
    const owner = providerName || 'AWS'
    return [bedrockEntry(provider.id, [modelId, modelName, `${owner} - ${modelName}`, owner, 'AWS Bedrock'])]
  })
  const inferenceProfiles = (profiles.inferenceProfileSummaries ?? []).flatMap((summary) => {
    const { inferenceProfileArn: arn, inferenceProfileName: title, inferenceProfileId } = summary
    if (!arn || !title) return []
    const fields: [string, string, string, string, string] = [
      arn,
      `${title} (Profile)`,
      `AWS Inference Profile - ${title}`,
      'AWS',
      'AWS Bedrock Profiles'
    ]
    return [bedrockEntry(provider.id, fields, { inferenceProfileId, inferenceProfileArn: arn })]
  })
  return [...onDemand, ...inferenceProfiles] as SdkModel[]
}

/**
 * Special providers, in the order chat routing checks them; the rest go by provider type.
 * Imported helpers are only touched when a list is asked for, never while the module loads
 * (tests mock @renderer/utils/provider partially).
 */
const BY_PROVIDER: ReadonlyArray<readonly [(provider: Provider) => boolean, Lister]> = [
  [(p) => p.id === 'easyidea', async () => fixedList(FIXED_LISTS.easyidea)],
  [(p) => p.id === 'aihubmix', listOpenAiStyle],
  [(p) => isNewApiProvider(p), listNewApi],
  [(p) => p.id === 'ppio', listOpenAiStyle],
  [(p) => p.id === 'zhipu', async () => fixedList(FIXED_LISTS.zhipu)],
  [(p) => p.id === 'ovms', listOpenAiStyle]
]

const BY_TYPE = new Map<string, Lister>([
  ['gemini', listGemini],
  ['vertexai', listVertex],
  ['anthropic', listAnthropic],
  ['aws-bedrock', listBedrock]
])

/**
 * Lists the models `provider` offers. `provider` is expected to be adapted already (formatted
 * API host, a single API key).
 */
export async function listProviderModels(provider: Provider): Promise<SdkModel[]> {
  const special = BY_PROVIDER.find(([matches]) => matches(provider))
  const lister = special ? special[1] : (BY_TYPE.get(provider.type) ?? listOpenAiStyle)
  return lister(provider)
}
