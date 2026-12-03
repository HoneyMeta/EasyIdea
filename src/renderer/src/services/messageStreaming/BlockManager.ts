/**
 * Keeps track of the block a streaming reply is currently writing and decides how a change to a
 * block reaches the store: repeated changes to the same kind of block go through the per-block
 * throttle, while a change of block kind or a finished block is written to Redux and Dexie at
 * once (dropping any throttled write still pending for the block that is left behind).
 */
import { loggerService } from '@logger'
import type { AppDispatch, RootState } from '@renderer/store'
import { updateOneBlock, upsertOneBlock } from '@renderer/store/messageBlock'
import { newMessagesActions } from '@renderer/store/newMessage'
import type { Message, MessageBlock, MessageBlockType as BlockKind } from '@renderer/types/newMessage'
import { MessageBlockType } from '@renderer/types/newMessage'

const log = loggerService.withContext('BlockManager')

/** The block that streamed changes currently go to. */
export interface ActiveBlock {
  id: string
  type: BlockKind
}

type SaveOneBlock = (id: string | null, messageId: string, topicId: string, read: () => RootState) => Promise<void>
type SaveMessage = (
  messageId: string,
  topicId: string,
  fields: Partial<Message>,
  blocks: MessageBlock[]
) => Promise<void>

export interface BlockManagerDependencies {
  readonly dispatch: AppDispatch
  readonly getState: () => RootState
  /** Writes the current Redux copy of one block to Dexie. */
  readonly saveUpdatedBlockToDB: SaveOneBlock
  /** Writes message fields and whole blocks to Dexie. */
  readonly saveUpdatesToDB: SaveMessage
  /** The assistant message being streamed, and its topic. */
  readonly assistantMsgId: string
  readonly topicId: string
  /** Queues a change for the block's throttle (Redux and Dexie follow shortly). */
  readonly throttledBlockUpdate: (id: string, changes: any) => void
  /** Drops whatever the block's throttle still has queued. */
  readonly cancelThrottledBlockUpdate: (id: string) => void
}

export class BlockManager {
  /**
   * Where the next streamed change lands. Right after the reply is created this is the
   * placeholder block (type UNKNOWN), which the first content handler takes over.
   */
  activeBlockInfo: ActiveBlock | null = null

  /** Kind of the block written last without the throttle; error handling finishes that block. */
  lastBlockType: BlockKind | null = null

  constructor(private readonly deps: BlockManagerDependencies) {}

  get hasInitialPlaceholder(): boolean {
    return this.activeBlockInfo?.type === MessageBlockType.UNKNOWN
  }

  get initialPlaceholderBlockId(): string | null {
    return this.hasInitialPlaceholder ? this.activeBlockInfo?.id || null : null
  }

  /**
   * Applies `changes` to block `id` of kind `kind`. `finished` marks the block as complete:
   * nothing is active afterwards and the change is never throttled.
   */
  smartBlockUpdate(id: string, changes: Partial<MessageBlock>, kind: BlockKind, finished = false): void {
    const { dispatch, getState, assistantMsgId, topicId, throttledBlockUpdate, cancelThrottledBlockUpdate } = this.deps
    const kindChanged = this.lastBlockType !== null && this.lastBlockType !== kind

    if (!kindChanged && !finished) {
      this.activeBlockInfo = { id, type: kind }
      throttledBlockUpdate(id, changes)
      return
    }

    // a queued throttled write of the block being left must not land after this one
    if (kindChanged && this.activeBlockInfo) cancelThrottledBlockUpdate(this.activeBlockInfo.id)
    if (finished) cancelThrottledBlockUpdate(id)
    this.activeBlockInfo = finished ? null : { id, type: kind }

    dispatch(updateOneBlock({ id, changes }))
    void this.deps.saveUpdatedBlockToDB(id, assistantMsgId, topicId, getState)
    this.lastBlockType = kind
  }

  /**
   * Starts a new block: it becomes the active one, is added to the reply (store and Dexie) and
   * the message's `blockInstruction` points at it.
   */
  async handleBlockTransition(block: MessageBlock, kind: BlockKind): Promise<void> {
    log.debug('handleBlockTransition', { newBlock: block, newBlockType: kind })
    this.lastBlockType = kind
    this.activeBlockInfo = { id: block.id, type: kind }

    const { dispatch, getState, assistantMsgId: messageId, topicId } = this.deps
    dispatch(newMessagesActions.updateMessage({ topicId, messageId, updates: { blockInstruction: { id: block.id } } }))
    dispatch(upsertOneBlock(block))
    const reference = { messageId, blockId: block.id, status: block.status, blockType: block.type }
    dispatch(newMessagesActions.upsertBlockReference(reference))

    const reply = getState().messages.entities[messageId]
    if (!reply) {
      log.error(`Reply ${messageId} is no longer in the store; block ${block.id} was not saved`)
      return
    }
    await this.deps.saveUpdatesToDB(messageId, topicId, { blocks: reply.blocks }, [block])
  }
}
