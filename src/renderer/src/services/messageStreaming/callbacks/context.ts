/** What the groups of stream handlers share about the reply they are writing. */
import type { AppDispatch, RootState } from '@renderer/store'
import type { Message, MessageBlock } from '@renderer/types/newMessage'
import { MessageBlockType } from '@renderer/types/newMessage'

import type { BlockManager } from '../BlockManager'

/** Writes message fields and whole blocks of the reply to Dexie. */
export type SaveReplyUpdates = (
  id: string,
  topicId: string,
  fields: Partial<Message>,
  rows: MessageBlock[]
) => Promise<void>

export interface ReplyContext {
  readonly blocks: BlockManager
  readonly dispatch: AppDispatch
  readonly getState: () => RootState
  readonly topicId: string
  /** The assistant message being streamed. */
  readonly messageId: string
  readonly saveUpdates: SaveReplyUpdates
}

/** The reply as Redux holds it now. */
export const currentReply = (ctx: ReplyContext): Message | undefined => ctx.getState().messages.entities[ctx.messageId]

/** Blocks of `message` that are in the store, in message order. */
export function storedBlocksOf(ctx: ReplyContext, message?: Message | null): MessageBlock[] {
  if (!message?.blocks?.length) return []
  const { entities } = ctx.getState().messageBlocks
  return message.blocks.map((id) => entities[id]).filter((block): block is MessageBlock => !!block)
}

/** Main-text blocks of `message`, in message order. */
export const mainTextBlocksOf = (ctx: ReplyContext, message?: Message | null) =>
  storedBlocksOf(ctx, message).filter((block) => block.type === MessageBlockType.MAIN_TEXT)

/** The joined text of the main-text blocks of `message`. */
export const answerTextOf = (ctx: ReplyContext, message?: Message | null) =>
  mainTextBlocksOf(ctx, message)
    .map((block) => (typeof block.content === 'string' ? block.content : ''))
    .filter(Boolean)
    .join('\n\n')
