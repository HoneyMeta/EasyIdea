/**
 * Message-list filters used when building the context sent to a model and when
 * estimating tokens. Messages only reference their blocks by id, so filters that
 * look at content resolve the blocks through the message-block slice of the store.
 */
import store from '@renderer/store'
import { messageBlocksSelectors } from '@renderer/store/messageBlock'
import type { Message, MessageBlock } from '@renderer/types/newMessage'
import { MessageBlockType } from '@renderer/types/newMessage'
import { takeRight } from 'lodash'

/** Block kinds that make a message worth sending even without any text. */
const { IMAGE, FILE, CODE, TOOL, CITATION } = MessageBlockType
const NON_TEXT_CONTENT = new Set<MessageBlockType>([IMAGE, FILE, CODE, TOOL, CITATION])

/** Resolves a message's block ids against the current store, skipping ids that are not loaded. */
function loadedBlocks(message: Message): MessageBlock[] {
  const snapshot = store.getState()
  const resolved = (message.blocks ?? []).map((id) => messageBlocksSelectors.selectById(snapshot, id))
  return resolved.filter((block): block is MessageBlock => block !== undefined)
}

/** True when the block is main text with something other than whitespace in it. */
function isNonBlankText(block: MessageBlock | undefined): boolean {
  if (block?.type !== MessageBlockType.MAIN_TEXT) return false
  return (block.content ?? '').trim().length > 0
}

/** Drops `@` and `clear` markers and every message whose first main-text block is blank. */
export const filterMessages = (messages: Message[]): Message[] =>
  messages.filter((message) => {
    if (message.type === 'clear' || (message.type as string | undefined) === '@') return false
    const firstText = loadedBlocks(message).find((block) => block.type === MessageBlockType.MAIN_TEXT)
    return isNonBlankText(firstText)
  })

/** Everything after the most recent `clear` marker (the whole list when there is none). */
export const filterAfterContextClearMessages = (list: Message[]): Message[] => {
  const lastClear = list.findLastIndex((message) => message.type === 'clear')
  return lastClear < 0 ? list : list.slice(lastClear + 1)
}

/** Cuts leading non-user messages. A list without any user message is returned as is. */
export const filterUserRoleStartMessages = (list: Message[]): Message[] => {
  const firstUser = list.findIndex((message) => message.role === 'user')
  return firstUser < 0 ? list : list.slice(firstUser)
}

/** Keeps messages that have non-blank text or at least one image/file/code/tool/citation block. */
export const filterEmptyMessages = (list: Message[]): Message[] =>
  list.filter((message) => loadedBlocks(message).some((b) => isNonBlankText(b) || NON_TEXT_CONTENT.has(b.type)))

/**
 * Key that ties alternative answers together: replies to the same question share
 * `assistant<askId>`; every other message gets a key of its own.
 */
function answerGroupKey(message: Message): string {
  if (message.role === 'assistant' && message.askId) return `assistant${message.askId}`
  return `${message.role}${message.id}`
}

/**
 * When a question has several answers, keeps only one of them: the answer the
 * user marked as useful, otherwise the earliest one.
 */
export const filterUsefulMessages = (list: Message[]): Message[] => {
  const answers = new Map<string, Message[]>()
  list.forEach((entry) => {
    const key = answerGroupKey(entry)
    if (!key.startsWith('assistant')) return
    answers.set(key, [...(answers.get(key) ?? []), entry])
  })

  const dropped = new Set<string>()
  for (const bucket of answers.values()) {
    const chosen = bucket.find((message) => message.useful === true) ?? bucket[0]
    for (const message of bucket) {
      if (message.id !== chosen.id) dropped.add(message.id)
    }
  }
  return list.filter((message) => !dropped.has(message.id))
}

/** Strips assistant messages from the end of the list. */
export const filterLastAssistantMessage = (list: Message[]): Message[] => {
  let end = list.length
  while (end > 0 && list[end - 1].role === 'assistant') end--
  return list.slice(0, end)
}

/** In a run of consecutive user messages only the last one survives. */
export const filterAdjacentUserMessaegs = (list: Message[]): Message[] =>
  list.filter((message, index) => message.role !== 'user' || list[index + 1]?.role !== 'user')

/**
 * Removes failed exchanges: an assistant reply (linked by `askId`) whose loaded
 * blocks are all error blocks, together with every reply to that question and
 * the question itself. Replies without `askId` or without blocks are kept.
 */
export const filterErrorOnlyMessagesWithRelated = (list: Message[]): Message[] => {
  const failedQuestions = new Set<string>()
  list.forEach((entry) => {
    if (entry.role !== 'assistant' || !entry.askId || entry.blocks.length === 0) return
    const onlyErrors = loadedBlocks(entry).every((block) => block.type === MessageBlockType.ERROR)
    if (onlyErrors) failedQuestions.add(entry.askId)
  })

  return list.filter((message) => {
    if (message.role === 'assistant') return !(message.askId && failedQuestions.has(message.askId))
    if (message.role === 'user') return !failedQuestions.has(message.id)
    return true
  })
}

/**
 * Selects the history that goes into a request: messages after the last clear,
 * one answer per question, no stacked user turns, then the newest `contextCount`
 * messages without empty ones, starting at a user message.
 */
export const filterContextMessages = (list: Message[], contextCount: number): Message[] => {
  const afterClear = filterAfterContextClearMessages(list)
  const singleAnswers = filterAdjacentUserMessaegs(filterUsefulMessages(afterClear))
  const window = filterEmptyMessages(takeRight(singleAnswers, contextCount))
  return filterUserRoleStartMessages(window)
}
