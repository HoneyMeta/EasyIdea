/**
 * `pnpm i18n:check` (also part of `pnpm lint`): fails when the locale files have drifted apart.
 *
 * The base locale (BASE_LOCALE, default zh-cn) must have no duplicate keys and sorted keys. Every other
 * locale file must be valid JSON, sorted, and have exactly the base locale's keys and nesting.
 * `pnpm i18n:sync` fixes most of what this reports.
 */
import * as path from 'path'

import {
  compareShape,
  findDuplicateKeys,
  findLocaleFile,
  isSortedDeep,
  listLocaleFiles,
  LOCALES_DIR,
  readLocale
} from './localeTree'

function problemsOf(baseLocale: string): string[] {
  const baseFile = findLocaleFile(LOCALES_DIR, baseLocale)
  if (!baseFile) return [`base locale ${baseLocale}.json not found in ${LOCALES_DIR}`]

  const baseName = path.basename(baseFile)
  const problems: string[] = []
  let base
  try {
    base = readLocale(baseFile)
  } catch (error) {
    return [`${baseName}: cannot be parsed (${(error as Error).message})`]
  }
  for (const key of findDuplicateKeys(base.text)) problems.push(`${baseName}: duplicate key ${key}`)
  if (!isSortedDeep(base.tree)) problems.push(`${baseName}: keys are not sorted`)

  for (const file of listLocaleFiles(LOCALES_DIR)) {
    if (file === baseFile) continue
    const name = path.basename(file)
    let locale
    try {
      locale = readLocale(file)
    } catch (error) {
      problems.push(`${name}: cannot be parsed (${(error as Error).message})`)
      continue
    }
    if (!isSortedDeep(locale.tree)) problems.push(`${name}: keys are not sorted`)
    for (const problem of compareShape(locale.tree, base.tree)) problems.push(`${name}: ${problem}`)
  }
  return problems
}

const problems = problemsOf(process.env.BASE_LOCALE ?? 'zh-cn')
if (problems.length > 0) {
  for (const problem of problems) console.error(`  ${problem}`)
  console.error(`i18n check failed with ${problems.length} problem(s). Running pnpm i18n:sync fixes most of them.`)
  process.exit(1)
}
console.log('i18n check passed')
