import { describe, expect, it, vi } from 'vitest'

vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ warn: vi.fn(), error: vi.fn() }) } }))

import { AssistantMessageStatus, MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'

import reducer, { newMessagesActions as a, selectMessagesForTopic } from '../newMessage'

const msg = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, role: 'assistant', topicId: 't', blocks: [], status: AssistantMessageStatus.PENDING, ...extra }) as any

const run = (...actions: any[]) =>
  actions.reduce((state, action) => reducer(state, action), reducer(undefined, { type: '@init' }))

describe('newMessages slice', () => {
  it('starts empty with a display count of 10', () => {
    expect(run()).toMatchObject({ ids: [], messageIdsByTopic: {}, currentTopicId: null, displayCount: 10 })
  })

  it('creates topic bookkeeping on first use', () => {
    const state = run(
      a.setCurrentTopicId('t'),
      a.setCurrentTopicId(null),
      a.addMessage({ topicId: 'u', message: msg('m1') })
    )
    expect(state.currentTopicId).toBeNull()
    expect(state.messageIdsByTopic).toEqual({ t: [], u: ['m1'] })
    expect(state.loadingByTopic).toEqual({ t: false, u: false })
    expect(state.fulfilledByTopic).toEqual({ u: false })
  })

  it('replaces the topic list on load and inserts at a clamped index', () => {
    let state = run(a.messagesReceived({ topicId: 't', messages: [msg('a'), msg('b')] }))
    expect(state.currentTopicId).toBe('t')
    state = reducer(state, a.insertMessageAtIndex({ topicId: 't', message: msg('c'), index: 1 }))
    state = reducer(state, a.insertMessageAtIndex({ topicId: 't', message: msg('d'), index: 99 }))
    state = reducer(state, a.insertMessageAtIndex({ topicId: 't', message: msg('e'), index: -3 }))
    expect(state.messageIdsByTopic.t).toEqual(['e', 'a', 'c', 'b', 'd'])
  })

  it('links blocks through updateMessage', () => {
    let state = run(a.addMessage({ topicId: 't', message: msg('m', { blocks: ['b1'] }) }))
    state = reducer(
      state,
      a.updateMessage({ topicId: 't', messageId: 'm', updates: { blockInstruction: { id: 'b0', position: 0 } } })
    )
    state = reducer(
      state,
      a.updateMessage({
        topicId: 't',
        messageId: 'm',
        updates: { blockInstruction: { id: 'b2', position: 7 }, askId: 'q' }
      })
    )
    state = reducer(
      state,
      a.updateMessage({ topicId: 't', messageId: 'm', updates: { blockInstruction: { id: 'b1' }, foldSelected: true } })
    )
    state = reducer(
      state,
      a.updateMessage({ topicId: 't', messageId: 'zz', updates: { blockInstruction: { id: 'x' } } })
    )
    expect(state.entities.m).toMatchObject({ blocks: ['b0', 'b1', 'b2'], askId: 'q', foldSelected: true })
    expect(state.entities.zz).toBeUndefined()
  })

  it('removes messages singly, by question and in bulk', () => {
    let state = run(
      a.messagesReceived({
        topicId: 't',
        messages: [msg('q'), msg('r1', { askId: 'q' }), msg('r2', { askId: 'q' }), msg('x')]
      })
    )
    state = reducer(state, a.removeMessagesByAskId({ topicId: 't', askId: 'q' }))
    expect(state.messageIdsByTopic.t).toEqual(['q', 'x'])
    state = reducer(state, a.removeMessage({ topicId: 't', messageId: 'q' }))
    state = reducer(state, a.removeMessages({ topicId: 'none', messageIds: ['x'] }))
    expect(state.messageIdsByTopic.t).toEqual(['x'])
    expect(state.ids).toEqual([])
    state = reducer(state, a.clearTopicMessages('t'))
    expect(state.messageIdsByTopic.t).toBeUndefined()
    expect([state.loadingByTopic.t, state.fulfilledByTopic.t]).toEqual([false, false])
  })

  it('moves the message status with its blocks', () => {
    let state = run(a.addMessage({ topicId: 't', message: msg('m', { blocks: ['main'] }) }))
    state = reducer(
      state,
      a.upsertBlockReference({
        messageId: 'm',
        blockId: 'think',
        blockType: MessageBlockType.THINKING,
        status: MessageBlockStatus.STREAMING
      })
    )
    expect(state.entities.m).toMatchObject({ blocks: ['think', 'main'], status: AssistantMessageStatus.PROCESSING })
    state = reducer(
      state,
      a.upsertBlockReference({ messageId: 'm', blockId: 'main', status: MessageBlockStatus.SUCCESS })
    )
    expect(state.entities.m.status).toBe(AssistantMessageStatus.PROCESSING)
    state = reducer(state, a.upsertBlockReference({ messageId: 'm', blockId: 'err', status: MessageBlockStatus.ERROR }))
    expect(state.entities.m).toMatchObject({ blocks: ['think', 'main', 'err'], status: AssistantMessageStatus.ERROR })
    state = reducer(
      state,
      a.upsertBlockReference({ messageId: 'm', blockId: 'main', status: MessageBlockStatus.PROCESSING })
    )
    expect(state.entities.m.status).toBe(AssistantMessageStatus.ERROR)
    expect(reducer(state, a.upsertBlockReference({ messageId: 'nope', blockId: 'b' }))).toBe(state)
  })

  it('selects a topic in order and skips missing entities', () => {
    const messages = run(a.messagesReceived({ topicId: 't', messages: [msg('a'), msg('b')] }))
    const root = { messages: { ...messages, messageIdsByTopic: { t: ['b', 'gone', 'a'] } } } as any
    expect(selectMessagesForTopic(root, 't').map((m) => m.id)).toEqual(['b', 'a'])
    expect(selectMessagesForTopic(root, 'other')).toEqual([])
  })
})
