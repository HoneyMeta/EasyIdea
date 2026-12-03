/**
 * Links of the note editor (mark `enhancedLink`): the TipTap link with only `href` and `title` kept,
 * the `rich-editor-link` class, and two behaviours.
 *
 * - Hovering a link for a moment (500 ms) in an editable note reports the link, the box to place the
 *   link editor at and the link's text range (onLinkHover); leaving it reports the end (onLinkHoverEnd)
 *   unless the pointer moves into the link editor (`[data-link-editor]`).
 * - While the text of a link is typed, a link whose address was empty or followed the text gets the
 *   text as address (with https:// for text that looks like a domain).
 */
import { mergeAttributes } from '@tiptap/core'
import Link from '@tiptap/extension-link'
import type { Mark, MarkType, Node as ProseMirrorNode, ResolvedPos } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

import type { LinkTarget } from './commandTypes'

type LinkRange = { from: number; to: number }
type HoveredLink = Required<Pick<LinkTarget, 'href'>> & { text: string; title?: string }
type HoverHandler = (link: HoveredLink, position: DOMRect, anchor: HTMLElement, linkRange?: LinkRange) => void

/** What the editor hears about hovered links; `editable` turns hovering on. */
export type EnhancedLinkOptions = { onLinkHover?: HoverHandler; onLinkHoverEnd?(): void } & {
  editable?: boolean
  hoverDelay?: number
}

/** Room the link editor needs below a link; nearer to the bottom it opens above. */
const EDITOR_HEIGHT = 200

const LINK_MARKS = new Set(['enhancedLink', 'link'])
const isLinkMark = (mark: Mark, href: string) => LINK_MARKS.has(mark.type.name) && mark.attrs.href === href

/** The text node at `$pos` that carries the mark (same type, same attributes), as a range. */
function textRangeWithMark($pos: ResolvedPos, type: MarkType, attrs: Record<string, unknown>): LinkRange | null {
  let range: LinkRange | null = null
  $pos.doc.descendants((node: ProseMirrorNode, pos: number) => {
    if (range) return false
    const carries =
      node.isText &&
      node.marks.some((mark) => mark.type === type && Object.keys(attrs).every((key) => mark.attrs[key] === attrs[key]))
    if (carries && $pos.pos >= pos && $pos.pos < pos + node.nodeSize) range = { from: pos, to: pos + node.nodeSize }
    return !range
  })
  return range
}

function rangeAt(view: EditorView, pos: number, href: string): LinkRange | null {
  const $at = view.state.doc.resolve(pos)
  const mark = $at.marks().find((candidate) => isLinkMark(candidate, href))
  return mark ? textRangeWithMark($at, mark.type, mark.attrs) : null
}

/** Where the link is and its box: from the pointer position, else from the DOM element. */
function locateLink(view: EditorView, element: HTMLElement, href: string, text: string, pointer: MouseEvent) {
  let box = element.getBoundingClientRect()
  let range: LinkRange | null = null
  const byElement = () => {
    const start = view.posAtDOM(element, 0)
    return start >= 0 && text ? { from: start, to: start + text.length } : null
  }
  try {
    const hit = view.posAtCoords({ left: pointer.clientX, top: pointer.clientY })
    range = hit ? rangeAt(view, hit.pos, href) : null
    if (range && range.to < view.state.doc.content.size - 10) {
      // away from the end of the document the positions give the box of the whole link
      try {
        const start = view.coordsAtPos(range.from)
        const end = view.coordsAtPos(range.to)
        box = new DOMRect(start.left, start.top, end.right - start.left, Math.max(end.bottom - start.top, 16))
      } catch {
        box = element.getBoundingClientRect()
      }
    } else if (range) {
      box = element.getBoundingClientRect()
    }
    if (!range) {
      const start = view.posAtDOM(element, 0)
      if (start >= 0) range = rangeAt(view, start, href)
    }
    range ??= byElement()
  } catch {
    range = byElement() ?? range
  }
  const opensAbove = box.bottom > window.innerHeight - EDITOR_HEIGHT
  const position = opensAbove ? new DOMRect(box.left, box.top - EDITOR_HEIGHT, box.width, box.height) : box
  return { range: range ?? undefined, position }
}

function hoverPlugin(options: EnhancedLinkOptions) {
  let pending: ReturnType<typeof setTimeout> | null = null
  const cancel = () => {
    if (pending) clearTimeout(pending)
    pending = null
  }
  return new Plugin({
    key: new PluginKey('linkHover'),
    props: {
      handleDOMEvents: {
        mouseover(view, event) {
          if (options.editable !== true) return false
          const element = (event.target as HTMLElement).closest('a[href]') as HTMLAnchorElement | null
          if (!element) return false
          cancel()
          pending = setTimeout(() => {
            const href = element.getAttribute('href') || ''
            const text = element.textContent || ''
            const title = element.getAttribute('title') || ''
            const { range, position } = locateLink(view, element, href, text, event)
            options.onLinkHover?.({ href, text, title }, position, element, range)
            pending = null
          }, options.hoverDelay ?? 500)
          return false
        },
        mouseout(_view, event) {
          const element = (event.target as HTMLElement).closest('a[href]')
          if (!element) return false
          cancel()
          const next = event.relatedTarget as HTMLElement | null
          if (!next?.closest('[data-link-editor]') && next?.closest('a[href]') !== element) options.onLinkHoverEnd?.()
          return false
        }
      }
    }
  })
}

const SCHEMES = ['http://', 'https://', 'mailto:', 'tel:']

/** The address a link's text stands for: the text, with https:// added to bare domains. */
function addressForText(text: string): string {
  if (SCHEMES.some((scheme) => text.startsWith(scheme)) || !text.includes('.')) return text
  return `https://${text}`
}

/** Addresses that were left empty or that followed the text so far, and may follow it on. */
function followsText(href: string, text: string): boolean {
  return href === '' || href === text || href === `https://${text}` || text.startsWith(href.replace(/^https?:\/\//, ''))
}

function addressFromTextPlugin() {
  return new Plugin({
    key: new PluginKey('linkAutoUpdate'),
    appendTransaction: (transactions, _old, state) => {
      if (!transactions.some((transaction) => transaction.docChanged)) return null
      const tr = state.tr
      let changed = false
      state.doc.descendants((node, pos) => {
        if (!node.isText) return
        for (const linked of node.marks) {
          const text = (node.text || '').trim()
          if (linked.type.name !== 'enhancedLink' || !text) continue
          const href = linked.attrs.href || ''
          const wanted = addressForText(text)
          if (href === wanted || !followsText(href, text)) continue
          tr.removeMark(pos, pos + node.nodeSize, linked.type)
          tr.addMark(pos, pos + node.nodeSize, linked.type.create({ ...linked.attrs, href: wanted }))
          changed = true
        }
      })
      return changed ? tr : null
    }
  })
}

/** Renders the attribute only when it has a value. */
const optionalAttribute = (name: 'href' | 'title') => ({
  default: null,
  parseHTML: (element: HTMLElement) => element.getAttribute(name),
  renderHTML: (attributes: Record<string, unknown>) => (attributes[name] ? { [name]: attributes[name] } : {})
})

export const NoteLink = Link.extend<EnhancedLinkOptions>({
  name: 'enhancedLink',

  addOptions() {
    const hovering = { onLinkHover: undefined, onLinkHoverEnd: undefined, editable: true, hoverDelay: 500 }
    return { ...this.parent?.(), protocols: ['http', 'https', 'mailto', 'tel'], openOnClick: true, ...hovering }
  },

  addAttributes() {
    return { href: optionalAttribute('href'), title: optionalAttribute('title') }
  },

  addCommands() {
    return {
      ...this.parent?.(),
      setEnhancedLink:
        (attributes) =>
        ({ commands }) =>
          commands.setLink(attributes),
      toggleEnhancedLink:
        (attributes) =>
        ({ commands }) =>
          commands.toggleLink(attributes),
      unsetEnhancedLink:
        () =>
        ({ commands }) =>
          commands.unsetLink()
    }
  },

  addProseMirrorPlugins() {
    return [...(this.parent?.() || []), hoverPlugin(this.options), addressFromTextPlugin()]
  },

  renderHTML({ HTMLAttributes }) {
    return ['a', mergeAttributes(HTMLAttributes, { class: 'rich-editor-link' }), 0]
  }
})
