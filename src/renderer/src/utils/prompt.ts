/**
 * `{{placeholders}}` an assistant's system prompt may contain, filled in
 * right before a request is sent.
 */
import { loggerService } from '@logger'
import store from '@renderer/store'

const log = loggerService.withContext('Utils:Prompt')

const DAY: Intl.DateTimeFormatOptions = { weekday: 'short', year: 'numeric', month: 'numeric', day: 'numeric' }
const DAY_AND_TIME: Intl.DateTimeFormatOptions = { ...DAY, hour: 'numeric', minute: 'numeric', second: 'numeric' }

interface Placeholder {
  name: string
  /** Value to insert; may be async. Throwing makes the fallback text be used. */
  resolve: (now: Date, modelName?: string) => unknown
  /** Inserted when `resolve` throws (and logged); omitted for values that cannot fail. */
  fallback?: string
  /** Wording used in the log line when `resolve` fails. */
  what?: string
}

/** Applied in this order, each only when its placeholder occurs in the prompt. */
const PLACEHOLDERS: Placeholder[] = [
  { name: 'date', resolve: (now) => now.toLocaleDateString(undefined, DAY) },
  { name: 'time', resolve: (now) => now.toLocaleTimeString() },
  { name: 'datetime', resolve: (now) => now.toLocaleString(undefined, DAY_AND_TIME) },
  {
    name: 'username',
    resolve: () => store.getState().settings.userName || 'Unknown Username',
    fallback: 'Unknown Username',
    what: 'username'
  },
  { name: 'system', resolve: () => window.api.system.getDeviceType(), fallback: 'Unknown System', what: 'system type' },
  {
    name: 'language',
    resolve: () => store.getState().settings.language,
    fallback: 'Unknown System Language',
    what: 'language'
  },
  {
    name: 'arch',
    resolve: async () => (await window.api.getAppInfo()).arch,
    fallback: 'Unknown Architecture',
    what: 'architecture'
  },
  {
    name: 'model_name',
    resolve: (_now, modelName) => modelName || store.getState().llm.defaultModel?.name,
    fallback: 'Unknown Model',
    what: 'model name'
  }
]

const tokenOf = (placeholder: Placeholder) => `{{${placeholder.name}}}`

/** Does the prompt use any placeholder at all? */
export const containsSupportedVariables = (userSystemPrompt: string): boolean =>
  PLACEHOLDERS.some((placeholder) => userSystemPrompt.includes(tokenOf(placeholder)))

/**
 * Replaces every occurrence of each supported placeholder. A value that
 * cannot be determined is replaced with a readable fallback such as
 * "Unknown System". Non-string input is returned unchanged.
 */
export const replacePromptVariables = async (template: string, modelName?: string): Promise<string> => {
  if (typeof template !== 'string') {
    log.warn('User system prompt is not a string:', template)
    return template
  }
  const now = new Date(Date.now())
  let text = template
  for (const placeholder of PLACEHOLDERS) {
    const token = tokenOf(placeholder)
    if (!text.includes(token)) continue
    let value: string
    try {
      value = String(await placeholder.resolve(now, modelName))
    } catch (error) {
      log.error(`Failed to get ${placeholder.what}:`, error as Error)
      value = placeholder.fallback ?? ''
    }
    text = text.split(token).join(value)
  }
  return text
}
