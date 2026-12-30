/**
 * One-shot completions for the mind map with the quick model (the one that names conversations),
 * falling back to the default model. Filing and restructuring only need "prompt in, JSON out", so
 * the call goes straight to the model's provider (see directCompletion.ts): a filing call costs the
 * prompt and the outline, not the OpenCode agent's ~18k tokens.
 */
import { loggerService } from '@logger'
import { getDefaultModel, getQuickModel } from '@renderer/services/AssistantService'
import { completeDirectly } from '@renderer/services/directCompletion'

const logger = loggerService.withContext('MindMapQuickModel')

/** Asks the model once; the answer text, or null when the call fails or is cancelled. */
export type CompleteFn = (input: {
  systemPrompt: string
  userPrompt: string
  signal?: AbortSignal
}) => Promise<string | null>

/** Room for a batch or restructure answer (and a reasoning model's thinking), but no runaway essay. */
export const MAX_OUTPUT_TOKENS = 4096

export const completeWithQuickModel: CompleteFn = async (input) => {
  const model = getQuickModel() || getDefaultModel()
  if (!model?.id) return null
  try {
    const answer = await completeDirectly({ ...input, model, callType: 'mind-map', maxOutputTokens: MAX_OUTPUT_TOKENS })
    return answer || null
  } catch (error) {
    if (!input.signal?.aborted) logger.warn('Mind map model call failed', { model: model.id, error: String(error) })
    return null
  }
}
