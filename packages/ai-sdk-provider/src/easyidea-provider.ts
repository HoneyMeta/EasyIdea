/**
 * An AI SDK provider for EasyIdea's hosted models.
 *
 * One API key reaches all of them. The server speaks the OpenAI APIs under `baseURL`, the Anthropic Messages API
 * under `anthropicBaseURL` and the Gemini API under `geminiBaseURL`, so each model is built from the matching
 * AI SDK model class. Which one a language model uses follows `endpointType` when it is set, and otherwise the
 * model id (`anthropic/...`, `google/...`, anything else is OpenAI).
 *
 * The requests (URLs, headers, bodies) are what the EasyIdea server expects; src/__tests__/requests.test.ts
 * records them.
 */
import { AnthropicMessagesLanguageModel } from '@ai-sdk/anthropic/internal'
import { GoogleGenerativeAILanguageModel } from '@ai-sdk/google/internal'
import type { OpenAIProviderSettings } from '@ai-sdk/openai'
import * as openai from '@ai-sdk/openai/internal'
import { OpenAICompatibleChatLanguageModel } from '@ai-sdk/openai-compatible'
import type * as Spec from '@ai-sdk/provider'
import { type FetchFunction, loadApiKey, withoutTrailingSlash } from '@ai-sdk/provider-utils'

export const EASYIDEA_PROVIDER_NAME = 'easyidea' as const
export const DEFAULT_EASYIDEA_BASE_URL = 'https://officialsite.honeymeta.com/v1'
export const DEFAULT_EASYIDEA_ANTHROPIC_BASE_URL = 'https://officialsite.honeymeta.com/v1'
export const DEFAULT_EASYIDEA_GEMINI_BASE_URL = 'https://officialsite.honeymeta.com/v1beta/models'

type HeaderMap = Record<string, string | undefined>

/**
 * The API that languageModel() uses: 'anthropic', 'gemini', 'openai' (Chat Completions) or 'openai-response'
 * (Responses). 'image-generation' and 'jina-rerank' also mean Responses.
 */
export type EasyIdeaEndpointType =
  | 'openai'
  | 'openai-response'
  | 'anthropic'
  | 'gemini'
  | 'image-generation'
  | 'jina-rerank'

export interface EasyIdeaProviderSettings {
  /** The API key. Without it the key is read from the EASYIDEA_API_KEY environment variable, at request time. */
  apiKey?: string
  /** A fetch to use instead of the global one. */
  fetch?: FetchFunction
  /** Base URL of the OpenAI-style endpoints. Default: DEFAULT_EASYIDEA_BASE_URL. */
  baseURL?: string
  /** Base URL of the Anthropic-style endpoint. Default: DEFAULT_EASYIDEA_ANTHROPIC_BASE_URL. */
  anthropicBaseURL?: string
  /** Base URL of the Gemini-style endpoint. Default: DEFAULT_EASYIDEA_GEMINI_BASE_URL. */
  geminiBaseURL?: string
  /** Extra headers for every request, or a function that returns them for each request. */
  headers?: HeaderMap | (() => HeaderMap)
  endpointType?: EasyIdeaEndpointType
}

/** A model factory; `settings.headers` (where a factory takes settings) are added to that model's requests. */
type ModelFactory<Model> = (modelId: string, settings?: OpenAIProviderSettings) => Model
type PlainModelFactory<Model> = (modelId: string) => Model

export interface EasyIdeaProvider extends Spec.ProviderV2 {
  /** Same as languageModel(). */
  (modelId: string, settings?: OpenAIProviderSettings): Spec.LanguageModelV2
  languageModel: ModelFactory<Spec.LanguageModelV2>
  /** Always the Chat Completions API. */
  chat: ModelFactory<Spec.LanguageModelV2>
  /** Always the Responses API. */
  responses: PlainModelFactory<Spec.LanguageModelV2>
  completion: ModelFactory<Spec.LanguageModelV2>
  embedding: ModelFactory<Spec.EmbeddingModelV2<string>>
  textEmbedding: ModelFactory<Spec.EmbeddingModelV2<string>>
  textEmbeddingModel: ModelFactory<Spec.EmbeddingModelV2<string>>
  image: ModelFactory<Spec.ImageModelV2>
  imageModel: ModelFactory<Spec.ImageModelV2>
  transcription: PlainModelFactory<Spec.TranscriptionModelV2>
  transcriptionModel: PlainModelFactory<Spec.TranscriptionModelV2>
  speech: PlainModelFactory<Spec.SpeechModelV2>
  speechModel: PlainModelFactory<Spec.SpeechModelV2>
}

/**
 * The chat endpoint rejects a `tool_choice` that comes with an empty `tools` list. The AI SDK sends that pair
 * when every tool of a request is provider-defined, so the choice is taken out before the request goes out.
 */
function withoutOrphanToolChoice(next?: FetchFunction): FetchFunction {
  return async (input, init) => {
    if (init?.body) {
      try {
        const { tool_choice: toolChoice, ...rest } = JSON.parse(init.body as string)
        if (Array.isArray(rest.tools) && rest.tools.length === 0 && toolChoice) init.body = JSON.stringify(rest)
      } catch {
        // not a JSON body: send it as it is
      }
    }
    return (next ?? globalThis.fetch)(input, init)
  }
}

/** The key from an `Authorization: Bearer <key>` header, for the APIs that want it in a header of their own. */
const keyFromAuthorization = (authorization?: string) =>
  authorization ? authorization.replace(/^Bearer\s+/i, '') : undefined

/** Which upstream API a model id without an endpoint type goes to. */
function apiForModelId(modelId: string): EasyIdeaEndpointType {
  if (/^anthropic\//i.test(modelId)) return 'anthropic'
  if (/^google\//i.test(modelId)) return 'gemini'
  return 'openai-response'
}

export function createEasyIdea(options: EasyIdeaProviderSettings = {}): EasyIdeaProvider {
  const { endpointType, fetch } = options
  const urls = {
    openai: options.baseURL ?? DEFAULT_EASYIDEA_BASE_URL,
    anthropic: options.anthropicBaseURL ?? DEFAULT_EASYIDEA_ANTHROPIC_BASE_URL,
    gemini: options.geminiBaseURL ?? DEFAULT_EASYIDEA_GEMINI_BASE_URL
  }

  // Everything below is read per request, so a changed key or header function takes effect at once.
  const bearer = () =>
    `Bearer ${loadApiKey({ apiKey: options.apiKey, environmentVariableName: 'EASYIDEA_API_KEY', description: 'EasyIdea' })}`
  const extraHeaders = (): HeaderMap =>
    typeof options.headers === 'function' ? { ...options.headers() } : { ...options.headers }
  const authHeaders = (): HeaderMap => ({ Authorization: bearer(), ...extraHeaders() })
  const jsonHeaders = (): HeaderMap => ({
    Authorization: bearer(),
    'Content-Type': 'application/json',
    ...extraHeaders()
  })
  /** The JSON headers plus the API key once more, under the header name that API expects. */
  const keyedHeaders = (keyHeader: string) => (): HeaderMap => {
    const headers = jsonHeaders()
    return { ...headers, [keyHeader]: keyFromAuthorization(headers.Authorization) }
  }
  /** The JSON headers plus the headers given when the model was created. */
  const modelHeaders = (settings?: OpenAIProviderSettings) => (): HeaderMap => ({
    ...jsonHeaders(),
    ...settings?.headers
  })

  /** The config of the OpenAI-style model classes; `kind` ends up in model.provider. */
  const openAIStyle = (kind: string, headers: () => HeaderMap) => ({
    provider: `${EASYIDEA_PROVIDER_NAME}.${kind}`,
    url: ({ path }: { path: string; modelId: string }) => `${withoutTrailingSlash(urls.openai)}${path}`,
    headers,
    fetch
  })

  const anthropicConfig = {
    provider: `${EASYIDEA_PROVIDER_NAME}.anthropic`,
    baseURL: urls.anthropic,
    headers: keyedHeaders('x-api-key'),
    fetch,
    supportedUrls: () => ({ 'image/*': [/^https?:\/\/.*$/] })
  }
  const geminiConfig = {
    provider: `${EASYIDEA_PROVIDER_NAME}.google`,
    baseURL: urls.gemini,
    headers: keyedHeaders('x-goog-api-key'),
    fetch,
    generateId: () => `${EASYIDEA_PROVIDER_NAME}-${Date.now()}`,
    // Gemini gets every file inline
    supportedUrls: () => ({})
  }

  const chat: ModelFactory<Spec.LanguageModelV2> = (modelId, settings) =>
    new OpenAICompatibleChatLanguageModel(modelId, {
      ...openAIStyle('openai-chat', modelHeaders(settings)),
      fetch: withoutOrphanToolChoice(fetch)
    })

  const languageModel: ModelFactory<Spec.LanguageModelV2> = (modelId, settings) => {
    switch (endpointType || apiForModelId(modelId)) {
      case 'anthropic':
        return new AnthropicMessagesLanguageModel(modelId, anthropicConfig)
      case 'gemini':
        return new GoogleGenerativeAILanguageModel(modelId, geminiConfig)
      case 'openai':
        // the model settings are not applied on this path
        return chat(modelId)
      default:
        return new openai.OpenAIResponsesLanguageModel(modelId, openAIStyle('openai', modelHeaders(settings)))
    }
  }

  const embedding: ModelFactory<Spec.EmbeddingModelV2<string>> = (modelId, settings) =>
    new openai.OpenAIEmbeddingModel(modelId, openAIStyle('embeddings', modelHeaders(settings)))
  const image: ModelFactory<Spec.ImageModelV2> = (modelId, settings) =>
    new openai.OpenAIImageModel(modelId, openAIStyle('image', modelHeaders(settings)))
  // audio uploads are multipart, so no JSON content type here
  const transcription = (modelId: string) =>
    new openai.OpenAITranscriptionModel(modelId, openAIStyle('transcription', authHeaders))
  const speech = (modelId: string) => new openai.OpenAISpeechModel(modelId, openAIStyle('speech', jsonHeaders))

  const provider = function (modelId: string, settings?: OpenAIProviderSettings) {
    if (new.target) throw new Error('EasyIdea provider function cannot be called with the new keyword.')
    return languageModel(modelId, settings)
  } as EasyIdeaProvider

  return Object.assign(provider, {
    languageModel,
    chat,
    responses: (modelId: string) =>
      new openai.OpenAIResponsesLanguageModel(modelId, openAIStyle('responses', jsonHeaders)),
    completion: (modelId: string, settings?: OpenAIProviderSettings) =>
      new openai.OpenAICompletionLanguageModel(modelId, openAIStyle('completion', modelHeaders(settings))),
    embedding,
    textEmbedding: embedding,
    textEmbeddingModel: embedding,
    image,
    imageModel: image,
    transcription,
    transcriptionModel: transcription,
    speech,
    speechModel: speech
  })
}

/** A provider with the default settings; its key comes from EASYIDEA_API_KEY. */
export const easyIdea = createEasyIdea()
