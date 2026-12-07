/**
 * The direct model calls EasyIdea makes outside OpenCode chat: the API check, prompt input
 * optimisation, the selection explainer, the mind map's filing and restructuring, image generation,
 * model lists and the embedding check.
 * They go through ai-core's executor and the Vercel AI SDK; chat itself runs in OpenCode.
 * Callers import the default export (as AiProviderNew) and ModernAiProviderConfig.
 */
import { createExecutor } from '@easyidea/ai-core'
import { loggerService } from '@logger'
import { supportsIncrementalTextDelta } from '@renderer/config/models/utils'
import { normalizeGatewayModels, normalizeSdkModels } from '@renderer/services/models/ModelAdapter'
import type {
  Assistant,
  GenerateImageParams,
  McpMode,
  MCPTool,
  Message,
  Model,
  ProjectModuleKey
} from '@renderer/types'
import { type Provider, SystemProviderIds } from '@renderer/types'
import type { AiSdkModel, StreamTextParams } from '@renderer/types/aiCoreTypes'
import type { Chunk } from '@renderer/types/chunk'
import { SUPPORTED_IMAGE_ENDPOINT_LIST } from '@renderer/utils'
import { embed, gateway, type ImageModel, type Provider as AiSdkProvider, wrapLanguageModel } from 'ai'

import StreamChunkRelay from './chunk/AiSdkToChunkAdapter'
import { reasoningTagMiddlewares } from './middleware/reasoningTags'
import { createAiSdkProvider } from './provider/factory'
import { listProviderModels } from './provider/modelList'
import * as setup from './provider/providerConfig'
import type { AiSdkConfig } from './types'

const log = loggerService.withContext('ModernAiProvider')

/* What a caller says about one completion. The fields form a contract with the callers and are all
 * kept; the feature switches are off in every call today and change nothing in the request. */
type CallSwitches = { enableReasoning: boolean; isPromptToolUse: boolean; isSupportedToolUse: boolean }
type MoreSwitches = { enableWebSearch: boolean; enableGenerateImage: boolean; enableUrlContext: boolean }
type CallTools = { mcpMode?: McpMode; mcpTools?: MCPTool[]; uiMessages?: Message[] }
type CallParties = { assistant: Assistant; model?: Model; provider?: Provider; isImageGenerationEndpoint: boolean }
type CallPlace = { callType: string; topicId?: string; surface?: 'assistant' | 'research-claw' }
type CallOutput = { streamOutput: boolean; onChunk?: (chunk: Chunk) => void; abortSignal?: AbortSignal }

export type ModernAiProviderConfig = CallSwitches &
  MoreSwitches &
  CallTools &
  CallParties &
  CallPlace &
  CallOutput & { moduleKey?: ProjectModuleKey }

/** What a completion hands back: the final text. Streaming output goes through `onChunk`. */
export type CompletionsResult = { getText: () => string }

/** A completion that finishes without visible output is asked once more. */
const ATTEMPTS_FOR_EMPTY_ANSWERS = 2

const isModel = (value: Model | Provider): value is Model => typeof (value as Model).provider === 'string'

const endsInImageEndpoint = (config: AiSdkConfig) =>
  (SUPPORTED_IMAGE_ENDPOINT_LIST as readonly string[]).includes(
    (config.options as { endpoint?: string }).endpoint ?? ''
  )

class DirectModelClient {
  private readonly provider: Provider
  private readonly model?: Model
  private sdkConfig?: AiSdkConfig
  private sdkProvider: AiSdkProvider | null = null

  /**
   * `target` is a model, with its provider (or the model's own provider), adapted for the model; the AI
   * SDK config is built at once and throws for Vertex AI without its setup. Or `target` is a provider
   * alone, for model lists and other calls that need no model.
   */
  constructor(target: Model | Provider, provider?: Provider) {
    if (!isModel(target)) {
      this.provider = setup.adaptProvider({ provider: target })
      return
    }
    this.model = target
    this.provider = provider ? setup.adaptProvider({ provider, model: target }) : setup.getActualProvider(target)
    this.sdkConfig = setup.providerToAiSdkConfig(this.provider, target)
  }

  /** The provider as the requests use it. */
  getActualProvider = () => this.provider

  private async ensureSdkProvider(config: AiSdkConfig): Promise<AiSdkProvider> {
    this.sdkProvider ??= await createAiSdkProvider(config)
    if (!this.sdkProvider) throw new Error('Local provider not created')
    return this.sdkProvider
  }

  /**
   * Streams one completion of `modelId`. Chunks go to `call.onChunk`; the result holds the final text.
   * A host that ends in an image endpoint cannot answer (except through the AI gateway).
   */
  async completions(modelId: string, params: StreamTextParams, call: ModernAiProviderConfig) {
    if (!this.model) throw new Error('Model is required for completions. Please use constructor with model parameter.')
    this.sdkConfig ??= setup.providerToAiSdkConfig(this.provider, this.model)
    const config = this.sdkConfig
    const imageEndpoint = call.isImageGenerationEndpoint || endsInImageEndpoint(config)

    await setup.prepareSpecialProviderConfig(this.provider, config)
    const sdk = await this.ensureSdkProvider(config)
    const middlewares = reasoningTagMiddlewares(this.provider, call.model)

    let model: AiSdkModel
    if (imageEndpoint) {
      model = sdk.imageModel(modelId)
    } else {
      const language = sdk.languageModel(modelId)
      const wrappable = middlewares.length > 0 && typeof language === 'object'
      model = wrappable ? wrapLanguageModel({ model: language, middleware: middlewares }) : language
    }

    if (imageEndpoint && this.provider.id !== SystemProviderIds.gateway) {
      throw new Error('This provider is configured with an image generation endpoint and cannot answer chat requests.')
    }
    return this.stream(model, params, call, config)
  }

  private async stream(model: AiSdkModel, params: StreamTextParams, call: ModernAiProviderConfig, config: AiSdkConfig) {
    const executor = createExecutor(config.providerId, config.options)
    const runtime = { surface: call.surface, moduleKey: call.moduleKey }
    const context = (params as { experimental_context?: Record<string, unknown> }).experimental_context
    const request = (onChunk?: (chunk: Chunk) => void) =>
      executor.streamText({
        ...params,
        model,
        abortSignal: call.abortSignal,
        experimental_context: { ...context, ...(onChunk ? { onChunk } : {}), easyideaRuntime: runtime }
      } as Parameters<typeof executor.streamText>[0])

    const onChunk = call.onChunk
    if (!onChunk) {
      const result = await request()
      // the text only resolves once the stream has been read
      await result.consumeStream()
      const text = await result.text
      return { getText: () => text } satisfies CompletionsResult
    }

    const accumulate = supportsIncrementalTextDelta(this.model)
    let text = ''
    for (let attempt = 1; attempt <= ATTEMPTS_FOR_EMPTY_ANSWERS; attempt++) {
      const retryLeft = attempt < ATTEMPTS_FOR_EMPTY_ANSWERS
      const relay = new StreamChunkRelay(onChunk, { accumulate })
      text = await relay.processStream(await request(onChunk), { suppressEmptyFinish: retryLeft })
      if (!retryLeft || !relay.didFinishWithoutVisibleOutput() || call.abortSignal?.aborted) break
      const about = { topicId: call.topicId, assistantId: call.assistant.id, surface: call.surface, attempt }
      log.warn('The answer came back empty; asking once more', { ...about, modelId: this.model?.id })
    }
    return { getText: () => text } satisfies CompletionsResult
  }

  /** Models the provider offers, as EasyIdea models (the "fetch models" screens). */
  async models() {
    if (this.provider.id === SystemProviderIds.gateway) {
      const listed = await gateway.getAvailableModels()
      return normalizeGatewayModels(this.provider, listed.models)
    }
    return normalizeSdkModels(this.provider, await listProviderModels(this.provider))
  }

  /** Size of the vector the model returns for a one-word input; the API check of embedding models. */
  async getEmbeddingDimensions(target: Model) {
    const config = this.sdkConfig ?? setup.providerToAiSdkConfig(this.provider, target)
    await setup.prepareSpecialProviderConfig(this.provider, config)
    const sdk = await createAiSdkProvider(config)
    if (!sdk) throw new Error(`No AI SDK provider for ${this.provider.id}`)
    const { embedding } = await embed({ model: sdk.textEmbeddingModel(target.id), value: 'hi' })
    return embedding.length
  }

  /** Generates images and returns them as PNG data URLs (1024x1024 and one image unless asked otherwise). */
  async generateImage({ model, prompt, imageSize, batchSize, signal }: GenerateImageParams): Promise<string[]> {
    if (!setup.isModernSdkSupported(this.provider)) {
      throw new Error(`Image generation is not supported for ${this.provider.id}`)
    }
    const config = this.sdkConfig
    if (!config) throw new Error('Provider config is undefined; cannot proceed with generateImage')
    const sdk = await this.ensureSdkProvider(config)
    const size = (imageSize || '1024x1024') as `${number}x${number}`
    const executor = createExecutor(config.providerId, config.options)
    const { images } = await executor.generateImage({
      model: sdk.imageModel(model) as ImageModel,
      prompt,
      size,
      n: batchSize || 1,
      ...(signal ? { abortSignal: signal } : {})
    })
    const encoded = (images ?? []).filter((image) => 'base64' in image && image.base64)
    return encoded.map((image) => `data:image/png;base64,${image.base64}`)
  }
}

export default DirectModelClient
