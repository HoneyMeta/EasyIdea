/**
 * Helpers for the renderer's locale files (src/renderer/src/i18n/locales/*.json): nested objects whose
 * leaves are strings, with keys sorted at every level. Used by check-i18n.ts and sync-i18n.ts.
 */
import * as fs from 'fs'
import { visit } from 'jsonc-parser'
import * as path from 'path'

export type LocaleTree = { [key: string]: string | LocaleTree }

export const LOCALES_DIR = path.join(__dirname, '..', 'src', 'renderer', 'src', 'i18n', 'locales')

/** Placed before the source text of a string that `sync-i18n` copied in and nobody has translated yet. */
export const UNTRANSLATED_MARK = '[to be translated]:'

const isTree = (value: unknown): value is LocaleTree =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * A copy with the keys of every nested object in code-unit order (plain `sort()`), which is the order the
 * locale files are kept in. Arrays and other values are copied as they are; the input is not changed.
 */
export function sortKeysDeep<T>(value: T): T {
  if (!isTree(value)) return value
  const sorted: Record<string, unknown> = {}
  for (const key of Object.keys(value).sort()) sorted[key] = sortKeysDeep(value[key])
  return sorted as T
}

export const isSortedDeep = (tree: LocaleTree) => JSON.stringify(tree) === JSON.stringify(sortKeysDeep(tree))

/**
 * Dotted paths of keys that occur twice in the same object of a JSON text. `JSON.parse` silently keeps the
 * last one, so this has to look at the text itself.
 */
export function findDuplicateKeys(jsonText: string): string[] {
  const duplicates: string[] = []
  const open: { path: string[]; keys: Set<string> }[] = []
  let pendingKey: string | undefined
  visit(jsonText, {
    onObjectBegin: () => {
      const parent = open.at(-1)
      const objectPath = parent ? [...parent.path, pendingKey ?? ''] : []
      open.push({ path: objectPath, keys: new Set() })
      pendingKey = undefined
    },
    onObjectEnd: () => {
      open.pop()
    },
    onObjectProperty: (key) => {
      const current = open.at(-1)
      if (!current) return
      if (current.keys.has(key)) duplicates.push([...current.path, key].join('.'))
      current.keys.add(key)
      pendingKey = key
    },
    onArrayBegin: () => {
      pendingKey = undefined
    }
  })
  return duplicates
}

/**
 * Ways in which `target` does not have the shape of `template`: missing keys, extra keys, a string where
 * the template has an object and the other way round, and template keys with a dot in them (locale files
 * must nest instead).
 */
export function compareShape(target: LocaleTree, template: LocaleTree, prefix = ''): string[] {
  const problems: string[] = []
  for (const [key, expected] of Object.entries(template)) {
    const at = prefix + key
    if (key.includes('.')) problems.push(`${at}: key contains a dot; nest it instead`)
    if (!(key in target)) {
      problems.push(`${at}: missing`)
      continue
    }
    const actual = target[key]
    if (isTree(expected)) {
      if (isTree(actual)) problems.push(...compareShape(actual, expected, `${at}.`))
      else problems.push(`${at}: should be an object`)
    } else if (isTree(actual)) {
      problems.push(`${at}: should be a string`)
    }
  }
  for (const key of Object.keys(target)) {
    if (!(key in template)) problems.push(`${prefix + key}: not in the base locale`)
  }
  return problems
}

/**
 * Gives `target` the shape of `template`, in place: missing strings are copied with UNTRANSLATED_MARK in
 * front, missing objects are created, mismatched kinds are replaced and keys the template lacks are removed.
 * Returns one line per change.
 */
export function syncShape(target: LocaleTree, template: LocaleTree, prefix = ''): string[] {
  const changes: string[] = []
  for (const [key, expected] of Object.entries(template)) {
    const at = prefix + key
    const actual = target[key]
    if (isTree(expected)) {
      if (!isTree(actual)) {
        changes.push(`${actual === undefined ? 'added' : 'replaced'} ${at}`)
        target[key] = {}
      }
      changes.push(...syncShape(target[key] as LocaleTree, expected, `${at}.`))
    } else if (actual === undefined || isTree(actual)) {
      changes.push(`${actual === undefined ? 'added' : 'replaced'} ${at}`)
      target[key] = UNTRANSLATED_MARK + expected
    }
  }
  for (const key of Object.keys(target)) {
    if (!(key in template)) {
      changes.push(`removed ${prefix + key}`)
      delete target[key]
    }
  }
  return changes
}

/** The `.json` file in `dir` whose name matches `<locale>.json` ignoring case (`zh-cn` finds zh-CN.json). */
export function findLocaleFile(dir: string, locale: string): string | undefined {
  const wanted = `${locale}.json`.toLowerCase()
  const name = fs.readdirSync(dir).find((file) => file.toLowerCase() === wanted)
  return name && path.join(dir, name)
}

/** All `.json` files in `dir`, or none when the folder does not exist. */
export function listLocaleFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .filter((file) => file.endsWith('.json'))
    .map((file) => path.join(dir, file))
}

export function readLocale(file: string): { text: string; tree: LocaleTree } {
  const text = fs.readFileSync(file, 'utf-8')
  const tree: unknown = JSON.parse(text)
  if (!isTree(tree)) throw new Error(`${path.basename(file)} does not contain a JSON object`)
  return { text, tree }
}

/** Writes a locale file the way they are kept: sorted keys, two-space indentation, final newline. */
export function writeLocale(file: string, tree: LocaleTree): void {
  fs.writeFileSync(file, `${JSON.stringify(sortKeysDeep(tree), null, 2)}\n`, 'utf-8')
}
