import { render, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const env = vi.hoisted(() => ({
  theme: 'light',
  codeEditor: { enabled: false, themeLight: 'auto', themeDark: 'auto' } as Record<string, any>,
  codeViewer: { themeLight: 'auto', themeDark: 'auto' } as Record<string, any>
}))
const service = vi.hoisted(() => ({
  highlightCodeChunk: vi.fn(async () => ({ lines: [], recall: 0 })),
  highlightStreamingCode: vi.fn(async () => ({ lines: [['x']], recall: 1 })),
  cleanupTokenizers: vi.fn(),
  getShikiPreProperties: vi.fn(async () => ({ class: 'shiki', style: '', tabindex: 0 })),
  dispose: vi.fn()
}))
const shiki = vi.hoisted(() => ({
  codeToHtml: vi.fn(() => '<pre>html</pre>'),
  loadLanguageIfNeeded: vi.fn(async () => {}),
  loadThemeIfNeeded: vi.fn(async () => {}),
  markdown: { render: vi.fn((code: string) => `<p>${code}</p>`) } as { render: (code: string) => string } | null
}))

vi.mock('@renderer/hooks/useSettings', () => ({
  useSettings: () => ({ codeEditor: env.codeEditor, codeViewer: env.codeViewer })
}))
vi.mock('@renderer/context/ThemeProvider', () => ({ useTheme: () => ({ theme: env.theme }) }))
vi.mock('@renderer/hooks/useMermaid', () => ({ useMermaid: vi.fn() }))
vi.mock('@renderer/services/ShikiStreamService', () => ({ shikiStreamService: service }))
vi.mock('@renderer/utils/shiki', () => ({
  getShiki: async () => ({
    bundledThemesInfo: [
      { id: 'one-light', type: 'light' },
      { id: 'github-dark', type: 'dark' },
      { id: 'material-theme-darker', type: 'dark' },
      { id: 'solarized-light', type: 'light' }
    ]
  }),
  getHighlighter: async () => ({ codeToHtml: shiki.codeToHtml }),
  loadLanguageIfNeeded: shiki.loadLanguageIfNeeded,
  loadThemeIfNeeded: shiki.loadThemeIfNeeded,
  getMarkdownIt: async () => shiki.markdown
}))
vi.mock('@uiw/codemirror-themes-all', () => ({
  // names the provider looks up; the real module has no such exports, so they read as undefined
  auto: undefined,
  light: undefined,
  dark: undefined,
  dracula: { name: 'dracula-ext' },
  materialLight: { name: 'material-light-ext' },
  defaultSettingsDracula: { background: '#000' },
  draculaStyle: [],
  createTheme: () => null
}))

import { CodeStyleProvider, useCodeStyle } from '../CodeStyleProvider'

beforeEach(() => {
  env.theme = 'light'
  env.codeEditor = { enabled: false, themeLight: 'auto', themeDark: 'auto' }
  env.codeViewer = { themeLight: 'auto', themeDark: 'auto' }
  shiki.markdown = { render: vi.fn((code: string) => `<p>${code}</p>`) }
  vi.clearAllMocks()
})

function mount() {
  let style: ReturnType<typeof useCodeStyle> | null = null
  const Probe = () => {
    style = useCodeStyle()
    return null
  }
  const view = render(
    <CodeStyleProvider>
      <Probe />
    </CodeStyleProvider>
  )
  return { view, current: () => style! }
}

describe('CodeStyleProvider', () => {
  it('works without a provider using inert defaults', async () => {
    let style: ReturnType<typeof useCodeStyle> | null = null
    const Probe = () => {
      style = useCodeStyle()
      return null
    }
    render(<Probe />)
    expect(style!.activeShikiTheme).toBe('auto')
    expect(style!.isShikiThemeDark).toBe(false)
    expect(style!.activeCmTheme).toBe('light')
    expect(await style!.highlightStreamingCode('a', 'js', 'c')).toEqual({ lines: [], recall: 0 })
    expect(await style!.getShikiPreProperties('js')).toEqual({ class: '', style: '', tabindex: 0 })
    expect(await style!.highlightCode('a', 'js')).toBe('')
    expect(await style!.shikiMarkdownIt('a')).toBe('')
  })

  it('uses the default viewer themes for auto or unknown choices', async () => {
    const { current, view } = mount()
    await waitFor(() => expect(current().activeShikiTheme).toBe('one-light'))
    expect(current().isShikiThemeDark).toBe(false)
    view.unmount()

    env.theme = 'dark'
    env.codeViewer = { themeLight: 'auto', themeDark: 'no-such-theme' }
    const dark = mount()
    await waitFor(() => expect(dark.current().isShikiThemeDark).toBe(true))
    expect(dark.current().activeShikiTheme).toBe('material-theme-darker')
  })

  it('uses the chosen viewer theme of the current mode once it is known', async () => {
    env.theme = 'dark'
    env.codeViewer = { themeLight: 'solarized-light', themeDark: 'github-dark' }
    const { current } = mount()
    await waitFor(() => expect(current().activeShikiTheme).toBe('github-dark'))
    expect(current().isShikiThemeDark).toBe(true)
  })

  it('picks the CodeMirror theme object for the editor, or the built-in name', () => {
    env.codeEditor = { enabled: true, themeLight: 'dracula', themeDark: 'auto' }
    let editor = mount()
    expect(editor.current().activeCmTheme).toEqual({ name: 'dracula-ext' })
    editor.view.unmount()

    env.codeEditor = { enabled: true, themeLight: 'createTheme', themeDark: 'auto' }
    editor = mount()
    expect(editor.current().activeCmTheme).toEqual({ name: 'material-light-ext' })
    editor.view.unmount()

    env.theme = 'dark'
    env.codeEditor = { enabled: true, themeLight: 'auto', themeDark: 'auto' }
    editor = mount()
    expect(editor.current().activeCmTheme).toBe('dark')
    editor.view.unmount()

    env.codeEditor = { enabled: true, themeLight: 'auto', themeDark: 'draculaStyle' }
    editor = mount()
    expect(editor.current().activeCmTheme).toBe('dark')
  })

  it('hands streaming work to the shiki service with normalised language names', async () => {
    const { current } = mount()
    await waitFor(() => expect(current().activeShikiTheme).toBe('one-light'))
    await current().highlightStreamingCode('echo 1', 'bash', 'block-1')
    expect(service.highlightStreamingCode).toHaveBeenCalledWith('echo 1', 'shell', 'one-light', 'block-1')
    await current().highlightStreamingCode('x', 'TypeScript', 'block-2')
    expect(service.highlightStreamingCode).toHaveBeenLastCalledWith('x', 'typescript', 'one-light', 'block-2')
    for (const [alias, name] of [
      ['objective-c++', 'objective-cpp'],
      ['svg', 'xml'],
      ['vab', 'vb'],
      ['graphviz', 'dot']
    ]) {
      await current().getShikiPreProperties(alias)
      expect(service.getShikiPreProperties).toHaveBeenLastCalledWith(name, 'one-light')
    }
    current().cleanupTokenizers('block-1')
    expect(service.cleanupTokenizers).toHaveBeenCalledWith('block-1')
  })

  it('renders whole code and markdown with the active theme', async () => {
    const { current } = mount()
    await waitFor(() => expect(current().activeShikiTheme).toBe('one-light'))
    expect(await current().highlightCode('let a', 'JS')).toBe('<pre>html</pre>')
    expect(shiki.loadLanguageIfNeeded).toHaveBeenCalledWith(expect.anything(), 'JS')
    expect(shiki.loadThemeIfNeeded).toHaveBeenCalledWith(expect.anything(), 'one-light')
    expect(shiki.codeToHtml).toHaveBeenCalledWith('let a', { lang: 'JS', theme: 'one-light' })
    expect(await current().shikiMarkdownIt('**b**')).toBe('<p>**b**</p>')
    shiki.markdown = null
    expect(await current().shikiMarkdownIt('raw')).toBe('raw')
  })

  it('shuts the shiki worker down when unmounted', () => {
    const { view } = mount()
    view.unmount()
    expect(service.dispose).toHaveBeenCalled()
  })
})
