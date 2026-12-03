/** Native tool (function) calling. */
import type { Model } from '@renderer/types'
import { isSystemProviderId } from '@renderer/types'

import { isEmbeddingModel, isRerankModel } from './embedding'
import { baseId, isDoubaoModel, userChoice } from './matching'
import { isDeepSeekHybridInferenceModel } from './reasoning'
import { isTextToImageModel } from './vision'

/** A list written as words: one regular expression source per whitespace-separated word. */
const words = (text: string): string[] => text.trim().split(/\s+/)

/** Model names that call tools, by vendor (Gemini embedding models are ruled out before this). */
const CALLS_TOOLS: string[] = words(`
  gpt-4o gpt-4o-mini gpt-4 gpt-4.5 gpt-oss(?:-[\\w-]+) gpt-5(?:-[0-9-]+)? o(1|3|4)(?:-[\\w-]+)? claude qwen
  qwen3 hunyuan deepseek glm-4(?:-[\\w-]+)? glm-4.5(?:-[\\w-]+)? glm-4.7(?:-[\\w-]+)? learnlm(?:-[\\w-]+)?
  gemini(?:-[\\w-]+)? grok-3(?:-[\\w-]+)? doubao-seed-1[.-][68](?:-[\\w-]+)? doubao-seed-code(?:-[\\w-]+)?
  kimi-k2(?:-[\\w-]+)? ling-\\w+(?:-[\\w-]+)? ring-\\w+(?:-[\\w-]+)? minimax-m2(?:.1)? mimo-v2-flash
`)

/** Names the list above would catch that cannot call tools. */
const NO_TOOLS: string[] = words(`
  aqa(?:-[\\w-]+)? imagen(?:-[\\w-]+)? o1-mini o1-preview AIDC-AI/Marco-o1 gemini-1(?:\\.[\\w-]+)?
  qwen-mt(?:-[\\w-]+)? gpt-5-chat(?:-[\\w-]+)? glm-4\\.5v gemini-2.5-flash-image(?:-[\\w-]+)?
  gemini-2.0-flash-preview-image-generation gemini-3(?:\\.\\d+)?-pro-image(?:-[\\w-]+)? deepseek-v3.2-speciale
`)

const TOOL_NAMES = new RegExp(`\\b(?!(?:${NO_TOOLS.join('|')})\\b)(?:${CALLS_TOOLS.join('|')})\\b`, 'i')

/** Providers whose DeepSeek V3.1 does not take tools (checked 2025-08-26: Bailian and Volcengine). */
const DEEPSEEK_HYBRID_WITHOUT_TOOLS = new Set(['dashscope', 'doubao'])

/** Models that call tools natively, by the user's choice or the name. */
export const isFunctionCallingModel = (m?: Model): boolean => {
  if (!m || isEmbeddingModel(m) || isRerankModel(m) || isTextToImageModel(m)) return false
  const chosen = userChoice(m, 'function_calling')
  if (chosen !== undefined) return chosen

  const id = baseId(m)
  if (isDoubaoModel(m)) return TOOL_NAMES.test(id) || TOOL_NAMES.test(m.name)
  // assumed to work elsewhere (NVIDIA's API could not be tested)
  if (isDeepSeekHybridInferenceModel(m))
    return !(isSystemProviderId(m.provider) && DEEPSEEK_HYBRID_WITHOUT_TOOLS.has(m.provider))
  return TOOL_NAMES.test(id)
}
