/**
 * The unified plugin lists of the chat Markdown view and the link policy.
 *
 * Parsing (remark): GitHub-flavoured markdown without single-tilde strikethrough, GitHub alerts
 * (`> [!NOTE]`), CJK-friendly emphasis, no indented code blocks, and math when it is on.
 * Rendering (rehype): raw HTML (plus SVG sizing) only when the plan allows it, heading ids, and the
 * chosen math engine.
 */
import type { MathEngine } from '@renderer/types'
import { defaultUrlTransform } from 'react-markdown'
import rehypeKatex from 'rehype-katex'
// @ts-ignore rehype-mathjax ships no types
import rehypeMathjax from 'rehype-mathjax'
import rehypeRaw from 'rehype-raw'
import remarkCjkFriendly from 'remark-cjk-friendly'
import remarkGfm from 'remark-gfm'
import remarkAlert from 'remark-github-blockquote-alert'
import remarkMath from 'remark-math'
import type { Pluggable } from 'unified'

import rehypeHeadingIds from './plugins/rehypeHeadingIds'
import rehypeScalableSvg from './plugins/rehypeScalableSvg'
import remarkDisableConstructs from './plugins/remarkDisableConstructs'

/** Raw HTML is only parsed when the text uses one of these tags at all (a prefix match, like `<b` in `<br>`). */
const KNOWN_TAGS = [
  ...['style', 'p', 'div', 'span', 'b', 'i', 'strong', 'em', 'ul', 'ol', 'li'],
  ...['table', 'tr', 'td', 'th', 'thead', 'tbody', 'h[1-6]', 'blockquote', 'pre', 'code', 'br', 'hr'],
  ...['svg', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'text', 'g', 'defs', 'title', 'desc', 'tspan'],
  ...['sub', 'sup', 'details', 'summary']
]
const KNOWN_HTML_TAG = new RegExp(`<(${KNOWN_TAGS.join('|')})`, 'i')

/** Elements dropped from the output whatever the text says. */
export const BLOCKED_ELEMENTS = ['iframe', 'script']

export const usesKnownHtml = (text: string) => KNOWN_HTML_TAG.test(text)

/** Four leading spaces are not code in chat text: models indent prose. */
const NO_INDENTED_CODE = remarkDisableConstructs(['codeIndented'])

export function remarkPlugins(math: { on: boolean; singleDollar: boolean }): Pluggable[] {
  const plugins: Pluggable[] = [[remarkGfm, { singleTilde: false }], [remarkAlert], remarkCjkFriendly, NO_INDENTED_CODE]
  if (math.on) plugins.push([remarkMath, { singleDollarTextMath: math.singleDollar }])
  return plugins
}

export function rehypePlugins(options: {
  rawHtml: boolean
  headingPrefix: string
  math: MathEngine | null
}): Pluggable[] {
  const plugins: Pluggable[] = options.rawHtml ? [rehypeRaw, rehypeScalableSvg] : []
  plugins.push([rehypeHeadingIds, { prefix: options.headingPrefix }])
  if (options.math === 'KaTeX') plugins.push(rehypeKatex)
  if (options.math === 'MathJax') plugins.push(rehypeMathjax)
  return plugins
}

/** Inline PNG and JPEG data images are allowed; every other address goes through react-markdown's policy. */
export const linkPolicy = (url: string) =>
  url.startsWith('data:image/png') || url.startsWith('data:image/jpeg') ? url : defaultUrlTransform(url)
