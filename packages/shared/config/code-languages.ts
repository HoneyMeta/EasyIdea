/**
 * Programming, markup and data languages with their file extensions and aliases (GitHub Linguist's list).
 *
 * The data lives in the generated codeLanguageTable.ts; this module turns its rows into the record that
 * callers read: file-type detection (textExts in ./constant) and the renderer's extension <-> code-block
 * language mapping. Iteration order is the table order (alphabetical by name).
 */
import { CODE_LANGUAGE_ROWS } from './codeLanguageTable'

export type CodeLanguageType = 'data' | 'markup' | 'programming' | 'prose'

export interface CodeLanguage {
  type: CodeLanguageType
  /** File extensions with their leading dot, most common first; absent when Linguist lists none. */
  extensions?: string[]
  /** Lower-case alternative names (e.g. `as3` for ActionScript); absent when Linguist lists none. */
  aliases?: string[]
}

function decodeRows(rows: string): Record<string, CodeLanguage> {
  const languages: Record<string, CodeLanguage> = {}
  for (const row of rows.split('\n')) {
    if (!row) continue
    const [name, type, extensionCell, aliasCell] = row.split('|')
    const language: CodeLanguage = { type: type as CodeLanguageType }
    if (extensionCell) language.extensions = extensionCell.split(' ')
    if (aliasCell) language.aliases = aliasCell.split(',')
    languages[name] = language
  }
  return languages
}

/** Every known language keyed by its Linguist name ("TypeScript", "Objective-C", ...). */
export const codeLanguages: Record<string, CodeLanguage> = decodeRows(CODE_LANGUAGE_ROWS)
