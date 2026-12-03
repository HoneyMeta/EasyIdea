/**
 * Small message helpers for the chat surfaces: building a user message (with its text, image
 * and file blocks) or an assistant stub, deleting a message's files and the provider rate limit.
 */
import store from '@renderer/store'
import { messageBlocksSelectors } from '@renderer/store/messageBlock'
import { selectMessagesForTopic } from '@renderer/store/newMessage'
import type { Assistant, FileMetadata, Topic } from '@renderer/types'
import { FILE_TYPE } from '@renderer/types'
import type { Message, MessageBlock } from '@renderer/types/newMessage'
import { MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import * as build from '@renderer/utils/messageUtils/create'
import { uuid } from '@renderer/utils/uuid'
import { t } from 'i18next'

import { getAssistantProvider, getDefaultModel } from './AssistantService'
import FileManager from './FileManager'

const done = { status: MessageBlockStatus.SUCCESS }
const modelOf = (assistant: Assistant) => assistant.model || getDefaultModel()

/** Deletes the files attached to the message's image and file blocks. */
export function deleteMessageFiles(target: Message) {
  for (const id of target.blocks ?? []) {
    const block = messageBlocksSelectors.selectById(store.getState(), id)
    const carriesFile = block?.type === MessageBlockType.IMAGE || block?.type === MessageBlockType.FILE
    const attached = carriesFile ? (block as { file?: FileMetadata }).file : undefined
    if (attached) FileManager.deleteFiles([attached])
  }
}

type NewUserMessage = { message: Message; blocks: MessageBlock[] }

/** Who sends where, the text and files, and message fields copied as they are. */
export type UserMessageInput = {
  assistant: Assistant
  topic: Topic
  content?: string
  files?: FileMetadata[]
} & Partial<Pick<Message, 'type' | 'mentions' | 'selectedSkills' | 'usage'>>

/**
 * A new user message and its blocks (not stored anywhere yet): a text block when `content` is
 * given (also when empty), then an image block per image file and a file block per other file.
 */
export function getUserMessage(input: UserMessageInput): NewUserMessage {
  const model = modelOf(input.assistant)
  const id = uuid()
  const textBlocks = input.content === undefined ? [] : [build.createMainTextBlock(id, input.content, done)]
  const fileBlocks = (input.files ?? []).map((attached) =>
    attached.type === FILE_TYPE.IMAGE
      ? build.createImageBlock(id, { file: attached, ...done })
      : build.createFileBlock(id, attached, done)
  )
  const blocks: MessageBlock[] = [...textBlocks, ...fileBlocks]

  const fields = { id, modelId: model?.id, model, blocks: blocks.map((block) => block.id) }
  const extras = {
    mentions: input.mentions,
    selectedSkills: input.selectedSkills,
    type: input.type,
    usage: input.usage
  }
  return { blocks, message: build.createMessage('user', input.topic.id, input.assistant.id, { ...fields, ...extras }) }
}

/** An empty assistant message for the assistant's model (or the default model). */
export function getAssistantMessage(input: { assistant: Assistant; topic: Topic }): Message {
  const model = modelOf(input.assistant)
  return build.createAssistantMessage(input.assistant.id, input.topic.id, { modelId: model?.id, model })
}

/**
 * True (with a warning saying how long to wait) when the assistant's provider has a rate limit
 * in seconds and the topic's last message is more recent than that.
 */
export function checkRateLimit(sender: Assistant): boolean {
  const limitSeconds = getAssistantProvider(sender)?.rateLimit
  if (!limitSeconds) return false

  const recent = selectMessagesForTopic(store.getState(), sender.topics[0].id)
  if (!recent || recent.length <= 1) return false

  const sinceLast = Date.now() - new Date(recent[recent.length - 1].createdAt).getTime()
  const limitMs = limitSeconds * 1000
  if (sinceLast >= limitMs) return false

  window.toast.warning(t('message.warning.rate.limit', { seconds: Math.ceil((limitMs - sinceLast) / 1000) }))
  return true
}
