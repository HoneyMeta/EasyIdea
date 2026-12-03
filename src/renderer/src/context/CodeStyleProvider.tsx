import { useTheme } from '@renderer/context/ThemeProvider'
import { useMermaid } from '@renderer/hooks/useMermaid'
import { useSettings } from '@renderer/hooks/useSettings'
import type { HighlightChunkResult, ShikiPreProperties } from '@renderer/services/ShikiStreamService'
import { shikiStreamService } from '@renderer/services/ShikiStreamService'
import { ThemeMode } from '@renderer/types'
import { getHighlighter, getMarkdownIt, getShiki, loadLanguageIfNeeded, loadThemeIfNeeded } from '@renderer/utils/shiki'
import * as cmThemes from '@uiw/codemirror-themes-all'
import { createContext, type PropsWithChildren, use, useEffect, useMemo, useState } from 'react'
import type { BundledThemeInfo } from 'shiki/types'

/** Highlighting with one Shiki theme; the provider rebuilds it when the theme changes. */
function highlightingWith(shikiTheme: string) {
  return {
    /** For a code block that is still growing; `callerId` keeps one tokenizer per block. */
    highlightStreamingCode: (code: string, language: string, callerId: string): Promise<HighlightChunkResult> =>
      shikiStreamService.highlightStreamingCode(code, shikiLanguage(language), shikiTheme, callerId),
    cleanupTokenizers: (callerId: string): void => shikiStreamService.cleanupTokenizers(callerId),
    getShikiPreProperties: (language: string): Promise<ShikiPreProperties> =>
      shikiStreamService.getShikiPreProperties(shikiLanguage(language), shikiTheme),
    /** Finished code to HTML. */
    highlightCode: async (code: string, language: string): Promise<string> => {
      const highlighter = await getHighlighter()
      await loadLanguageIfNeeded(highlighter, language)
      await loadThemeIfNeeded(highlighter, shikiTheme)
      return highlighter.codeToHtml(code, { lang: language, theme: shikiTheme })
    },
    /** Markdown to HTML with highlighted code fences. */
    shikiMarkdownIt: async (markdown: string): Promise<string> => {
      const renderer = await getMarkdownIt(shikiTheme, markdown)
      return renderer ? renderer.render(markdown) : markdown
    }
  }
}

/**
 * Code colouring for the whole app: Shiki for read-only code (messages, previews) and the
 * CodeMirror theme for the editor, both following the light/dark mode and the user's choice
 * of code theme for each mode.
 */
type CodeStyle = ReturnType<typeof highlightingWith> & {
  activeShikiTheme: string
  isShikiThemeDark: boolean
  /** A CodeMirror theme extension, or the name of a built-in one ('light' / 'dark'). */
  activeCmTheme: any
}

const noHtml = async () => ''
const ignore = () => {}

/** What components get outside a provider: nothing is highlighted. */
const INERT: CodeStyle = {
  highlightStreamingCode: async () => ({ lines: [], recall: 0 }),
  getShikiPreProperties: async () => ({ class: '', style: '', tabindex: 0 }),
  cleanupTokenizers: ignore,
  highlightCode: noHtml,
  shikiMarkdownIt: noHtml,
  activeShikiTheme: 'auto',
  isShikiThemeDark: false,
  activeCmTheme: 'light'
}

const CodeStyleContext = createContext<CodeStyle>(INERT)

/** Shiki's names for language tags that code fences often use. */
const LANGUAGE_ALIASES: Record<string, string> = {
  bash: 'shell',
  'objective-c++': 'objective-cpp',
  svg: 'xml',
  vab: 'vb',
  graphviz: 'dot'
}

const shikiLanguage = (language: string) => LANGUAGE_ALIASES[language] || language.toLowerCase()

/** Names the editor theme setting accepts: the theme objects of the package, not its helpers. */
const EDITOR_THEMES = ['auto', 'light', 'dark', ...Object.keys(cmThemes)].filter(
  (name) =>
    typeof cmThemes[name as keyof typeof cmThemes] !== 'function' &&
    !name.startsWith('defaultSettings') &&
    !name.endsWith('Style')
)

const DEFAULTS = {
  viewer: { light: 'one-light', dark: 'material-theme-darker' },
  editor: { light: 'materialLight', dark: 'dark' }
}

/** The user's choice when it is set and still offered, the default otherwise. */
const pick = (choice: string | undefined, offered: string[], fallback: string) =>
  choice && choice !== 'auto' && offered.includes(choice) ? choice : fallback

export const CodeStyleProvider = ({ children }: PropsWithChildren) => {
  const { codeEditor, codeViewer } = useSettings()
  const { theme } = useTheme()
  const [viewerThemes, setViewerThemes] = useState<BundledThemeInfo[]>([])
  useMermaid()

  // Shiki's theme list is only loaded while the read-only viewer is in use
  useEffect(() => {
    if (codeEditor.enabled) return
    void getShiki().then(({ bundledThemesInfo }) => setViewerThemes(bundledThemesInfo))
  }, [codeEditor.enabled])

  useEffect(() => () => shikiStreamService.dispose(), [])

  const mode = theme === ThemeMode.light ? 'light' : 'dark'
  const setting = mode === 'light' ? 'themeLight' : 'themeDark'

  // as before, both choices are checked against the list of whichever code component is active
  const offered = useMemo(
    () => (codeEditor.enabled ? EDITOR_THEMES : ['auto', ...viewerThemes.map((info) => info.id)]),
    [codeEditor.enabled, viewerThemes]
  )

  const shikiTheme = pick(codeViewer[setting], offered, DEFAULTS.viewer[mode])
  const shikiThemeIsDark = viewerThemes.find((info) => info.id === shikiTheme)?.type === 'dark'
  const editorThemeName = pick(codeEditor[setting], offered, DEFAULTS.editor[mode])
  const editorTheme = cmThemes[editorThemeName as keyof typeof cmThemes] || editorThemeName

  const highlighting = useMemo(() => highlightingWith(shikiTheme), [shikiTheme])

  const value = useMemo<CodeStyle>(
    () => ({
      ...highlighting,
      activeShikiTheme: shikiTheme,
      isShikiThemeDark: shikiThemeIsDark,
      activeCmTheme: editorTheme
    }),
    [highlighting, shikiTheme, shikiThemeIsDark, editorTheme]
  )

  return <CodeStyleContext value={value}>{children}</CodeStyleContext>
}

export const useCodeStyle = () => use(CodeStyleContext)
