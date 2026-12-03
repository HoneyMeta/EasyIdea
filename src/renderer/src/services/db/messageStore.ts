/**
 * Chat messages in Dexie. A topic row (`topics`) holds the topic's messages in order; their
 * blocks live in `message_blocks`, and files shared by blocks are reference-counted in `files`.
 * Operations that change a topic's message list also mark the topic as updated in Redux.
 * Failures are logged and passed on.
 */
import { loggerService } from '@logger'
import db from '@renderer/databases'
import FileManager from '@renderer/services/FileManager'
import store from '@renderer/store'
import { updateTopicUpdatedAt } from '@renderer/store/assistants'
import type { FileMetadata } from '@renderer/types'
import type { Message, MessageBlock } from '@renderer/types/newMessage'

const log = loggerService.withContext('MessageStore')

type TopicRow = { id: string; messages: Message[] }

const emptyTopic = (id: string): TopicRow => ({ id, messages: [] })
const touchTopic = (topicId: string) => store.dispatch(updateTopicUpdatedAt({ topicId }))
const isFile = (candidate?: FileMetadata): candidate is FileMetadata => candidate !== undefined

function failed(what: string, error: unknown): never {
  log.error(`${what} failed:`, error as Error)
  throw error
}

/** Files attached to the given blocks (file and image blocks). */
async function filesOfBlocks(ids: string[]): Promise<FileMetadata[]> {
  const rows = await db.message_blocks.where('id').anyOf(ids).toArray()
  return rows
    .filter((row) => row.type === 'file' || row.type === 'image')
    .map((row: any) => row.file as FileMetadata | undefined)
    .filter(isFile)
}

/**
 * Adds the empty row of a topic read as missing. Two loads of a new topic can both read it as missing;
 * the add of the second then fails because the first already added it, and the row it finds is kept
 * as it is.
 */
async function addTopicRow(topicId: string): Promise<void> {
  try {
    await db.topics.add(emptyTopic(topicId))
  } catch (error) {
    if (await db.topics.get(topicId)) return
    throw error
  }
}

const deleteFiles = (files: FileMetadata[]) => Promise.all(files.map((file) => FileManager.deleteFile(file.id, false)))

/** Deletes blocks together with the files they carry. */
async function dropBlocksAndFiles(ids: string[]): Promise<void> {
  if (!ids.length) return
  const files = await filesOfBlocks(ids)
  if (files.length) await deleteFiles(files)
  await db.message_blocks.bulkDelete(ids)
}

async function writeBlocks(rows: MessageBlock[]): Promise<void> {
  try {
    await db.message_blocks.bulkPut(rows)
  } catch (error) {
    failed('Saving blocks', error)
  }
}

async function recount(id: string, delta: number, deleteAtZero: boolean): Promise<void> {
  try {
    await db.transaction('rw', [db.files], async () => {
      const row = await db.files.get(id)
      if (!row) {
        log.warn(`File ${id} not found for count update`)
        return
      }
      const count = (row.count || 0) + delta
      if (count > 0 || !deleteAtZero) {
        await db.files.update(id, { count: Math.max(0, count) })
        return
      }
      await FileManager.deleteFile(id, false)
      await db.files.delete(id)
      log.info(`Deleted file ${id}; its reference count reached ${count}`)
    })
  } catch (error) {
    failed(`Updating the count of file ${id}`, error)
  }
}

export const messageStore = {
  /** The topic's messages (block ids as strings) and their blocks; creates an empty topic row if missing. */
  async load(topicId: string): Promise<{ messages: Message[]; blocks: MessageBlock[] }> {
    try {
      const row = await db.topics.get(topicId)
      if (!row) await addTopicRow(topicId)
      const stored = row?.messages ?? []
      if (!stored.length) return { messages: [], blocks: [] }
      const owners = stored.map((message) => message.id)
      const blocks = await db.message_blocks.where('messageId').anyOf(owners).toArray()
      const messages = stored.map((message) => ({ ...message, blocks: message.blocks?.map(String) ?? [] }))
      return { messages, blocks: blocks ?? [] }
    } catch (error) {
      return failed(`Loading messages of topic ${topicId}`, error)
    }
  },

  async readTopic(topicId: string): Promise<TopicRow | undefined> {
    try {
      return await db.topics.get(topicId)
    } catch (error) {
      return failed(`Reading topic ${topicId}`, error)
    }
  },

  /**
   * Saves `blocks` and puts `message` into the topic: in place when it is already there, else at
   * `position` (when that is a valid index) or at the end.
   */
  async save(topicId: string, message: Message, blocks: MessageBlock[], position?: number): Promise<void> {
    try {
      await db.transaction('rw', [db.topics, db.message_blocks], async () => {
        if (blocks.length) await db.message_blocks.bulkPut(blocks)
        let row = await db.topics.get(topicId)
        if (!row) {
          await db.topics.add(emptyTopic(topicId))
          row = await db.topics.get(topicId)
        }
        if (!row) throw new Error(`Failed to create topic ${topicId}`)

        const list = [...(row.messages ?? [])]
        const existing = list.findIndex((entry) => entry.id === message.id)
        const placeable = position !== undefined && position >= 0 && position <= list.length
        if (existing !== -1) list[existing] = message
        else if (placeable) list.splice(position, 0, message)
        else list.push(message)
        await db.topics.update(topicId, { messages: list })
      })
      touchTopic(topicId)
    } catch (error) {
      failed(`Adding message ${message.id} to topic ${topicId}`, error)
    }
  },

  /** Merges `fields` into the stored message. */
  async patch(topicId: string, id: string, fields: Partial<Message>): Promise<void> {
    try {
      await db.transaction('rw', [db.topics], async () => {
        await db.topics
          .where('id')
          .equals(topicId)
          .modify((row: TopicRow) => {
            const stored = row?.messages?.find((candidate) => candidate.id === id)
            if (stored) Object.assign(stored, fields)
          })
      })
      touchTopic(topicId)
    } catch (error) {
      failed(`Updating message ${id}`, error)
    }
  },

  /** Removes the given messages with their blocks and their files. */
  async remove(topicId: string, ids: string[]): Promise<void> {
    try {
      await db.transaction('rw', [db.topics, db.message_blocks, db.files], async () => {
        const row = await db.topics.get(topicId)
        if (!row) return
        const doomed = row.messages.filter((message) => ids.includes(message.id))
        if (!doomed.length) return
        await dropBlocksAndFiles(doomed.flatMap((message) => message.blocks ?? []))
        await db.topics.update(topicId, { messages: row.messages.filter((message) => !ids.includes(message.id)) })
      })
      touchTopic(topicId)
    } catch (error) {
      failed(`Deleting messages of topic ${topicId}`, error)
    }
  },

  /** Empties the topic. Files are deleted between the read and the write so no transaction times out. */
  async clear(topicId: string): Promise<void> {
    try {
      let doomedBlocks: string[] = []
      let files: FileMetadata[] = []
      await db.transaction('r', [db.topics, db.message_blocks], async () => {
        const row = await db.topics.get(topicId)
        if (!row) return
        doomedBlocks = row.messages.flatMap((message) => message.blocks ?? [])
        if (doomedBlocks.length) files = await filesOfBlocks(doomedBlocks)
      })
      if (files.length) await deleteFiles(files)
      await db.transaction('rw', [db.topics, db.message_blocks], async () => {
        if (!(await db.topics.get(topicId))) return
        if (doomedBlocks.length) await db.message_blocks.bulkDelete(doomedBlocks)
        await db.topics.update(topicId, { messages: [] })
      })
      touchTopic(topicId)
    } catch (error) {
      failed(`Clearing topic ${topicId}`, error)
    }
  },

  /** Writes whole blocks (insert or replace). */
  async putBlocks(rows: MessageBlock[]): Promise<void> {
    if (rows.length) await writeBlocks(rows)
  },

  async patchBlock(id: string, fields: Partial<MessageBlock>): Promise<void> {
    try {
      await db.message_blocks.update(id, fields)
    } catch (error) {
      failed(`Updating block ${id}`, error)
    }
  },

  /** Inserts new blocks; fails when one of the ids exists. */
  async insertBlocks(rows: MessageBlock[]): Promise<void> {
    try {
      if (rows.length) await db.message_blocks.bulkAdd(rows)
    } catch (error) {
      failed('Adding blocks', error)
    }
  },

  /**
   * Changes a file's reference count by `delta`. At zero or below the file is deleted when
   * `deleteAtZero` is set, otherwise the count stays at zero.
   */
  async adjustFileCount(id: string, delta: number, deleteAtZero = false): Promise<void> {
    await recount(id, delta, deleteAtZero)
  }
}
