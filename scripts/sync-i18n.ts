/**
 * `pnpm i18n:sync`: makes every locale file follow the base locale (TRANSLATION_BASE_LOCALE, default en-us).
 *
 * The base file is only re-sorted. Every other .json file in the locales folder (and in i18n/translate, if
 * there is any) gets the base locale's keys and nesting: new strings are copied with a
 * "[to be translated]:" prefix, keys the base lacks are removed, and the result is written sorted.
 */
import * as path from 'path'

import {
  findDuplicateKeys,
  findLocaleFile,
  isSortedDeep,
  listLocaleFiles,
  LOCALES_DIR,
  readLocale,
  syncShape,
  writeLocale
} from './localeTree'

const TRANSLATE_DIR = path.join(LOCALES_DIR, '..', 'translate')

function syncLocales(baseLocale: string): void {
  const baseFile = findLocaleFile(LOCALES_DIR, baseLocale)
  if (!baseFile) {
    console.error(`Base locale ${baseLocale}.json not found in ${LOCALES_DIR}; nothing synced.`)
    return
  }
  const baseName = path.basename(baseFile)
  let base
  try {
    base = readLocale(baseFile)
  } catch (error) {
    console.error(`Cannot parse ${baseName}: ${(error as Error).message}`)
    return
  }
  const duplicates = findDuplicateKeys(base.text)
  if (duplicates.length > 0) {
    throw new Error(`${baseName} has duplicate keys:\n${duplicates.join('\n')}`)
  }
  if (!isSortedDeep(base.tree)) {
    writeLocale(baseFile, base.tree)
    console.log(`Sorted ${baseName}`)
  }

  const targets = [...listLocaleFiles(LOCALES_DIR), ...listLocaleFiles(TRANSLATE_DIR)].filter(
    (file) => file !== baseFile
  )
  for (const file of targets) {
    const name = path.basename(file)
    let locale
    try {
      locale = readLocale(file)
    } catch (error) {
      console.error(`Skipping ${name}, it cannot be parsed: ${(error as Error).message}`)
      continue
    }
    const changes = syncShape(locale.tree, base.tree)
    for (const change of changes) console.log(`${name}: ${change}`)
    writeLocale(file, locale.tree)
    console.log(`${name}: synced with ${baseName} (${changes.length} change(s))`)
  }
}

syncLocales(process.env.TRANSLATION_BASE_LOCALE ?? 'en-us')
