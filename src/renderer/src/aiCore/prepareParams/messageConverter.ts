/**
 * EasyIdea messages to AI SDK model messages.
 *
 * - user and system messages become user messages: their text, their images (vision models only) and
 *   their files (native file parts where the model takes them, else the files' text). A file sent by
 *   upload id (`fileid://`) turns the message into a system message with that id followed by the user
 *   message built so far; the files after it are not sent.
 * - assistant messages: reasoning parts first, then the trimmed text, then the files; an answer that
 *   was only images becomes the text "[Image]", since some APIs refuse empty assistant messages.
 * - image-editing models get the images of the previous answer added to the last user message.
 */
import type { ReasoningPart } from '@ai-sdk/provider-utils'
import { loggerService } from '@logger'
import { isImageEnhancementModel, isVisionModel } from '@renderer/config/models'
import type { Message, Model } from '@renderer/types'
import type { FileMessageBlock, ImageMessageBlock } from '@renderer/types/newMessage'
import {
  findFileBlocks,
  findImageBlocks,
  findThinkingBlocks,
  getMainTextContent
} from '@renderer/utils/messageUtils/find'
import { parseDataUrl } from '@shared/utils'
import type { AssistantModelMessage, FilePart, ImagePart, ModelMessage, TextPart, UserModelMessage } from 'ai'

import { convertFileBlockToFilePart, convertFileBlockToTextPart } from './fileParts'

const log = loggerService.withContext('messageConverter')

type UserPart = TextPart | FilePart | ImagePart

/** Image parts for image blocks: stored files as base64, base64 data URLs, remote URLs as they are. */
async function imageParts(blocks: ImageMessageBlock[]): Promise<ImagePart[]> {
  const parts: ImagePart[] = []
  for (const block of blocks) {
    if (block.file) {
      try {
        const { base64, mime } = await window.api.file.base64Image(block.file.id + block.file.ext)
        parts.push({ type: 'image', image: base64, mediaType: mime })
      } catch (error) {
        log.error('An image file could not be loaded and is left out', {
          fileId: block.file.id,
          fileName: block.file.origin_name,
          error: error as Error
        })
      }
      continue
    }
    if (!block.url) continue
    const dataUrl = parseDataUrl(block.url)
    if (dataUrl?.isBase64) {
      parts.push({ type: 'image', image: dataUrl.data, ...(dataUrl.mediaType ? { mediaType: dataUrl.mediaType } : {}) })
    } else if (block.url.startsWith('data:')) {
      log.error('A data URL that is not base64 is left out', { urlPrefix: `${block.url.slice(0, 50)}...` })
    } else {
      parts.push({ type: 'image', image: block.url })
    }
  }
  return parts
}

const isUploadReference = (part: FilePart) => typeof part.data === 'string' && part.data.startsWith('fileid://')

async function toUserMessage(message: Message, vision: boolean, model: Model): Promise<ModelMessage[]> {
  const parts: UserPart[] = []
  const text = getMainTextContent(message)
  if (text) parts.push({ type: 'text', text })
  if (vision) parts.push(...(await imageParts(findImageBlocks(message))))

  for (const block of findFileBlocks(message)) {
    const native = await convertFileBlockToFilePart(block, model)
    if (native && isUploadReference(native)) {
      return [
        { role: 'system', content: native.data as string },
        { role: 'user', content: parts.length > 0 ? parts : '' }
      ]
    }
    const part = native ?? (await textOf(block))
    if (part) parts.push(part)
  }
  return [{ role: 'user', content: parts }]
}

async function textOf(block: FileMessageBlock): Promise<TextPart | null> {
  const part = await convertFileBlockToTextPart(block)
  if (!part) log.warn(`${block.file.origin_name} could not be sent in any form`)
  return part
}

async function toAssistantMessage(message: Message, model: Model): Promise<AssistantModelMessage> {
  const parts: Array<TextPart | ReasoningPart | FilePart> = findThinkingBlocks(message).map((block) => ({
    type: 'reasoning' as const,
    text: block.content
  }))
  const text = getMainTextContent(message)?.trim()
  if (text) parts.push({ type: 'text', text })
  for (const block of findFileBlocks(message)) {
    const part = (await convertFileBlockToFilePart(block, model)) ?? (await convertFileBlockToTextPart(block))
    if (part) parts.push(part)
  }
  if (parts.length === 0 && findImageBlocks(message).length > 0) parts.push({ type: 'text', text: '[Image]' })
  return { role: 'assistant', content: parts }
}

/** Adds the images of the answer before the last message to the last user message. */
async function withPreviousImages(messages: Message[], converted: ModelMessage[]): Promise<ModelMessage[]> {
  const lastUser = converted.findLastIndex((entry) => entry.role === 'user')
  if (lastUser < 0) return converted
  const previousAnswer = messages.slice(0, -1).findLast((entry) => entry.role === 'assistant')
  const images = await imageParts(previousAnswer ? findImageBlocks(previousAnswer) : [])
  if (images.length === 0) return converted

  const { content } = converted[lastUser] as UserModelMessage
  const parts: UserPart[] = typeof content === 'string' ? [{ type: 'text', text: content }] : [...content]
  const merged = [...converted]
  merged[lastUser] = { role: 'user', content: [...parts, ...images] }
  return merged
}

/** The messages as AI SDK model messages for `model` (see the module comment for the rules). */
export async function convertMessagesToSdkMessages(messages: Message[], model: Model): Promise<ModelMessage[]> {
  const vision = isVisionModel(model)
  const converted: ModelMessage[] = []
  for (const message of messages) {
    if (message.role === 'user' || message.role === 'system') {
      converted.push(...(await toUserMessage(message, vision, model)))
    } else {
      converted.push(await toAssistantMessage(message, model))
    }
  }
  return isImageEnhancementModel(model) ? withPreviousImages(messages, converted) : converted
}
