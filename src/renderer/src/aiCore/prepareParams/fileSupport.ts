/**
 * Which files a model can take natively (as file parts) and how large they may be. The answer depends
 * on the model's name and on the AI SDK provider its provider maps to.
 */
import { isVisionModel } from '@renderer/config/models'
import { getProviderByModel } from '@renderer/services/AssistantService'
import type { FileType, Model } from '@renderer/types'
import { FILE_TYPE } from '@renderer/types'

import { getAiSdkProviderId } from '../provider/factory'

const MB = 1024 * 1024

/** AI SDK providers of the Gemini API family. */
export const GEMINI_FAMILY = ['google', 'google-generative-ai', 'google-vertex']

/** AI SDK providers whose APIs read PDFs. */
const PDF_READERS = ['openai', 'azure-openai', 'anthropic', ...GEMINI_FAMILY, 'bedrock', 'amazon-bedrock']

/** DashScope's long-document models take files through an upload. */
const isLongDocumentModel = (model: Model) => ['qwen-long', 'qwen-doc'].some((name) => model.name.includes(name))

const sdkIdOfModel = (model: Model) => getAiSdkProviderId(getProviderByModel(model))

/** PDFs as file parts: long-document models, or a provider whose API reads PDFs. */
export const readsPdfs = (model: Model) => isLongDocumentModel(model) || PDF_READERS.includes(sdkIdOfModel(model))

/** Images as file parts: vision models. */
export const readsImages = (model: Model) => isVisionModel(model)

/** Files beyond the size limit can be uploaded first (Gemini File API, DashScope long documents). */
export const takesUploads = (model: Model) => isLongDocumentModel(model) || GEMINI_FAMILY.includes(sdkIdOfModel(model))

/**
 * Largest file sent inline: 32 MB documents for Anthropic, 20 MB for the Gemini family, nothing for
 * DashScope long-document models (always uploaded), no limit otherwise.
 */
export function inlineSizeLimit(model: Model, fileType: FileType): number {
  const sdkId = sdkIdOfModel(model)
  if (sdkId === 'anthropic' && fileType === FILE_TYPE.DOCUMENT) return 32 * MB
  if (GEMINI_FAMILY.includes(sdkId)) return 20 * MB
  return sdkId === 'dashscope' && takesUploads(model) ? 0 : Infinity
}
