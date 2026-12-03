import { loggerService } from '@logger'
import { findKnownModelContextLimit } from '@shared/config/modelContextLimits'

import { CacheService } from './CacheService'
import { openCodeConversationBridge } from './OpenCodeConversationBridge'

const logger = loggerService.withContext('OpenCodeContextMetricsService')

export type OpenCodeRawSessionMessage = Record<string, unknown>

export type OpenCodeContextMetricsSource = 'assistant-info' | 'step-finish' | 'unavailable'

export type OpenCodeContextMetrics = {
  contextLimit: number
  limitModelLabel?: string
  limitProviderLabel?: string
  modelLabel?: string
  providerLabel?: string
  source: OpenCodeContextMetricsSource
  totalTokens: number | null
  usagePercent: number | null
}

type TokenSummary = {
  totalTokens: number
}

const DEFAULT_CONTEXT_LIMIT = 128_000
const MODEL_LIMIT_CACHE_TTL = 10 * 60 * 1000
const MODEL_LIMIT_CACHE_PREFIX = 'opencode.context-limit.v2'

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function readNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function readPositiveNumber(value: unknown): number | undefined {
  const number = readNumber(value)
  return typeof number === 'number' && number > 0 ? number : undefined
}

function sumTokenParts(parts: Array<number | undefined>) {
  let total = 0
  let found = false
  for (const value of parts) {
    if (typeof value !== 'number') {
      continue
    }
    found = true
    total += value
  }
  return found ? total : undefined
}

function readNestedNumber(record: Record<string, unknown>, nestedKey: string, valueKey: string): number | undefined {
  return readNumber(asRecord(record[nestedKey])?.[valueKey])
}

function readTokenComponentTotal(record: Record<string, unknown>) {
  return (
    readPositiveNumber(record.total) ??
    readPositiveNumber(record.total_tokens) ??
    readPositiveNumber(record.totalTokenCount) ??
    readPositiveNumber(record.totalTokens)
  )
}

function readTokenSummary(value: unknown): TokenSummary | undefined {
  const record = asRecord(value)
  if (!record) {
    return undefined
  }

  const cache = asRecord(record.cache)
  const input =
    readNumber(record.input) ??
    readNumber(record.input_tokens) ??
    readNumber(record.prompt_tokens) ??
    readNumber(record.promptTokens) ??
    readNumber(record.inputTokens) ??
    readNestedNumber(record, 'input', 'total')
  const output =
    readNumber(record.output) ??
    readNumber(record.output_tokens) ??
    readNumber(record.completion_tokens) ??
    readNumber(record.completionTokens) ??
    readNumber(record.outputTokens) ??
    readNestedNumber(record, 'output', 'total')
  const reasoning =
    readNumber(record.reasoning) ??
    readNumber(record.reasoning_tokens) ??
    readNumber(record.reasoningTokens) ??
    readNestedNumber(record, 'outputTokenDetails', 'reasoningTokens') ??
    readNestedNumber(record, 'completion_tokens_details', 'reasoning_tokens')
  const cacheRead =
    readNumber(cache?.read) ??
    readNumber(record.cache_read) ??
    readNumber(record.cacheRead) ??
    readNumber(record.cacheReadTokens) ??
    readNumber(record.cachedInputTokens) ??
    readNestedNumber(record, 'inputTokenDetails', 'cacheReadTokens') ??
    readNestedNumber(record, 'prompt_tokens_details', 'cached_tokens')
  const cacheWrite =
    readNumber(cache?.write) ??
    readNumber(record.cache_write) ??
    readNumber(record.cacheWrite) ??
    readNumber(record.cacheWriteTokens) ??
    readNestedNumber(record, 'inputTokenDetails', 'cacheWriteTokens')

  const directTotal = readTokenComponentTotal(record)
  const cacheTotal = (cacheRead ?? 0) + (cacheWrite ?? 0)
  const hasContextTokenParts =
    typeof input === 'number' || typeof cacheRead === 'number' || typeof cacheWrite === 'number'
  const componentTotal = hasContextTokenParts
    ? sumTokenParts([input, output, reasoning, cacheRead, cacheWrite])
    : undefined
  // Some providers report input without cached tokens before OpenCode subtracts cache again.
  // Recover that double-subtracted cache so the context meter does not appear to reset.
  const hasNegativeCachedInput = typeof input === 'number' && input < 0 && cacheTotal > 0
  const recoveredInput = hasNegativeCachedInput ? input + cacheTotal : undefined
  const recoveredTotal =
    typeof recoveredInput === 'number' && recoveredInput > 0
      ? sumTokenParts([recoveredInput, output, reasoning, cacheRead, cacheWrite])
      : hasNegativeCachedInput && typeof directTotal === 'number'
        ? directTotal + cacheTotal
        : undefined
  const total = recoveredTotal ?? componentTotal ?? directTotal

  if (typeof total !== 'number' || total <= 0) {
    return undefined
  }

  return { totalTokens: total }
}

function readModelRef(info: Record<string, unknown>) {
  const directProviderLabel = readString(info.providerLabel) ?? readString(info.providerID)
  const directModelLabel = readString(info.modelLabel) ?? readString(info.modelID)
  if (directProviderLabel || directModelLabel) {
    return {
      modelLabel: directModelLabel,
      providerLabel: directProviderLabel
    }
  }

  const nestedModel =
    asRecord(info.model) ?? asRecord(asRecord(info.run)?.model) ?? asRecord(asRecord(info.request)?.model)

  return {
    modelLabel: readString(nestedModel?.modelID) ?? readString(nestedModel?.id) ?? readString(nestedModel?.name),
    providerLabel: readString(nestedModel?.providerID) ?? readString(nestedModel?.provider)
  }
}

function splitQualifiedModelId(modelId?: string) {
  if (!modelId) {
    return {}
  }

  const separatorIndex = modelId.indexOf(':')
  if (separatorIndex <= 0 || separatorIndex >= modelId.length - 1) {
    return { modelLabel: modelId }
  }

  return {
    modelLabel: modelId.slice(separatorIndex + 1),
    providerLabel: modelId.slice(0, separatorIndex)
  }
}

function buildMetrics(
  source: OpenCodeContextMetricsSource,
  totalTokens: number | null,
  modelLabel?: string,
  providerLabel?: string,
  currentModelId?: string
): OpenCodeContextMetrics {
  const fallbackLabels = splitQualifiedModelId(currentModelId)
  const resolvedModelLabel = modelLabel || fallbackLabels.modelLabel
  const resolvedProviderLabel = providerLabel || fallbackLabels.providerLabel
  const limitModelLabel = fallbackLabels.modelLabel || resolvedModelLabel
  const limitProviderLabel = fallbackLabels.providerLabel || resolvedProviderLabel
  // 初始值也优先用共享配置里的已知模型上限，128K 只作为最后兜底（避免异步解析前/失败时显示错误比例）
  const contextLimit =
    findKnownModelContextLimit(limitModelLabel || currentModelId, limitProviderLabel)?.context ??
    findKnownModelContextLimit(currentModelId)?.context ??
    DEFAULT_CONTEXT_LIMIT

  return {
    contextLimit,
    limitModelLabel,
    limitProviderLabel,
    modelLabel: resolvedModelLabel,
    providerLabel: resolvedProviderLabel,
    source,
    totalTokens,
    usagePercent: typeof totalTokens === 'number' ? Math.min(Math.round((totalTokens / contextLimit) * 100), 100) : null
  }
}

function getAssistantInfoMetrics(messages: OpenCodeRawSessionMessage[]) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    const info = asRecord(message.info)
    if (!info || readString(info.role) !== 'assistant') {
      continue
    }

    const usage = asRecord(info.usage)
    const tokenSummary =
      readTokenSummary(info.tokens) ??
      readTokenSummary(usage?.tokens) ??
      readTokenSummary(usage) ??
      readTokenSummary(info)

    if (!tokenSummary) {
      continue
    }

    return {
      ...readModelRef(info),
      totalTokens: tokenSummary.totalTokens
    }
  }

  return undefined
}

function getStepFinishMetrics(messages: OpenCodeRawSessionMessage[]) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    const info = asRecord(message.info)
    if (!info || readString(info.role) !== 'assistant') {
      continue
    }

    const parts = Array.isArray(message.parts) ? message.parts : []
    for (let partIndex = parts.length - 1; partIndex >= 0; partIndex -= 1) {
      const part = asRecord(parts[partIndex])
      if (!part || readString(part.type) !== 'step-finish') {
        continue
      }

      const tokenSummary = readTokenSummary(part.tokens)
      if (!tokenSummary) {
        continue
      }

      return {
        ...readModelRef(info),
        totalTokens: tokenSummary.totalTokens
      }
    }
  }

  return undefined
}

export function getOpenCodeContextMetrics(
  messages: OpenCodeRawSessionMessage[] = [],
  currentModelId?: string
): OpenCodeContextMetrics {
  const assistantInfoMetrics = getAssistantInfoMetrics(messages)
  if (assistantInfoMetrics) {
    return buildMetrics(
      'assistant-info',
      assistantInfoMetrics.totalTokens,
      assistantInfoMetrics.modelLabel,
      assistantInfoMetrics.providerLabel,
      currentModelId
    )
  }

  const stepFinishMetrics = getStepFinishMetrics(messages)
  if (stepFinishMetrics) {
    return buildMetrics(
      'step-finish',
      stepFinishMetrics.totalTokens,
      stepFinishMetrics.modelLabel,
      stepFinishMetrics.providerLabel,
      currentModelId
    )
  }

  return buildMetrics('unavailable', null, undefined, undefined, currentModelId)
}

export function areOpenCodeContextMetricsEqual(left: OpenCodeContextMetrics, right: OpenCodeContextMetrics): boolean {
  return (
    left.contextLimit === right.contextLimit &&
    left.limitModelLabel === right.limitModelLabel &&
    left.limitProviderLabel === right.limitProviderLabel &&
    left.modelLabel === right.modelLabel &&
    left.providerLabel === right.providerLabel &&
    left.source === right.source &&
    left.totalTokens === right.totalTokens &&
    left.usagePercent === right.usagePercent
  )
}

export function getOpenCodeContextMetricsModelId(
  metrics: OpenCodeContextMetrics,
  currentModelId?: string
): string | undefined {
  const normalizedCurrentModelId = currentModelId?.trim()
  if (normalizedCurrentModelId) {
    return normalizedCurrentModelId
  }

  if (metrics.limitProviderLabel && metrics.limitModelLabel) {
    return `${metrics.limitProviderLabel}:${metrics.limitModelLabel}`
  }

  if (metrics.providerLabel && metrics.modelLabel) {
    return `${metrics.providerLabel}:${metrics.modelLabel}`
  }

  return undefined
}

export function applyOpenCodeResolvedContextLimit(
  metrics: OpenCodeContextMetrics,
  contextLimit?: number | null
): OpenCodeContextMetrics {
  const normalizedLimit =
    typeof contextLimit === 'number' && Number.isFinite(contextLimit) && contextLimit > 0
      ? Math.floor(contextLimit)
      : undefined
  const nextContextLimit = normalizedLimit ?? metrics.contextLimit ?? DEFAULT_CONTEXT_LIMIT

  return {
    ...metrics,
    contextLimit: nextContextLimit,
    usagePercent:
      typeof metrics.totalTokens === 'number'
        ? Math.min(Math.round((metrics.totalTokens / nextContextLimit) * 100), 100)
        : null
  }
}

export async function resolveOpenCodeContextLimit(modelId?: string): Promise<number | undefined> {
  const normalizedModelId = modelId?.trim()
  if (!normalizedModelId) {
    return undefined
  }

  const cacheKey = `${MODEL_LIMIT_CACHE_PREFIX}:${normalizedModelId}`
  const cached = CacheService.get<number>(cacheKey)
  if (typeof cached === 'number' && Number.isFinite(cached) && cached > 0) {
    return cached
  }

  // IPC 查询失败/暂不可用时不能静默回退到 128K 兜底：对已知模型（EasyIdea 托管、
  // Claude/Gemini/GPT 系等）用共享配置本地解析出正确上限，避免上下文气泡显示错误比例。
  const knownLimit = (() => {
    const separatorIndex = normalizedModelId.search(/[.:]/u)
    const providerId = separatorIndex > 0 ? normalizedModelId.slice(0, separatorIndex) : undefined
    const bareModelId = separatorIndex > 0 ? normalizedModelId.slice(separatorIndex + 1) : normalizedModelId
    return (findKnownModelContextLimit(normalizedModelId) ?? findKnownModelContextLimit(bareModelId, providerId))
      ?.context
  })()

  try {
    const resolved = await openCodeConversationBridge.resolveModelLimits({ modelId: normalizedModelId })
    const contextLimit =
      typeof resolved.context === 'number' && Number.isFinite(resolved.context) && resolved.context > 0
        ? Math.floor(resolved.context)
        : undefined

    if (typeof contextLimit === 'number') {
      CacheService.set(cacheKey, contextLimit, MODEL_LIMIT_CACHE_TTL)
      return contextLimit
    }

    if (typeof knownLimit === 'number') {
      logger.warn('resolveModelLimits returned no context limit; using known model fallback', {
        knownLimit,
        modelId: normalizedModelId
      })
      return knownLimit
    }

    return undefined
  } catch (error) {
    logger.warn('Failed to resolve OpenCode model context limit over IPC', {
      error: error instanceof Error ? error.message : String(error),
      knownLimit,
      modelId: normalizedModelId
    })
    return knownLimit
  }
}
