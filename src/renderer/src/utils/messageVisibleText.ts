import { type Message, type MessageBlock, MessageBlockType } from '@renderer/types/newMessage'

import { joinUserVisibleTextBlocks, maybeSanitizeAssistantVisibleText } from './assistantVisibleText'

export function getMessageVisibleText(
  message: Pick<Message, 'role'> & { content?: string },
  blocks: Array<MessageBlock | null | undefined>,
  options: { separator?: string } = {}
): string {
  const textFromBlocks = joinUserVisibleTextBlocks(blocks, {
    includeBlockTypes: [MessageBlockType.MAIN_TEXT, MessageBlockType.TRANSLATION, MessageBlockType.ERROR],
    sanitizeProtocolText: message.role === 'assistant',
    separator: options.separator || '\n\n'
  })

  if (textFromBlocks) {
    return textFromBlocks
  }

  if (typeof message.content === 'string' && message.content.trim()) {
    return maybeSanitizeAssistantVisibleText(message.content, message.role === 'assistant').trim()
  }

  return ''
}
