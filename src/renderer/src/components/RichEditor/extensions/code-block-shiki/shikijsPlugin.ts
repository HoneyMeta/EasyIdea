/**
 * Syntax colours for code blocks, as inline `color` decorations from Shiki tokens.
 *
 * The highlighter loads asynchronously; until it is ready no colours are drawn. Languages and themes a
 * block asks for are loaded on demand; a language Shiki does not have is not asked for again. Plain-text
 * languages and empty blocks get no colours.
 */
import { loggerService } from '@logger'
import { getHighlighter, loadLanguageIfNeeded, loadThemeIfNeeded } from '@renderer/utils/shiki'
import { findChildren } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { type EditorState, Plugin, PluginKey, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import type { HighlighterGeneric } from 'shiki/core'

const log = loggerService.withContext('RichEditor:CodeBlockShiki')

/** Meta flag of the transaction sent when something new can be highlighted. */
const READY_META = 'shikiHighlighterReady'

/** Languages drawn without colours (and languages found missing at run time). */
const UNCOLOURED = new Set<string | null | undefined>(['text', 'plain', 'plaintext', 'txt', '', null, undefined])

/** Shared by the plugin views: the decorations are computed synchronously once it is set. */
let highlighter: HighlighterGeneric<any, any> | null = null

type Settings = { name: string; defaultLanguage: string | null | undefined; theme?: string }

function colourDecorations(doc: ProseMirrorNode, { name, defaultLanguage, theme = 'one-light' }: Settings) {
  if (!highlighter) return DecorationSet.empty
  const shiki = highlighter
  const painted: Decoration[] = []
  for (const block of findChildren(doc, (node) => node.type.name === name)) {
    const source = block.node.textContent
    const lang: string = block.node.attrs.language || defaultLanguage || 'text'
    if (!source || UNCOLOURED.has(lang) || !shiki.getLoadedLanguages().includes(lang)) continue
    try {
      let at = block.pos + 1
      for (const line of shiki.codeToTokens(source, { lang, theme }).tokens) {
        for (const piece of line) {
          const end = at + piece.content.length
          if (piece.color) painted.push(Decoration.inline(at, end, { style: `color: ${piece.color}` }))
          at = end
        }
        at += 1 // the line break
      }
    } catch (error) {
      log.warn('Failed to highlight code block:', error as Error)
    }
  }
  return DecorationSet.create(doc, painted)
}

/**
 * Whether a transaction may have changed what is drawn: the caret was or is in a code block, code
 * blocks were added or removed, or a step replaced a whole code block (collaborative syncing does that).
 */
function touchesCode(tr: Transaction, before: EditorState, after: EditorState, name: string): boolean {
  if (!tr.docChanged) return false
  if (before.selection.$head.parent.type.name === name || after.selection.$head.parent.type.name === name) return true
  const blocksBefore = findChildren(before.doc, (node) => node.type.name === name)
  if (findChildren(after.doc, (node) => node.type.name === name).length !== blocksBefore.length) return true
  return tr.steps.some((step) => {
    const { from, to } = step as unknown as { from?: number; to?: number }
    if (from === undefined || to === undefined) return false
    return blocksBefore.some((block) => block.pos >= from && block.pos + block.node.nodeSize <= to)
  })
}

/** Loads the highlighter, then whatever the blocks need, and asks for a redraw when it helps. */
class HighlighterLoader {
  private ready: HighlighterGeneric<any, any> | null = null

  constructor(
    private readonly view: EditorView,
    private readonly name: string
  ) {
    void this.start()
  }

  private redraw() {
    this.view.dispatch(this.view.state.tr.setMeta(READY_META, true))
  }

  private async start() {
    this.ready = await getHighlighter()
    highlighter = this.ready
    this.redraw()
  }

  update() {
    void this.loadMissing()
  }

  destroy() {
    this.ready = null
    highlighter = null
  }

  private async loadMissing() {
    const shiki = this.ready
    if (!shiki) return
    try {
      let loaded = false
      const work: Promise<void>[] = []
      for (const { node } of findChildren(this.view.state.doc, (candidate) => candidate.type.name === this.name)) {
        const { theme, language } = node.attrs
        if (!node.textContent || UNCOLOURED.has(language)) continue
        if (theme && !shiki.getLoadedThemes().includes(theme)) {
          work.push(
            loadThemeIfNeeded(shiki, theme).then((got) => {
              // a theme that fell back to another is not retried
              if (got == theme) loaded = true
            })
          )
        }
        if (language && !shiki.getLoadedLanguages().includes(language)) {
          work.push(
            loadLanguageIfNeeded(shiki, language).then((got) => {
              if (got == language) loaded = true
              else UNCOLOURED.add(language)
            })
          )
        }
      }
      await Promise.all(work)
      if (loaded) this.redraw()
    } catch (error) {
      log.error('Error in checkUndecoratedBlocks:', error as Error)
    }
  }
}

export function ShikiPlugin(settings: Settings) {
  const plugin: Plugin<DecorationSet> = new Plugin({
    key: new PluginKey('shiki'),
    state: {
      init: (_config, { doc }) => colourDecorations(doc, settings),
      apply: (tr, current, before, after) =>
        touchesCode(tr, before, after, settings.name) || tr.getMeta(READY_META)
          ? colourDecorations(tr.doc, settings)
          : current.map(tr.mapping, tr.doc)
    },
    view: (view) => new HighlighterLoader(view, settings.name),
    props: {
      decorations: (state) => plugin.getState(state)
    }
  })
  return plugin
}
