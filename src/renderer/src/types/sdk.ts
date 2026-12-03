/**
 * Provider SDK shapes that still cross module boundaries: the model records a "list models"
 * call returns, and the tool-call records a response chunk may carry.
 */
import type Anthropic from '@anthropic-ai/sdk'
import type * as AnthropicApi from '@anthropic-ai/sdk/resources'
import type OpenAI from '@easyidea/openai'
import type * as Gemini from '@google/genai'

import type { Model } from './index'

/** A New API gateway model also lists the endpoint types it serves, as our own model record does. */
export type NewApiModel = OpenAI.Models.Model & Pick<Model, 'supported_endpoint_types'>

/** One entry of a provider's model list, in that provider's own shape. */
export type SdkModel = OpenAI.Models.Model | Anthropic.ModelInfo | Gemini.Model | NewApiModel

/** A tool call as one of the provider APIs reports it. */
export type SdkToolCall =
  | OpenAI.Chat.Completions.ChatCompletionMessageToolCall
  | OpenAI.Responses.ResponseFunctionToolCall
  | AnthropicApi.ToolUseBlock
  | Gemini.FunctionCall
  | { id: string; name: string; input: any; toolUseId: string }
