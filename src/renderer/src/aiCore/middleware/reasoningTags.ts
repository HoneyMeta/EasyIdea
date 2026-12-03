/**
 * OpenAI-style APIs (and Azure OpenAI) may put a model's reasoning inside the answer text between
 * tags, even when no reasoning was asked for. The AI SDK middleware built here splits it out into
 * reasoning parts. Other provider types answer with separate reasoning already.
 */
import type { Model, Provider } from '@renderer/types'
import { extractReasoningMiddleware, type LanguageModelMiddleware } from 'ai'

/** The tag a model family wraps its reasoning in. */
function tagOf(modelId: string): string {
  if (modelId.includes('gpt-oss')) return 'reasoning'
  if (modelId.includes('gemini')) return 'thought'
  if (modelId.includes('seed-oss-36b')) return 'seed:think'
  return 'think'
}

/** The middlewares for a request to `provider`; `model` only picks the tag (none given: "think"). */
export function reasoningTagMiddlewares(provider: Provider, model?: Model): LanguageModelMiddleware[] {
  if (provider.type !== 'openai' && provider.type !== 'azure-openai') return []
  return [extractReasoningMiddleware({ tagName: tagOf(model?.id.toLowerCase() ?? '') })]
}
