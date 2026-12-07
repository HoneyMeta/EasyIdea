/**
 * One-shot completions for the mind map with the quick model (the one that names conversations),
 * falling back to the default model. Filing and restructuring only need "prompt in, JSON out", so
 * the call goes straight to the model's provider (like the API check and prompt optimisation do),
 * without the OpenCode agent's system prompt and tools: a filing call costs the prompt and the
 * outline, not the agent's ~18k tokens. Signed-in EasyIdea users and users with their own keys use
 * the same path; chat is not affected.
 */
import { loggerService } from '@logger'
import AiProviderNew, { type ModernAiProviderConfig } from '@renderer/aiCore/index_new'
import { isSupportTemperatureModel } from '@renderer/config/models'
import {
  getDefaultAssistant,
  getDefaultModel,
  getProviderByModel,
  getQuickModel
} from '@renderer/services/AssistantService'
import type { Assistant, Model } from '@renderer/types'
import type { StreamTextParams } from '@renderer/types/aiCoreTypes'

const logger = loggerService.withContext('MindMapQuickModel')

/** Asks the model once; the answer text, or null when the call fails or is cancelled. */
export type CompleteFn = (input: {
  systemPrompt: string
  userPrompt: string
  signal?: AbortSignal
}) => Promise<string | null>

/** Room for a batch or restructure answer (and a reasoning model's thinking), but no runaway essay. */
export const MAX_OUTPUT_TOKENS = 4096

/** A plain text request: no tools, web search, images or URL context. */
const PLAIN_CALL = {
  callType: 'mind-map',
  streamOutput: false,
  enableReasoning: false,
  isPromptToolUse: false,
  isSupportedToolUse: false,
  isImageGenerationEndpoint: false,
  enableWebSearch: false,
  enableGenerateImage: false,
  enableUrlContext: false
} as const

/** The request for one completion: the system and user prompt only, low temperature where allowed. */
export function buildQuickRequest(
  model: Model,
  input: { systemPrompt: string; userPrompt: string }
): { assistant: Assistant; params: StreamTextParams } {
  const assistant: Assistant = { ...getDefaultAssistant(), model, prompt: input.systemPrompt, mcpServers: undefined }
  const params: StreamTextParams = {
    system: input.systemPrompt,
    prompt: input.userPrompt,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    ...(isSupportTemperatureModel(model, assistant) ? { temperature: 0.2 } : {})
  }
  return { assistant, params }
}

export const completeWithQuickModel: CompleteFn = async ({ systemPrompt, userPrompt, signal }) => {
  const model = getQuickModel() || getDefaultModel()
  if (!model?.id) return null
  try {
    const { assistant, params } = buildQuickRequest(model, { systemPrompt, userPrompt })
    const client = new AiProviderNew(model, getProviderByModel(model))
    const config: ModernAiProviderConfig = { ...PLAIN_CALL, assistant, model, abortSignal: signal }
    const result = await client.completions(model.id, params, config)
    return result.getText().trim() || null
  } catch (error) {
    if (!signal?.aborted) logger.warn('Mind map model call failed', { model: model.id, error: String(error) })
    return null
  }
}
