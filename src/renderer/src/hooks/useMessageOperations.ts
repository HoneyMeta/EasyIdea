/**
 * Message actions of one topic for the chat UI: delete, edit, resend, regenerate, translate,
 * branch, pause. Each one wraps the matching message thunk with the topic filled in.
 */
import { loggerService } from '@logger'
import { createSelector } from '@reduxjs/toolkit'
import { abortAskExecutions } from '@renderer/services/ChatExecutionAbortService'
import { estimateUserPromptUsage } from '@renderer/services/TokenService'
import store, { type RootState, useAppDispatch, useAppSelector } from '@renderer/store'
import { updateOneBlock } from '@renderer/store/messageBlock'
import { newMessagesActions, selectMessagesForTopic } from '@renderer/store/newMessage'
import * as thunks from '@renderer/store/thunk/messageThunk'
import type { Assistant, Model, Topic, TranslateLanguageCode } from '@renderer/types'
import type { Message, MessageBlock } from '@renderer/types/newMessage'
import { MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import { throttle } from 'lodash'
import { useMemo } from 'react'

const logger = loggerService.withContext('UseMessageOperations')

type MessagePatch = Partial<Message> & Pick<Message, 'id'>

/** Display-only message fields: changing just these does not count as editing the message. */
const VIEW_FIELDS = new Set<string>(['multiModelMessageStyle', 'foldSelected'])

const timestamp = () => new Date().toISOString()

export const selectNewDisplayCount = createSelector(
  [(root: RootState) => root.messages],
  (messages) => messages.displayCount
)

/** The first translation block of the message, if it has one. */
function findTranslationBlockId(messageId: string): string | undefined {
  const { messages, messageBlocks } = store.getState()
  return messages.entities[messageId]?.blocks?.find(
    (blockId) => messageBlocks.entities[blockId]?.type === MessageBlockType.TRANSLATION
  )
}

/** How the stored blocks of a message must change to become `edited`. */
function diffBlocks(messageId: string, edited: MessageBlock[]) {
  const { messages, messageBlocks } = store.getState()
  const current = (messages.entities[messageId]?.blocks ?? [])
    .map((blockId) => messageBlocks.entities[blockId])
    .filter((block): block is MessageBlock => block !== undefined)
  const currentIds = new Set(current.map((block) => block.id))
  const editedIds = new Set(edited.map((block) => block.id))
  const stamped = (blocks: MessageBlock[]) => blocks.map((block) => ({ ...block, updatedAt: timestamp() }))
  return {
    removed: current.filter((block) => !editedIds.has(block.id)).map((block) => block.id),
    changed: stamped(edited.filter((block) => currentIds.has(block.id))),
    added: stamped(edited.filter((block) => !currentIds.has(block.id)))
  }
}

type Dispatch = ReturnType<typeof useAppDispatch>

/** Streams translated text into a translation block; `isComplete` marks the end. */
type TranslationWriter = (accumulatedText: string, isComplete?: boolean) => void

/**
 * The message actions of one topic. Plain functions over `dispatch` and the topic id, so the
 * hook can keep them stable for as long as neither changes.
 */
function topicOperations(dispatch: Dispatch, topicId: string) {
  const noTopic = (action: string) => {
    if (topicId) return false
    logger.error(`[${action}] Topic prop is not valid.`)
    return true
  }

  const ops = {
    deleteMessage: async (messageId: string) => {
      await dispatch(thunks.deleteSingleMessageThunk(topicId, messageId))
    },

    /** Deletes a question together with all its answers. */
    deleteGroupMessages: async (askId: string) => {
      await dispatch(thunks.deleteMessageGroupThunk(topicId, askId))
    },

    /** Saves message fields; `updatedAt` moves only when something besides the display fields changed. */
    editMessage: async (messageId: string, updates: Partial<Omit<Message, 'id' | 'topicId' | 'blocks'>>) => {
      if (noTopic('editMessage')) return
      const viewOnly = Object.keys(updates).every((field) => VIEW_FIELDS.has(field))
      const patch: MessagePatch = { id: messageId, updatedAt: viewOnly ? undefined : timestamp(), ...updates }
      await dispatch(thunks.updateMessageAndBlocksThunk(topicId, patch, []))
    },

    /** Regenerates every answer to a user message. */
    resendMessage: async (message: Message, assistant: Assistant) => {
      await dispatch(thunks.resendMessageThunk(topicId, message, assistant))
    },

    resumeMessage: (message: Message, assistant: Assistant) => ops.resendMessage(message, assistant),

    clearTopicMessages: async (otherTopicId?: string) => {
      await dispatch(thunks.clearTopicMessagesThunk(otherTopicId || topicId))
    },

    /** Stops every reply of the topic that is still pending or streaming. */
    pauseMessages: async () => {
      const running = selectMessagesForTopic(store.getState(), topicId).filter(
        (message) => message.status === 'processing' || message.status === 'pending'
      )
      const askIds = new Set(running.map((message) => message.askId).filter((askId): askId is string => !!askId))
      await abortAskExecutions({ askIds: [...askIds], topicId, dispatch })
    },

    regenerateAssistantMessage: async (message: Message, assistant: Assistant) => {
      if (message.role !== 'assistant') {
        logger.warn('Only assistant messages can be regenerated.')
        return
      }
      await dispatch(thunks.regenerateAssistantResponseThunk(topicId, message, assistant))
    },

    /** Answers the same question again with another model, next to the given answer. */
    appendAssistantResponse: async (answer: Message, model: Model, assistant: Assistant) => {
      if (answer.role !== 'assistant') {
        logger.error('Another answer can only be added next to an assistant message.')
        return
      }
      if (!answer.askId) {
        logger.error('Cannot add another answer: the message has no askId.')
        return
      }
      await dispatch(thunks.appendAssistantResponseThunk(topicId, answer.id, model, assistant))
    },

    /**
     * Prepares the translation block of a message (an existing one is emptied and reused) and
     * returns a throttled writer for it; null when that fails.
     */
    getTranslationUpdater: async (
      messageId: string,
      language: TranslateLanguageCode,
      sourceBlockId?: string,
      sourceLanguage?: TranslateLanguageCode
    ): Promise<TranslationWriter | null> => {
      if (!topicId) return null
      if (!store.getState().messages.entities[messageId]) {
        logger.error(`Cannot translate: message ${messageId} is not loaded.`)
        return null
      }
      let blockId = findTranslationBlockId(messageId)
      if (blockId) {
        const metadata = { targetLanguage: language, sourceBlockId, sourceLanguage }
        dispatch(
          updateOneBlock({ id: blockId, changes: { content: '', status: MessageBlockStatus.STREAMING, metadata } })
        )
        await dispatch(thunks.updateTranslationBlockThunk(blockId, '', false))
      } else {
        const created = thunks.initiateTranslationThunk(messageId, topicId, language, sourceBlockId, sourceLanguage)
        blockId = await dispatch(created)
      }
      if (!blockId) {
        logger.error('Cannot translate: no translation block could be created.')
        return null
      }
      const target = blockId
      const write: TranslationWriter = (text, isComplete = false) => {
        dispatch(thunks.updateTranslationBlockThunk(target, text, isComplete))
      }
      return throttle(write, 200, { leading: true, trailing: true })
    },

    /**
     * Starts a new topic from this one: the messages before `branchPointIndex` are copied into
     * `newTopic`, which must already be in the store.
     */
    createTopicBranch: (sourceTopicId: string, branchPointIndex: number, newTopic: Topic) => {
      logger.info(`Branching topic ${sourceTopicId} into ${newTopic.id}`)
      return dispatch(thunks.cloneMessagesToNewTopicThunk(sourceTopicId, branchPointIndex, newTopic))
    },

    /** Makes the message's blocks exactly `edited`: new ones are added, kept ones saved, missing ones deleted. */
    editMessageBlocks: async (messageId: string, edited: MessageBlock[]) => {
      if (noTopic('editMessageBlocks')) return
      try {
        if (!store.getState().messages.entities[messageId]) {
          logger.error(`Cannot edit blocks: message ${messageId} is not loaded.`)
          return
        }
        const { removed, changed, added } = diffBlocks(messageId, edited)
        const patch: MessagePatch = { id: messageId, updatedAt: timestamp(), blocks: edited.map((block) => block.id) }
        for (const blocks of [added, changed]) {
          if (blocks.length > 0) await dispatch(thunks.updateMessageAndBlocksThunk(topicId, patch, blocks))
        }
        if (removed.length > 0) await dispatch(thunks.removeBlocksThunk(topicId, messageId, removed))
      } catch (error) {
        logger.error('Saving the edited blocks failed:', error as Error)
      }
    },

    /** Saves the edited blocks of a user message, recounts its tokens and regenerates the answers. */
    resendUserMessageWithEdit: async (message: Message, edited: MessageBlock[], assistant: Assistant) => {
      await ops.editMessageBlocks(message.id, edited)
      const mainText = edited.find((block) => block.type === MessageBlockType.MAIN_TEXT)
      if (!mainText) {
        logger.error('Cannot resend: the edited message has no main text block.')
        return
      }
      const attachments = edited.flatMap((block) =>
        (block.type === MessageBlockType.FILE || block.type === MessageBlockType.IMAGE) && block.file
          ? [block.file]
          : []
      )
      const usage = await estimateUserPromptUsage({ content: mainText.content, files: attachments })
      const updates: MessagePatch = { id: message.id, updatedAt: timestamp(), usage }
      await dispatch(newMessagesActions.updateMessage({ topicId, messageId: message.id, updates }))
      // the thunk saves the message changes made above
      await dispatch(thunks.resendUserMessageWithEditThunk(topicId, message, assistant))
    },

    removeMessageBlock: async (messageId: string, blockId: string) => {
      if (noTopic('removeMessageBlock')) return
      const blocks = store.getState().messages.entities[messageId]?.blocks
      if (!blocks) {
        logger.error(`Cannot remove the block: message ${messageId} is not loaded or has no blocks.`)
        return
      }
      const patch: MessagePatch = {
        id: messageId,
        updatedAt: timestamp(),
        blocks: blocks.filter((id) => id !== blockId)
      }
      await dispatch(thunks.updateMessageAndBlocksThunk(topicId, patch, []))
    }
  }
  return ops
}

/** Message actions for one topic, plus how many message groups the list shows. */
export function useMessageOperations(topic: Topic) {
  const dispatch = useAppDispatch()
  const topicId = topic?.id
  const displayCount = useAppSelector(selectNewDisplayCount)
  const operations = useMemo(() => topicOperations(dispatch, topicId), [dispatch, topicId])
  return { displayCount, ...operations }
}

const NO_IDS: string[] = []

/** The messages of a topic in display order. */
export const useTopicMessages = (topicId: string) => {
  const ids = useAppSelector((root) => root.messages.messageIdsByTopic[topicId] || NO_IDS)
  const entities = useAppSelector((root) => root.messages.entities)
  return useMemo(
    () => ids.map((id) => entities[id]).filter((message): message is Message => !!message),
    [entities, ids]
  )
}
