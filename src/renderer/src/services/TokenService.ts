/**
 * Token estimates for when a provider reports no usage: text is measured with tokenx, an image
 * counts one token per 100 bytes.
 */
import type { Assistant, FileMetadata, Usage } from '@renderer/types'
import { FILE_TYPE } from '@renderer/types'
import type { Message } from '@renderer/types/newMessage'
import { filterAfterContextClearMessages, filterMessages } from '@renderer/utils/messageUtils/filters'
import { findFileBlocks, getMainTextContent, getThinkingContent } from '@renderer/utils/messageUtils/find'
import { takeRight } from 'lodash'
import { approximateTokenSize as tokensIn } from 'tokenx'

import { getAssistantSettings } from './AssistantService'

export const estimateTextTokens = (text: string): number => tokensIn(text)

const imageTokens = (files: FileMetadata[]) =>
  files.filter((file) => file.type === FILE_TYPE.IMAGE).reduce((sum, image) => sum + Math.floor(image.size / 100), 0)

/** Usage of one piece of input: the text counts as prompt and completion; images add to the total. */
function usageOf(text: string, files: FileMetadata[]): Usage {
  const tokens = estimateTextTokens(text)
  const images = imageTokens(files)
  return { prompt_tokens: tokens, completion_tokens: tokens, total_tokens: tokens + (images ? images - 7 : 0) }
}

/** Usage of what the user is about to send. */
export async function estimateUserPromptUsage(input: { content?: string; files?: FileMetadata[] }): Promise<Usage> {
  return usageOf(input.content || '', input.files ?? [])
}

/** Usage of one message: its main text and thinking, and its images. */
function estimateMessageUsage(message: Message): Usage {
  const files = findFileBlocks(message).map((block) => block.file)
  const text = [getMainTextContent(message), getThinkingContent(message)].filter((part) => part !== undefined).join(' ')
  return usageOf(text, files)
}

/** Text of a message as the model would read it: its main text, then its text attachments. */
async function messageTexts(message: Message): Promise<string[]> {
  const texts = [getMainTextContent(message)]
  for (const { file } of findFileBlocks(message)) {
    texts.push(file?.type === FILE_TYPE.TEXT ? await window.api.file.read(file.id + file.ext, true) : '')
  }
  return texts
}

/** What a message that already has usage adds: the total for user messages, the completion for replies. */
const reportedTokens = (message: Message) =>
  (message.role === 'user' ? message.usage?.total_tokens : message.usage?.completion_tokens) ?? 0

/**
 * Tokens the conversation sends as context: the assistant prompt plus the messages within the
 * assistant's context count; messages without usage are estimated from their text.
 */
async function estimateHistoryTokens(assistant: Assistant, history: Message[]): Promise<number> {
  const limit = getAssistantSettings(assistant).contextCount
  const inContext = filterMessages(filterAfterContextClearMessages(takeRight(history, limit)))

  const withUsage = inContext.filter((message) => message.usage)
  const unreported: string[] = []
  for (const message of inContext.filter((m) => !m.usage)) unreported.push(...(await messageTexts(message)))

  const reported = withUsage.reduce((sum, message) => sum + reportedTokens(message), 0)
  return estimateTextTokens(assistant.prompt + unreported.join('\n')) + reported
}

/** Usage of a finished exchange: the last message is the reply, the ones before it the context. */
export async function estimateMessagesUsage(exchange: { assistant: Assistant; messages: Message[] }): Promise<Usage> {
  const { assistant, messages } = exchange
  const prompt_tokens = await estimateHistoryTokens(assistant, messages.slice(0, -1))
  const { completion_tokens } = estimateMessageUsage(messages[messages.length - 1])
  return { prompt_tokens, completion_tokens, total_tokens: prompt_tokens + completion_tokens }
}
