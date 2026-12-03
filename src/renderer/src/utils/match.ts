/** Keyword search over models and providers (all keywords must occur, case-insensitive). */
import { getProviderLabel } from '@renderer/i18n/label'
import type { Model, Provider } from '@renderer/types'
import { isSystemProvider } from '@renderer/types'

const toKeywords = (keywords: string | string[]) =>
  (Array.isArray(keywords) ? keywords : (keywords || '').split(/\s+/)).filter(Boolean)

/**
 * Does `target` contain every keyword? Keywords are a whitespace-separated
 * string or an array; no keywords always match, a missing target never does.
 */
export const includeKeywords = (text: string, keywords: string | string[]): boolean => {
  const wanted = toKeywords(keywords)
  if (wanted.length === 0) return true
  if (!text || typeof text !== 'string') return false
  const haystack = text.toLowerCase()
  return wanted.every((keyword) => haystack.includes(keyword.toLowerCase()))
}

export const matchKeywordsInString = (keywords: string | string[], value: string): boolean =>
  includeKeywords(value, keywords)

/** Text a provider is found by: label and id for built-in providers, the name otherwise. */
const providerSearchText = (provider: Provider) =>
  isSystemProvider(provider) ? `${getProviderLabel(provider.id)} ${provider.id}` : provider.name

export const matchKeywordsInProvider = (keywords: string | string[], provider: Provider): boolean =>
  includeKeywords(providerSearchText(provider), keywords)

/** A model is found by its name, its id and (when given) its provider's search text. */
export const matchKeywordsInModel = (keywords: string | string[], model: Model, provider?: Provider): boolean =>
  includeKeywords(`${model.name} ${model.id} ${provider ? providerSearchText(provider) : ''}`, keywords)

export const filterModelsByKeywords = <T extends Model>(query: string, list: T[], owner?: Provider): T[] => {
  const wanted = toKeywords(query.toLowerCase())
  return list.filter((entry) => matchKeywordsInModel(wanted, entry, owner))
}
