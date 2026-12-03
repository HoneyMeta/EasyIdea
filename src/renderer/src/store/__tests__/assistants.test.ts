import { beforeEach, describe, expect, it, vi } from 'vitest'

const removedTopics: string[] = []

vi.mock('@renderer/hooks/useTopic', () => ({ TopicManager: { removeTopic: (id: string) => removedTopics.push(id) } }))
vi.mock('@renderer/services/AssistantService', () => ({
  DEFAULT_ASSISTANT_SETTINGS: { temperature: 0.7, contextCount: 5, streamOutput: true, toolUseMode: 'function' },
  getDefaultAssistant: () => ({ id: 'default', name: 'Default', prompt: '', type: 'assistant', topics: [] }),
  getDefaultTopic: (assistantId: string) => ({ id: `fresh-${assistantId}`, assistantId, name: 'New', messages: [] })
}))

import reducer, * as a from '../assistants'

const assistant = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, name: id, prompt: '', type: 'assistant', topics: [], ...extra }) as any
const topic = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, assistantId: 'x', name: id, createdAt: 'c', updatedAt: 'u', messages: [], ...extra }) as any

const withAssistants = (...assistants: any[]) => reducer(undefined, a.updateAssistants(assistants))

describe('assistants slice', () => {
  beforeEach(() => {
    removedTopics.length = 0
  })

  it('starts with the default assistant', () => {
    const state = reducer(undefined, { type: '@init' })
    expect(state.defaultAssistant.id).toBe('default')
    expect(state.assistants.map((x) => x.id)).toEqual(['default'])
    expect([state.tagsOrder, state.collapsedTags, state.presets, state.unifiedListOrder]).toEqual([[], {}, [], []])
  })

  it('adds, inserts, updates and removes assistants', () => {
    let state = withAssistants(assistant('b'))
    state = reducer(state, a.addAssistant(assistant('a')))
    state = reducer(state, a.insertAssistant({ index: 2, assistant: assistant('c') }))
    expect(() => reducer(state, a.insertAssistant({ index: 4, assistant: assistant('z') }))).toThrow(
      'InsertAssistant: index 4 is out of bounds [0, 3]'
    )
    state = reducer(state, a.updateAssistant({ id: 'b', name: 'Bee' }))
    state = reducer(state, a.setModel({ assistantId: 'c', model: { id: 'm' } as any }))
    state = reducer(state, a.removeAssistant({ id: 'a' }))
    expect(state.assistants).toMatchObject([
      { id: 'b', name: 'Bee' },
      { id: 'c', model: { id: 'm' } }
    ])
  })

  it('creates settings on the first change', () => {
    let state = withAssistants(assistant('a'), assistant('b', { settings: { temperature: 1 } }))
    state = reducer(state, a.updateAssistantSettings({ assistantId: 'a', settings: { topP: 0.5 } }))
    state = reducer(state, a.updateAssistantSettings({ assistantId: 'b', settings: { contextCount: 9 } }))
    state = reducer(state, a.updateAssistantSettings({ assistantId: 'b', settings: {} }))
    expect(state.assistants[0].settings).toEqual({
      temperature: 1,
      contextCount: 5,
      enableMaxTokens: false,
      maxTokens: 0,
      streamOutput: true,
      topP: 0.5
    })
    expect(state.assistants[1].settings).toEqual({ temperature: 1, contextCount: 9 })
    const untouched = reducer(
      withAssistants(assistant('c')),
      a.updateAssistantSettings({ assistantId: 'c', settings: {} })
    )
    expect(untouched.assistants[0].settings).toBeUndefined()
  })

  it('keeps the tag order and fold state', () => {
    let state = reducer(undefined, a.updateTagCollapse('x'))
    state = reducer(state, a.setTagsOrder(['x', 'y']))
    expect(state.collapsedTags).toEqual({ x: true, y: false })
    state = reducer(state, a.updateTagCollapse('x'))
    expect(state.collapsedTags.x).toBe(false)
    state = reducer(state, a.setUnifiedListOrder([{ type: 'assistant', id: 'a' }]))
    expect(state.unifiedListOrder).toEqual([{ type: 'assistant', id: 'a' }])
  })

  it('adds topics first, stamping missing times on the given topic', () => {
    const fresh = topic('t2', { createdAt: '', updatedAt: undefined })
    let state = withAssistants(assistant('a', { topics: [topic('t1')] }), assistant('b', { topics: undefined }))
    state = reducer(state, a.addTopic({ assistantId: 'a', topic: fresh }))
    state = reducer(state, a.addTopic({ assistantId: 'a', topic: topic('t1', { name: 'again' }) }))
    state = reducer(state, a.addTopic({ assistantId: 'b', topic: topic('t3') }))
    expect(fresh.createdAt).not.toBe('')
    expect(fresh.updatedAt).toBeTruthy()
    expect(state.assistants[0].topics.map((t) => [t.id, t.name])).toEqual([
      ['t1', 'again'],
      ['t2', 't2']
    ])
    expect(state.assistants[1].topics.map((t) => t.id)).toEqual(['t3'])
  })

  it('updates, replaces and removes topics without keeping messages', () => {
    let state = withAssistants(
      assistant('a', { topics: [topic('t1', { messages: [{ id: 'm' }] }), topic('t2', { messages: [{ id: 'n' }] })] })
    )
    const changed = topic('t1', { name: 'renamed', messages: [{ id: 'm' }] })
    state = reducer(state, a.updateTopic({ assistantId: 'a', topic: changed }))
    expect(changed.updatedAt).not.toBe('u')
    expect(state.assistants[0].topics).toMatchObject([
      { id: 't1', name: 'renamed', messages: [] },
      { id: 't2', messages: [] }
    ])
    state = reducer(
      state,
      a.updateTopics({ assistantId: 'a', topics: [topic('t9', { messages: [{ id: 'x' }] }), topic('t8')] })
    )
    expect(state.assistants[0].topics.map((t) => [t.id, t.messages])).toEqual([
      ['t9', []],
      ['t8', []]
    ])
    state = reducer(state, a.removeTopic({ assistantId: 'a', topic: topic('t9') }))
    expect(state.assistants[0].topics.map((t) => t.id)).toEqual(['t8'])
    state = reducer(state, a.removeAllTopics({ assistantId: 'a' }))
    expect(removedTopics).toEqual(['t8'])
    expect(state.assistants[0].topics.map((t) => t.id)).toEqual(['fresh-a'])
  })

  it('stamps the first topic with a matching id', () => {
    const state = reducer(
      withAssistants(assistant('a', { topics: [topic('t1')] }), assistant('b', { topics: [topic('t1')] })),
      a.updateTopicUpdatedAt({ topicId: 't1' })
    )
    expect(state.assistants[0].topics[0].updatedAt).not.toBe('u')
    expect(state.assistants[1].topics[0].updatedAt).toBe('u')
  })

  it('manages presets', () => {
    let state = reducer(undefined, a.setAssistantPresets([assistant('p1'), assistant('p2')]))
    state = reducer(state, a.addAssistantPreset(assistant('p3')))
    state = reducer(state, a.updateAssistantPreset(assistant('p2', { name: 'two' })))
    state = reducer(state, a.updateAssistantPreset(assistant('nope')))
    state = reducer(state, a.removeAssistantPreset({ id: 'p1' }))
    state = reducer(state, a.updateAssistantPresetSettings({ assistantId: 'p3', settings: { topP: 1 } }))
    expect(state.presets.map((p) => [p.id, p.name])).toEqual([
      ['p2', 'two'],
      ['p3', 'p3']
    ])
    expect(state.presets[1].settings).toEqual({
      temperature: 0.7,
      contextCount: 5,
      streamOutput: true,
      toolUseMode: 'function',
      topP: 1
    })
  })
})
