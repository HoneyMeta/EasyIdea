import type { Assistant } from '@renderer/types'
import type { Message } from '@renderer/types/newMessage'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Every filter records its name and what it saw; `drop` lets a test make a filter remove messages. */
const h = vi.hoisted(() => ({
  steps: [] as Array<[string, string[]]>,
  drop: {} as Record<string, string[]>,
  contextCount: 2
}))

const recording = (name: string) => (messages: Message[]) => {
  h.steps.push([name, messages.map((m) => m.id)])
  const dropped = h.drop[name] ?? []
  return messages.filter((m) => !dropped.includes(m.id))
}

vi.mock('@renderer/aiCore/prepareParams', () => ({
  convertMessagesToSdkMessages: async (messages: Message[], model: { id: string }) =>
    messages.map((message) => ({ role: message.role, content: `${message.id}@${model.id}` }))
}))
vi.mock('../AssistantService', () => ({
  getAssistantSettings: () => ({ contextCount: h.contextCount }),
  getDefaultModel: () => ({ id: 'default-model' })
}))
vi.mock('@renderer/utils/messageUtils/filters', () => ({
  filterAfterContextClearMessages: (messages: Message[]) => recording('afterContextClear')(messages),
  filterEmptyMessages: (messages: Message[]) => recording('empty')(messages),
  filterErrorOnlyMessagesWithRelated: (messages: Message[]) => recording('errorOnly')(messages),
  filterUsefulMessages: (messages: Message[]) => recording('useful')(messages),
  filterUserRoleStartMessages: (messages: Message[]) => recording('userStart')(messages),
  filterAdjacentUserMessaegs: (messages: Message[]) => recording('adjacentUsers')(messages),
  filterLastAssistantMessage: (messages: Message[]) => recording('lastAssistant')(messages)
}))

import { ConversationService } from '../ConversationService'

const message = (id: string, role: Message['role']) => ({ id, role }) as Message
const assistant = (model?: { id: string }) => ({ id: 'a', prompt: 'p', model }) as unknown as Assistant

beforeEach(() => {
  h.steps = []
  h.drop = {}
  h.contextCount = 2
})

describe('ConversationService', () => {
  it('runs the filters in order and keeps the context count plus two messages', () => {
    const history = ['u1', 'a1', 'u2', 'a2', 'u3', 'a3', 'u4'].map((id) =>
      message(id, id[0] === 'u' ? 'user' : 'assistant')
    )
    expect(ConversationService.filterMessagesPipeline(history, 2).map((m) => m.id)).toEqual(['a2', 'u3', 'a3', 'u4'])
    expect(h.steps.map(([name]) => name)).toEqual([
      'afterContextClear',
      'useful',
      'errorOnly',
      'lastAssistant',
      'adjacentUsers',
      'afterContextClear',
      'empty',
      'userStart'
    ])
    expect(h.steps[5][1]).toEqual(['a2', 'u3', 'a3', 'u4'])
  })

  it('turns the filtered conversation into model messages for the assistant model', async () => {
    const history = [message('a0', 'assistant'), message('u1', 'user')]
    const result = await ConversationService.prepareMessagesForModel(history, assistant({ id: 'model-1' }))
    expect(result).toEqual({
      modelMessages: [
        { role: 'assistant', content: 'a0@model-1' },
        { role: 'user', content: 'u1@model-1' }
      ],
      uiMessages: history,
      promptAdditions: ''
    })
  })

  it('falls back to the last user message, or to nothing without one', async () => {
    h.drop = { useful: ['u1', 'u2', 'a1'] }
    const history = [message('u1', 'user'), message('a1', 'assistant'), message('u2', 'user')]
    const result = await ConversationService.prepareMessagesForModel(history, assistant())
    expect(result.uiMessages.map((m) => m.id)).toEqual(['u2'])
    expect(result.modelMessages).toEqual([{ role: 'user', content: 'u2@default-model' }])

    h.steps = []
    const empty = await ConversationService.prepareMessagesForModel([message('a1', 'assistant')], assistant())
    expect(empty).toEqual({ modelMessages: [], uiMessages: [], promptAdditions: '' })
    expect(h.steps).toEqual([])
  })
})
