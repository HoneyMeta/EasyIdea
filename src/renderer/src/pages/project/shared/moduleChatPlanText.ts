import type { OpenCodeMessagePart } from '../plan-mode/openCodeMessageParts'
import { extractVisibleTextFromOpenCodeParts } from '../plan-mode/openCodeMessageParts'

export const TOOL_FLOW_PLACEHOLDER_TEXT = '已执行工具流程，详情见下方步骤。'

type AssistantLikeMessage = {
  content?: string
  openCodeParts?: OpenCodeMessagePart[]
  role: 'assistant' | 'user'
}

export function extractLatestMeaningfulAssistantText(messages: AssistantLikeMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message.role !== 'assistant') {
      continue
    }

    const visibleText = extractVisibleTextFromOpenCodeParts(message.openCodeParts || []).trim()
    if (visibleText) {
      return visibleText
    }

    const fallbackText = String(message.content || '').trim()
    if (fallbackText && fallbackText !== TOOL_FLOW_PLACEHOLDER_TEXT) {
      return fallbackText
    }
  }

  return ''
}
