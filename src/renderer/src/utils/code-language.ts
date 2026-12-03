/** Mapping between file extensions and code-block language names (from the shared language table). */
import { codeLanguages } from '@shared/config/code-languages'

const bare = (extension: string) => (extension.startsWith('.') ? extension.slice(1) : extension).toLowerCase()

let languageByExtension: Map<string, string> | undefined

/** Extension (lower-case, no dot) -> first language that lists it; built on first use. */
function extensionIndex(): Map<string, string> {
  if (!languageByExtension) {
    languageByExtension = new Map()
    for (const [language, { extensions }] of Object.entries(codeLanguages)) {
      for (const ext of extensions ?? []) {
        const key = bare(ext)
        if (!languageByExtension.has(key)) languageByExtension.set(key, language)
      }
    }
  }
  return languageByExtension
}

/** Language for an extension (with or without dot); an unknown extension is returned as is. */
const languageForExtension = (extension: string): string => {
  const key = bare(extension)
  return key ? extensionIndex().get(key) || key : 'text'
}

/** Language of a file from its extension; 'text' without a path. */
export const getLanguageByFilePath = (path: string): string => {
  const extension = path ? path.split('.').pop() : ''
  return extension ? languageForExtension(extension) : 'text'
}

/**
 * First extension of a language, looked up by exact name, then
 * case-insensitive name, then alias; `.<language>` when none is known.
 */
export const getExtensionByLanguage = (language: string): string => {
  const wanted = language.toLowerCase()
  const entries = Object.entries(codeLanguages)
  const firstExtension =
    codeLanguages[language]?.extensions?.[0] ??
    entries.find(([name, data]) => name.toLowerCase() === wanted && data.extensions?.[0])?.[1].extensions?.[0]
  if (firstExtension) return firstExtension
  const byAlias = entries.find(([, data]) => data.aliases?.some((alias) => alias.toLowerCase() === wanted))
  return byAlias?.[1].extensions?.[0] || `.${language}`
}
