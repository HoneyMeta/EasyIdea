/**
 * Code blocks of the note editor: TipTap's code block with a `theme` attribute (`data-theme`), Shiki
 * colours, a language picker and copy button (CodeBlockNodeView), and editor-like keys:
 *
 * - ```lang or ~~~lang followed by a space starts a block in that language;
 * - Tab indents by two spaces, Shift-Tab removes two leading spaces of the line;
 * - Enter keeps the indentation of the line.
 */
import { textblockTypeInputRule } from '@tiptap/core'
import CodeBlock, { type CodeBlockOptions } from '@tiptap/extension-code-block'
import type { ResolvedPos } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'

import { codeBlockView } from './CodeBlockNodeView'
import { ShikiPlugin } from './shikijsPlugin'

type NoteCodeBlockOptions = CodeBlockOptions & { defaultLanguage: string; theme: string }

const INDENT = '  '

/** The block's text from its start to the caret, and the line the caret is on. */
function textBeforeCaret($from: ResolvedPos) {
  const before = $from.parent.textContent.slice(0, $from.pos - $from.start() - 1)
  const lines = before.split('\n')
  return { before, line: lines[lines.length - 1] }
}

/** ```lang / ~~~lang + space: the language is the word after the fence, in lower case. */
const fenceWithLanguage = (marker: string, type: Parameters<typeof textblockTypeInputRule>[0]['type']) =>
  textblockTypeInputRule({
    find: new RegExp(`^${marker}([a-zA-Z0-9#+\\-_.]+)\\s`),
    type,
    getAttributes: ([, name]) => (name?.toLowerCase().trim() ? { language: name.toLowerCase().trim() } : {})
  })

/** Language class prefix, leaving the block by Enter x3 or arrow down, plain text and one-light by default. */
const LEAVE_BY_KEYS = { exitOnTripleEnter: true, exitOnArrowDown: true }
const NOTE_CODE_OPTIONS = {
  languageClassPrefix: 'language-',
  ...LEAVE_BY_KEYS,
  defaultLanguage: 'text',
  theme: 'one-light'
}

export const NoteCodeBlock = CodeBlock.extend<NoteCodeBlockOptions>({
  addOptions() {
    return { ...this.parent!(), ...NOTE_CODE_OPTIONS, HTMLAttributes: { class: 'code-block-shiki' } }
  },

  addAttributes() {
    // a block without its own theme uses the editor's
    const { theme: editorTheme } = this.options
    const theme = {
      default: editorTheme,
      parseHTML: (pre: HTMLElement) => pre.getAttribute('data-theme'),
      renderHTML: (attrs: Record<string, unknown>) => (attrs.theme ? { 'data-theme': attrs.theme } : {})
    }
    return { ...this.parent?.(), theme }
  },

  addInputRules() {
    return [...(this.parent?.() || []), fenceWithLanguage('```', this.type), fenceWithLanguage('~~~', this.type)]
  },

  addNodeView() {
    return codeBlockView
  },

  addKeyboardShortcuts() {
    const inCode = () => this.editor.isActive(this.name)
    const outdent = () => {
      const { $from } = this.editor.state.selection
      const { before, line } = textBeforeCaret($from)
      if (!line.startsWith(INDENT)) return false
      const lineStart = $from.start() + 1 + before.length - line.length
      return this.editor.commands.deleteRange({ from: lineStart, to: lineStart + INDENT.length })
    }
    return {
      Tab: () => inCode() && this.editor.commands.insertContent(INDENT),
      'Shift-Tab': () => inCode() && outdent()
    }
  },

  addProseMirrorPlugins() {
    const name = this.name
    const keepIndent = new Plugin({
      key: new PluginKey('codeBlockEvents'),
      props: {
        handleKeyDown(view, event) {
          const at = view.state.selection
          if (event.key !== 'Enter' || at.$from.parent.type.name !== name) return false
          const indent = textBeforeCaret(at.$from).line.match(/^\s*/)?.[0] || ''
          view.dispatch(view.state.tr.insertText(`\n${indent}`, at.from, at.to))
          return true
        }
      }
    })
    const { defaultLanguage, theme } = this.options
    return [...(this.parent?.() || []), ShikiPlugin({ name, defaultLanguage, theme }), keepIndent]
  }
})
