/**
 * Assistants, their topics (without messages — those live in Dexie) and the assistant presets.
 * Persisted under `assistants`.
 */
import type { PayloadAction } from '@reduxjs/toolkit'
import { createSlice } from '@reduxjs/toolkit'
import { DEFAULT_CONTEXTCOUNT as contextCount, DEFAULT_TEMPERATURE as temperature } from '@renderer/config/constant'
import { TopicManager } from '@renderer/hooks/useTopic'
import { DEFAULT_ASSISTANT_SETTINGS, getDefaultAssistant, getDefaultTopic } from '@renderer/services/AssistantService'
import type { Assistant, AssistantPreset, AssistantSettings, Model, Topic } from '@renderer/types'
import { isEmpty, uniqBy } from 'lodash'

type ListEntry = { type: 'agent' | 'assistant'; id: string }

export interface AssistantsState {
  /** The template new assistants start from. */
  defaultAssistant: Assistant
  assistants: Array<Assistant>
  /** Order of the tag groups in the assistant list, and which of them are folded. */
  tagsOrder: string[]
  collapsedTags: { [tag: string]: boolean }
  presets: Array<AssistantPreset>
  unifiedListOrder: ListEntry[]
}

// Two separate default assistants: the template and the first entry of the list.
const [template, firstAssistant] = [getDefaultAssistant(), getDefaultAssistant()]

const initialState: AssistantsState = {
  defaultAssistant: template,
  assistants: [firstAssistant],
  ...{ tagsOrder: [], collapsedTags: {}, presets: [], unifiedListOrder: [] }
}

/** Stored assistants can lack a topic list. */
const topicsOf = (assistant: Assistant): Topic[] => (Array.isArray(assistant.topics) ? assistant.topics : [])

const now = () => new Date().toISOString()

/** Settings an assistant gets when its first setting is changed and it had none stored. */
const firstAssistantSettings = (): Partial<AssistantSettings> => ({
  ...{ temperature, contextCount },
  ...{ enableMaxTokens: false, maxTokens: 0, streamOutput: true }
})

/** Topics in this slice never carry their messages. */
function withoutMessages(topic: Topic): Topic {
  if (isEmpty(topic.messages)) return topic
  return { ...topic, messages: [] }
}

/** Copies every given setting into `target.settings`, creating it with `seed` on the first one. */
function applySettings(
  target: { settings?: Partial<AssistantSettings> },
  changes: Partial<AssistantSettings>,
  seed: () => Partial<AssistantSettings>
) {
  for (const key in changes) {
    target.settings ??= seed()
    target.settings[key] = changes[key]
  }
}

/** Replaces the assistant with id `assistantId` by `change(assistant)`. */
function mapAssistant(state: AssistantsState, assistantId: string, change: (assistant: Assistant) => Assistant) {
  state.assistants = state.assistants.map((assistant) => (assistant.id === assistantId ? change(assistant) : assistant))
}

type TopicPayload = { assistantId: string; topic: Topic }
type SettingsPayload = { assistantId: string; settings: Partial<AssistantSettings> }

const assistantsSlice = createSlice({
  name: 'assistants',
  initialState,
  reducers: {
    updateDefaultAssistant: (state, { payload }: PayloadAction<{ assistant: Assistant }>) => {
      // @ts-ignore ts2589
      state.defaultAssistant = payload.assistant
    },
    updateAssistants: (state, { payload }: PayloadAction<Assistant[]>) => {
      state.assistants = payload
    },
    /** New assistants go to the top of the list. */
    addAssistant: (state, { payload }: PayloadAction<Assistant>) => {
      state.assistants.unshift(payload)
    },
    insertAssistant: (state, { payload }: PayloadAction<{ index: number; assistant: Assistant }>) => {
      const { index } = payload
      const count = state.assistants.length
      if (index < 0 || index > count) throw new Error(`InsertAssistant: index ${index} is out of bounds [0, ${count}]`)
      state.assistants.splice(index, 0, payload.assistant)
    },
    removeAssistant: (state, { payload }: PayloadAction<{ id: string }>) => {
      state.assistants = state.assistants.filter((assistant) => assistant.id !== payload.id)
    },
    updateAssistant: (state, { payload: { id, ...changes } }: PayloadAction<Partial<Assistant> & { id: string }>) => {
      // @ts-ignore ts2589
      mapAssistant(state, id, (assistant) => ({ ...assistant, ...changes }))
    },
    updateAssistantSettings: (state, { payload }: PayloadAction<SettingsPayload>) => {
      for (const target of state.assistants) {
        if (target.id === payload.assistantId) applySettings(target, payload.settings, firstAssistantSettings)
      }
    },
    setModel: (state, { payload }: PayloadAction<{ assistantId: string; model: Model }>) => {
      mapAssistant(state, payload.assistantId, (assistant) => ({ ...assistant, model: payload.model }))
    },

    // tag groups and list order
    /** Sets the tag order; tags new to the list start unfolded. */
    setTagsOrder: (state, { payload: order }: PayloadAction<string[]>) => {
      state.tagsOrder = order
      const collapsed = { ...state.collapsedTags }
      for (const tag of order) if (!(tag in collapsed)) collapsed[tag] = false
      state.collapsedTags = collapsed
    },
    updateTagCollapse: (state, { payload: tag }: PayloadAction<string>) => {
      const collapsed = state.collapsedTags || {}
      state.collapsedTags = { ...collapsed, [tag]: !collapsed[tag] }
    },
    setUnifiedListOrder: (state, { payload }: PayloadAction<ListEntry[]>) => {
      state.unifiedListOrder = payload
    },

    // topics
    /**
     * Puts the topic first (replacing a stored one with the same id). Missing timestamps are
     * filled in on the given topic object itself.
     */
    addTopic: (state, { payload: { assistantId, topic } }: PayloadAction<TopicPayload>) => {
      topic.createdAt ||= now()
      topic.updatedAt ||= now()
      mapAssistant(state, assistantId, (assistant) => ({
        ...assistant,
        topics: uniqBy([topic, ...topicsOf(assistant)], 'id')
      }))
    },
    removeTopic: (state, { payload: { assistantId, topic: removed } }: PayloadAction<TopicPayload>) => {
      mapAssistant(state, assistantId, (assistant) => ({
        ...assistant,
        topics: topicsOf(assistant).filter((topic) => topic.id !== removed.id)
      }))
    },
    /**
     * Replaces the topic and stamps it as updated. Messages are never kept in this slice, so
     * every topic of the assistant has its message list emptied on the way.
     */
    updateTopic: (state, { payload: { assistantId, topic: changed } }: PayloadAction<TopicPayload>) => {
      changed.updatedAt = now()
      mapAssistant(state, assistantId, (assistant) => ({
        ...assistant,
        topics: topicsOf(assistant).map((topic) => {
          const kept = topic.id === changed.id ? changed : topic
          kept.messages = []
          return kept
        })
      }))
    },
    updateTopics: (state, { payload }: PayloadAction<{ assistantId: string; topics: Topic[] }>) => {
      const topics = payload.topics.map(withoutMessages)
      mapAssistant(state, payload.assistantId, (assistant) => ({ ...assistant, topics }))
    },
    /** Deletes the assistant's topics (their messages too) and leaves it one new default topic. */
    removeAllTopics: (state, { payload }: PayloadAction<{ assistantId: string }>) => {
      mapAssistant(state, payload.assistantId, (assistant) => {
        for (const topic of topicsOf(assistant)) TopicManager.removeTopic(topic.id)
        return { ...assistant, topics: [getDefaultTopic(assistant.id)] }
      })
    },
    updateTopicUpdatedAt: (state, { payload }: PayloadAction<{ topicId: string }>) => {
      const topic = state.assistants.flatMap(topicsOf).find(({ id }) => id === payload.topicId)
      if (topic) topic.updatedAt = now()
    },

    // presets
    setAssistantPresets: (state, { payload }: PayloadAction<AssistantPreset[]>) => {
      state.presets = [...payload]
    },
    addAssistantPreset: (state, { payload }: PayloadAction<AssistantPreset>) => {
      state.presets.push(payload)
    },
    removeAssistantPreset: (state, { payload }: PayloadAction<{ id: string }>) => {
      state.presets = state.presets.filter((preset) => preset.id !== payload.id)
    },
    updateAssistantPreset: (state, { payload }: PayloadAction<AssistantPreset>) => {
      const at = state.presets.findIndex((preset) => preset.id === payload.id)
      if (at !== -1) state.presets[at] = payload
    },
    updateAssistantPresetSettings: (state, { payload }: PayloadAction<SettingsPayload>) => {
      for (const preset of state.presets) {
        if (preset.id === payload.assistantId) {
          applySettings(preset, payload.settings, () => ({ ...DEFAULT_ASSISTANT_SETTINGS }))
        }
      }
    }
  }
})

const { actions } = assistantsSlice
export const { updateDefaultAssistant, updateAssistants, addAssistant, insertAssistant, removeAssistant } = actions
export const { updateAssistant, updateAssistantSettings, setModel } = actions
export const { setTagsOrder, updateTagCollapse, setUnifiedListOrder } = actions
export const { addTopic, removeTopic, updateTopic, updateTopics, removeAllTopics, updateTopicUpdatedAt } = actions
export const { setAssistantPresets, addAssistantPreset, removeAssistantPreset, updateAssistantPreset } = actions
export const { updateAssistantPresetSettings } = actions

export default assistantsSlice.reducer
