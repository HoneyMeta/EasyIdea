import { isNotSupportTextDeltaModel } from '@renderer/config/models/utils'
import { isPureGenerateImageModel } from '@renderer/config/models/vision'
import type { EndpointType, Model, Provider } from '@renderer/types'

/** Whether the provider already lists a model with this id. */
export const isModelInProvider = (provider: Provider, modelId: string): boolean =>
  provider.models.some((candidate) => candidate.id === modelId)

/** A model as it is added to a provider: with the streaming flag its id implies. */
export function prepareModelForProviderAdd(model: Model): Model {
  const streams = !isNotSupportTextDeltaModel(model)
  return { ...model, supported_text_delta: streams }
}

/**
 * The endpoint a New API model is called through: the one it names, image generation for image
 * models, else the first endpoint it supports. Undefined when nothing tells.
 */
export function inferNewApiModelEndpointType(model: Model): EndpointType | undefined {
  if (model.endpoint_type) return model.endpoint_type
  const supported = model.supported_endpoint_types ?? []
  if (supported.includes('image-generation') || isPureGenerateImageModel(model)) return 'image-generation'
  return supported[0]
}

/** A New API model ready to add, or undefined when its endpoint has to be asked for. */
export function prepareNewApiModelForAdd(model: Model): Model | undefined {
  const endpoint = inferNewApiModelEndpointType(model)
  return endpoint ? prepareModelForProviderAdd({ ...model, endpoint_type: endpoint }) : undefined
}

export const isValidNewApiModel = (model: Model): boolean => inferNewApiModelEndpointType(model) !== undefined
