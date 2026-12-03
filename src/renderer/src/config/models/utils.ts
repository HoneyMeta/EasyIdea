/** Request parameters a model accepts, and small model helpers used across the app. */
import type OpenAI from '@easyidea/openai'
import type { Assistant, Model } from '@renderer/types'
import { SystemProviderIds } from '@renderer/types'
import type { OpenAIVerbosity, ValidOpenAIVerbosity } from '@renderer/types/aiCoreTypes'
import { getLowerBaseModelName } from '@renderer/utils'

import { isEmbeddingModel, isRerankModel } from './embedding'
import { baseId, containing, matching, nameAsId, onBaseId, startingWith } from './matching'
import * as openai from './openai'
import { isQwenMTModel } from './qwen'
import { isClaude45ReasoningModel } from './reasoning'
import { isGenerateImageModel, isTextToImageModel, isVisionModel } from './vision'

/** A model that is set: not EMPTY_MODEL and not missing. */
export const isValidModel = (m?: Model | null): m is Model => Boolean(m?.id)

export const GEMINI_FLASH_MODEL_REGEX = /gemini.*-flash.*$/i

/** Runs `check` on the model, and on the model with its name as the id. */
export const withModelIdAndNameAsId = <T>(m: Model, check: (m: Model) => T): { idResult: T; nameResult: T } => ({
  idResult: check(m),
  nameResult: check(nameAsId(m))
})

/** OpenAI's flex service tier: o3 (not o3-mini), o4-mini and GPT-5. */
export const isSupportFlexServiceTierModel = onBaseId(
  (id) => (id.includes('o3') && !id.includes('o3-mini')) || id.includes('o4-mini') || id.includes('gpt-5')
)

export const isSupportedFlexServiceTier = isSupportFlexServiceTierModel

/** Speech models listed by OpenAI-style APIs that cannot chat. */
const SPEECH_ONLY = /(?:^tts|whisper|speech)/i

/** Whether a model from a provider's model list can be offered at all. */
export const isSupportedModel = (listed: OpenAI.Models.Model): boolean =>
  !!listed && !SPEECH_ONLY.test(getLowerBaseModelName(listed.id))

export const isKimi25Model = onBaseId(containing('kimi-k2.5'))

/**
 * Whether temperature and top_p may be sent. OpenAI reasoning models (other than gpt-oss) take
 * neither, except GPT-5.2 with reasoning switched off; Chat-Completions-only OpenAI models, Qwen-MT
 * and Kimi K2.5 take neither either.
 */
function takesSamplingSettings(m: Model | undefined | null, assistant?: Assistant): boolean {
  if (!m) return false
  const reasonsLikeO = openai.isOpenAIReasoningModel(m) && !openai.isOpenAIOpenWeightModel(m)
  if (reasonsLikeO) return openai.isGPT52SeriesModel(m) && assistant?.settings?.reasoning_effort === 'none'
  return !openai.isOpenAIChatCompletionOnlyModel(m) && !isQwenMTModel(m) && !isKimi25Model(m)
}

export const isSupportTemperatureModel = (m: Model | undefined | null, assistant?: Assistant): boolean =>
  takesSamplingSettings(m, assistant)

export const isSupportTopPModel = (m: Model | undefined | null, assistant?: Assistant): boolean =>
  takesSamplingSettings(m, assistant)

/** Claude 4.5 reasoning models accept temperature or top_p, not both. */
export const isTemperatureTopPMutuallyExclusiveModel = (m: Model | undefined | null): boolean =>
  !!m && isClaude45ReasoningModel(m)

export const isGemmaModel = (m?: Model): boolean => !!m && (baseId(m).includes('gemma-') || m.group === 'Gemma')

export const isZhipuModel = (m: Model): boolean => baseId(m).includes('glm') || m.provider === SystemProviderIds.zhipu

export const isMoonshotModel = onBaseId(containing('moonshot', 'kimi'))

/** Qwen family prefixes: qwen2.5, qwen2, qwen-7b, qwen-max, qwen-coder, qwen-vl, ... */
const QWEN_FAMILY = /^(qwen(?:\d+\.\d+|2(?:\.\d+)?|-\d+b|-(?:max|coder|vl)))/i

/** Qwen models grouped by family; others by their group, or 其他 without one. */
export const groupQwenModels = (list: Model[]): Record<string, Model[]> => {
  const groups: Record<string, Model[]> = {}
  for (const m of list) {
    const family = baseId(m).match(QWEN_FAMILY)?.[1] ?? (m.group || '其他')
    ;(groups[family] ??= []).push(m)
  }
  return groups
}

export const isVisionModels = (list: Model[]) => list.every(isVisionModel)

export const isGenerateImageModels = (list: Model[]) => list.every(isGenerateImageModel)

export const isAnthropicModel = onBaseId(startingWith('claude'))

/** Qwen-MT turbo/plus stream whole texts instead of increments. */
export const isNotSupportTextDeltaModel = onBaseId(matching(/qwen-mt-(?:turbo|plus)/))

/**
 * Whether streamed text arrives as increments. EasyIdea's expert agent always does; a model's own
 * setting wins otherwise.
 */
export const supportsIncrementalTextDelta = (m?: Model): boolean => {
  if (!m || baseId(m) === 'easyidea-expert-agent') return true
  return typeof m.supported_text_delta === 'boolean' ? m.supported_text_delta : !isNotSupportTextDeltaModel(m)
}

export const isNotSupportSystemMessageModel = (m: Model): boolean => isQwenMTModel(m) || isGemmaModel(m)

const VERBOSITY_LEVELS: readonly ValidOpenAIVerbosity[] = ['low', 'medium', 'high']

/**
 * Verbosity levels to offer: always `undefined` (not sent) first, then `null` and the levels the
 * model accepts. GPT-5 pro only takes 'high'; GPT-5 and GPT-5.1 take low/medium/high.
 */
export const getModelSupportedVerbosity = (m: Model | undefined | null): OpenAIVerbosity[] => {
  if (!m || !openai.isSupportVerbosityModel(m)) return [undefined]
  if (openai.isGPT5ProModel(m)) return [undefined, null, 'high']
  if (openai.isGPT5SeriesModel(m) || openai.isGPT51SeriesModel(m)) return [undefined, null, ...VERBOSITY_LEVELS]
  return [undefined]
}

export const isGeminiModel = onBaseId(containing('gemini'))

export const isGrokModel = onBaseId(containing('grok'))

/** Models an agent can work with: not embedding, rerank or image-only models. */
export const agentModelFilter = (m: Model): boolean =>
  !isEmbeddingModel(m) && !isRerankModel(m) && !isTextToImageModel(m)

/** Zhipu, Anthropic and Moonshot cap temperature at 1. */
export const isMaxTemperatureOneModel = (m: Model): boolean =>
  isZhipuModel(m) || isAnthropicModel(m) || isMoonshotModel(m)

export const isGemini3Model = onBaseId(containing('gemini-3'))

export const isGemini3ThinkingTokenModel = onBaseId((id) => id.includes('gemini-3') && !id.includes('image'))

/** gemini-3-<tier> with any suffix except its image variant, or the tier's -latest alias. */
const gemini3Tier = (tier: 'flash' | 'pro') => {
  const pattern = new RegExp(`gemini-3-${tier}(?!-image)(?:-[\\w-]+)*$`, 'i')
  return onBaseId((id) => id === `gemini-${tier}-latest` || pattern.test(id))
}

export const isGemini3FlashModel = gemini3Tier('flash')

export const isGemini3ProModel = gemini3Tier('pro')

/** Claude Opus 4.6, including the Bedrock (anthropic. prefix, -v1) and Vertex (@date) forms. */
export const isOpus46Model = onBaseId(matching(/(?:anthropic\.)?claude-opus-4[.-]6(?:[@\-:][\w\-:]+)?$/i))
