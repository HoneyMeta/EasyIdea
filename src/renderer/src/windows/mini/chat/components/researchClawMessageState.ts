export type ResearchClawMessageRole = 'assistant' | 'user'

export type ResearchClawAssistantPlaceholderInput = {
  activeMessageRoles: ResearchClawMessageRole[]
  pendingLocalMessageRoles: ResearchClawMessageRole[]
  pendingUserPreview?: string | null
  turnBusy: boolean
}

function hasPreviewText(value?: string | null): boolean {
  return typeof value === 'string' && value.trim().length > 0
}

function getLastRole(messageRoles: ResearchClawMessageRole[]): ResearchClawMessageRole | null {
  return messageRoles.length > 0 ? messageRoles[messageRoles.length - 1] : null
}

export function shouldShowResearchClawAssistantPlaceholder(input: ResearchClawAssistantPlaceholderInput): boolean {
  if (!input.turnBusy) {
    return false
  }

  const hasPendingPreview = hasPreviewText(input.pendingUserPreview)
  const latestPersistedRole = getLastRole(input.pendingLocalMessageRoles) || getLastRole(input.activeMessageRoles)

  const hasAssistantResponseStarted = input.pendingLocalMessageRoles.includes('assistant')

  if (hasAssistantResponseStarted) {
    return false
  }

  if (hasPendingPreview) {
    return true
  }

  return latestPersistedRole === 'user'
}
