/** Image input (vision) and image output (generation, editing) capabilities. */
import { getProviderByModel } from '@renderer/services/AssistantService'
import type { Model } from '@renderer/types'

import { isEmbeddingModel, isRerankModel } from './embedding'
import { anyPattern, baseId, isDoubaoModel, userChoice } from './matching'
import { isFunctionCallingModel } from './tooluse'

/** A list written as words: one regular expression source per whitespace-separated word. */
const words = (text: string): string[] => text.trim().split(/\s+/)

/** Model names that accept images, by vendor; a name counts as a whole word. */
const SEES_IMAGES: string[] = words(`
  llava moondream minicpm internvl2 pixtral deepseek-vl(?:[\\w-]+)? gemma-3(?:-[\\w-]+) gemma3(?:[-:\\w]+)?
  llama-guard-4(?:-[\\w-]+)? llama-4(?:-[\\w-]+)? vision gemini-1\\.5 gemini-2\\.0 gemini-2\\.5
  gemini-3-(?:flash|pro)(?:-preview)? gemini-(flash|pro|flash-lite)-latest gemini-exp claude-3 claude-haiku-4
  claude-sonnet-4 claude-opus-4 glm-4(?:\\.\\d+)?v(?:-[\\w-]+)? qwen-vl qwen2-vl qwen2.5-vl qwen3-vl
  qwen2.5-omni qwen3-omni(?:-[\\w-]+)? qvq qwen-omni(?:-[\\w-]+)? grok-vision-beta grok-4(?:-[\\w-]+)?
  gpt-4(?:-[\\w-]+) gpt-4.1(?:-[\\w-]+)? gpt-4o(?:-[\\w-]+)? gpt-4.5(?:-[\\w-]+) gpt-5(?:-[\\w-]+)?
  chatgpt-4o(?:-[\\w-]+)? o1(?:-[\\w-]+)? o3(?:-[\\w-]+)? o4(?:-[\\w-]+)? kimi-k2.5 kimi-latest
  kimi-thinking-preview kimi-vl-a3b-thinking(?:-[\\w-]+)? doubao-seed-1[.-][68](?:-[\\w-]+)?
  doubao-seed-code(?:-[\\w-]+)? step-1o(?:.*vision)? step-1v(?:-[\\w-]+)? mistral-large-(2512|latest)
  mistral-medium-(2508|latest) mistral-small-(2506|latest)
`)

/** Text-only models whose names the list above would otherwise catch. */
const TEXT_ONLY: string[] = words(`
  gpt-4-\\d+-preview gpt-4-turbo-preview gpt-4-32k gpt-4-\\d+ o1-mini o3-mini o1-preview AIDC-AI/Marco-o1
`)

const VISION_NAMES = new RegExp(`\\b(?!(?:${TEXT_ONLY.join('|')})\\b)(${SEES_IMAGES.join('|')})\\b`, 'i')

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

const GEMINI_IMAGE = ['gemini-2.5-flash-image(?:-[\\w-]+)?', 'gemini-2.0-flash-preview-image-generation']
const GEMINI_3_PRO_IMAGE = 'gemini-3(?:\\.\\d+)?-pro-image(?:-[\\w-]+)?'

/** Models that edit or improve images they are given. */
const EDITS_IMAGES = anyPattern([
  'grok-2-image(?:-[\\w-]+)?',
  'qwen-image-edit',
  'gpt-image-1',
  ...GEMINI_IMAGE,
  GEMINI_3_PRO_IMAGE
])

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

/** Models that accept images, by the user's choice or the name (Doubao: also the display name). */
export const isVisionModel = (m: Model): boolean => {
  if (!m || isEmbeddingModel(m) || isRerankModel(m)) return false
  const chosen = userChoice(m, 'vision')
  if (chosen !== undefined) return chosen
  const id = baseId(m)
  return isDoubaoModel(m)
    ? VISION_NAMES.test(m.name) || VISION_NAMES.test(id)
    : VISION_NAMES.test(id) || EDITS_IMAGES.test(id)
}
