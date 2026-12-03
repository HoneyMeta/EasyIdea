/**
 * Shared Shiki highlighter for code blocks and the code viewer. Shiki and the
 * highlighter are loaded lazily, once; languages and themes are added on demand.
 */
import { loggerService } from '@logger'
import type { BundledLanguage, BundledTheme } from 'shiki/bundle/web'
import type { SpecialLanguage, ThemedToken } from 'shiki/core'
import { getTokenStyleObject, type HighlighterGeneric } from 'shiki/core'

import { AsyncInitializer } from './asyncInitializer'

export const DEFAULT_LANGUAGES = ['text', 'javascript', 'typescript', 'python', 'java', 'markdown', 'json']
export const DEFAULT_THEMES = ['one-light', 'material-theme-darker']

const FALLBACK_THEME = 'one-light'
/** Languages built into Shiki rather than loaded from the bundle. */
const BUILT_IN_LANGUAGES = ['text', 'ansi']

const log = loggerService.withContext('Shiki')

const shikiModule = new AsyncInitializer(() => import('shiki'))
export const getShiki = () => shikiModule.get()

const sharedHighlighter = new AsyncInitializer(async (langs?: string[], themes?: string[]) =>
  (await getShiki()).createHighlighter({ langs: langs || DEFAULT_LANGUAGES, themes: themes || DEFAULT_THEMES })
)

/** The shared highlighter; the arguments only matter for the very first call. */
export const getHighlighter = (langs?: string[], themes?: string[]) => sharedHighlighter.get(langs, themes)

type AnyHighlighter = HighlighterGeneric<any, any>

/** Makes sure `language` is loaded; unknown languages fall back to plain text. Resolves the language in use. */
export async function loadLanguageIfNeeded(highlighter: AnyHighlighter, language: string): Promise<string> {
  if (highlighter.getLoadedLanguages().includes(language)) return language
  const shiki = await getShiki()
  try {
    if (BUILT_IN_LANGUAGES.includes(language)) await highlighter.loadLanguage(language as SpecialLanguage)
    else await highlighter.loadLanguage(await shiki.bundledLanguages[language]())
    return language
  } catch {
    await highlighter.loadLanguage('text')
    return 'text'
  }
}

/** Makes sure `theme` is loaded; unknown themes fall back to one-light. Resolves the theme in use. */
export async function loadThemeIfNeeded(highlighter: AnyHighlighter, theme: string): Promise<string> {
  if (highlighter.getLoadedThemes().includes(theme)) return theme
  const shiki = await getShiki()
  try {
    await highlighter.loadTheme(await shiki.bundledThemes[theme]())
    return theme
  } catch (error) {
    log.debug(`Failed to load theme '${theme}', falling back to '${FALLBACK_THEME}':`, error as Error)
    await highlighter.loadTheme(await shiki.bundledThemes[FALLBACK_THEME]())
    return FALLBACK_THEME
  }
}

/** CSS property names Shiki emits that React spells differently. */
const REACT_STYLE_KEYS: Record<string, string> = {
  'font-style': 'fontStyle',
  'font-weight': 'fontWeight',
  'background-color': 'backgroundColor',
  'text-decoration': 'textDecoration'
}

/** A token's inline style as a React style object. */
export function getReactStyleFromToken(token: ThemedToken): Record<string, string> {
  const css = token.htmlStyle || getTokenStyleObject(token)
  return Object.fromEntries(Object.entries(css).map(([name, value]) => [REACT_STYLE_KEYS[name] ?? name, value]))
}

const sharedMarkdownIt = new AsyncInitializer(async () =>
  (await import('markdown-it')).default({ linkify: true, typographer: true })
)

/** Loads the languages of every fenced code block in `markdown`. */
async function loadFencedLanguages(markdown: string, highlighter: HighlighterGeneric<BundledLanguage, BundledTheme>) {
  for (const [, language] of markdown.matchAll(/```(\w+)?/g)) {
    if (language) await loadLanguageIfNeeded(highlighter, language)
  }
}

/**
 * The shared markdown-it instance with Shiki highlighting in `theme`
 * (one-light when it cannot be loaded). Code blocks without a known
 * language are highlighted as JSON.
 */
export async function getMarkdownIt(theme: string, markdown: string) {
  const highlighter = await getHighlighter()
  await loadFencedLanguages(markdown, highlighter)
  const md = await sharedMarkdownIt.get()
  const { fromHighlighter } = await import('@shikijs/markdown-it/core')

  let active = theme
  try {
    active = await loadThemeIfNeeded(highlighter, theme)
  } catch (error) {
    log.debug(`Failed to load theme '${theme}', using '${FALLBACK_THEME}' as fallback:`, error as Error)
    active = FALLBACK_THEME
  }
  const themes: Record<string, string> = Object.fromEntries([...DEFAULT_THEMES, active].map((name) => [name, name]))
  md.use(
    fromHighlighter(highlighter, { themes, defaultColor: active, defaultLanguage: 'json', fallbackLanguage: 'json' })
  )
  return md
}
