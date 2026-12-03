/**
 * Formulas: TipTap's block and inline math nodes with the note editor's typing shortcuts (`$$...$$` on
 * a line of its own, `$...$` inside text), and a `mathPlaceholder` block that stands where a formula is
 * about to be entered (insertMathPlaceholder; the dialog replaces it with the formula).
 */
import './commandTypes'

import { Extension, InputRule, mergeAttributes, Node } from '@tiptap/core'
import { BlockMath, InlineMath } from '@tiptap/extension-mathematics'
import { ReactNodeViewRenderer } from '@tiptap/react'

import MathPlaceholderNodeView from '../components/placeholder/MathPlaceholderNodeView'

/** An input rule that turns the matched text into a math node with the formula of group `group`. */
function formulaRule(find: RegExp, group: number, create: (latex: string) => any) {
  return new InputRule({
    find,
    handler: (typed) => void typed.state.tr.replaceWith(typed.range.from, typed.range.to, create(typed.match[group]))
  })
}

const MathPlaceholder = Node.create({
  name: 'mathPlaceholder',
  group: 'block',
  atom: true,
  draggable: true,

  addOptions: () => ({ HTMLAttributes: {} }),

  addAttributes: () => ({
    mathType: {
      default: 'block',
      parseHTML: (div: HTMLElement) => div.getAttribute('data-math-type'),
      renderHTML: (attrs: Record<string, unknown>) => ({ 'data-math-type': attrs.mathType })
    }
  }),

  parseHTML: () => [{ tag: 'div[data-type="math-placeholder"]' }],

  renderHTML: ({ HTMLAttributes: attrs }) => ['div', mergeAttributes(attrs, { 'data-type': 'math-placeholder' })],

  addNodeView: () => ReactNodeViewRenderer(MathPlaceholderNodeView)
})

type MathOptions = { inlineOptions?: object; blockOptions?: object; katexOptions?: object }

export const NoteMath = Extension.create<MathOptions>({
  name: 'enhancedMath',

  addOptions: () => ({ inlineOptions: undefined, blockOptions: undefined, katexOptions: undefined }),

  addCommands() {
    return {
      insertMathPlaceholder:
        (choice = {}) =>
        ({ commands }) =>
          commands.insertContent({ type: 'mathPlaceholder', attrs: { mathType: choice.mathType || 'block' } })
    }
  },

  addExtensions() {
    const { blockOptions, inlineOptions, katexOptions } = this.options
    const block = BlockMath.extend({
      addInputRules() {
        // a whole line of $$...$$
        return [formulaRule(/^\$\$([^$]+)\$\$$/, 1, (latex) => this.type.create({ latex }))]
      }
    })
    const inline = InlineMath.extend({
      addInputRules() {
        // $...$ not part of $$; the character before the opening $ is part of the match and replaced too
        return [formulaRule(/(^|[^$])(\$([^$\n]+?)\$)(?!\$)/, 3, (latex) => this.type.create({ latex }))]
      }
    })
    return [
      block.configure({ ...blockOptions, katexOptions }),
      inline.configure({ ...inlineOptions, katexOptions }),
      MathPlaceholder
    ]
  }
})
