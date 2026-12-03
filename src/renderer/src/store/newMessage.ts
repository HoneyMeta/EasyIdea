/**
 * Messages of the open topics, kept in memory only (the slice is not persisted). Entities are
 * stored once; each topic keeps the ordered list of its message ids next to its loading flags.
 */
import { loggerService } from '@logger'
import type { EntityState, PayloadAction } from '@reduxjs/toolkit'
import { createEntityAdapter, createSelector, createSlice } from '@reduxjs/toolkit'
import type { Message } from '@renderer/types/newMessage'
import { AssistantMessageStatus, MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'

import type { RootState } from './index'

const logger = loggerService.withContext('newMessage')

const adapter = createEntityAdapter<Message>()

/** Per topic: a load is running (`loading…`) / the topic was loaded at least once (`fulfilled…`). */
type TopicFlags = Record<'loadingByTopic' | 'fulfilledByTopic', Record<string, boolean>>

export interface MessagesState extends EntityState<Message, string>, TopicFlags {
  /** Message ids of each topic, in display order. */
  messageIdsByTopic: Record<string, string[]>
  currentTopicId: string | null
  /** How many message groups the list shows before "load more". */
  displayCount: number
}

const perTopic = () => ({ messageIdsByTopic: {}, loadingByTopic: {}, fulfilledByTopic: {} })

const initialState: MessagesState = adapter.getInitialState({ ...perTopic(), currentTopicId: null, displayCount: 10 })

type TopicRef = { topicId: string }

/** A block id to link to a message, with the block's state when known. */
type BlockLink = { messageId: string; blockId: string; status?: MessageBlockStatus; blockType?: MessageBlockType }

type BlockInstruction = { id: string; position?: number }

/** Message updates; `blockInstruction` additionally links a block, at `position` when given. */
type MessageUpdate = TopicRef & {
  messageId: string
  updates: Partial<Message> & { blockInstruction?: BlockInstruction }
}

/** The topic's id list, created empty when the topic has none yet. */
function idsOf(state: MessagesState, topicId: string): string[] {
  return (state.messageIdsByTopic[topicId] ??= [])
}

/** A topic that just got its first message starts out neither loading nor fulfilled. */
function ensureTopicFlags(state: MessagesState, topicId: string) {
  if (!(topicId in state.loadingByTopic)) state.loadingByTopic[topicId] = false
  if (!(topicId in state.fulfilledByTopic)) state.fulfilledByTopic[topicId] = false
}

/** Keeps only the topic ids not in `drop`; topics without a list are left alone. */
function dropIds(state: MessagesState, topicId: string, drop: Set<string>) {
  const ids = state.messageIdsByTopic[topicId]
  if (ids) state.messageIdsByTopic[topicId] = ids.filter((id) => !drop.has(id))
}

const ACTIVE_STATES = [AssistantMessageStatus.PROCESSING, AssistantMessageStatus.SUCCESS, AssistantMessageStatus.ERROR]

/**
 * The status a message takes when one of its blocks reports `blockStatus`: a block that starts
 * producing moves a not-yet-active message to processing, a failed block fails the message.
 */
function statusAfterBlock(message: Message, blockStatus: MessageBlockStatus): Message['status'] | undefined {
  const producing = blockStatus === MessageBlockStatus.PROCESSING || blockStatus === MessageBlockStatus.STREAMING
  if (producing && !ACTIVE_STATES.includes(message.status as AssistantMessageStatus)) {
    return AssistantMessageStatus.PROCESSING
  }
  return !producing && blockStatus === MessageBlockStatus.ERROR ? AssistantMessageStatus.ERROR : undefined
}

export const messagesSlice = createSlice({
  name: 'newMessages',
  initialState,
  reducers: {
    /** Makes a topic current; a topic never seen before gets an empty list and is not loading. */
    setCurrentTopicId(state, { payload: topicId }: PayloadAction<string | null>) {
      state.currentTopicId = topicId
      if (!topicId || topicId in state.messageIdsByTopic) return
      Object.assign(state.messageIdsByTopic, { [topicId]: [] })
      Object.assign(state.loadingByTopic, { [topicId]: false })
    },
    setTopicLoading(state, { payload }: PayloadAction<TopicRef & { loading: boolean }>) {
      state.loadingByTopic[payload.topicId] = payload.loading
    },
    setTopicFulfilled(state, { payload }: PayloadAction<TopicRef & { fulfilled: boolean }>) {
      state.fulfilledByTopic[payload.topicId] = payload.fulfilled
    },
    setDisplayCount(state, { payload }: PayloadAction<number>) {
      state.displayCount = payload
    },
    /** Replaces the topic's message list with freshly loaded messages and makes it current. */
    messagesReceived(state, { payload }: PayloadAction<TopicRef & { messages: Message[] }>) {
      // @ts-ignore ts-2589 false positive
      adapter.upsertMany(state, payload.messages)
      state.messageIdsByTopic[payload.topicId] = payload.messages.map((message) => message.id)
      state.currentTopicId = payload.topicId
    },
    addMessage(state, { payload }: PayloadAction<TopicRef & { message: Message }>) {
      adapter.addOne(state, payload.message)
      idsOf(state, payload.topicId).push(payload.message.id)
      ensureTopicFlags(state, payload.topicId)
    },
    /** Inserts at `index`, clamped to the list. */
    insertMessageAtIndex(state, { payload }: PayloadAction<TopicRef & { message: Message; index: number }>) {
      const { topicId, message, index } = payload
      adapter.addOne(state, message)
      const ids = idsOf(state, topicId)
      ids.splice(Math.min(Math.max(index, 0), ids.length), 0, message.id)
      ensureTopicFlags(state, topicId)
    },
    updateMessage(state, { payload }: PayloadAction<MessageUpdate>) {
      const { blockInstruction, ...changes } = payload.updates
      const id = payload.messageId
      if (!blockInstruction) {
        adapter.updateOne(state, { id, changes })
        return
      }
      const target = state.entities[id]
      if (!target) {
        logger.warn(`[updateMessage] Message ${id} not found in entities.`)
        return
      }
      const blocks = [...(target.blocks || [])]
      if (blocks.includes(blockInstruction.id)) {
        if (Object.keys(changes).length > 0) adapter.updateOne(state, { id, changes })
        return
      }
      const at = blockInstruction.position
      if (typeof at === 'number' && at >= 0 && at <= blocks.length) blocks.splice(at, 0, blockInstruction.id)
      else blocks.push(blockInstruction.id)
      adapter.updateOne(state, { id, changes: { ...changes, blocks } })
    },
    clearTopicMessages(state, { payload: topicId }: PayloadAction<string>) {
      const ids = state.messageIdsByTopic[topicId] || []
      if (ids.length > 0) adapter.removeMany(state, ids)
      Reflect.deleteProperty(state.messageIdsByTopic, topicId)
      for (const flags of [state.loadingByTopic, state.fulfilledByTopic]) flags[topicId] = false
    },
    removeMessage(state, { payload }: PayloadAction<TopicRef & { messageId: string }>) {
      dropIds(state, payload.topicId, new Set([payload.messageId]))
      adapter.removeOne(state, payload.messageId)
    },
    /** Removes the topic's messages that answer (or are) the question `askId`. */
    removeMessagesByAskId(state, { payload }: PayloadAction<TopicRef & { askId: string }>) {
      const ids = state.messageIdsByTopic[payload.topicId] || []
      const answers = ids.filter((id) => {
        const candidate = state.entities[id]
        return !!candidate && candidate.askId === payload.askId
      })
      if (answers.length === 0) return
      adapter.removeMany(state, answers)
      dropIds(state, payload.topicId, new Set(answers))
    },
    removeMessages(state, { payload }: PayloadAction<TopicRef & { messageIds: string[] }>) {
      dropIds(state, payload.topicId, new Set(payload.messageIds))
      adapter.removeMany(state, payload.messageIds)
    },
    /** Links a block to its message (thinking blocks go first) and lets the block's state move the message's. */
    upsertBlockReference(state, { payload }: PayloadAction<BlockLink>) {
      const message = state.entities[payload.messageId]
      if (!message) {
        logger.error(`[upsertBlockReference] Message ${payload.messageId} not found.`)
        return
      }
      const patch: Partial<Message> = {}
      const blocks = message.blocks || []
      if (!blocks.includes(payload.blockId)) {
        patch.blocks =
          payload.blockType === MessageBlockType.THINKING ? [payload.blockId, ...blocks] : [...blocks, payload.blockId]
      }
      const status = payload.status ? statusAfterBlock(message, payload.status) : undefined
      if (status) patch.status = status
      if (Object.keys(patch).length > 0) adapter.updateOne(state, { id: payload.messageId, changes: patch })
    }
  }
})

export const newMessagesActions = messagesSlice.actions
export default messagesSlice.reducer

export const selectMessagesState = (root: RootState) => root.messages

export const {
  selectAll: selectAllMessages,
  selectById: selectMessageById,
  selectIds: selectAllMessageIds,
  selectEntities: selectMessageEntities
} = adapter.getSelectors(selectMessagesState)

/** The messages of one topic in display order, skipping ids whose message is gone. */
export const selectMessagesForTopic = createSelector(
  [selectMessageEntities, (state: RootState, topicId: string) => state.messages.messageIdsByTopic[topicId]],
  (entities, ids) => (ids ? ids.map((id) => entities[id]).filter((message): message is Message => !!message) : [])
)
