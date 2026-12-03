/** Types around the Vercel AI SDK calls made by the AI core. */
import type OpenAI from '@easyidea/openai'
import type { NotUndefined } from '@types'
import type { ImageModel, LanguageModel, ModelMessage, streamText } from 'ai'

/** `streamText` options without model, taking either a prompt or a message list (not both). */
export type StreamTextParams = Omit<Parameters<typeof streamText>[0], 'model' | 'messages'> &
  ({ prompt: string | Array<ModelMessage>; messages?: never } | { messages: Array<ModelMessage>; prompt?: never })

export type AiSdkModel = LanguageModel | ImageModel

export type OpenAIVerbosity = OpenAI.Responses.ResponseTextConfig['verbosity']
export type ValidOpenAIVerbosity = NotUndefined<OpenAIVerbosity>
export type OpenAIReasoningSummary = OpenAI.Reasoning['summary']
export type OpenAICompletionsStreamOptions = OpenAI.ChatCompletionStreamOptions
