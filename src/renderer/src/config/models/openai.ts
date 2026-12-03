/** OpenAI model families, recognised by their base id. */
import type { Model } from '@renderer/types'

import { both, containing, either, matching, onBaseId, without } from './matching'

/** Any GPT-5 generation: gpt-5, gpt-5.1, gpt-5.2, ... */
const gpt5Line = containing('gpt-5')
const gpt51 = containing('gpt-5.1')
const gpt52 = containing('gpt-5.2')
const chatVariant = containing('chat')

/** Models that take a reasoning_effort: o1 (not its preview and mini), o3, o4, gpt-oss, GPT-5 except chat. */
const takesReasoningEffort = either(
  both(containing('o1'), without(containing('o1-preview', 'o1-mini'))),
  containing('o3', 'o4', 'gpt-oss'),
  both(gpt5Line, without(chatVariant))
)

/** GPT-5 itself, not 5.1 or 5.2. */
const gpt5Only = both(gpt5Line, without(containing('gpt-5.1', 'gpt-5.2')))

export const isGPT5SeriesModel = onBaseId(gpt5Only)
export const isGPT51SeriesModel = onBaseId(gpt51)
export const isGPT52SeriesModel = onBaseId(gpt52)
export const isGPT5SeriesReasoningModel = onBaseId(both(gpt5Only, without(chatVariant)))
export const isGPT5ProModel = onBaseId(containing('gpt-5-pro'))
export const isGPT52ProModel = onBaseId(containing('gpt-5.2-pro'))
export const isGPT51CodexMaxModel = onBaseId(containing('gpt-5.1-codex-max'))
export const isOpenAIOpenWeightModel = onBaseId(containing('gpt-oss'))

/** Verbosity is a GPT-5 generation setting; the chat variants do not take it. */
export const isSupportVerbosityModel = onBaseId(both(gpt5Line, without(chatVariant)))

/** GPT-5.1 and 5.2 reasoning models (not chat, not pro) accept reasoning_effort "none". */
export const isSupportNoneReasoningEffortModel = onBaseId(
  both(either(gpt51, gpt52), without(containing('chat', 'pro')))
)

/** Models that only work through the Chat Completions API. */
export const isOpenAIChatCompletionOnlyModel = onBaseId(
  containing('gpt-4o-search-preview', 'gpt-4o-mini-search-preview', 'o1-mini', 'o1-preview')
)

export const isSupportedReasoningEffortOpenAIModel = onBaseId(takesReasoningEffort)
export const isOpenAIReasoningModel = onBaseId(either(takesReasoningEffort, containing('o1')))

/** Any GPT or o-series model. */
export const isOpenAIModel = onBaseId(either(containing('gpt'), takesReasoningEffort, containing('o1')))

/** OpenAI language models: GPT or o-series, except the image model gpt-4o-image. */
export const isOpenAILLMModel = onBaseId(
  both(without(containing('gpt-4o-image')), either(containing('gpt'), takesReasoningEffort, containing('o1')))
)

/** The deep research models, only as OpenAI's own providers serve them. */
export function isOpenAIDeepResearchModel(model?: Model): boolean {
  if (model?.provider !== 'openai' && model?.provider !== 'openai-chat') return false
  return onBaseId(matching(/deep[-_]?research/))(model)
}
