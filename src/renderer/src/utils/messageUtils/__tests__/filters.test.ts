import { combineReducers, configureStore } from '@reduxjs/toolkit'
import { messageBlocksSlice } from '@renderer/store/messageBlock'
import type { Message, MessageBlock } from '@renderer/types/newMessage'
import { MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createErrorBlock, createMainTextBlock, createMessage } from '../create'
import * as F from '../filters'

const buildStore = () =>
  configureStore({
    reducer: combineReducers({ messageBlocks: messageBlocksSlice.reducer }),
    middleware: (defaults) => defaults({ serializableCheck: false })
  })

let testStore: ReturnType<typeof buildStore>

vi.mock('@renderer/store', () => {
  const facade = {
    getState: () => testStore.getState(),
    dispatch: (action: unknown) => testStore.dispatch(action as never)
  }
  return { default: facade }
})

const DONE = { status: MessageBlockStatus.SUCCESS }

/** Puts blocks into the fake store so the filters can resolve them. */
const seed = (...blocks: MessageBlock[]) =>
  blocks.forEach((b) => testStore.dispatch(messageBlocksSlice.actions.upsertOneBlock(b)))

const user = (id: string, extra: Partial<Message> = {}) => createMessage('user', 't1', 'a1', { id, ...extra })
const reply = (id: string, extra: Partial<Message> = {}) => createMessage('assistant', 't1', 'a1', { id, ...extra })
const clear = (id: string) => createMessage('user', 't1', 'a1', { id, type: 'clear' })
const ids = (list: Message[]) => list.map((m) => m.id)

/** A user message with one seeded text block. */
const userWithText = (id: string, text: string) => {
  const block = createMainTextBlock(id, text, DONE)
  seed(block)
  return user(id, { blocks: [block.id] })
}

/** A reply to `askId` whose only block is a seeded error block. */
const failedReply = (id: string, askId: string) => {
  const err = createErrorBlock(id, { name: 'Error', message: `failed ${id}`, stack: null }, DONE)
  seed(err)
  return reply(id, { askId, blocks: [err.id] })
}

/** A seeded non-text block of the given kind for message `owner`. */
const attachment = (blockId: string, owner: string, type: MessageBlockType.IMAGE | MessageBlockType.FILE) => {
  const block = {
    id: blockId,
    messageId: owner,
    type,
    status: MessageBlockStatus.SUCCESS,
    createdAt: '2026-01-01T00:00:00.000Z',
    file: { id: `${blockId}-file`, origin_name: 'x.bin' }
  } as unknown as MessageBlock
  seed(block)
  return blockId
}

beforeEach(() => {
  testStore = buildStore()
})

describe('context window after a clear marker', () => {
  it('keeps the whole list when nothing was cleared', () => {
    const list = [user('u1'), reply('r1')]
    expect(F.filterAfterContextClearMessages(list)).toEqual(list)
  })

  it('starts right after the latest clear marker', () => {
    expect(ids(F.filterAfterContextClearMessages([user('u1'), clear('c1'), user('u2'), reply('r2')]))).toEqual([
      'u2',
      'r2'
    ])
    expect(
      ids(F.filterAfterContextClearMessages([user('u1'), clear('c1'), user('u2'), clear('c2'), user('u3')]))
    ).toEqual(['u3'])
  })

  it('yields nothing when the marker is the last entry', () => {
    expect(F.filterAfterContextClearMessages([clear('c1')])).toEqual([])
  })
})

describe('user-first trimming', () => {
  it.each([
    ['already starts with the user', [user('u1'), reply('r1')], ['u1', 'r1']],
    ['drops leading replies', [reply('r0'), user('u1'), reply('r1')], ['u1', 'r1']],
    ['has no user message at all', [reply('r0'), reply('r1')], ['r0', 'r1']]
  ])('when the list %s', (_label, list, expected) => {
    expect(ids(F.filterUserRoleStartMessages(list))).toEqual(expected)
  })
})

describe('empty-message removal', () => {
  it('keeps text, drops whitespace-only text', () => {
    expect(F.filterEmptyMessages([userWithText('u1', 'Hello')])).toHaveLength(1)
    expect(F.filterEmptyMessages([userWithText('u2', '   ')])).toHaveLength(0)
  })

  it('counts image and file blocks as content', () => {
    const withImage = user('u1', { blocks: [attachment('img-1', 'u1', MessageBlockType.IMAGE)] })
    const withFile = user('u2', { blocks: [attachment('file-1', 'u2', MessageBlockType.FILE)] })
    expect(ids(F.filterEmptyMessages([withImage, withFile]))).toEqual(['u1', 'u2'])
  })

  it('drops messages without blocks or whose blocks are not loaded', () => {
    expect(F.filterEmptyMessages([user('u1', { blocks: [] }), user('u2', { blocks: ['missing'] })])).toEqual([])
  })
})

describe('marker and blank-text removal', () => {
  it('drops clear markers and messages whose first text block is blank', () => {
    const blank = userWithText('u2', '  ')
    expect(ids(F.filterMessages([userWithText('u1', 'hi'), clear('c1'), blank]))).toEqual(['u1'])
  })
})

describe('one answer per question', () => {
  it('keeps the answer marked useful', () => {
    const list = [user('q'), reply('r1', { askId: 'q', useful: false }), reply('r2', { askId: 'q', useful: true })]
    expect(ids(F.filterUsefulMessages(list))).toEqual(['q', 'r2'])
  })

  it('falls back to the earliest answer', () => {
    const list = [user('q'), reply('r1', { askId: 'q' }), reply('r2', { askId: 'q' })]
    expect(ids(F.filterUsefulMessages(list))).toEqual(['q', 'r1'])
  })

  it('treats answers to different questions independently', () => {
    const list = [user('q1'), reply('a', { askId: 'q1' }), user('q2'), reply('b', { askId: 'q2' })]
    expect(ids(F.filterUsefulMessages(list))).toEqual(['q1', 'a', 'q2', 'b'])
  })
})

describe('trailing reply removal', () => {
  it('removes every trailing reply', () => {
    expect(ids(F.filterLastAssistantMessage([user('u1'), reply('r1'), reply('r2')]))).toEqual(['u1'])
  })

  it('leaves a list ending with the user untouched, and handles an empty list', () => {
    expect(F.filterLastAssistantMessage([user('u1'), reply('r1'), user('u2')])).toHaveLength(3)
    expect(F.filterLastAssistantMessage([])).toEqual([])
  })
})

describe('stacked user turns', () => {
  it('keeps only the last of consecutive user messages', () => {
    expect(ids(F.filterAdjacentUserMessaegs([user('u1'), user('u2'), user('u3')]))).toEqual(['u3'])
    expect(ids(F.filterAdjacentUserMessaegs([user('u1'), user('u2'), reply('r1'), user('u3'), user('u4')]))).toEqual([
      'u2',
      'r1',
      'u4'
    ])
  })

  it('does not touch alternating turns', () => {
    expect(F.filterAdjacentUserMessaegs([user('u1'), reply('r1'), user('u2')])).toHaveLength(3)
  })
})

describe('failed exchange removal', () => {
  it('drops a failed reply together with its question', () => {
    const list = [userWithText('u1', 'Q1'), failedReply('e1', 'u1'), userWithText('u2', 'Q2')]
    expect(ids(F.filterErrorOnlyMessagesWithRelated(list))).toEqual(['u2'])
  })

  it('drops several failed exchanges at once', () => {
    const list = [
      userWithText('u1', 'Q1'),
      failedReply('e1', 'u1'),
      userWithText('u2', 'Q2'),
      failedReply('e2', 'u2'),
      userWithText('u3', 'Q3')
    ]
    expect(ids(F.filterErrorOnlyMessagesWithRelated(list))).toEqual(['u3'])
  })

  it('keeps a reply that has text besides the error', () => {
    const text = createMainTextBlock('r1', 'Partial answer', DONE)
    const err = createErrorBlock('r1', { name: 'Error', message: 'boom', stack: null }, DONE)
    seed(text, err)
    const list = [userWithText('u1', 'Q'), reply('r1', { askId: 'u1', blocks: [text.id, err.id] })]
    expect(ids(F.filterErrorOnlyMessagesWithRelated(list))).toEqual(['u1', 'r1'])
  })

  it('keeps replies without askId and replies without blocks', () => {
    const orphanError = failedReply('r0', 'tmp')
    delete orphanError.askId
    expect(F.filterErrorOnlyMessagesWithRelated([orphanError])).toHaveLength(1)
    expect(F.filterErrorOnlyMessagesWithRelated([user('u1'), reply('r1', { askId: 'u1', blocks: [] })])).toHaveLength(2)
  })

  it('only removes the failed pair in a mixed conversation', () => {
    const answer = createMainTextBlock('r1', 'A1', DONE)
    seed(answer)
    const list = [
      userWithText('u1', 'Q1'),
      reply('r1', { askId: 'u1', blocks: [answer.id] }),
      userWithText('u2', 'Q2'),
      failedReply('e2', 'u2'),
      userWithText('u3', 'Q3')
    ]
    expect(ids(F.filterErrorOnlyMessagesWithRelated(list))).toEqual(['u1', 'r1', 'u3'])
  })
})

describe('full context pipeline', () => {
  it('applies clear, answer selection, window size and the user-first rule', () => {
    const a1 = createMainTextBlock('r1', 'A1', DONE)
    seed(a1)
    const list = [
      userWithText('old', 'before clear'),
      clear('c1'),
      userWithText('u1', 'Q1'),
      reply('r1', { askId: 'u1', blocks: [a1.id] }),
      userWithText('u2', 'Q2')
    ]
    expect(ids(F.filterContextMessages(list, 10))).toEqual(['u1', 'r1', 'u2'])
    expect(ids(F.filterContextMessages(list, 2))).toEqual(['u2'])
  })
})
