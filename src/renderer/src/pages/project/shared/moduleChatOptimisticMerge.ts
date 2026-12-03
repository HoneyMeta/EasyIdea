import type { OpenCodeMessagePart } from '../plan-mode/openCodeMessageParts'

export type ModuleChatOptimisticMessage = {
  content: string
  id: string
  openCodeParts?: OpenCodeMessagePart[]
  role: 'assistant' | 'user'
  timestamp: number
}

function isLocalUserMessage(message?: ModuleChatOptimisticMessage | null) {
  return !!message && message.role === 'user' && message.id.startsWith('local-user-')
}

function isLocalAssistantMessage(message?: ModuleChatOptimisticMessage | null) {
  return !!message && message.role === 'assistant' && message.id.startsWith('local-assistant-')
}

function normalizeMessageContent(content: string) {
  return String(content || '')
    .replace(/\s+/g, ' ')
    .trim()
}

function hasToolParts(parts?: OpenCodeMessagePart[]) {
  return (parts || []).some((part) => part.type === 'tool')
}

function getVisibleTextPartLength(parts?: OpenCodeMessagePart[]) {
  return (parts || []).reduce(
    (length, part) =>
      length + (part.type === 'text' && part.synthetic !== true ? String(part.text || '').trim().length : 0),
    0
  )
}

function hasAssistantText(message: ModuleChatOptimisticMessage) {
  if (String(message.content || '').trim()) {
    return true
  }

  return (message.openCodeParts || []).some(
    (part) => part.type === 'text' && part.synthetic !== true && String(part.text || '').trim()
  )
}

function findServerAssistantIndexAfter(messages: ModuleChatOptimisticMessage[], userIndex: number) {
  if (userIndex < 0) {
    return -1
  }

  for (let index = messages.length - 1; index > userIndex; index -= 1) {
    const message = messages[index]
    if (message.role === 'assistant' && !isLocalAssistantMessage(message)) {
      return index
    }
  }

  return -1
}

function findLatestUserIndex(messages: ModuleChatOptimisticMessage[]) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index].role === 'user') {
      return index
    }
  }

  return -1
}

function isSameTurnUser(projectedUser: ModuleChatOptimisticMessage, localUser: ModuleChatOptimisticMessage) {
  if (projectedUser.id === localUser.id) {
    return true
  }

  const projectedContent = normalizeMessageContent(projectedUser.content)
  const localContent = normalizeMessageContent(localUser.content)
  return projectedContent.length > 0 && projectedContent === localContent
}

function findLocalUserBeforeAssistant<T extends ModuleChatOptimisticMessage>(
  currentMessages: T[],
  assistantId: string
): T | undefined {
  const assistantIndex = currentMessages.findIndex((message) => message.id === assistantId)
  if (assistantIndex < 0) {
    return undefined
  }

  for (let index = assistantIndex - 1; index >= 0; index -= 1) {
    if (currentMessages[index].role === 'user') {
      return currentMessages[index]
    }
  }

  return undefined
}

function findLatestLocalAssistantWithTextInLatestTurn<T extends ModuleChatOptimisticMessage>(
  currentMessages: T[]
): T | undefined {
  const latestUserIndex = findLatestUserIndex(currentMessages)
  if (latestUserIndex < 0) {
    return undefined
  }

  for (let index = currentMessages.length - 1; index > latestUserIndex; index -= 1) {
    const message = currentMessages[index]
    if (isLocalAssistantMessage(message) && hasAssistantText(message)) {
      return message
    }
  }

  return undefined
}

function findActiveTurnUserIndex(messages: ModuleChatOptimisticMessage[], localUser?: ModuleChatOptimisticMessage) {
  if (!localUser) {
    return findLatestUserIndex(messages)
  }

  const exactIndex = messages.findIndex((message) => message.role === 'user' && message.id === localUser.id)
  if (exactIndex >= 0) {
    return exactIndex
  }

  const latestUserIndex = findLatestUserIndex(messages)
  if (latestUserIndex >= 0 && isSameTurnUser(messages[latestUserIndex], localUser)) {
    return latestUserIndex
  }

  return -1
}

function findServerAssistantTextIndexAfter(messages: ModuleChatOptimisticMessage[], userIndex: number) {
  if (userIndex < 0) {
    return -1
  }

  for (let index = messages.length - 1; index > userIndex; index -= 1) {
    const message = messages[index]
    if (!isLocalAssistantMessage(message) && message.role === 'assistant' && hasAssistantText(message)) {
      return index
    }
  }

  return -1
}

function mergeAssistantPayload<T extends ModuleChatOptimisticMessage>(projected: T, local: T): T {
  let next = projected
  const projectedContent = String(projected.content || '')
  const localContent = String(local.content || '')

  if (
    localContent.trim() &&
    (!projectedContent.trim() ||
      (localContent.length > projectedContent.length && localContent.startsWith(projectedContent)))
  ) {
    next = { ...next, content: localContent }
  }

  const projectedParts = projected.openCodeParts || []
  const localParts = local.openCodeParts || []
  const shouldUseLocalParts =
    localParts.length > 0 &&
    (projectedParts.length === 0 ||
      (hasToolParts(localParts) && !hasToolParts(projectedParts)) ||
      (hasToolParts(localParts) && localParts.length > projectedParts.length) ||
      (hasToolParts(localParts) && getVisibleTextPartLength(localParts) > getVisibleTextPartLength(projectedParts)))

  if (shouldUseLocalParts) {
    next = { ...next, openCodeParts: localParts }
  }

  return next
}

export function mergePendingOptimisticTailIntoProjected<T extends ModuleChatOptimisticMessage>(
  currentMessages: T[],
  projectedMessages: T[],
  options?: { streamingAssistantId?: string | null }
): T[] {
  const currentMessageById = new Map(currentMessages.map((message) => [message.id, message]))
  const projectedMessagesWithLocalPayload = projectedMessages.map((message) => {
    if (message.role !== 'assistant') {
      return message
    }

    const currentMessage = currentMessageById.get(message.id)
    if (!currentMessage || currentMessage.role !== 'assistant') {
      return message
    }

    return mergeAssistantPayload(message, currentMessage)
  })
  const latestProjectedTimestamp =
    projectedMessagesWithLocalPayload[projectedMessagesWithLocalPayload.length - 1]?.timestamp || 0
  const latestProjectedAssistantTimestamp =
    [...projectedMessagesWithLocalPayload].reverse().find((message) => message.role === 'assistant')?.timestamp || 0
  const streamingAssistantId = String(options?.streamingAssistantId || '').trim()
  const activeLocalAssistant = streamingAssistantId
    ? currentMessages.find((message) => message.id === streamingAssistantId && isLocalAssistantMessage(message))
    : findLatestLocalAssistantWithTextInLatestTurn(currentMessages)
  const activeLocalUser = activeLocalAssistant
    ? findLocalUserBeforeAssistant(currentMessages, activeLocalAssistant.id)
    : undefined
  const projectedIds = new Set(projectedMessagesWithLocalPayload.map((message) => message.id))
  const pendingTail = currentMessages.filter((message) => {
    if (projectedIds.has(message.id)) {
      return false
    }

    if (message.role === 'user') {
      return isLocalUserMessage(message) && message.timestamp > latestProjectedTimestamp
    }

    if (message.role === 'assistant') {
      if (message.id === activeLocalAssistant?.id) {
        return false
      }

      return (
        isLocalAssistantMessage(message) &&
        message.timestamp > latestProjectedTimestamp &&
        latestProjectedAssistantTimestamp < message.timestamp
      )
    }

    return false
  })

  let nextMessages =
    pendingTail.length > 0 ? [...projectedMessagesWithLocalPayload, ...pendingTail] : projectedMessagesWithLocalPayload

  if (!activeLocalAssistant || nextMessages.some((message) => message.id === activeLocalAssistant.id)) {
    return nextMessages
  }

  let activeTurnUserIndex = findActiveTurnUserIndex(nextMessages, activeLocalUser)
  if (
    activeLocalUser &&
    activeTurnUserIndex < 0 &&
    !nextMessages.some((message) => message.id === activeLocalUser.id)
  ) {
    nextMessages = [...nextMessages, activeLocalUser]
    activeTurnUserIndex = nextMessages.length - 1
  }

  const projectedAssistantIndex = findServerAssistantTextIndexAfter(nextMessages, activeTurnUserIndex)
  if (projectedAssistantIndex >= 0) {
    const projectedAssistant = nextMessages[projectedAssistantIndex]
    const mergedAssistant = mergeAssistantPayload(projectedAssistant, activeLocalAssistant)
    if (mergedAssistant === projectedAssistant) {
      return nextMessages
    }

    const mergedMessages = [...nextMessages]
    mergedMessages[projectedAssistantIndex] = mergedAssistant
    return mergedMessages
  }

  const latestServerAssistantIndex = findServerAssistantIndexAfter(nextMessages, activeTurnUserIndex)
  if (latestServerAssistantIndex >= 0) {
    const latestServerAssistant = nextMessages[latestServerAssistantIndex]
    const mergedAssistant = mergeAssistantPayload(latestServerAssistant, activeLocalAssistant)
    if (mergedAssistant === latestServerAssistant) {
      return nextMessages
    }

    const mergedMessages = [...nextMessages]
    mergedMessages[latestServerAssistantIndex] = mergedAssistant
    return mergedMessages
  }

  return [...nextMessages, activeLocalAssistant]
}
