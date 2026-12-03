/**
 * YAML front matter of a note: one atom block holding the YAML text (up to and including the closing
 * `---`) in its `content` attribute. In HTML it is `div[data-type="yaml-front-matter"]` with the text in
 * `data-content` (entities decoded on load) and as the element's text. It is shown as a property list.
 */
import { mergeAttributes, Node } from '@tiptap/core'
import { ReactNodeViewRenderer } from '@tiptap/react'

import YamlFrontMatterNodeView from '../components/YamlFrontMatterNodeView'

const TAG = 'div[data-type="yaml-front-matter"]'

/** The text of an attribute value that may hold HTML entities. */
function decodeEntities(value: string): string {
  const scratch = document.createElement('textarea')
  scratch.innerHTML = value
  return scratch.value
}

/** The YAML kept on the element: `data-content` (decoded), else the element's text. */
const storedYaml = (div: HTMLElement) => {
  const stored = div.getAttribute('data-content')
  return stored ? decodeEntities(stored) : div.textContent || ''
}

export const FrontMatter = Node.create({
  name: 'yamlFrontMatter',
  group: 'block',
  atom: true,
  draggable: false,

  addOptions: () => ({ HTMLAttributes: {} }),

  addAttributes: () => ({
    content: { default: '', parseHTML: storedYaml, renderHTML: (attrs) => ({ 'data-content': attrs.content }) }
  }),

  parseHTML: () => [
    {
      tag: TAG,
      getAttrs: (div) =>
        typeof div === 'string' ? false : { content: div.getAttribute('data-content') || div.textContent || '' }
    }
  ],

  renderHTML({ HTMLAttributes: attrs, node }) {
    const yaml = node.attrs.content || ''
    return ['div', mergeAttributes(attrs, { 'data-type': 'yaml-front-matter', 'data-content': yaml }), yaml]
  },

  addNodeView: () => ReactNodeViewRenderer(YamlFrontMatterNodeView)
})
