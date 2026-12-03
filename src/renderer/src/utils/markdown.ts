/**
 * Helpers for the chat markdown renderer (react-markdown + remark/rehype).
 */
import type { Position } from 'unist'

/**
 * Depth-first search of React children for the first element carrying a
 * `data-citation` prop. Accepts a single child or an array; returns '' when
 * nothing is found.
 */
export const findCitationInChildren = (nodes: any): string => {
  if (!nodes) return ''
  const queue = Array.isArray(nodes) ? nodes : [nodes]
  for (const node of queue) {
    if (typeof node !== 'object' || !node?.props) continue
    const citation = node.props['data-citation']
    if (citation) return citation
    const nested = node.props.children ? findCitationInChildren(node.props.children) : ''
    if (nested) return nested
  }
  return ''
}

/** Quick pre-check: does the text contain a `\(...\)` or `\[...\]` pair at all? */
const HAS_LATEX_BRACKETS = /\\\(.*?\\\)|\\\[.*?\\\]/s

/** Code spans/blocks and markdown links, whose brackets must never be read as LaTeX. */
const CODE = /(```[\s\S]*?```|`[^`]*`)/g
const LINK = /\[([^[\]]*(?:\[[^\]]*\][^[\]]*)*)\]\([^)]*?\)/g

/** Placeholders use private-use characters so they cannot collide with real text. */
const placeholder = (index: number) => `${index}`
const PLACEHOLDER = /(\d+)/g
const HAS_PLACEHOLDER = /\d+/

/** A delimiter at `at` is escaped when an odd number of backslashes precede it. */
function isEscaped(text: string, at: number): boolean {
  let slashes = 0
  for (let k = at - 1; k >= 0 && text[k] === '\\'; k--) slashes++
  return slashes % 2 === 1
}

interface DelimitedSpan {
  before: string
  inner: string
  after: string
}

/**
 * Finds the first unescaped `open` that has a balanced, unescaped `close`
 * (nested pairs of the same kind are allowed inside). Openers without a
 * partner are skipped.
 */
function findBalanced(text: string, open: string, close: string): DelimitedSpan | null {
  for (let start = text.indexOf(open); start !== -1; start = text.indexOf(open, start + 1)) {
    if (isEscaped(text, start)) continue
    let depth = 1
    let at = start + open.length
    while (at <= text.length - close.length) {
      if (text.startsWith(open, at) && !isEscaped(text, at)) {
        depth++
        at += open.length
      } else if (text.startsWith(close, at) && !isEscaped(text, at)) {
        depth--
        if (depth === 0) {
          return {
            before: text.slice(0, start),
            inner: text.slice(start + open.length, at),
            after: text.slice(at + close.length)
          }
        }
        at += close.length
      } else {
        at++
      }
    }
  }
  return null
}

/** Rewrites every balanced `open...close` pair as `fence...fence`. */
function replaceDelimited(text: string, open: string, close: string, fence: string): string {
  let out = ''
  let rest = text
  for (let span = findBalanced(rest, open, close); span; span = findBalanced(rest, open, close)) {
    out += `${span.before}${fence}${span.inner}${fence}`
    rest = span.after
  }
  return out + rest
}

/**
 * Converts LaTeX bracket delimiters to the dollar syntax remark-math reads:
 * `\[...\]` becomes `$$...$$` and `\(...\)` becomes `$...$`. Code and links are
 * left alone, escaped delimiters (`\\[`) are ignored and nested pairs are
 * matched by balance.
 * @see https://github.com/remarkjs/remark-math/issues/39
 */
export const processLatexBrackets = (source: string) => {
  if (!HAS_LATEX_BRACKETS.test(source)) return source

  const shelved: string[] = []
  const shelve = (fragment: string) => placeholder(shelved.push(fragment) - 1)
  const masked = source.replace(CODE, shelve).replace(LINK, shelve)

  const converted = replaceDelimited(replaceDelimited(masked, '\\[', '\\]', '$$'), '\\(', '\\)', '$')

  // A shelved link may itself contain a shelved code span, so restore more than once (bounded,
  // in case the input already contained placeholder-like characters).
  let restored = converted
  for (let pass = 0; pass <= shelved.length && HAS_PLACEHOLDER.test(restored); pass++) {
    restored = restored.replace(PLACEHOLDER, (token, index) => shelved[Number(index)] ?? token)
  }
  return restored
}

/**
 * True while a fenced code block is still missing its closing fence (e.g.
 * during streaming). A node's position spans the fences while its value does
 * not, so a closed block is longer than value + info string + opening fence
 * and newlines (5 characters). The info string must not contain spaces.
 */
export const isOpenFenceBlock = (valueLength?: number, infoLength?: number, span?: Position): boolean => {
  const covered = (span?.end?.offset ?? 0) - (span?.start?.offset ?? 0)
  return covered <= (valueLength ?? 0) + (infoLength ?? 0) + 5
}

/** `![alt](data:image/...;base64,...)` with optional whitespace around and inside the data URL. */
const BASE64_IMAGE = /(!\[[^\]]*\]\()\s*data:image\/[\w+.-]+;base64\s*,[\w+/=]+(?:\s*[\w+/=]+)*\s*\)/gi

/** Replaces inline base64 images with `image_url` so the data is not sent to a model again. */
export const purifyMarkdownImages = (markdown: string): string => markdown.replace(BASE64_IMAGE, '$1image_url)')
