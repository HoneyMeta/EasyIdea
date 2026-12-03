/**
 * Which messages of a topic go to the model, and in what form. Context compaction is left to
 * OpenCode; nothing here shortens or summarises the conversation beyond the context window.
 */
import { loggerService } from '@logger'
import { convertMessagesToSdkMessages } from '@renderer/aiCore/prepareParams'
import type { Assistant, Message } from '@renderer/types'
import * as only from '@renderer/utils/messageUtils/filters'
import type { ModelMessage } from 'ai'
import { findLast, takeRight } from 'lodash'

import { getAssistantSettings, getDefaultModel } from './AssistantService'

const log = loggerService.withContext('ConversationService')

type Step = (messages: Message[]) => Message[]

/** Model messages for a turn and the UI messages they were made from. */
type PreparedTurn = { modelMessages: ModelMessage[]; uiMessages: Message[]; promptAdditions: string }

export const ConversationService = {
  /**
   * The messages a model sees: after the last context clear, without unhelpful or error-only
   * exchanges, a trailing reply or repeated user turns; the last `windowSize` + 2 of them,
   * non-empty and starting with a user message.
   */
  filterMessagesPipeline(history: Message[], windowSize: number): Message[] {
    const steps: Step[] = [
      only.filterAfterContextClearMessages,
      only.filterUsefulMessages,
      only.filterErrorOnlyMessagesWithRelated,
      only.filterLastAssistantMessage,
      only.filterAdjacentUserMessaegs,
      (kept) => takeRight(kept, windowSize + 2),
      // the window may start inside an older cleared section
      only.filterAfterContextClearMessages,
      only.filterEmptyMessages,
      only.filterUserRoleStartMessages
    ]
    return steps.reduce((kept, step) => step(kept), history)
  },

  /**
   * The conversation as model messages for the assistant's model, and the UI messages they came
   * from. When filtering leaves nothing, the last user message is sent alone; without any user
   * message nothing is sent.
   */
  async prepareMessagesForModel(history: Message[], assistant: Assistant): Promise<PreparedTurn> {
    const lastQuestion = findLast(history, (candidate) => candidate.role === 'user')
    if (!lastQuestion) return { modelMessages: [], uiMessages: [], promptAdditions: '' }

    const windowSize = getAssistantSettings(assistant).contextCount
    const filtered = ConversationService.filterMessagesPipeline(history, windowSize)
    log.debug('Messages for the model', filtered)
    const uiMessages = filtered.length > 0 ? filtered : [lastQuestion]
    const target = assistant.model || getDefaultModel()
    return { modelMessages: await convertMessagesToSdkMessages(uiMessages, target), uiMessages, promptAdditions: '' }
  }
}
