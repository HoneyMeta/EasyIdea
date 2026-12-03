import { experimental_generateImage, generateText, streamText } from 'ai'

import type { ProviderId } from '../providers'

/** The params of the three AI SDK calls, as the SDK defines them. */
export type StreamTextParams = Parameters<typeof streamText>[0]
export type GenerateTextParams = Parameters<typeof generateText>[0]
export type GenerateImageParams = Parameters<typeof experimental_generateImage>[0]

/** Which kind of model a call needs, as named in its errors. */
type ModelKind = 'model' | 'image model'

/**
 * The model object of a call. A model given by name cannot be looked up here (the caller creates the model
 * from its provider), and a call without a model cannot run.
 */
function modelOf<Model>(model: Model | string | undefined, kind: ModelKind): Model {
  if (typeof model === 'string') throw new Error(`Failed to resolve ${kind}: ${model}`)
  if (!model) throw new Error(`${kind[0].toUpperCase()}${kind.slice(1)} resolution failed: no model available`)
  return model
}

/**
 * Makes AI SDK calls for one provider. The calls go to the SDK as they are; the model object carries its
 * provider and settings, so the executor only checks that there is one. Every method returns a promise, and
 * a call that cannot start rejects it.
 */
export class RuntimeExecutor<T extends ProviderId> {
  constructor(
    readonly providerId: T,
    readonly providerSettings: Record<string, any>
  ) {}

  /** Starts a stream. A transform the call brings (`experimental_transform`) is applied by the SDK. */
  async streamText(params: StreamTextParams): Promise<ReturnType<typeof streamText>> {
    const model = modelOf(params.model, 'model')
    return streamText({ ...params, model, experimental_transform: params.experimental_transform })
  }

  async generateText(params: GenerateTextParams): ReturnType<typeof generateText> {
    return generateText({ ...params, model: modelOf(params.model, 'model') })
  }

  async generateImage(params: GenerateImageParams): ReturnType<typeof experimental_generateImage> {
    return experimental_generateImage({ ...params, model: modelOf(params.model, 'image model') })
  }
}
