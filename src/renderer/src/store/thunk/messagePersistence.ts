/**
 * Persistence helpers of the message thunks. The exported wrappers keep the names other modules
 * import from messageThunk; they log a failure and pass it on (getRawTopic resolves undefined).
 */
import { loggerService } from '@logger'
import { messageStore } from '@renderer/services/db'
import store from '@renderer/store'
import { updateTopicUpdatedAt } from '@renderer/store/assistants'
import type { Message, MessageBlock } from '@renderer/types/newMessage'

import type { RootState } from '../index'

const log = loggerService.withContext('MessagePersistence')

const touchTopic = (id: string) => store.dispatch(updateTopicUpdatedAt({ topicId: id }))

async function reported<T>(what: string, detail: Record<string, unknown>, run: () => Promise<T>): Promise<T> {
  try {
    const result = await run()
    log.silly(what, detail)
    return result
  } catch (error) {
    log.error(`${what} failed:`, { ...detail, error })
    throw error
  }
}

export async function getRawTopic(topicId: string): Promise<{ id: string; messages: Message[] } | undefined> {
  try {
    return await messageStore.readTopic(topicId)
  } catch (error) {
    log.error('Reading the raw topic failed:', { topicId, error })
    return undefined
  }
}

export const updateFileCount = (fileId: string, delta: number, deleteIfZero = false): Promise<void> =>
  reported('File count update', { fileId, delta }, () => messageStore.adjustFileCount(fileId, delta, deleteIfZero))

export const deleteMessageFromDB = (topicId: string, id: string): Promise<void> =>
  reported('Message delete', { topicId, id }, () => messageStore.remove(topicId, [id]))

export const deleteMessagesFromDB = (topicId: string, ids: string[]): Promise<void> =>
  reported('Messages delete', { topicId, ids }, () => messageStore.remove(topicId, ids))

export const clearMessagesFromDB = (topicId: string): Promise<void> =>
  reported('Topic clear', { topicId }, () => messageStore.clear(topicId))

/**
 * Stores `message` and `blocks`; the stored message lists exactly the given blocks when they
 * differ from its own list. `position` places a new message (-1: at the end).
 */
export function saveMessageAndBlocksToDB(topicId: string, message: Message, blocks: MessageBlock[], position = -1) {
  const ids = blocks.map((block) => block.id)
  const listDiffers = ids.length > 0 && (!message.blocks || ids.some((id, at) => message.blocks?.[at] !== id))
  const stored = listDiffers ? { ...message, blocks: ids } : message
  return reported('Message save', { topicId, id: message.id, position }, () =>
    messageStore.save(topicId, stored, blocks, position)
  )
}

export const updateMessage = (topicId: string, id: string, fields: Partial<Message>): Promise<void> =>
  reported('Message update', { topicId, id }, () => messageStore.patch(topicId, id, fields))

export const updateSingleBlock = (id: string, fields: Partial<MessageBlock>): Promise<void> =>
  reported('Block update', { id }, () => messageStore.patchBlock(id, fields))

export const bulkAddBlocks = (rows: MessageBlock[]): Promise<void> =>
  reported('Blocks insert', { count: rows.length }, () => messageStore.insertBlocks(rows))

export const updateBlocks = (rows: MessageBlock[]): Promise<void> =>
  reported('Blocks save', { count: rows.length }, () => messageStore.putBlocks(rows))

/**
 * Writes message fields and blocks of a streamed reply. Failures are logged, never thrown, so a
 * failed write does not stop the stream.
 */
export async function saveUpdatesToDB(
  messageId: string,
  topicId: string,
  messageUpdates: Partial<Message>,
  blocks: MessageBlock[]
): Promise<void> {
  const { id, topicId: topic, ...fields } = { id: messageId, topicId, ...messageUpdates }
  await writeReplyChanges(topic, id, fields, blocks)
}

async function writeReplyChanges(topicId: string, id: string, fields: Partial<Message>, rows: MessageBlock[]) {
  try {
    if (rows.length) await updateBlocks(rows)
    if (!Object.keys(fields).length) return
    await updateMessage(topicId, id, fields)
    touchTopic(topicId)
  } catch (error) {
    log.error(`Saving reply ${id} failed:`, error as Error)
  }
}

/** Writes the current Redux copy of one block. */
export async function saveUpdatedBlockToDB(
  id: string | null,
  messageId: string,
  topicId: string,
  read: () => RootState
) {
  if (!id) {
    log.warn('No block id to save')
    return
  }
  const block = read().messageBlocks.entities[id]
  if (!block) {
    log.warn(`Block ${id} is not in the store; not saved`)
    return
  }
  await saveUpdatesToDB(messageId, topicId, {}, [block])
}
