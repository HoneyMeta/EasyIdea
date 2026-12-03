/**
 * Images of the note editor: TipTap's image (block, base64 allowed, `rich-editor-image` class) with
 * `src`, `alt`, `title`, `width` and `height`, plus an `imagePlaceholder` block that opens the image
 * uploader and is replaced by the chosen image (insertImagePlaceholder).
 */
import './commandTypes'

import { mergeAttributes, Node } from '@tiptap/core'
import Image from '@tiptap/extension-image'
import { ReactNodeViewRenderer } from '@tiptap/react'

import ImagePlaceholderNodeView from '../components/placeholder/ImagePlaceholderNodeView'

const ImagePlaceholder = Node.create({
  name: 'imagePlaceholder',
  group: 'block',
  atom: true,
  draggable: true,
  addOptions: () => ({ HTMLAttributes: {} }),
  parseHTML: () => [{ tag: 'div[data-type="image-placeholder"]' }],
  renderHTML: ({ HTMLAttributes: attrs }) => ['div', mergeAttributes(attrs, { 'data-type': 'image-placeholder' })],
  addNodeView: () => ReactNodeViewRenderer(ImagePlaceholderNodeView)
})

/** `src` is rendered only when there is one; the other attributes as TipTap does. */
const imageSource = {
  default: null,
  parseHTML: (img: HTMLElement) => img.getAttribute('src'),
  renderHTML: (attrs: Record<string, unknown>) => (attrs.src ? { src: attrs.src } : {})
}

export const NoteImage = Image.extend({
  addOptions() {
    return { ...this.parent?.(), allowBase64: true, HTMLAttributes: { class: 'rich-editor-image' } }
  },

  addAttributes() {
    const plain = () => ({ default: null })
    return { ...this.parent?.(), src: imageSource, alt: plain(), title: plain(), width: plain(), height: plain() }
  },

  addCommands() {
    const placeholder = { type: 'imagePlaceholder', attrs: {} }
    return {
      ...this.parent?.(),
      insertImagePlaceholder:
        () =>
        ({ commands }) =>
          commands.insertContent(placeholder)
    }
  },

  addExtensions() {
    return [...((this.parent?.() as any[]) || []), ImagePlaceholder]
  }
})
