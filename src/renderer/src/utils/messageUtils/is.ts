/** Type guards and status checks for messages and their blocks. */
import type * as Msg from '@renderer/types/newMessage'
import { AssistantMessageStatus, MessageBlockType } from '@renderer/types/newMessage'

export const isMainTextBlock = (block: Msg.MessageBlock): block is Msg.MainTextMessageBlock =>
  block.type === MessageBlockType.MAIN_TEXT

export const isVideoBlock = (block: Msg.MessageBlock): block is Msg.VideoMessageBlock =>
  block.type === MessageBlockType.VIDEO

export const isToolBlock = (block: Msg.MessageBlock): block is Msg.ToolMessageBlock =>
  block.type === MessageBlockType.TOOL

/** Statuses of an assistant reply that has not finished yet. */
const { PENDING, PROCESSING, SEARCHING } = AssistantMessageStatus
const UNFINISHED = new Set<Msg.Message['status']>([PENDING, PROCESSING, SEARCHING])

/** True while the reply is queued, streaming or searching. */
export const isMessageProcessing = (message: Msg.Message): boolean => UNFINISHED.has(message.status)
