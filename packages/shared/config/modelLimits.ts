import {
  EASYIDEA_MANAGED_EXPERT_AGENT_OUTPUT_LIMIT,
  EASYIDEA_PERSONAL_CONTEXT_LIMIT,
  findKnownModelContextLimit,
  isEasyIdeaManagedExpertAgentModel
} from './modelContextLimits'

export const DEFAULT_MODEL_OUTPUT_LIMIT = 4096
export const DEFAULT_MODEL_CONTEXT_LIMIT = 256_000
export const DEEPSEEK_MAX_OUTPUT_TOKENS = 8192

export type ResolvedModelLimits = {
  context: number
  input?: number
  output: number
}

type ModelLike = {
  id?: string
  contextLength?: unknown
  contextWindow?: unknown
  context_length?: unknown
  context_window?: unknown
  inputTokens?: unknown
  limit?: unknown
  maxCompletionTokens?: unknown
  maxContextTokens?: unknown
  maxInputTokens?: unknown
  maxOutputTokens?: unknown
  maxTokens?: unknown
  max_completion_tokens?: unknown
  max_context_tokens?: unknown
  max_input_tokens?: unknown
  max_output_tokens?: unknown
  max_tokens?: unknown
}

type ProviderLike = {
  id?: string
  apiHost?: string
}

export function readPositiveInt(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return undefined
  }

  const normalized = Math.floor(value)
  return normalized > 0 ? normalized : undefined
}

export function resolveModelLimits(model?: ModelLike | null, provider?: ProviderLike | null): ResolvedModelLimits {
  const looseModel = (model || {}) as Record<string, unknown>
  const limit = (looseModel.limit && typeof looseModel.limit === 'object' ? looseModel.limit : {}) as Record<
    string,
    unknown
  >
  const knownContextLimit = findKnownModelContextLimit(
    typeof looseModel.id === 'string' ? looseModel.id : undefined,
    provider?.id
  )
  // 个人版与企业版托管 Expert Agent 统一用此上限，且优先于模型对象上（可能是旧持久化值）的
  // maxContextTokens/contextWindow，避免本地早先存的 384K 盖过新上限。
  const easyIdeaManagedContextLimit = isEasyIdeaManagedExpertAgentModel(
    typeof looseModel.id === 'string' ? looseModel.id : undefined,
    provider?.id
  )
    ? EASYIDEA_PERSONAL_CONTEXT_LIMIT
    : undefined

  // 托管 Expert Agent 强制使用统一的高输出上限，优先于模型对象/默认值（默认 4096 会截断长文写入并导致空步骤自终止）
  const easyIdeaManagedOutputLimit = isEasyIdeaManagedExpertAgentModel(
    typeof looseModel.id === 'string' ? looseModel.id : undefined,
    provider?.id
  )
    ? EASYIDEA_MANAGED_EXPERT_AGENT_OUTPUT_LIMIT
    : undefined

  const output =
    easyIdeaManagedOutputLimit ||
    readPositiveInt(limit.output) ||
    readPositiveInt(looseModel.maxOutputTokens) ||
    readPositiveInt(looseModel.max_output_tokens) ||
    readPositiveInt(looseModel.maxCompletionTokens) ||
    readPositiveInt(looseModel.max_completion_tokens) ||
    readPositiveInt(looseModel.maxTokens) ||
    readPositiveInt(looseModel.max_tokens) ||
    (provider?.id === 'deepseek' || /api\.deepseek\.com/iu.test(provider?.apiHost || '')
      ? DEEPSEEK_MAX_OUTPUT_TOKENS
      : DEFAULT_MODEL_OUTPUT_LIMIT)

  const context =
    easyIdeaManagedContextLimit ||
    readPositiveInt(limit.context) ||
    readPositiveInt(limit.input) ||
    readPositiveInt(looseModel.maxContextTokens) ||
    readPositiveInt(looseModel.contextWindow) ||
    readPositiveInt(looseModel.context_window) ||
    readPositiveInt(looseModel.contextLength) ||
    readPositiveInt(looseModel.context_length) ||
    readPositiveInt(looseModel.max_context_tokens) ||
    knownContextLimit?.context ||
    Math.max(DEFAULT_MODEL_CONTEXT_LIMIT, output * 8)

  const inputLimit =
    readPositiveInt(limit.input) ||
    readPositiveInt(looseModel.inputTokens) ||
    readPositiveInt(looseModel.maxInputTokens) ||
    readPositiveInt(looseModel.max_input_tokens)

  return {
    context,
    ...(inputLimit ? { input: inputLimit } : {}),
    output
  }
}
