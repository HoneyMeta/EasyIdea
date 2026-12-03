import db from '@renderer/databases'
import i18n from '@renderer/i18n'
import { fetchMessagesSummary } from '@renderer/services/ApiService'
import { deleteMessageFiles } from '@renderer/services/MessagesService'
import store from '@renderer/store'
import { updateTopic } from '@renderer/store/assistants'
import { setNewlyRenamedTopics, setRenamingTopics } from '@renderer/store/runtime'
import { loadTopicMessagesThunk } from '@renderer/store/thunk/messageThunk'
import type { Assistant, Topic } from '@renderer/types'
import { getErrorMessage } from '@renderer/utils/error'
import { findMainTextBlocks } from '@renderer/utils/messageUtils/find'
import { getBriefInfo } from '@renderer/utils/naming'

import { getStoreSetting } from './useSettings'

/** How long a renamed topic stays highlighted in the list. */
const HIGHLIGHT_MS = 700
/** Length of a name taken from the first message when AI naming is off. */
const PLAIN_NAME_LENGTH = 50

/** Stored topics (the `topics` table holds each topic's messages). */
export const TopicManager = {
  /** Loads the topic's messages into the store and returns them as stored. */
  async getTopicMessages(topicId: string) {
    if (!(await db.topics.get(topicId))) return []
    await store.dispatch(loadTopicMessagesThunk(topicId))
    return (await db.topics.get(topicId))?.messages ?? []
  },

  /** Deletes the files attached to the topic's messages, its message blocks and the topic itself. */
  async removeTopic(topicId: string) {
    const row = await db.topics.get(topicId)
    if (row) {
      for (const message of row.messages ?? []) await deleteMessageFiles(message)
      const blockIds = row.messages.flatMap((message) => message.blocks || [])
      if (blockIds.length) await db.message_blocks.bulkDelete(blockIds)
      await db.topics.update(topicId, { ...row, messages: [] })
    }
    await db.topics.delete(topicId)
  }
}

/** A topic as listed under its assistant, together with its stored messages. */
export async function getTopicById(topicId: string): Promise<Topic> {
  const listed = store
    .getState()
    .assistants.assistants.flatMap((assistant) => assistant.topics)
    .find((topic) => topic.id === topicId)
  return { ...listed, messages: await TopicManager.getTopicMessages(topicId) } as Topic
}

/** Runs `rename` while the topic shows as "renaming", then highlights it briefly. */
async function asRename(topicId: string, rename: () => Promise<void> | void) {
  const { renamingTopics } = store.getState().runtime.chat
  if (!renamingTopics.includes(topicId)) store.dispatch(setRenamingTopics([...renamingTopics, topicId]))
  try {
    await rename()
  } finally {
    const { chat } = store.getState().runtime
    store.dispatch(setRenamingTopics(chat.renamingTopics.filter((id) => id !== topicId)))
    store.dispatch(setNewlyRenamedTopics([...chat.newlyRenamedTopics, topicId]))
    setTimeout(() => {
      const { newlyRenamedTopics } = store.getState().runtime.chat
      store.dispatch(setNewlyRenamedTopics(newlyRenamedTopics.filter((id) => id !== topicId)))
    }, HIGHLIGHT_MS)
  }
}

const rename = (assistant: Assistant, topic: Topic, name: string) =>
  store.dispatch(updateTopic({ assistantId: assistant.id, topic: { ...topic, name } }))

const renamesInProgress = new Set<string>()

/**
 * Names a topic after a reply has finished, unless the user named it. With AI naming on, a
 * topic still carrying the default name gets a summary of its first exchange; with it off,
 * the topic takes the start of its first message. One rename per topic runs at a time.
 */
export async function autoRenameTopic(assistant: Assistant, topicId: string) {
  if (renamesInProgress.has(topicId)) return
  renamesInProgress.add(topicId)
  try {
    const named = await getTopicById(topicId)
    if (!named.messages?.length || named.isNameManuallyEdited) return

    if (!getStoreSetting('enableTopicNaming')) {
      const text = findMainTextBlocks(named.messages[0])
        .map(({ content }) => content)
        .join('\n\n')
        .substring(0, PLAIN_NAME_LENGTH)
      if (text) await asRename(topicId, () => void rename(assistant, named, text))
      return
    }

    if (named.name !== i18n.t('chat.default.topic.name') || named.messages.length < 2) return
    const failure = i18n.t('message.error.fetchTopicName')
    await asRename(topicId, async () => {
      try {
        const summary = await fetchMessagesSummary({ messages: named.messages, assistant })
        if (summary) rename(assistant, named, summary)
        else window.toast?.error(failure)
      } catch (error) {
        window.toast?.error(`${failure}: ${getBriefInfo(getErrorMessage(error), 100)}`)
      }
    })
  } finally {
    renamesInProgress.delete(topicId)
  }
}
