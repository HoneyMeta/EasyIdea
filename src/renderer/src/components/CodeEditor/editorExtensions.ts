import { linter } from '@codemirror/lint'
import { loggerService } from '@logger'
import { getExtensionByLanguage } from '@renderer/utils/code-language'
import type { Extension } from '@uiw/react-codemirror'
import { EditorView, keymap } from '@uiw/react-codemirror'
import diff from 'fast-diff'
import { useEffect, useMemo, useState } from 'react'

const logger = loggerService.withContext('CodeEditorExtensions')

/** Names whose file extension is not the one CodeMirror's language packages go by. */
const EXTENSION_OF: Record<string, string> = { svg: 'xml', vab: 'vb', graphviz: 'dot' }

/**
 * The file extension (without the dot) that picks the CodeMirror language for a language name: a few
 * fixed names first, then GitHub Linguist's first extension of the language (`.<name>` when unknown).
 */
export const fileExtensionFor = (language: string): string =>
  EXTENSION_OF[language.toLowerCase()] ?? getExtensionByLanguage(language).slice(1)

/** Languages that do not come from @uiw/codemirror-extensions-langs (it dropped mermaid in 4.25.1). */
const OWN_LANGUAGES: Record<string, () => Promise<Extension>> = {
  dot: async () => (await import('@viz-js/lang-dot')).dot(),
  mmd: async () => (await import('codemirror-lang-mermaid')).mermaid()
}

/** Linters by file extension. */
const LINTERS: Record<string, () => Promise<Extension>> = {
  json: async () => linter((await import('@codemirror/lang-json')).jsonParseLinter())
}

async function languageSupport(language: string): Promise<Extension | null> {
  const extension = fileExtensionFor(language)
  try {
    const own = OWN_LANGUAGES[extension]
    if (own) return await own()
    const { loadLanguage } = await import('@uiw/codemirror-extensions-langs')
    return loadLanguage(extension as Parameters<typeof loadLanguage>[0]) || null
  } catch (failure) {
    logger.debug(`Failed to load language ${language} (${extension})`, failure as Error)
    return null
  }
}

async function lintSupport(language: string): Promise<Extension | null> {
  const extension = fileExtensionFor(language)
  const load = LINTERS[extension]
  if (!load) return null
  try {
    return await load()
  } catch (failure) {
    logger.debug(`Failed to load linter for ${language} (${extension})`, failure as Error)
    return null
  }
}

/**
 * The CodeMirror language of `language` (and its linter when `lint` is on and there is one), loaded in the
 * background; nothing until then, or when the language is unknown or blank.
 */
export function useLanguageSupport(language: string, lint?: boolean): Extension[] {
  const [loaded, setLoaded] = useState<Extension[]>([])

  useEffect(() => {
    const name = String(language || '').trim()
    if (!name) {
      setLoaded([])
      return
    }
    let wanted = true
    void Promise.allSettled([languageSupport(name), lint ? lintSupport(name) : null]).then((results) => {
      if (!wanted) return
      setLoaded(results.flatMap((result) => (result.status === 'fulfilled' && result.value ? [result.value] : [])))
    })
    return () => {
      wanted = false
    }
  }, [language, lint])

  return loaded
}

/** Ctrl/Cmd+S saves the text, when the keys are on and there is someone to save to. */
export function useSaveKey(onSave: ((text: string) => void) | undefined, keysOn: boolean): Extension {
  return useMemo(
    () =>
      keysOn && onSave
        ? keymap.of([{ key: 'Mod-s', preventDefault: true, run: (view) => (onSave(view.state.doc.toString()), true) }])
        : [],
    [onSave, keysOn]
  )
}

/** Reports the scroll height whenever the text or the height changes. */
export function useHeightReport(onHeightChange: ((height: number) => void) | undefined): Extension {
  return useMemo(
    () =>
      onHeightChange
        ? EditorView.updateListener.of(({ docChanged, heightChanged, view }) => {
            if (docChanged || heightChanged) onHeightChange(view.scrollDOM?.scrollHeight ?? 0)
          })
        : [],
    [onHeightChange]
  )
}

/**
 * The changes that turn `from` into `to`, as positions in `from` (what one transaction expects). While a
 * reply streams in these are mostly insertions at the end.
 */
export function changesBetween(from: string, to: string) {
  const changes: { from: number; to: number; insert: string }[] = []
  let at = 0
  for (const [kind, text] of diff(from, to)) {
    if (kind === diff.INSERT) changes.push({ from: at, to: at, insert: text })
    if (kind === diff.DELETE) changes.push({ from: at, to: at + text.length, insert: '' })
    if (kind !== diff.INSERT) at += text.length
  }
  return changes
}

/** Lists that callers or loaders nest are flattened into one extension list. */
export function flattenExtensions(...parts: unknown[]): Extension[] {
  return parts.flat(Infinity).filter(Boolean) as Extension[]
}
