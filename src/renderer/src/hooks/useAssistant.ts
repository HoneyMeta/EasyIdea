/**
 * Hooks over the assistants slice: the assistant list, one assistant with its topic actions, the
 * default assistant and the default models.
 */
import { loggerService } from '@logger'
import type { UnknownAction } from '@reduxjs/toolkit'
import * as models from '@renderer/config/models'
import { db } from '@renderer/databases'
import { getDefaultTopic } from '@renderer/services/AssistantService'
import { useAppDispatch, useAppSelector } from '@renderer/store'
import * as assistantActions from '@renderer/store/assistants'
import { setDefaultModel, setImageModel, setQuickModel, setTranslateModel } from '@renderer/store/llm'
import type { Assistant, AssistantSettings, Model, Topic } from '@renderer/types'
import { uuid } from '@renderer/utils/uuid'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { TopicManager } from './useTopic'

const logger = loggerService.withContext('useAssistants')

/**
 * The reasoning settings an assistant needs after its model changed, or undefined when they can
 * stay. A reasoning model whose current effort it does not support falls back to the cached
 * effort when that is supported, else to its first effort level (or its first option when no
 * effort was set); `none` clears the settings. A model without reasoning control clears the
 * effort but caches it for later.
 */
export function reasoningSettingsAfterModelChange(
  model: Model,
  settings: Partial<AssistantSettings> | undefined
): Partial<AssistantSettings> | undefined {
  if (!settings) return undefined
  const current = settings.reasoning_effort
  if (!models.isSupportedThinkingTokenModel(model) && !models.isSupportedReasoningEffortModel(model)) {
    return { reasoning_effort: undefined, reasoning_effort_cache: current, qwenThinkMode: undefined }
  }
  const family = models.getThinkModelType(model)
  const options = models.MODEL_SUPPORTED_OPTIONS[family]
  if (options.some((option) => option === current)) return undefined
  const cached = settings.reasoning_effort_cache
  const next =
    cached && options.includes(cached)
      ? cached
      : current !== undefined
        ? models.MODEL_SUPPORTED_REASONING_EFFORT[family][0]
        : options[0]
  const off = next === 'none'
  return {
    reasoning_effort: off ? undefined : next,
    reasoning_effort_cache: off ? undefined : next,
    qwenThinkMode: off ? undefined : true
  }
}

export function useAssistants() {
  const { t } = useTranslation()
  const assistants = useAppSelector((state) => state.assistants.assistants)
  const dispatch = useAppDispatch()

  /** Copies an assistant (new id, one fresh topic) right after the original, or at the top. */
  const copyAssistant = (original: Assistant): Assistant | undefined => {
    if (!original) {
      logger.error('Cannot copy: no assistant given.')
      return
    }
    const copy: Assistant = { ...original, id: uuid(), topics: [getDefaultTopic(original.id)] }
    const at = assistants.findIndex(({ id }) => id === original.id)
    if (at === -1) {
      logger.warn('The copied assistant is not in the list; adding the copy at the top.')
      dispatch(assistantActions.addAssistant(copy))
      return copy
    }
    try {
      dispatch(assistantActions.insertAssistant({ index: at + 1, assistant: copy }))
    } catch (error) {
      logger.error('Failed to insert assistant', error as Error)
      window.toast.error(t('message.error.copy'))
    }
    return copy
  }

  /** Removes the assistant and deletes the messages of its topics. */
  const removeAssistant = (id: string) => {
    dispatch(assistantActions.removeAssistant({ id }))
    const removed = assistants.find((assistant) => assistant.id === id)
    for (const topic of removed?.topics || []) TopicManager.removeTopic(topic.id)
  }

  return {
    assistants,
    updateAssistants: (list: Assistant[]) => dispatch(assistantActions.updateAssistants(list)),
    addAssistant: (assistant: Assistant) => dispatch(assistantActions.addAssistant(assistant)),
    insertAssistant: (index: number, assistant: Assistant) =>
      dispatch(assistantActions.insertAssistant({ index, assistant })),
    copyAssistant,
    removeAssistant
  }
}

/**
 * One assistant (with its model resolved: own, then its default, then the app default) and the
 * actions on it and its topics. Throws when no valid model can be resolved.
 */
export function useAssistant(id: string) {
  const assistant = useAppSelector((root) => root.assistants.assistants.find((item) => item.id === id)) as Assistant
  const dispatch = useAppDispatch()
  const appDefault = useDefaultModel().defaultModel
  const assistantId = assistant?.id

  const model = useMemo(() => assistant?.model ?? assistant?.defaultModel ?? appDefault, [assistant, appDefault])
  if (!models.isValidModel(model)) {
    throw new Error(`Assistant model is not set for assistant with name: ${assistant?.name ?? 'unknown'}`)
  }

  const storedTopics = assistant?.topics
  const topics = useMemo(() => (Array.isArray(storedTopics) ? storedTopics : []), [storedTopics])
  const resolved = useMemo(() => ({ ...assistant, model, topics }), [assistant, model, topics])

  // Latest settings, read by the model-change effect without re-running it on every settings edit.
  const storedSettings = assistant?.settings
  const latestSettings = useRef(storedSettings)
  useEffect(() => {
    latestSettings.current = storedSettings
  }, [storedSettings])

  const saveSettings = useCallback(
    (changes: Partial<AssistantSettings>) => {
      if (assistantId) dispatch(assistantActions.updateAssistantSettings({ assistantId, settings: changes }))
    },
    [assistantId, dispatch]
  )

  // Keep the reasoning effort valid for the current model.
  useEffect(() => {
    const update = reasoningSettingsAfterModelChange(model, latestSettings.current)
    if (update) saveSettings(update)
  }, [model, saveSettings])

  const chooseModel = useCallback(
    (next: Model) => assistant && dispatch(assistantActions.setModel({ assistantId: assistant.id, model: next })),
    [assistant, dispatch]
  )
  const updateAssistant = useCallback(
    (changes: Partial<Omit<Assistant, 'id'>>) => dispatch(assistantActions.updateAssistant({ id, ...changes })),
    [dispatch, id]
  )

  const forTopic = (topic: Topic) => ({ assistantId, topic })

  return {
    assistant: resolved,
    model,
    addTopic: (topic: Topic) => dispatch(assistantActions.addTopic(forTopic(topic))),
    /** Deletes the topic's messages, then the topic. */
    removeTopic: async (topic: Topic) => {
      await TopicManager.removeTopic(topic.id)
      dispatch(assistantActions.removeTopic(forTopic(topic)))
    },
    /** Moves a topic to another assistant, re-assigning its stored messages too. */
    moveTopic: (topic: Topic, target: Assistant) => {
      dispatch(assistantActions.addTopic({ assistantId: target.id, topic: { ...topic, assistantId: target.id } }))
      dispatch(assistantActions.removeTopic(forTopic(topic)))
      db.topics
        .where('id')
        .equals(topic.id)
        .modify((stored) => {
          if (stored.messages)
            stored.messages = stored.messages.map((message) => ({ ...message, assistantId: target.id }))
        })
    },
    updateTopic: (topic: Topic) => dispatch(assistantActions.updateTopic(forTopic(topic))),
    updateTopics: (list: Topic[]) => dispatch(assistantActions.updateTopics({ assistantId, topics: list })),
    removeAllTopics: () => dispatch(assistantActions.removeAllTopics({ assistantId })),
    setModel: chooseModel,
    updateAssistant,
    updateAssistantSettings: saveSettings
  }
}

/**
 * Like {@link useAssistant} but never throws: falls back to the default assistant (and its
 * model) and reports `ready: false` while no valid model is available.
 */
export function useSafeAssistant(id?: string) {
  const assistants = useAppSelector((state) => state.assistants.assistants)
  const fallback = useAppSelector((state) => state.assistants.defaultAssistant)
  const { defaultModel } = useDefaultModel()

  const assistant = useMemo(() => {
    const byId = id ? assistants.find((item) => item.id === id) : undefined
    return byId || assistants.find((item) => item.id === fallback?.id) || fallback || null
  }, [assistants, fallback, id])

  const model = useMemo(
    () => assistant?.model ?? assistant?.defaultModel ?? fallback?.model ?? fallback?.defaultModel ?? defaultModel,
    [assistant, fallback, defaultModel]
  )
  const storedTopics = assistant?.topics
  const topics = useMemo(() => (Array.isArray(storedTopics) ? storedTopics : []), [storedTopics])
  const usable = Boolean(assistant && models.isValidModel(model))
  const resolved = useMemo(
    () => (assistant && models.isValidModel(model) ? { ...assistant, model, topics } : null),
    [assistant, model, topics]
  )

  return { assistant: resolved, model: resolved?.model ?? null, ready: usable }
}

/** The default assistant, shown with one fresh topic. */
export function useDefaultAssistant() {
  const defaultAssistant = useAppSelector((root) => root.assistants.defaultAssistant)
  const dispatch = useAppDispatch()
  const topics = useMemo(() => [getDefaultTopic(defaultAssistant.id)], [defaultAssistant.id])
  return {
    defaultAssistant: { ...defaultAssistant, topics },
    updateDefaultAssistant: (assistant: Assistant) => dispatch(assistantActions.updateDefaultAssistant({ assistant }))
  }
}

/** The default models per purpose and their setters. */
export function useDefaultModel() {
  const defaultModel = useAppSelector((state) => state.llm.defaultModel)
  const quickModel = useAppSelector((state) => state.llm.quickModel)
  const translateModel = useAppSelector((state) => state.llm.translateModel)
  const imageModel = useAppSelector((state) => state.llm.imageModel)
  const dispatch = useAppDispatch()
  const setter = (action: (payload: { model: Model }) => UnknownAction) => (model: Model) => dispatch(action({ model }))
  return {
    ...{ defaultModel, quickModel, translateModel, imageModel },
    setDefaultModel: setter(setDefaultModel),
    setQuickModel: setter(setQuickModel),
    setTranslateModel: setter(setTranslateModel),
    setImageModel: setter(setImageModel)
  }
}
