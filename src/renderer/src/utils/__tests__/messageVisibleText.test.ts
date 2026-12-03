import { type Message, type MessageBlock, MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import { describe, expect, it } from 'vitest'

import { getMessageVisibleText } from '../messageVisibleText'

describe('getMessageVisibleText', () => {
  it('prefers main-text block content when message.content is empty', () => {
    const message = {
      id: 'message-1',
      role: 'user',
      content: '',
      blocks: ['block-1']
    } as unknown as Message

    const block = {
      id: 'block-1',
      messageId: 'message-1',
      type: MessageBlockType.MAIN_TEXT,
      status: MessageBlockStatus.SUCCESS,
      createdAt: new Date(0).toISOString(),
      content: '打开这个项目'
    } as MessageBlock

    expect(getMessageVisibleText(message, [block])).toBe('打开这个项目')
  })
})
