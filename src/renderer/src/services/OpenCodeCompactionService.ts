import { loggerService } from '@logger'
import { isValidModel } from '@renderer/config/models'
import { getDefaultModel } from '@renderer/services/AssistantService'
import { projectOpenCodeSessionMessages } from '@renderer/services/OpenCodeMessageProjectionService'
import store from '@renderer/store'
import { newMessagesActions, selectMessagesForTopic } from '@renderer/store/newMessage'
import { updateMessage } from '@renderer/store/thunk/messageThunk'
import type { Assistant } from '@renderer/types'
import type { Message } from '@renderer/types/newMessage'
import {
  getMessageOpenCodeParts,
  getMessageOpenCodeReview,
  getMessageOpenCodeSessionId,
  mergeMessageOpenCodeParts,
  mergeMessageOpenCodeSessionId
} from '@renderer/utils/opencodeMessageParts'

import { buildOpenCodeModelId, openCodeConversationBridge } from './OpenCodeConversationBridge'

const logger = loggerService.withContext('OpenCodeCompactionService')

export type OpenCodeCompactionTarget = {
  modelId: string
  sessionId: string
  workingDirectory?: string
}

export function resolveAssistantOpenCodeModelId(assistant?: Assistant): string {
  const model = assistant?.model || getDefaultModel()
  return isValidModel(model) && model.provider ? buildOpenCodeModelId(model.id, model.provider) : ''
}

export function resolveLatestOpenCodeSessionIdFromMessages(messages: Message[]): string | undefined {
  for (const message of [...messages].reverse()) {
    const metadataSessionId = getMessageOpenCodeSessionId(message)
    if (metadataSessionId) {
      return metadataSessionId
    }

    const reviewSessionId = getMessageOpenCodeReview(message)?.sessionId?.trim()
    if (reviewSessionId) {
      return reviewSessionId
    }
  }

  return undefined
}

export async function compactOpenCodeSession(target: OpenCodeCompactionTarget): Promise<boolean> {
  logger.info('Requesting native OpenCode session compaction', {
    sessionId: target.sessionId,
    workingDirectory: target.workingDirectory
  })

  return await openCodeConversationBridge.compactSession(target)
}

export async function refreshLatestOpenCodeAssistantMessage(input: {
  sessionId: string
  topicId: string
  workingDirectory?: string
}): Promise<boolean> {
  const sessionId = input.sessionId.trim()
  const topicId = input.topicId.trim()
  if (!sessionId || !topicId) {
    return false
  }

  const rawMessages = await openCodeConversationBridge.listMessages({
    sessionId,
    workingDirectory: input.workingDirectory
  })
  const latestProjectedAssistant = [...projectOpenCodeSessionMessages(rawMessages)]
    .reverse()
    .find((message) => message.role === 'assistant' && message.openCodeParts.length > 0)
  if (!latestProjectedAssistant) {
    return false
  }

  const currentAssistant = [...selectMessagesForTopic(store.getState(), topicId)]
    .reverse()
    .find((message) => message.role === 'assistant')
  if (!currentAssistant) {
    return false
  }

  // 手动压缩后，会话里"最新的助手消息"是压缩摘要这条新消息，而不是界面上正在显示的
  // 最后一条回复；若直接整体替换 parts，会把用户还在看的回复内容抹成一个压缩标记。
  // 这里保留现有内容，只把新增部分（如"已压缩上下文"状态标记）追加进去。
  const existingParts = getMessageOpenCodeParts(currentAssistant) ?? []
  const existingPartIds = new Set(existingParts.map((part) => part.id))
  const appendedParts = latestProjectedAssistant.openCodeParts.filter((part) => !existingPartIds.has(part.id))
  const nextParts =
    existingParts.length > 0 ? [...existingParts, ...appendedParts] : latestProjectedAssistant.openCodeParts

  const withSessionId = mergeMessageOpenCodeSessionId(currentAssistant.providerMetadata, sessionId)
  const providerMetadata = mergeMessageOpenCodeParts(withSessionId, nextParts)
  store.dispatch(
    newMessagesActions.updateMessage({
      topicId,
      messageId: currentAssistant.id,
      updates: { providerMetadata }
    })
  )
  await updateMessage(topicId, currentAssistant.id, { providerMetadata })
  return true
}
