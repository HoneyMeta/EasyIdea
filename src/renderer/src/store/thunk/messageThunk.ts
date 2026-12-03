/**
 * Message thunks: sending, regenerating, editing, deleting, cloning and loading the messages of
 * a topic. Every change goes to Redux and to Dexie; replies are streamed by streamAssistantReply
 * as tasks of the topic's queue, which tells when the topic is idle again.
 */
import { loggerService } from '@logger'
import db from '@renderer/databases'
import { messageStore } from '@renderer/services/db'
import FileManager from '@renderer/services/FileManager'
import { updateTopicUpdatedAt } from '@renderer/store/assistants'
import type { Assistant, FileMetadata, Model, Topic } from '@renderer/types'
import type { FileMessageBlock, ImageMessageBlock, Message, MessageBlock } from '@renderer/types/newMessage'
import { AssistantMessageStatus, MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import * as build from '@renderer/utils/messageUtils/create'
import { getTopicQueue } from '@renderer/utils/queue'
import { uuid } from '@renderer/utils/uuid'
import { t } from 'i18next'

import type { AppDispatch, RootState } from '../index'
import { removeManyBlocks, updateOneBlock, upsertManyBlocks, upsertOneBlock } from '../messageBlock'
import { newMessagesActions, selectMessagesForTopic } from '../newMessage'
import { finishTopicLoading, type MessageSendRuntimeContext, streamAssistantReply } from './assistantReply'
import { cancelThrottledBlockUpdate } from './blockThrottle'
import * as persist from './messagePersistence'

export { cancelThrottledBlockUpdate, throttledBlockUpdate } from './blockThrottle'
export {
  bulkAddBlocks,
  clearMessagesFromDB,
  deleteMessageFromDB,
  deleteMessagesFromDB,
  getRawTopic,
  saveMessageAndBlocksToDB,
  updateBlocks,
  updateFileCount,
  updateMessage,
  updateSingleBlock
} from './messagePersistence'

const log = loggerService.withContext('MessageThunk')

type GetState = () => RootState
/** What every thunk gets from redux-thunk. */
type Store = { dispatch: AppDispatch; getState: GetState }

const {
  addMessage,
  clearTopicMessages,
  insertMessageAtIndex,
  messagesReceived,
  removeMessage,
  removeMessagesByAskId,
  setCurrentTopicId,
  setTopicLoading,
  updateMessage: patchMessage
} = newMessagesActions

const nowIso = () => new Date().toISOString()
const listOf = (getState: GetState, topicId: string) => selectMessagesForTopic(getState(), topicId)
const markTopicUpdated = (dispatch: AppDispatch, topicId: string) => dispatch(updateTopicUpdatedAt({ topicId }))
const isFile = (candidate?: FileMetadata): candidate is FileMetadata => candidate !== undefined
const warnQuestionMissing = () => window.toast.error(t('error.missing_user_message'))

/** Writes the topic's message list and drops blocks, in one transaction. */
const rewriteTopic = (topicId: string, messages: Message[], dropBlocks: string[]) =>
  db.transaction('rw', [db.topics, db.message_blocks], async () => {
    await db.topics.update(topicId, { messages })
    if (dropBlocks.length > 0) await db.message_blocks.bulkDelete(dropBlocks)
  })

/** Queues a streamed reply on the topic's queue. */
function queueReply(
  { dispatch, getState }: Store,
  topicId: string,
  answering: Assistant,
  reply: Message,
  context?: MessageSendRuntimeContext
) {
  getTopicQueue(topicId).add(() => streamAssistantReply(dispatch, getState, topicId, answering, reply, context))
}

/** The assistant to answer `reply` with: the reply's own model wins over the assistant's. */
const answeringAssistant = (assistant: Assistant, reply: Message): Assistant =>
  reply.model ? { ...assistant, model: reply.model } : { ...assistant }

/**
 * Drops blocks from Redux, forgets their throttles and deletes the files of their file and
 * image blocks (in the background).
 */
export function cleanupMultipleBlocks(dispatch: AppDispatch, ids: string[]) {
  ids.forEach(cancelThrottledBlockUpdate)
  void db.message_blocks
    .where('id')
    .anyOf(ids)
    .toArray()
    .then((rows) => {
      const attached = rows
        .filter((row) => row.type === MessageBlockType.FILE || row.type === MessageBlockType.IMAGE)
        .map((row) => row.file)
        .filter(isFile)
      return Promise.all(attached.map((file) => FileManager.deleteFile(file.id, false)))
    })
  if (ids.length > 0) dispatch(removeManyBlocks(ids))
}

/** One reply per mentioned model; all replies are saved first, then streamed side by side. */
async function replyWithModels(api: Store, topicId: string, question: Message, assistant: Assistant, models: Model[]) {
  const replies = models.map((model) => {
    const reply = build.createAssistantMessage(assistant.id, topicId, { askId: question.id, model, modelId: model.id })
    api.dispatch(addMessage({ topicId, message: reply }))
    return { reply, answering: { ...assistant, model } }
  })

  if (!(await db.topics.get(topicId))) {
    log.error(`Topic ${topicId} is not in Dexie; cannot save the replies`)
    throw new Error(`Topic ${topicId} is not in Dexie`)
  }
  const { messageIdsByTopic, entities } = api.getState().messages
  const ordered = (messageIdsByTopic[topicId] || []).map((id) => entities[id]).filter((m): m is Message => !!m)
  await db.topics.update(topicId, { messages: ordered })

  for (const { reply, answering } of replies) queueReply(api, topicId, answering, reply)
}

/**
 * Saves a user message and its blocks, then answers it: one reply with the assistant's model,
 * or one per mentioned model.
 */
export function sendMessage(
  question: Message,
  questionBlocks: MessageBlock[],
  assistant: Assistant,
  topicId: string,
  runtimeContext?: MessageSendRuntimeContext
) {
  return async (dispatch: AppDispatch, getState: GetState) => {
    try {
      if (!question.blocks.length) {
        log.warn('sendMessage: the message has no blocks')
        return
      }
      await persist.saveMessageAndBlocksToDB(topicId, question, questionBlocks)
      dispatch(addMessage({ topicId, message: question }))
      if (questionBlocks.length > 0) dispatch(upsertManyBlocks(questionBlocks))
      markTopicUpdated(dispatch, topicId)

      if (question.mentions?.length) {
        await replyWithModels({ dispatch, getState }, topicId, question, assistant, question.mentions)
        return
      }
      const reply = build.createAssistantMessage(assistant.id, topicId, { askId: question.id, model: assistant.model })
      await persist.saveMessageAndBlocksToDB(topicId, reply, [])
      dispatch(addMessage({ topicId, message: reply }))
      queueReply({ dispatch, getState }, topicId, assistant, reply, runtimeContext)
    } catch (error) {
      log.error('Sending the message failed:', error as Error)
    } finally {
      void finishTopicLoading(topicId)
    }
  }
}

/** Deletes one message with its blocks and their files. */
export function deleteSingleMessageThunk(topicId: string, id: string) {
  return async (dispatch: AppDispatch, getState: GetState) => {
    const target = getState().messages.entities[id]
    if (!target || target.topicId !== topicId) {
      log.error(`Message ${id} is not in topic ${topicId}`)
      return
    }
    try {
      dispatch(removeMessage({ topicId, messageId: id }))
      cleanupMultipleBlocks(dispatch, target.blocks || [])
      await persist.deleteMessageFromDB(topicId, id)
    } catch (error) {
      log.error(`Deleting message ${id} failed:`, error as Error)
    }
  }
}

/** Deletes the messages answering question `askId`. */
export function deleteMessageGroupThunk(topicId: string, askId: string) {
  return async (dispatch: AppDispatch, getState: GetState) => {
    const { messageIdsByTopic, entities } = getState().messages
    const group = (messageIdsByTopic[topicId] || [])
      .map((id) => entities[id])
      .filter((message): message is Message => !!message && message.askId === askId)
    if (!group.length) {
      log.warn(`No messages answer ${askId} in topic ${topicId}`)
      return
    }
    try {
      dispatch(removeMessagesByAskId({ topicId, askId }))
      cleanupMultipleBlocks(
        dispatch,
        group.flatMap((message) => message.blocks || [])
      )
      await persist.deleteMessagesFromDB(
        topicId,
        group.map((message) => message.id)
      )
    } catch (error) {
      log.error(`Deleting the answers to ${askId} failed:`, error as Error)
    }
  }
}

/** Removes every message of a topic. */
export function clearTopicMessagesThunk(topicId: string) {
  return async (dispatch: AppDispatch, getState: GetState) => {
    try {
      const { messageIdsByTopic, entities } = getState().messages
      const owned = new Set<string>()
      for (const id of messageIdsByTopic[topicId] || []) entities[id]?.blocks?.forEach((blockId) => owned.add(blockId))
      dispatch(clearTopicMessages(topicId))
      cleanupMultipleBlocks(dispatch, [...owned])
      await persist.clearMessagesFromDB(topicId)
    } catch (error) {
      log.error(`Clearing topic ${topicId} failed:`, error as Error)
    }
  }
}

/**
 * Answers a user message again: its replies are reset (old blocks dropped) and streamed anew.
 * Without replies it gets a new one; models mentioned but not answering yet get new replies.
 */
export function resendMessageThunk(topicId: string, question: Message, assistant: Assistant) {
  return async (dispatch: AppDispatch, getState: GetState) => {
    try {
      const replies = listOf(getState, topicId).filter((m) => m.askId === question.id && m.role === 'assistant')
      // drop a cached search for this question so the new answers search afresh
      try {
        window.keyv.remove(`web-search-${question.id}`)
      } catch (error) {
        log.warn(`Could not clear the search cache of ${question.id}:`, error as Error)
      }

      const toStream: Message[] = []
      const mentioned = question.mentions ?? []
      if (!replies.length && !mentioned.length) {
        const fresh = build.createAssistantMessage(assistant.id, topicId, {
          askId: question.id,
          model: assistant.model
        })
        toStream.push(fresh)
        dispatch(addMessage({ topicId, message: fresh }))
      }

      const staleBlocks: string[] = []
      const resets = replies.map((reply) => {
        const model = replies.length === 1 && !mentioned.length ? assistant.model : reply.model
        staleBlocks.push(...(reply.blocks || []))
        return build.resetAssistantMessage(reply, {
          status: AssistantMessageStatus.PENDING,
          updatedAt: nowIso(),
          model
        })
      })
      toStream.push(...resets)

      const answering = new Set(replies.map((reply) => reply.model).filter((model) => model !== undefined))
      for (const model of new Set(mentioned)) {
        if (answering.has(model)) continue
        const added = build.createAssistantMessage(assistant.id, topicId, {
          askId: question.id,
          model,
          modelId: model.id
        })
        toStream.push(added)
        dispatch(addMessage({ topicId, message: added }))
      }

      for (const reset of resets) dispatch(patchMessage({ topicId, messageId: reset.id, updates: reset }))
      cleanupMultipleBlocks(dispatch, staleBlocks)

      try {
        if (staleBlocks.length > 0) await db.message_blocks.bulkDelete(staleBlocks)
        await db.topics.update(topicId, { messages: listOf(getState, topicId) })
      } catch (error) {
        log.error('Saving the reset replies failed:', error as Error)
      }

      for (const reply of toStream)
        queueReply({ dispatch, getState }, topicId, answeringAssistant(assistant, reply), reply)
    } catch (error) {
      log.error(`Resending ${question.id} failed:`, error as Error)
    } finally {
      void finishTopicLoading(topicId)
    }
  }
}

/** Resends a user message after it was edited (the edit itself is already saved). */
export function resendUserMessageWithEditThunk(topicId: string, edited: Message, assistant: Assistant) {
  return async (dispatch: AppDispatch) => {
    dispatch(resendMessageThunk(topicId, edited, assistant))
  }
}

/**
 * Answers again with one reply. Replies of a multi-model question keep their model; other
 * replies take the assistant's current model.
 */
export function regenerateAssistantResponseThunk(topicId: string, target: Message, assistant: Assistant) {
  return async (dispatch: AppDispatch, getState: GetState) => {
    try {
      const { entities } = getState().messages
      const askId = target.askId
      if (!askId) {
        log.error(`Reply ${target.id} has no question to answer`)
        return
      }
      if (!entities[askId]) {
        log.error(`The question ${askId} of reply ${target.id} is not loaded`)
        warnQuestionMissing()
        return
      }
      if (!listOf(getState, topicId).some((message) => message.id === askId)) {
        log.error(`The question ${askId} is not in topic ${topicId}`)
        return
      }
      const stored = entities[target.id]
      if (!stored) {
        log.error(`Reply ${target.id} is not in the store`)
        return
      }

      const staleBlocks = [...(stored.blocks || [])]
      const pending = { status: AssistantMessageStatus.PENDING, updatedAt: nowIso() }
      const reset = build.resetAssistantMessage(
        stored,
        target.modelId ? pending : { ...pending, model: assistant.model }
      )
      dispatch(patchMessage({ topicId, messageId: reset.id, updates: reset }))
      cleanupMultipleBlocks(dispatch, staleBlocks)
      await rewriteTopic(topicId, listOf(getState, topicId), staleBlocks)

      queueReply({ dispatch, getState }, topicId, answeringAssistant(assistant, reset), reset)
    } catch (error) {
      log.error(`Regenerating reply ${target.id} failed:`, error as Error)
    } finally {
      void finishTopicLoading(topicId)
    }
  }
}

/** Adds an empty translation block to a message; resolves the block id. */
export function initiateTranslationThunk(
  messageId: string,
  topicId: string,
  language: string,
  fromBlockId?: string,
  fromLanguage?: string
) {
  return async (dispatch: AppDispatch, getState: GetState): Promise<string | undefined> => {
    try {
      const translated = getState().messages.entities[messageId]
      if (!translated) {
        log.error(`Cannot translate message ${messageId}: not in the store`)
        return undefined
      }
      const streaming = {
        status: MessageBlockStatus.STREAMING,
        sourceBlockId: fromBlockId,
        sourceLanguage: fromLanguage
      }
      const block = build.createTranslationBlock(messageId, '', language, streaming)
      dispatch(upsertOneBlock(block))
      dispatch(patchMessage({ topicId, messageId, updates: { blocks: [...(translated.blocks || []), block.id] } }))
      const messages = listOf(getState, topicId)
      await db.transaction('rw', [db.topics, db.message_blocks], async () => {
        await db.message_blocks.put(block)
        await db.topics.update(topicId, { messages })
      })
      return block.id
    } catch (error) {
      log.error(`Starting the translation of ${messageId} failed:`, error as Error)
      return undefined
    }
  }
}

/** Puts the translation so far into its block; `finished` completes the block. */
export function updateTranslationBlockThunk(id: string, textSoFar: string, finished = false) {
  return async (dispatch: AppDispatch) => {
    try {
      const fields: Partial<MessageBlock> = {
        content: textSoFar,
        status: finished ? MessageBlockStatus.SUCCESS : MessageBlockStatus.STREAMING
      }
      dispatch(updateOneBlock({ id, changes: fields }))
      await persist.updateSingleBlock(id, fields)
    } catch (error) {
      log.error(`Updating translation block ${id} failed:`, error as Error)
    }
  }
}

/**
 * Adds a reply from `model` to the question of an existing reply, right after that reply, and
 * makes it the selected one of the group.
 */
export function appendAssistantResponseThunk(topicId: string, besideId: string, model: Model, base: Assistant) {
  return async (dispatch: AppDispatch, getState: GetState) => {
    try {
      const { entities } = getState().messages
      const beside = entities[besideId]
      if (!beside || beside.role !== 'assistant' || !beside.askId) {
        log.error(`Message ${besideId} is not a reply to a question`)
        return
      }
      const askId = beside.askId
      if (!entities[askId]) {
        log.error(`The question ${askId} is not loaded`)
        warnQuestionMissing()
        return
      }

      const reply = build.createAssistantMessage(base.id, topicId, { askId, model, modelId: model.id })
      const ids = getState().messages.messageIdsByTopic[topicId] || []
      const besideAt = ids.indexOf(besideId)
      const index = besideAt !== -1 ? besideAt + 1 : ids.length
      await persist.saveMessageAndBlocksToDB(topicId, reply, [], index)
      dispatch(insertMessageAtIndex({ topicId, message: reply, index }))
      dispatch(updateMessageAndBlocksThunk(topicId, { id: besideId, foldSelected: false }, []))
      dispatch(updateMessageAndBlocksThunk(topicId, { id: reply.id, foldSelected: true }, []))

      queueReply({ dispatch, getState }, topicId, { ...base, model }, reply)
    } catch (error) {
      log.error('Adding a reply failed:', error as Error)
    } finally {
      void finishTopicLoading(topicId)
    }
  }
}

/** Copies of `picked` (messages and blocks) under new ids, for topic `topicId`. */
function copyMessages(state: RootState, picked: Message[], topicId: string) {
  const newIds = new Map(picked.map((message) => [message.id, uuid()]))
  const copiedMessages: Message[] = []
  const copiedBlocks: MessageBlock[] = []
  const attached: FileMetadata[] = []

  for (const original of picked) {
    const id = newIds.get(original.id)!
    const ownBlocks: string[] = []
    for (const sourceId of original.blocks || []) {
      const source = state.messageBlocks.entities[sourceId]
      if (!source) {
        log.warn(`Block ${sourceId} of message ${original.id} is not loaded; not copied`)
        continue
      }
      const copy = { ...source, id: uuid(), messageId: id }
      copiedBlocks.push(copy)
      ownBlocks.push(copy.id)
      const file = (copy as FileMessageBlock | ImageMessageBlock).file
      if ((copy.type === MessageBlockType.FILE || copy.type === MessageBlockType.IMAGE) && file) attached.push(file)
    }

    const copy: Message = { ...original, id, topicId, blocks: ownBlocks }
    if (original.role === 'assistant') {
      // a question before the branch point keeps no link
      const askId = original.askId ? newIds.get(original.askId) : undefined
      if (original.askId && !askId) log.warn(`Question ${original.askId} was not copied; reply ${id} has none`)
      copy.askId = askId
    }
    copiedMessages.push(copy)
  }
  return { messages: copiedMessages, blocks: copiedBlocks, attached }
}

/**
 * Copies the first `branchPointIndex` messages of a topic (with their blocks, under new ids)
 * into `newTopic`, which the caller has already created. Replies keep pointing at their copied
 * question; file reference counts go up. Resolves false on failure.
 */
export function cloneMessagesToNewTopicThunk(sourceTopicId: string, branchPointIndex: number, newTopic: Topic) {
  return async (dispatch: AppDispatch, getState: GetState): Promise<boolean> => {
    if (!newTopic?.id) {
      log.error('Cannot branch into a topic without an id')
      return false
    }
    try {
      const source = listOf(getState, sourceTopicId)
      if (!source?.length) {
        log.error(`Topic ${sourceTopicId} has no messages to branch from`)
        return false
      }
      const picked = source.slice(0, branchPointIndex)
      if (!picked.length) {
        log.warn(`Nothing to branch before index ${branchPointIndex}`)
        return true
      }

      const { messages, blocks, attached } = copyMessages(getState(), picked, newTopic.id)
      await db.transaction('rw', [db.topics, db.message_blocks, db.files], async () => {
        await db.topics.put({ id: newTopic.id, messages })
        if (blocks.length > 0) await persist.bulkAddBlocks(blocks)
        for (const file of new Map(attached.map((entry) => [entry.id, entry])).values()) {
          await persist.updateFileCount(file.id, 1, false)
        }
      })

      dispatch(messagesReceived({ topicId: newTopic.id, messages }))
      if (blocks.length > 0) dispatch(upsertManyBlocks(blocks))
      return true
    } catch (error) {
      log.error('Branching the topic failed:', error as Error)
      return false
    }
  }
}

/**
 * Applies message field changes and whole-block updates in Redux and Dexie. `fields` may be
 * null when only blocks change; with message changes it must carry the message id.
 */
export function updateMessageAndBlocksThunk(
  topicId: string,
  fields: (Partial<Message> & Pick<Message, 'id'>) | null,
  wholeBlocks: MessageBlock[]
) {
  return async (dispatch: AppDispatch): Promise<void> => {
    const id = fields?.id
    if (fields && !id) {
      log.error('updateMessageAndBlocksThunk needs the message id')
      return
    }
    try {
      const changes: Partial<Message> = { ...fields }
      delete changes.id
      if (id && Object.keys(changes).length > 0) dispatch(patchMessage({ topicId, messageId: id, updates: changes }))
      if (wholeBlocks.length > 0) dispatch(upsertManyBlocks(wholeBlocks))
      if (id && fields && Object.keys(fields).length > 0) await persist.updateMessage(topicId, id, fields)
      if (wholeBlocks.length > 0) await persist.updateBlocks(wholeBlocks)
      markTopicUpdated(dispatch, topicId)
    } catch (error) {
      log.error(`Updating message ${id} failed:`, error as Error)
    }
  }
}

/** Removes blocks from a message (and deletes their files). Rethrows failures. */
export function removeBlocksThunk(topicId: string, messageId: string, doomed: string[]) {
  return async (dispatch: AppDispatch, getState: GetState): Promise<void> => {
    if (!doomed.length) {
      log.warn('removeBlocksThunk: no blocks given')
      return
    }
    try {
      const owner = getState().messages.entities[messageId]
      if (!owner) {
        log.error(`Message ${messageId} is not in the store`)
        return
      }
      const dropping = new Set(doomed)
      const kept = (owner.blocks || []).filter((id) => !dropping.has(id))
      dispatch(patchMessage({ topicId, messageId, updates: { blocks: kept } }))
      cleanupMultipleBlocks(dispatch, doomed)
      await rewriteTopic(topicId, listOf(getState, topicId), doomed)
      markTopicUpdated(dispatch, topicId)
    } catch (error) {
      log.error(`Removing blocks of message ${messageId} failed:`, error as Error)
      throw error
    }
  }
}

/**
 * Makes `topicId` the current topic and loads its messages from Dexie unless they are loaded
 * (or `forceReload`). An empty Dexie result never replaces loaded messages: that would mean a
 * failed read or a write still pending, and the next save would make the loss permanent.
 */
export function loadTopicMessagesThunk(topicId: string, forceReload = false) {
  return async (dispatch: AppDispatch, getState: GetState) => {
    const alreadyLoaded = (getState().messages.messageIdsByTopic[topicId]?.length || 0) > 0
    dispatch(setCurrentTopicId(topicId))
    if (!forceReload && alreadyLoaded) return

    try {
      dispatch(setTopicLoading({ topicId, loading: true }))
      const { messages, blocks } = await messageStore.load(topicId)
      log.silly('Loaded topic messages', { topicId, messageCount: messages.length, blockCount: blocks.length })

      const loadedNow = getState().messages.messageIdsByTopic[topicId] || []
      if (loadedNow.length > 0 && messages.length === 0) {
        log.warn('Keeping the loaded messages; Dexie returned none', { topicId, loaded: loadedNow.length, forceReload })
        return
      }
      if (blocks.length > 0) dispatch(upsertManyBlocks(blocks))
      dispatch(messagesReceived({ topicId, messages }))
    } catch (error) {
      log.error(`Loading the messages of topic ${topicId} failed:`, error as Error)
    } finally {
      dispatch(setTopicLoading({ topicId, loading: false }))
    }
  }
}
