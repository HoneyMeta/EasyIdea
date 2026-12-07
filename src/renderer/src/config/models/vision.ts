/** Image input (vision) and image output (generation, editing) capabilities. */
import { getProviderByModel } from '@renderer/services/AssistantService'
import type { Model } from '@renderer/types'
import {
  EDITS_IMAGES,
  GEMINI_3_PRO_IMAGE,
  GEMINI_IMAGE,
  isVisionModel as sharedIsVisionModel
} from '@shared/config/modelCapabilities'

import { isEmbeddingModel, isRerankModel } from './embedding'
import { anyPattern, baseId } from './matching'
import { isFunctionCallingModel } from './tooluse'

/** A list written as words: one regular expression source per whitespace-separated word. */
const words = (text: string): string[] => text.trim().split(/\s+/)

/**
 * Models that only make images (no chat): they go to the image API and are left out of the
 * reasoning, web search and tool choices.
 */
const IMAGE_ONLY: string[] = words(`
  dall-e(?:-[\\w-]+)? gpt-image(?:-[\\w-]+)? grok-2-image(?:-[\\w-]+)? imagen(?:-[\\w-]+)? flux(?:-[\\w-]+)?
  stable-?diffusion(?:-[\\w-]+)? stabilityai(?:-[\\w-]+)? sd-[\\w-]+ sdxl(?:-[\\w-]+)? cogview(?:-[\\w-]+)?
  qwen-image(?:-[\\w-]+)? janus(?:-[\\w-]+)? midjourney(?:-[\\w-]+)? mj-[\\w-]+ z-image(?:-[\\w-]+)?
  longcat-image(?:-[\\w-]+)? hunyuanimage(?:-[\\w-]+)? seedream(?:-[\\w-]+)? kandinsky(?:-[\\w-]+)?
`)
const IMAGE_ONLY_NAMES = anyPattern(IMAGE_ONLY)

/** OpenAI models that make images through the image tool of the Responses API. */
const OPENAI_IMAGE_TOOL = ['o3', 'gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-mini', 'gpt-4.1-nano', 'gpt-5']
const OPENAI_MAKES_IMAGES = anyPattern([...OPENAI_IMAGE_TOOL, 'gpt-image-1'])

/** Models that make images in a chat reply. */
const CHAT_IMAGE_NAMES = anyPattern([
  'gemini-2.0-flash-exp(?:-[\\w-]+)?',
  ...GEMINI_IMAGE,
  GEMINI_3_PRO_IMAGE,
  ...IMAGE_ONLY
])
const MODERN_CHAT_IMAGE_NAMES = anyPattern([GEMINI_3_PRO_IMAGE])

/** Image-only models: by endpoint type when one is set (or the only one listed), else by name. */
export const isDedicatedImageModel = (m: Model): boolean => {
  if (!m) return false
  if (m.endpoint_type) return m.endpoint_type === 'image-generation' || IMAGE_ONLY_NAMES.test(baseId(m))
  const listed = m.supported_endpoint_types
  return listed?.length === 1 ? listed[0] === 'image-generation' : IMAGE_ONLY_NAMES.test(baseId(m))
}

export const isDedicatedImageGenerationModel: (m: Model) => boolean = isDedicatedImageModel
export const isTextToImageModel: (m: Model) => boolean = isDedicatedImageModel

/** Models that can make images in a conversation (with OpenAI's Responses API, also its image tool models). */
export const isGenerateImageModel = (m: Model): boolean => {
  if (!m || isEmbeddingModel(m) || isRerankModel(m)) return false
  const at = getProviderByModel(m)
  if (!at) return false
  const id = baseId(m)
  return CHAT_IMAGE_NAMES.test(id) || (at.type === 'openai-response' && OPENAI_MAKES_IMAGES.test(id))
}

/** Image models that cannot also call tools, so images are their only output. */
export const isPureGenerateImageModel = (m: Model): boolean => {
  const makesImages = isGenerateImageModel(m) || isTextToImageModel(m)
  if (!makesImages || isFunctionCallingModel(m)) return false
  const id = baseId(m)
  if (CHAT_IMAGE_NAMES.test(id) && !MODERN_CHAT_IMAGE_NAMES.test(id)) return true
  return !OPENAI_IMAGE_TOOL.some((name) => id.includes(name))
}

export const isImageEnhancementModel = (m: Model): boolean => EDITS_IMAGES.test(baseId(m))

/**
 * Models that accept images, by the user's choice or the name (Doubao: also the display name). The engine
 * decides whether to send a model images by the same rule: see @shared/config/modelCapabilities.
 */
export const isVisionModel = (m: Model): boolean => sharedIsVisionModel(m)
