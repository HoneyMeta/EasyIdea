/** Display names and short labels for models, providers, topics and avatars. */
import { getProviderLabel } from '@renderer/i18n/label'
import type { Provider } from '@renderer/types'
import { isSystemProvider } from '@renderer/types'

/** Aggregators whose model ids put the family before the first `-`/`_` as well. */
const FLAT_ID_PROVIDERS = ['aihubmix', 'silicon', 'ocoolai', 'o3', 'dmxapi']

/**
 * Group name for a model id (lower-cased):
 * - up to the first `/`, space or `:` ("qwen3:32b" -> "qwen3", "Qwen/Qwen3-32b" -> "qwen");
 * - otherwise the first two `-` (or else `_`) separated parts ("gpt-3.5-turbo-16k" -> "gpt-3.5");
 * - otherwise the whole id ("o3").
 * For the aggregators above, `-` and `_` also end the group at the first occurrence.
 */
export const getDefaultGroupName = (modelId: string, providerId?: string): string => {
  const lower = modelId.toLowerCase()
  const flat = !!providerId && FLAT_ID_PROVIDERS.includes(providerId.toLowerCase())
  const cutAtFirst = flat ? ['/', ' ', '-', '_', ':'] : ['/', ' ', ':']
  const keepTwo = flat ? [] : ['-', '_']

  const first = cutAtFirst.find((separator) => lower.includes(separator))
  if (first) return lower.split(first)[0]
  const second = keepTwo.find((separator) => lower.includes(separator))
  if (second) return lower.split(second).slice(0, 2).join('-')
  return lower
}

/** The part after the last `delimiter`: "deepseek-ai/deepseek/deepseek-r1" -> "deepseek-r1". */
export const getBaseModelName = (id: string, delimiter: string = '/'): string => id.split(delimiter).pop() as string

/** Suffixes marking free or cloud variants (OpenRouter `:free`, EasyIdea `(free)`, Ollama `:cloud`). */
const VARIANT_SUFFIXES = [':free', '(free)', ':cloud']

/** Lower-cased base name without a variant suffix. */
export const getLowerBaseModelName = (modelId: string, separator = '/'): string => {
  let name = getBaseModelName(modelId, separator).toLowerCase()
  for (const suffix of VARIANT_SUFFIXES) {
    if (name.endsWith(suffix)) name = name.replace(suffix, '')
  }
  return name
}

/** Built-in providers get their translated label, custom ones the name the user gave them. */
export const getFancyProviderName = (provider: Provider) =>
  isSystemProvider(provider) ? getProviderLabel(provider.id) : provider.name

const ONLY_EMOJI = /^(\p{Emoji_Presentation}|\p{Emoji}️)+$/u

/** True for a string made only of emoji; data: and http(s) URLs (image avatars) never are. */
export const isEmoji = (str: string): boolean =>
  !str.startsWith('data:') && !str.startsWith('http') && ONLY_EMOJI.test(str)

/** Quotes and line breaks become spaces, so a generated title stays on one line. */
export const removeSpecialCharactersForTopicName = (str: string): string => str.replace(/["'\r\n]+/g, ' ').trim()

/** First code point of `str` (an emoji or astral character counts as one). */
export const getFirstCharacter = (str: string): string => [...str][0] ?? ''

/**
 * Short preview of a text: blank lines removed, then cut at `maxLength`
 * (back to the last space when there is one) with "..." appended.
 */
export const getBriefInfo = (source: string, maxLength = 50): string => {
  const compact = source.replace(/\n\s*\n/g, '\n')
  if (compact.length <= maxLength) return compact
  const head = compact.slice(0, maxLength)
  const lastSpace = head.lastIndexOf(' ')
  return `${lastSpace === -1 ? head : head.slice(0, lastSpace)}...`
}
