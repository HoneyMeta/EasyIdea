/** Built-in (model or provider side) web search. */
import { getProviderByModel } from '@renderer/services/AssistantService'
import type { Model, Provider } from '@renderer/types'
import { SystemProviderIds } from '@renderer/types'
import * as kind from '@renderer/utils/provider'

import { isEmbeddingModel, isRerankModel } from './embedding'
import { baseId, containing, onBaseId, userChoice } from './matching'
import { isClaude4SeriesModel } from './reasoning'
import { isAnthropicModel } from './utils'
import { isTextToImageModel } from './vision'

export { GEMINI_FLASH_MODEL_REGEX } from './utils'

/** Claude 3.5/3.7 Sonnet, 3.5 Haiku and the Claude 4 family search through the Anthropic API. */
const CLAUDE_SEARCH = new RegExp(
  `\\b(?:${[
    'claude-3(-|\\.)(7|5)-sonnet(?:-[\\w-]+)',
    'claude-3(-|\\.)5-haiku(?:-[\\w-]+)',
    'claude-(haiku|sonnet|opus)-4(?:-[\\w-]+)?'
  ].join('|')})\\b`,
  'i'
)

/** Gemini 2.x (not its image previews), 3 / 3.x flash and pro, and the -latest aliases. */
const GEMINI_SEARCH = new RegExp(
  `gemini-(?:${[
    '2(?!.*-image-preview).*(?:-latest)?',
    '3(?:\\.\\d+)?-(?:flash|pro)(?:-(?:image-)?preview)?',
    'flash-latest',
    'pro-latest',
    'flash-lite-latest'
  ].join('|')})(?:-[\\w-]+)*$`,
  'i'
)

/** Perplexity's Sonar models search on every request. */
const SONAR_SEARCH = new Set(['sonar-pro', 'sonar', 'sonar-reasoning', 'sonar-reasoning-pro', 'sonar-deep-research'])

/** Dashscope's Qwen models with search (prefixes, so qwen-max-0919 and qwen-max-latest count). */
const DASHSCOPE_SEARCH = ['qwen-turbo', 'qwen-max', 'qwen-plus', 'qwq', 'qwen-flash', 'qwen3-max']

export const isOpenAIWebSearchChatCompletionOnlyModel = onBaseId(
  containing('gpt-4o-search-preview', 'gpt-4o-mini-search-preview')
)

/** OpenAI models with web search: the search previews, GPT-4.1 (not nano), GPT-4o (not image), o3, o4, GPT-5 (not chat). */
export const isOpenAIWebSearchModel = onBaseId(
  (id) =>
    id.includes('gpt-4o-search-preview') ||
    id.includes('gpt-4o-mini-search-preview') ||
    (id.includes('gpt-4.1') && !id.includes('gpt-4.1-nano')) ||
    (id.includes('gpt-4o') && !id.includes('gpt-4o-image')) ||
    id.includes('o3') ||
    id.includes('o4') ||
    (id.includes('gpt-5') && !id.includes('chat'))
)

/** Providers with a rule of their own, checked after the API-type rules above. */
const BY_PROVIDER: Record<string, (id: string) => boolean> = {
  hunyuan: (id) => id !== 'hunyuan-lite',
  zhipu: (id) => id.startsWith('glm-4-'),
  dashscope: (id) => DASHSCOPE_SEARCH.some((prefix) => id.startsWith(prefix)),
  openrouter: () => true,
  grok: () => true
}

/** Whether the provider can search with this model; undefined when the provider has no rule for it. */
function providerSearches(provider: Provider, model: Model, id: string): boolean | undefined {
  // Bedrock has no search for Claude; Vertex has it for Claude 4 (Azure is covered below)
  if (isAnthropicModel(model) && provider.id !== SystemProviderIds['aws-bedrock']) {
    return kind.isVertexProvider(provider) ? isClaude4SeriesModel(model) : CLAUDE_SEARCH.test(id)
  }
  if (kind.isOpenAIProvider(provider) || kind.isAzureOpenAIProvider(provider)) return isOpenAIWebSearchModel(model)
  if (provider.id === SystemProviderIds.perplexity) return SONAR_SEARCH.has(id)
  if (provider.id === 'aihubmix') {
    // aihubmix's own "-search" ids are not Gemini's search
    return (!id.endsWith('-search') && GEMINI_SEARCH.test(id)) || isOpenAIWebSearchModel(model)
  }
  if (
    (kind.isOpenAICompatibleProvider(provider) || kind.isNewApiProvider(provider)) &&
    (GEMINI_SEARCH.test(id) || isOpenAIWebSearchModel(model))
  ) {
    return true
  }
  if (kind.isGeminiProvider(provider) || kind.isVertexProvider(provider)) return GEMINI_SEARCH.test(id)
  return Object.hasOwn(BY_PROVIDER, provider.id) ? BY_PROVIDER[provider.id](id) : undefined
}

/** Models that can search the web themselves (web search toggle and badge). */
export const isWebSearchModel = (m: Model): boolean => {
  if (!m || isEmbeddingModel(m) || isRerankModel(m) || isTextToImageModel(m)) return false
  const chosen = userChoice(m, 'web_search')
  if (chosen !== undefined) return chosen
  const at = getProviderByModel(m)
  return !!at && (providerSearches(at, m, baseId(m)) ?? false)
}

/** Models that always search: Perplexity's Sonar models at Perplexity and OpenRouter. */
export const isMandatoryWebSearchModel = (m: Model): boolean => {
  const at = m && getProviderByModel(m)
  return !!at && (at.id === 'perplexity' || at.id === 'openrouter') && SONAR_SEARCH.has(baseId(m))
}

/** OpenRouter models that search on their own (the OpenAI search previews and Sonar). */
export const isOpenRouterBuiltInWebSearchModel = (m: Model): boolean =>
  !!m &&
  getProviderByModel(m).id === 'openrouter' &&
  (isOpenAIWebSearchChatCompletionOnlyModel(m) || baseId(m).includes('sonar'))

export const isHunyuanSearchModel = (m?: Model): boolean => m?.provider === 'hunyuan' && baseId(m) !== 'hunyuan-lite'
