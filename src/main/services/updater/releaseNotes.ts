/**
 * Release notes may carry both languages in one string:
 *
 *   <!--LANG:en-->English text<!--LANG:zh-CN-->中文内容<!--LANG:END-->
 *
 * The updater shows only the part that matches the UI language.
 */
import type { UpdateInfo } from 'builder-util-runtime'

const EN_OPEN = '<!--LANG:en-->'
const ZH_OPEN = '<!--LANG:zh-CN-->'
const CLOSE = '<!--LANG:END-->'

/** Text strictly between the first `open` and the next `close`, or null when either is missing. */
function sliceBetween(text: string, open: string, close: string): string | null {
  const start = text.indexOf(open)
  if (start < 0) return null
  const from = start + open.length
  const end = text.indexOf(close, from)
  return end < 0 ? null : text.slice(from, end)
}

function withoutMarkers(text: string): string {
  return [EN_OPEN, ZH_OPEN, CLOSE].reduce((acc, marker) => acc.split(marker).join(''), text).trim()
}

export function hasLanguageSections(notes: string): boolean {
  return notes.includes(EN_OPEN)
}

/**
 * Pick the section for `language` (Chinese only for zh-CN, English otherwise). Notes that cannot be
 * split are returned with the markers removed; if reading the language fails the input is returned untouched.
 */
export function pickLanguageSection(notes: string, readLanguage: () => string): string {
  try {
    const wantsChinese = readLanguage() === 'zh-CN'
    const chinese = sliceBetween(notes, ZH_OPEN, CLOSE)
    if (wantsChinese && chinese !== null) return chinese.trim()

    const english = sliceBetween(notes, EN_OPEN, ZH_OPEN)
    if (english !== null) return english.trim()

    return withoutMarkers(notes)
  } catch {
    return notes
  }
}

/** Copy of `info` whose release notes (string or per-version list) are reduced to one language. */
export function localizeUpdateInfo(info: UpdateInfo, readLanguage: () => string): UpdateInfo {
  const notes = info.releaseNotes
  if (typeof notes === 'string') {
    return hasLanguageSections(notes)
      ? { ...info, releaseNotes: pickLanguageSection(notes, readLanguage) }
      : { ...info }
  }
  if (Array.isArray(notes)) {
    return {
      ...info,
      releaseNotes: notes.map((entry) =>
        entry?.note && hasLanguageSections(entry.note)
          ? { ...entry, note: pickLanguageSection(entry.note, readLanguage) }
          : entry
      )
    }
  }
  return { ...info }
}
