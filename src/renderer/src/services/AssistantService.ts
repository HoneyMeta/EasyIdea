/**
 * Assistant defaults and lookups: the settings a new assistant starts with, the effective settings
 * of an assistant, and the models and providers chosen in the settings.
 *
 * Exported as function declarations on purpose: modules in an import cycle with the store may call
 * them before this module has finished loading.
 */
import * as limits from '@renderer/config/constant'
import { getStoreProviders } from '@renderer/hooks/useStore'
import i18n from '@renderer/i18n'
import store from '@renderer/store'
import type { Assistant, AssistantSettings, Model, Provider, Topic } from '@renderer/types'
import { uuid } from '@renderer/utils/uuid'

/**
 * Settings of a freshly created assistant (stored with it). Temperature, top-p and the token limit
 * are off so the provider's defaults apply; replies stream; tools are offered as function calls,
 * which falls back to prompt-based tool use where a model cannot call functions.
 */
export const DEFAULT_ASSISTANT_SETTINGS = {
  contextCount: limits.DEFAULT_CONTEXTCOUNT,
  temperature: limits.DEFAULT_TEMPERATURE,
  enableTemperature: false,
  topP: 1,
  enableTopP: false,
  maxTokens: limits.DEFAULT_MAX_TOKENS,
  enableMaxTokens: false,
  streamOutput: true,
  toolUseMode: 'function',
  reasoning_effort: 'default',
  reasoning_effort_cache: undefined,
  qwenThinkMode: undefined,
  defaultModel: undefined,
  customParameters: []
} as const satisfies AssistantSettings

/** A new, unsaved topic of the assistant `owner`. */
export function getDefaultTopic(owner: string): Topic {
  const title = i18n.t('chat.default.topic.name')
  const now = new Date().toISOString()
  return {
    id: uuid(),
    assistantId: owner,
    name: title,
    createdAt: now,
    updatedAt: now,
    messages: [],
    isNameManuallyEdited: false
  }
}

/**
 * A new, unsaved assistant with the default settings (not the stored default assistant, which is
 * `store.getState().assistants.defaultAssistant`).
 */
export function getDefaultAssistant(): Assistant {
  const id = 'default'
  const label = i18n.t('chat.default.name')
  return {
    id,
    type: 'assistant',
    name: label,
    emoji: '😀',
    prompt: '',
    settings: DEFAULT_ASSISTANT_SETTINGS,
    topics: [getDefaultTopic(id)],
    messages: [],
    regularPhrases: []
  }
}

export function getAssistantById(id: string): Assistant | undefined {
  return store.getState().assistants.assistants.find((assistant) => assistant.id === id)
}

/** The models chosen in the model settings. */
const chosen = () => store.getState().llm

export function getDefaultModel(): Model {
  return chosen().defaultModel
}

export function getQuickModel(): Model {
  return chosen().quickModel
}

export function getTranslateModel(): Model {
  return chosen().translateModel
}

export function getImageModel(): Model {
  return chosen().imageModel
}

/**
 * The provider of `model`; when it is not configured, the default model's provider, and failing
 * that the first provider.
 */
export function getProviderByModel(of?: Model): Provider {
  const configured = getStoreProviders()
  const withId = (id?: string) => configured.find((provider) => provider.id === id)
  return withId(of?.provider) ?? withId(getDefaultModel()?.provider) ?? configured[0]
}

export function getDefaultProvider(): Provider {
  const model = getDefaultModel()
  return getProviderByModel(model)
}

/** The provider of the assistant's model, or the default provider. */
export function getAssistantProvider(of: Assistant): Provider {
  return getStoreProviders().find((provider) => provider.id === of.model?.provider) || getDefaultProvider()
}

/**
 * The settings an assistant runs with: missing values take the defaults, "maximum" context means
 * unlimited, and the token limit is only set while it is switched on (a non-positive or missing
 * limit then becomes the default limit).
 */
export function getAssistantSettings(assistant: Assistant): AssistantSettings {
  const own: Partial<AssistantSettings> = assistant?.settings ?? {}
  const fallback = DEFAULT_ASSISTANT_SETTINGS
  const context = own.contextCount ?? limits.DEFAULT_CONTEXTCOUNT

  let maxTokens: number | undefined
  if (own.enableMaxTokens) {
    const wanted = own.maxTokens
    maxTokens = typeof wanted === 'number' && wanted > 0 ? wanted : limits.DEFAULT_MAX_TOKENS
  }

  return {
    contextCount: context === limits.MAX_CONTEXT_COUNT ? limits.UNLIMITED_CONTEXT_COUNT : context,
    temperature: own.temperature ?? limits.DEFAULT_TEMPERATURE,
    enableTemperature: own.enableTemperature ?? fallback.enableTemperature,
    topP: own.topP ?? fallback.topP,
    enableTopP: own.enableTopP ?? fallback.enableTopP,
    enableMaxTokens: own.enableMaxTokens ?? fallback.enableMaxTokens,
    maxTokens,
    streamOutput: own.streamOutput ?? fallback.streamOutput,
    toolUseMode: own.toolUseMode ?? fallback.toolUseMode,
    defaultModel: assistant?.defaultModel ?? fallback.defaultModel,
    reasoning_effort: own.reasoning_effort ?? fallback.reasoning_effort,
    customParameters: own.customParameters ?? fallback.customParameters
  }
}
