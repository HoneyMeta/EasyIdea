/**
 * Reasoning ("thinking") models: which models think, which let the user control it, and how.
 *
 * Control comes in two kinds: a reasoning_effort level (OpenAI o-series and GPT-5, Grok, Perplexity)
 * or a thinking switch/budget (Gemini, Qwen, Claude, Doubao, Hunyuan, Zhipu, MiMo, Kimi, DeepSeek).
 * Each controllable model belongs to a thinking family, which fixes the options the UI offers.
 */
import type * as app from '@renderer/types'
import { EASYIDEA_PERSONAL_CONTEXT_LIMIT } from '@shared/config/modelContextLimits'

import { isEmbeddingModel, isRerankModel } from './embedding'
import * as match from './matching'
import * as openai from './openai'
import * as shared from './utils'
import { isTextToImageModel } from './vision'

type Model = app.Model
type Check = (m: Model) => boolean
type Effort = app.ReasoningEffortOption

const { baseId, containing, onBaseId, onIdOrName } = match

// ---------------------------------------------------------------------------------------------
// Thinking families and their options

const LOW_TO_HIGH: readonly Effort[] = ['low', 'medium', 'high']

/** Per family: the reasoning efforts it accepts, and whether thinking can also be switched off. */
const FAMILIES: Record<app.ThinkingModelType, { efforts: readonly Effort[]; canSwitchOff: boolean }> = {
  default: { efforts: LOW_TO_HIGH, canSwitchOff: true },
  o: { efforts: LOW_TO_HIGH, canSwitchOff: false },
  openai_deep_research: { efforts: ['medium'], canSwitchOff: false },
  gpt5: { efforts: ['minimal', ...LOW_TO_HIGH], canSwitchOff: false },
  gpt5_codex: { efforts: LOW_TO_HIGH, canSwitchOff: false },
  gpt5_1: { efforts: ['none', ...LOW_TO_HIGH], canSwitchOff: false },
  gpt5_1_codex: { efforts: ['none', 'medium', 'high'], canSwitchOff: false },
  gpt5_1_codex_max: { efforts: ['none', 'medium', 'high', 'xhigh'], canSwitchOff: false },
  gpt5_2: { efforts: ['none', ...LOW_TO_HIGH, 'xhigh'], canSwitchOff: false },
  gpt5pro: { efforts: ['high'], canSwitchOff: false },
  gpt52pro: { efforts: ['medium', 'high', 'xhigh'], canSwitchOff: false },
  gpt_oss: { efforts: LOW_TO_HIGH, canSwitchOff: false },
  grok: { efforts: ['low', 'high'], canSwitchOff: false },
  grok4_fast: { efforts: ['auto'], canSwitchOff: true },
  gemini2_flash: { efforts: [...LOW_TO_HIGH, 'auto'], canSwitchOff: true },
  gemini2_pro: { efforts: [...LOW_TO_HIGH, 'auto'], canSwitchOff: false },
  gemini3_flash: { efforts: ['minimal', ...LOW_TO_HIGH], canSwitchOff: false },
  gemini3_pro: { efforts: ['low', 'high'], canSwitchOff: false },
  qwen: { efforts: LOW_TO_HIGH, canSwitchOff: true },
  qwen_thinking: { efforts: LOW_TO_HIGH, canSwitchOff: false },
  doubao: { efforts: ['auto', 'high'], canSwitchOff: true },
  doubao_no_auto: { efforts: ['high'], canSwitchOff: true },
  doubao_after_251015: { efforts: ['minimal', ...LOW_TO_HIGH], canSwitchOff: false },
  hunyuan: { efforts: ['auto'], canSwitchOff: true },
  mimo: { efforts: ['auto'], canSwitchOff: true },
  zhipu: { efforts: ['auto'], canSwitchOff: true },
  perplexity: { efforts: LOW_TO_HIGH, canSwitchOff: false },
  deepseek_hybrid: { efforts: ['auto'], canSwitchOff: true },
  kimi_k2_5: { efforts: ['none', 'auto'], canSwitchOff: false },
  // Opus 4.6 also takes xhigh, which is sent as "max"
  opus46: { efforts: [...LOW_TO_HIGH, 'xhigh'], canSwitchOff: true }
}

function perFamily<T>(pick: (family: (typeof FAMILIES)[app.ThinkingModelType]) => T): Record<app.ThinkingModelType, T> {
  const entries = Object.entries(FAMILIES).map(([name, family]) => [name, pick(family)])
  return Object.fromEntries(entries)
}

/** The reasoning_effort values each family accepts. */
export const MODEL_SUPPORTED_REASONING_EFFORT: app.ReasoningEffortConfig = perFamily(({ efforts }) => [...efforts])

/** The thinking options the UI offers per family: 'default' (send nothing), maybe 'none', then the efforts. */
export const MODEL_SUPPORTED_OPTIONS: app.ThinkingOptionConfig = perFamily(({ efforts, canSwitchOff }) => {
  const off: Effort[] = canSwitchOff ? ['none'] : []
  return ['default', ...off, ...efforts]
})

// ---------------------------------------------------------------------------------------------
// Models whose thinking can be controlled

/** Grok: grok-3-mini everywhere, grok-4-fast on OpenRouter (xAI itself has separate reasoning ids). */
export const isSupportedReasoningEffortGrokModel = (m?: Model): boolean => {
  if (!m) return false
  const id = baseId(m)
  const onOpenRouter = m.provider?.toLowerCase() === 'openrouter'
  return id.includes('grok-3-mini') || (onOpenRouter && id.includes('grok-4-fast'))
}

/** Grok 4 Fast in its reasoning form (not the -non-reasoning ids). */
export const isGrok4FastReasoningModel = onBaseId((id) => id.includes('grok-4-fast') && !id.includes('non-reasoning'))

export const isSupportedReasoningEffortPerplexityModel = onBaseId(containing('sonar-deep-research'))

/** Gemini 2.5, 3 / 3.x flash and pro, and the -latest aliases. */
const GEMINI_THINKING = new RegExp(
  [
    'gemini-(?:',
    '2\\.5.*(?:-latest)?',
    '|3(?:\\.\\d+)?-(?:flash|pro)(?:-preview)?',
    '|flash-latest|pro-latest|flash-lite-latest',
    ')(?:-[\\w-]+)*$'
  ].join(''),
  'i'
)

/** Gemini models with a thinking budget; image and TTS models have none, except gemini-3-pro-image. */
export const isSupportedThinkingTokenGeminiModel = onBaseId((id) => {
  if (!GEMINI_THINKING.test(id)) return false
  return id.includes('gemini-3-pro-image') || !(id.includes('image') || id.includes('tts'))
})

/** Qwen API models whose thinking can be switched (https://help.aliyun.com/zh/model-studio/deep-thinking). */
const QWEN_SWITCHABLE = match.oneOf(
  ...[
    'qwen-plus qwen-plus-latest qwen-plus-0428 qwen-plus-2025-04-28 qwen-plus-0714 qwen-plus-2025-07-14',
    'qwen-plus-2025-07-28 qwen-plus-2025-09-11 qwen-turbo qwen-turbo-latest qwen-turbo-0428',
    'qwen-turbo-2025-04-28 qwen-turbo-0715 qwen-turbo-2025-07-15 qwen-flash qwen-flash-2025-07-28',
    // qwen3-max thinks now (it is qwen3-max-2026-01-23)
    'qwen3-max qwen3-max-2026-01-23 qwen3-max-preview'
  ]
    .join(' ')
    .split(' ')
)

/**
 * Qwen models with a thinking switch: Qwen3 except coder, instruct (never thinks) and thinking
 * (always thinks) models, and except qwen3-max apart from the listed ids; plus the listed Qwen API models.
 */
export const isSupportedThinkingTokenQwenModel = onBaseId((id) => {
  if (id.includes('coder')) return false
  if (id.startsWith('qwen3')) {
    if (id.includes('instruct') || id.includes('thinking')) return false
    if (!id.includes('qwen3-max')) return true
  }
  return QWEN_SWITCHABLE(id)
})

/** Qwen3 and Qwen3-VL thinking models: they always think. */
export const isQwenAlwaysThinkModel = onBaseId(
  (id) => id.includes('thinking') && (id.startsWith('qwen3') || id.includes('qwen3-vl'))
)

/** Doubao models with thinking control: 1.5 thinking vision pro / pro-m, seed 1.6 and 1.8 (not the thinking ids), seed-code. */
const DOUBAO_THINKING = new RegExp(
  `doubao-(?:${[
    '1[.-]5-thinking-vision-pro',
    '1[.-]5-thinking-pro-m',
    'seed-1[.-][68](?:-flash)?(?!-(?:thinking)(?:-|$))',
    'seed-code(?:-preview)?(?:-\\d+)?'
  ].join('|')})(?:-[\\w-]+)*`,
  'i'
)

/**
 * Doubao models that also offer automatic thinking: doubao-seed-1.6 (lite) and 1-5-thinking-pro-m,
 * not their flash and thinking ids, and no longer from version 251015 on.
 */
const DOUBAO_AUTO_THINKING = new RegExp(
  `doubao-(1-5-thinking-pro-m|seed-1[.-]6)(?!-(?:flash|thinking)(?:-|$))(?:-lite)?(?!-251015)(?:-\\d+)?$`,
  'i'
)

export const isDoubaoThinkingAutoModel = (m: Model): boolean =>
  DOUBAO_AUTO_THINKING.test(baseId(m)) || DOUBAO_AUTO_THINKING.test(m.name)

export const isDoubaoSeedAfter251015 = (m: Model): boolean => /doubao-seed-1-6-(?:lite-)?251015/i.test(m.id)

const DOUBAO_SEED_18 = /doubao-seed-1[.-]8(?:-[\w-]+)?/i
export const isDoubaoSeed18Model = (m: Model): boolean => DOUBAO_SEED_18.test(m.id) || DOUBAO_SEED_18.test(m.name)

export const isSupportedThinkingTokenDoubaoModel = (m?: Model): boolean =>
  !!m && (DOUBAO_THINKING.test(baseId(m)) || DOUBAO_THINKING.test(m.name))

/** Claude 3.7 Sonnet and the Claude 4 family think with a token budget. */
export const isClaudeReasoningModel = onBaseId(
  containing('claude-3-7-sonnet', 'claude-3.7-sonnet', 'claude-sonnet-4', 'claude-opus-4', 'claude-haiku-4')
)
export const isSupportedThinkingTokenClaudeModel: (m?: Model | null) => boolean = isClaudeReasoningModel

export const isClaude45ReasoningModel = onBaseId(match.matching(/claude-(sonnet|opus|haiku)-4(-|.)5(?:-[\w-]+)?$/i))

/** Claude 4 models as the Anthropic API (claude-sonnet-4-…), Vertex (…@date) and Bedrock (anthropic.…-v1:0) name them. */
export const isClaude4SeriesModel = onBaseId(
  match.matching(/claude-(sonnet|opus|haiku)-4(?:[.-]\d+)?(?:[@\-:][\w\-:]+)?$/i)
)

export const isSupportedThinkingTokenHunyuanModel = onBaseId(containing('hunyuan-a13b'))

export const isSupportedThinkingTokenZhipuModel = onBaseId(containing('glm-4.5', 'glm-4.6', 'glm-4.7'))

export const isSupportedThinkingTokenMiMoModel = onBaseId(containing('mimo-v2-flash'))

/** Kimi K2.5 (by id or name). */
export const isSupportedThinkingTokenKimiModel = onIdOrName((m) => shared.isKimi25Model(m))

/**
 * DeepSeek V3.x hybrid models (thinking can be switched): deepseek-v3.1, -v3-1, -v3.1.2, -v3.1-alpha, …
 * but not -v3.2-speciale; deepseek-chat counts as one too (it is V3.2), by id or name.
 */
const DEEPSEEK_HYBRID = /(\w+-)?deepseek-v3(?:\.\d|-\d)(?:(\.|-)(?!speciale$)\w+)?$/
export const isDeepSeekHybridInferenceModel = onIdOrName(
  onBaseId((id) => DEEPSEEK_HYBRID.test(id) || id.includes('deepseek-chat'))
)

/** The thinking switches and budgets, as opposed to reasoning_effort levels. */
const THINKING_SWITCHES: Check[] = [
  ...[isSupportedThinkingTokenGeminiModel, isSupportedThinkingTokenQwenModel, isSupportedThinkingTokenClaudeModel],
  ...[isSupportedThinkingTokenDoubaoModel, isSupportedThinkingTokenHunyuanModel, isSupportedThinkingTokenZhipuModel],
  ...[isSupportedThinkingTokenMiMoModel, isSupportedThinkingTokenKimiModel, isDeepSeekHybridInferenceModel]
]

export const isSupportedThinkingTokenModel = onIdOrName((m) => THINKING_SWITCHES.some((has) => has(m)))

export const isSupportedReasoningEffortModel = (m?: Model): boolean =>
  !!m &&
  [
    openai.isSupportedReasoningEffortOpenAIModel,
    isSupportedReasoningEffortGrokModel,
    isSupportedReasoningEffortPerplexityModel
  ].some((takesEffort) => takesEffort(m))

// ---------------------------------------------------------------------------------------------
// Thinking family of a model

const always = (family: app.ThinkingModelType) => () => family
const isCodex: Check = (m) => baseId(m).includes('codex')

/** [does it apply, which family]: the first rule that applies gives the family. */
const FAMILY_RULES: [Check, (m: Model) => app.ThinkingModelType][] = [
  [(m) => openai.isOpenAIDeepResearchModel(m), always('openai_deep_research')],
  [
    (m) => openai.isGPT51SeriesModel(m),
    (m) => (!isCodex(m) ? 'gpt5_1' : openai.isGPT51CodexMaxModel(m) ? 'gpt5_1_codex_max' : 'gpt5_1_codex')
  ],
  [(m) => openai.isGPT52SeriesModel(m), (m) => (openai.isGPT52ProModel(m) ? 'gpt52pro' : 'gpt5_2')],
  [
    (m) => openai.isGPT5SeriesModel(m),
    (m) => (isCodex(m) ? 'gpt5_codex' : openai.isGPT5ProModel(m) ? 'gpt5pro' : 'gpt5')
  ],
  [(m) => openai.isOpenAIOpenWeightModel(m), always('gpt_oss')],
  [(m) => openai.isSupportedReasoningEffortOpenAIModel(m), always('o')],
  [isGrok4FastReasoningModel, always('grok4_fast')],
  [
    isSupportedThinkingTokenGeminiModel,
    (m) => {
      if (shared.isGemini3FlashModel(m)) return 'gemini3_flash'
      if (shared.isGemini3ProModel(m)) return 'gemini3_pro'
      return shared.GEMINI_FLASH_MODEL_REGEX.test(m.id) ? 'gemini2_flash' : 'gemini2_pro'
    }
  ],
  [isSupportedReasoningEffortGrokModel, always('grok')],
  [isSupportedThinkingTokenQwenModel, always('qwen')],
  [
    isSupportedThinkingTokenDoubaoModel,
    (m) => {
      if (isDoubaoThinkingAutoModel(m)) return 'doubao'
      return isDoubaoSeedAfter251015(m) || isDoubaoSeed18Model(m) ? 'doubao_after_251015' : 'doubao_no_auto'
    }
  ],
  [isSupportedThinkingTokenHunyuanModel, always('hunyuan')],
  [isSupportedReasoningEffortPerplexityModel, always('perplexity')],
  [isSupportedThinkingTokenZhipuModel, always('zhipu')],
  [isDeepSeekHybridInferenceModel, always('deepseek_hybrid')],
  [isSupportedThinkingTokenMiMoModel, always('mimo')],
  [isSupportedThinkingTokenKimiModel, always('kimi_k2_5')],
  [(m) => shared.isOpus46Model(m), always('opus46')]
]

/** The family from the model's id alone. */
function familyById(m: Model): app.ThinkingModelType {
  const rule = FAMILY_RULES.find(([applies]) => applies(m))
  return rule ? rule[1](m) : 'default'
}

/** The thinking family of a model, from its id, or else its name. */
export const getThinkModelType = (m: Model): app.ThinkingModelType => {
  const found = shared.withModelIdAndNameAsId(m, familyById)
  return found.idResult === 'default' ? found.nameResult : found.idResult
}

/**
 * The thinking options to offer for a model (see MODEL_SUPPORTED_OPTIONS), found from its id or
 * else its name; undefined for a missing model or one whose thinking cannot be controlled.
 *
 * e.g. o3-mini → default, low, medium, high; gpt-5.1 → default, none, low, medium, high;
 * gemini-2.5-flash → default, none, low, medium, high, auto; gpt-4o → undefined.
 */
export const getModelSupportedReasoningEffortOptions = (m: Model | undefined | null): Effort[] | undefined => {
  if (!m) return undefined
  const optionsOf = (candidate: Model) =>
    isSupportedReasoningEffortModel(candidate) || isSupportedThinkingTokenModel(candidate)
      ? MODEL_SUPPORTED_OPTIONS[familyById(candidate)]
      : undefined
  const found = shared.withModelIdAndNameAsId(m, optionsOf)
  return found.idResult ?? found.nameResult
}

// ---------------------------------------------------------------------------------------------
// Models that think

export const isGrokReasoningModel = (m?: Model): boolean =>
  !!m &&
  (isSupportedReasoningEffortGrokModel(m) ||
    onBaseId((id) => id.includes('grok-4') && !id.includes('non-reasoning'))(m))

export const isGeminiReasoningModel = (m?: Model): boolean =>
  !!m && ((baseId(m).startsWith('gemini') && baseId(m).includes('thinking')) || isSupportedThinkingTokenGeminiModel(m))

/** Qwen3 thinking models, switchable Qwen models, QwQ and QVQ. */
export const isQwenReasoningModel = (m?: Model): boolean => {
  if (!m) return false
  const id = baseId(m)
  const qwen3Thinking = id.startsWith('qwen3') && id.includes('thinking')
  return qwen3Thinking || isSupportedThinkingTokenQwenModel(m) || id.includes('qwq') || id.includes('qvq')
}

export const isHunyuanReasoningModel = onBaseId(containing('hunyuan-a13b', 'hunyuan-t1'))

export const isPerplexityReasoningModel = (m?: Model): boolean => {
  if (!m) return false
  const id = baseId(m)
  return isSupportedReasoningEffortPerplexityModel(m) || (id.includes('reasoning') && !id.includes('non-reasoning'))
}

export const isZhipuReasoningModel = onBaseId(containing('glm-4.5', 'glm-4.6', 'glm-4.7', 'glm-z1'))

export const isLingReasoningModel = onBaseId(containing('ring-1t', 'ring-mini', 'ring-flash'))

export const isStepReasoningModel = onBaseId(containing('step-3', 'step-r1-v-mini'))

export const isMiniMaxReasoningModel = onBaseId(containing('minimax-m1', 'minimax-m2'))

const isBaichuanReasoningModel = onBaseId(match.oneOf('baichuan-m2', 'baichuan-m3'))

/** Kimi K2 Thinking (and -turbo) and Kimi K2.5, by id or name; no other suffixes. */
export const isKimiReasoningModel = onIdOrName(
  onBaseId(match.matching(/^kimi-k2-thinking(?:-turbo)?$|^kimi-k2\.5(?:-\w)*$/))
)

/** Names that say a model reasons: o-series, "reasoning"/"thinking"/"reasoner", -r1 …, QwQ, … (never -non-reasoning). */
const REASONING_NAME = new RegExp(
  `^(?!.*-non-reasoning\\b)(${[
    'o\\d+(?:-[\\w-]+)?',
    '.*\\b(?:reasoning|reasoner|thinking|think)\\b.*',
    '.*-[rR]\\d+.*',
    '.*\\bqwq(?:-[\\w-]+)?\\b.*',
    '.*\\bhunyuan-t1(?:-[\\w-]+)?\\b.*',
    '.*\\bglm-zero-preview\\b.*',
    '.*\\bgrok-(?:3-mini|4|4-fast)(?:-[\\w-]+)?\\b.*'
  ].join('|')})$`,
  'i'
)

/** Families recognised by their own checks, then a few more ids. */
const THINKING_MODELS: Check[] = [
  ...[isClaudeReasoningModel, (m) => openai.isOpenAIReasoningModel(m), isGeminiReasoningModel, isQwenReasoningModel],
  ...[isGrokReasoningModel, isHunyuanReasoningModel, isPerplexityReasoningModel, isZhipuReasoningModel],
  ...[isStepReasoningModel, isDeepSeekHybridInferenceModel, isLingReasoningModel, isMiniMaxReasoningModel],
  ...[isSupportedThinkingTokenMiMoModel, isBaichuanReasoningModel, isKimiReasoningModel],
  onBaseId(containing('magistral', 'pangu-pro-moe', 'seed-oss', 'deepseek-v3.2-speciale'))
]

/** Models that think (reasoning badge and filter). Embedding, rerank and image models never do. */
export const isReasoningModel = (m?: Model): boolean => {
  if (!m || isEmbeddingModel(m) || isRerankModel(m) || isTextToImageModel(m)) return false
  const chosen = match.userChoice(m, 'reasoning')
  if (chosen !== undefined) return chosen

  const id = baseId(m)
  if (match.isDoubaoModel(m)) {
    const named = REASONING_NAME.test(id) || REASONING_NAME.test(m.name)
    return named || isSupportedThinkingTokenDoubaoModel(m) || isDeepSeekHybridInferenceModel(m)
  }
  return THINKING_MODELS.some((thinks) => thinks(m)) || REASONING_NAME.test(id)
}

/** Reasoning models whose thinking cannot be controlled at all. */
export const isFixedReasoningModel = (m: Model): boolean =>
  isReasoningModel(m) && !isSupportedThinkingTokenModel(m) && !isSupportedReasoningEffortModel(m)

// ---------------------------------------------------------------------------------------------
// Thinking budgets

/** [id pattern (case-insensitive), smallest and largest thinking budget]; the first match counts. */
const THINKING_BUDGETS: [pattern: string, min: number, max: number][] = [
  // Gemini
  ['gemini-2\\.5-flash-lite.*$', 512, 24_576],
  ['gemini-.*-flash.*$', 0, 24_576],
  ['gemini-.*-pro.*$', 128, 32_768],
  // Qwen: since qwen-plus-2025-07-28 (and qwen-plus from 2025-09-16) the longest chain of thought is 81,920
  ['qwen3-235b-a22b-thinking-2507$', 0, 81_920],
  ['qwen3-30b-a3b-thinking-2507$', 0, 81_920],
  ['qwen3-vl-235b-a22b-thinking$', 0, 81_920],
  ['qwen3-vl-30b-a3b-thinking$', 0, 81_920],
  ['qwen-plus-2025-07-14$', 0, 38_912],
  ['qwen-plus-2025-04-28$', 0, 38_912],
  ['qwen3-1\\.7b$', 0, 30_720],
  ['qwen3-0\\.6b$', 0, 30_720],
  ['qwen-plus.*$', 0, 81_920],
  ['qwen-turbo.*$', 0, 38_912],
  ['qwen-flash.*$', 0, 81_920],
  // qwen3-max thinks like qwen-plus
  ['qwen3-max(-.*)?$', 0, 81_920],
  ['qwen3-(?!max).*$', 1024, 38_912],
  // Claude, also in the Bedrock (anthropic. …-v1:0) and Vertex (@) forms; Opus 4.6 writes up to 128K
  ['(?:anthropic\\.)?claude-opus-4[.-]6(?:[@\\-:][\\w\\-:]+)?$', 1024, 128_000],
  ['(?:anthropic\\.)?claude-3[.-]7.*sonnet.*(?:-v\\d+:\\d+)?$', 1024, 64_000],
  ['(?:anthropic\\.)?claude-(:?haiku|sonnet|opus)-4[.-]5.*(?:-v\\d+:\\d+)?$', 1024, 64_000],
  ['(?:anthropic\\.)?claude-opus-4[.-]1.*(?:-v\\d+:\\d+)?$', 1024, 32_000],
  ['(?:anthropic\\.)?claude-sonnet-4(?:[.-]0)?(?:[@-](?:\\d{4,}|[a-z][\\w-]*))?(?:-v\\d+:\\d+)?$', 1024, 64_000],
  ['(?:anthropic\\.)?claude-opus-4(?:[.-]0)?(?:[@-](?:\\d{4,}|[a-z][\\w-]*))?(?:-v\\d+:\\d+)?$', 1024, 32_000],
  // EasyIdea's personal agent
  ['easyidea-expert-agent$', 1024, EASYIDEA_PERSONAL_CONTEXT_LIMIT],
  // Baichuan
  ['baichuan-m2$', 0, 30_000],
  ['baichuan-m3$', 0, 30_000]
]

const BUDGETS = THINKING_BUDGETS.map(([pattern, min, max]) => ({
  pattern: new RegExp(pattern, 'i'),
  limits: { min, max }
}))

/** The thinking budget range of a model id, if it has a known one. */
export const findTokenLimit = (modelId: string): { min: number; max: number } | undefined =>
  BUDGETS.find(({ pattern }) => pattern.test(modelId))?.limits

// ---------------------------------------------------------------------------------------------
// Interleaved thinking (thinking between tool calls)

// https://platform.minimaxi.com/docs/guides/text-m2-function-call#openai-sdk
// https://docs.z.ai/guides/capabilities/thinking-mode
// https://platform.moonshot.cn/docs/guide/use-kimi-k2-thinking-model
const INTERLEAVED = new RegExp(
  [
    'minimax-m2(.(\\d+))?(?:-[\\w-]+)?',
    'mimo-v2-flash',
    'glm-4.(\\d+)(?:-[\\w-]+)?',
    'kimi-k2-thinking?',
    'kimi-k2.5$'
  ].join('|'),
  'i'
)

export const isInterleavedThinkingModel = (m: Model): boolean => INTERLEAVED.test(baseId(m))
