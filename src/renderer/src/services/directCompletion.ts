/**
 * One-shot completions that go straight to the model's provider, like the API check and prompt
 * optimisation: "prompt in, text out" for conversation titles, reader translations, paper summaries
 * and the mind map. The OpenCode agent adds its system prompt and tools to every turn (15–24k tokens)
 * and a session to the history; none of that helps these tasks. Signed-in EasyIdea users and users with
 * their own keys use the same path; chat is not affected.
 */
import AiProviderNew, { type ModernAiProviderConfig } from '@renderer/aiCore/index_new'
import { isSupportTemperatureModel } from '@renderer/config/models'
import { getDefaultAssistant, getProviderByModel } from '@renderer/services/AssistantService'
import type { Assistant, Model } from '@renderer/types'
import type { StreamTextParams } from '@renderer/types/aiCoreTypes'

import {
  showEasyIdeaNoValidModelConfiguredDialog,
  showEasyIdeaTrialQuotaExceededDialog
} from './EasyIdeaAiQuotaDialogService'

export interface DirectCompletionInput {
  model: Model | null | undefined
  /** names the task in the request config, e.g. 'mind-map' */
  callType: string
  systemPrompt: string
  userPrompt: string
  signal?: AbortSignal
  /** none: the provider's own limit */
  maxOutputTokens?: number
  /** the user asked for this answer: a dialog says when there is no model or the EasyIdea quota is used up */
  showDialogs?: boolean
}

/** A plain text request: no tools, web search, images or URL context. */
const PLAIN_CALL = {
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
function buildRequest(
  model: Model,
  { systemPrompt, userPrompt, maxOutputTokens }: DirectCompletionInput
): { assistant: Assistant; params: StreamTextParams } {
  const assistant: Assistant = { ...getDefaultAssistant(), model, prompt: systemPrompt, mcpServers: undefined }
  const params: StreamTextParams = {
    system: systemPrompt,
    prompt: userPrompt,
    ...(maxOutputTokens ? { maxOutputTokens } : {}),
    ...(isSupportTemperatureModel(model, assistant) ? { temperature: 0.2 } : {})
  }
  return { assistant, params }
}

type ErrorDetails = { responseBody?: unknown; responseJson?: unknown; errorCode?: string; userMessage?: string }

/**
 * The AI SDK keeps the server's answer as text (`responseBody`), sometimes on a nested error; the app's
 * error dialogs read `responseJson`, `errorCode` and `userMessage`. Copies them over on the same error.
 */
export function withServerDetails(failure: unknown): Error {
  const error = failure instanceof Error ? failure : new Error(String(failure))
  const details = error as Error & ErrorDetails
  if (details.responseJson) return error
  const nested = failure as { lastError?: ErrorDetails; cause?: ErrorDetails } | null
  const body = details.responseBody ?? nested?.lastError?.responseBody ?? nested?.cause?.responseBody
  if (typeof body !== 'string') return error
  try {
    const json = JSON.parse(body) as Record<string, unknown> | null
    if (!json || typeof json !== 'object') return error
    details.responseJson = json
    if (typeof json.error === 'string') details.errorCode ??= json.error
    if (typeof json.message === 'string') details.userMessage ??= json.message
  } catch {
    // not JSON: the error's own message has to do
  }
  return error
}

/** Asks the model once and returns the trimmed answer ('' when it is empty). Throws when the call fails. */
export async function completeDirectly(input: DirectCompletionInput): Promise<string> {
  const { model, signal, callType } = input
  // the SDK reports the request's own error here; the text promise only says "no output generated"
  let requestError: unknown
  try {
    if (!model?.id) throw new Error('No valid model configured. Please configure a model in Settings.')
    const { assistant, params } = buildRequest(model, input)
    const client = new AiProviderNew(model, getProviderByModel(model))
    const config: ModernAiProviderConfig = { ...PLAIN_CALL, callType, assistant, model, abortSignal: signal }
    const onError: StreamTextParams['onError'] = ({ error }) => {
      requestError ??= error
    }
    const result = await client.completions(model.id, { ...params, onError }, config)
    return result.getText().trim()
  } catch (error) {
    const detailed = withServerDetails(requestError ?? error)
    if (input.showDialogs && !signal?.aborted) {
      await showEasyIdeaNoValidModelConfiguredDialog(detailed)
      await showEasyIdeaTrialQuotaExceededDialog(detailed)
    }
    throw detailed
  }
}
