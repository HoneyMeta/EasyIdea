import type { ConversationPermissionChoice } from '@renderer/utils/conversationPermissionMode'

const STORAGE_KEY = 'researchClaw.conversationPermissionModes'

function readConversationPermissionMap(): Record<string, ConversationPermissionChoice> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return {}
    }

    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeConversationPermissionMap(map: Record<string, ConversationPermissionChoice>) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map))
  } catch {
    // noop
  }
}

export function getResearchClawConversationPermissionMode(
  topicId?: string | null,
  fallbackFullAccess: boolean = true
): ConversationPermissionChoice {
  if (!topicId) {
    return fallbackFullAccess ? 'fullAccess' : 'default'
  }

  const savedMode = readConversationPermissionMap()[topicId]
  if (savedMode === 'default' || savedMode === 'fullAccess') {
    return savedMode
  }

  return fallbackFullAccess ? 'fullAccess' : 'default'
}

export function setResearchClawConversationPermissionMode(topicId: string, mode: ConversationPermissionChoice) {
  const current = readConversationPermissionMap()
  current[topicId] = mode
  writeConversationPermissionMap(current)
}

export function clearResearchClawConversationPermissionMode(topicId: string) {
  const current = readConversationPermissionMap()
  delete current[topicId]
  writeConversationPermissionMap(current)
}
