/**
 * Gives every heading (h1–h6) an id built from its text, so other code can jump to it:
 * `<prefix>--<slug>-<n>`, where n counts how often the same slug came before in the document.
 * Headings that already carry an id keep it.
 *
 * The slug is the lower-cased text without zero-width characters and without the punctuation
 * `"'`(){}[]:;!?.,`; every other run of characters outside a–z, 0–9 and CJK ideographs becomes one
 * dash, and dashes at the ends are dropped. An empty heading counts as "section".
 */
import type { Element, ElementContent, Root } from 'hast'
import { visit } from 'unist-util-visit'

const HEADING = /^h[1-6]$/i
const ZERO_WIDTH = /[​-‍﻿]/g
const DROPPED_PUNCTUATION = /["'`(){}[\]:;!?.,]/g
const OUTSIDE_SLUG_ALPHABET = /[^a-z0-9一-龥]+/g

function slugOf(text: string): string {
  const cleaned = (text || 'section').toLowerCase().trim().replace(ZERO_WIDTH, '').replace(DROPPED_PUNCTUATION, '')
  return cleaned.replace(OUTSIDE_SLUG_ALPHABET, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')
}

/** All text below a node, in document order. */
function textBelow(node: Root | ElementContent): string {
  if ('value' in node && typeof node.value === 'string') return node.value
  if (!('children' in node) || !node.children?.length) return ''
  return node.children.map((child) => textBelow(child as ElementContent)).join('')
}

export default function rehypeHeadingIds({ prefix }: { prefix?: string } = {}) {
  const lead = prefix ? `${prefix}--` : ''
  return function assignIds(tree: Root) {
    const repeats = new Map<string, number>()
    visit(tree, 'element', (element: Element) => {
      if (typeof element.tagName !== 'string' || !HEADING.test(element.tagName)) return
      const slug = slugOf(textBelow(element))
      const repeat = repeats.get(slug) ?? 0
      repeats.set(slug, repeat + 1)
      element.properties ??= {}
      element.properties.id ||= `${lead}${slug}-${repeat}`
    })
  }
}
