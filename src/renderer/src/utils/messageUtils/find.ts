/**
 * Lookups from a message to its blocks. Messages store block ids only; the
 * blocks themselves live in the message-block slice of the Redux store.
 * Ids whose block is not loaded are skipped, and block order follows
 * `message.blocks`.
 */
import store from '@renderer/store'
import { messageBlocksSelectors } from '@renderer/store/messageBlock'
import type { Message, MessageBlock } from '@renderer/types/newMessage'
import { MessageBlockType } from '@renderer/types/newMessage'

/** Narrows the block union to the member whose `type` is `T`. */
type BlockOf<T extends MessageBlockType> = Extract<MessageBlock, { type: T }>

/** All loaded blocks of a message, in message order. Tolerates a missing message or block list. */
export const findAllBlocks = (msg: Message): MessageBlock[] => {
  if (!msg?.blocks?.length) return []
  const snapshot = store.getState()
  const resolved = msg.blocks.map((id) => messageBlocksSelectors.selectById(snapshot, id))
  return resolved.filter((block): block is MessageBlock => block !== undefined)
}

function blocksOfType<T extends MessageBlockType>(message: Message, type: T): BlockOf<T>[] {
  return findAllBlocks(message).filter((block): block is BlockOf<T> => block.type === type)
}

/** Joins the `content` of the given blocks with a blank line between them. */
const joinContent = (blocks: { content: string }[]): string => blocks.map((block) => block.content).join('\n\n')

export const findMainTextBlocks = (message: Message) => blocksOfType(message, MessageBlockType.MAIN_TEXT)

export const findThinkingBlocks = (message: Message) => blocksOfType(message, MessageBlockType.THINKING)

export const findImageBlocks = (message: Message) => blocksOfType(message, MessageBlockType.IMAGE)

export const findFileBlocks = (message: Message) => blocksOfType(message, MessageBlockType.FILE)

/** The message's answer text: every main-text block, separated by blank lines. */
export const getMainTextContent = (message: Message): string => joinContent(findMainTextBlocks(message))

/** The message's reasoning text: every thinking block, separated by blank lines. */
export const getThinkingContent = (message: Message): string => joinContent(findThinkingBlocks(message))
