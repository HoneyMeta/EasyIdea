/**
 * Plain-text view of the document (paragraphs joined by "\n", deleted text excluded, atoms by their
 * display text) with position maps both ways, plus a content-based locator (exact, then loose
 * normalisation of whitespace, dashes and full-width brackets) that reports ambiguity.
 */
import type { Node as PMNode } from '@tiptap/pm/model'

export interface TextBlockEntry {
  paraId: string
  /** Position of the paragraph node. */
  pos: number
  /** Plain-text offset of the paragraph's first character. */
  offset: number
  text: string
  /** Document position of each character (length text.length + 1: the last is the end position). */
  map: number[]
  index: number
  inTable: boolean
  styleId?: string
}

export interface TextIndex {
  doc: PMNode
  text: string
  blocks: TextBlockEntry[]
}

const cache = new WeakMap<PMNode, TextIndex>()

export function getTextIndex(doc: PMNode): TextIndex {
  const cached = cache.get(doc)
  if (cached) return cached
  const blocks: TextBlockEntry[] = []
  let offset = 0
  const parts: string[] = []
  doc.descendants((node, pos, parent) => {
    if (node.type.name !== 'paragraph') return true
    let text = ''
    const map: number[] = []
    node.forEach((child, childOffset) => {
      const start = pos + 1 + childOffset
      if (child.marks.some((mark) => mark.type.name === 'deletion')) return
      if (child.isText) {
        const value = child.text ?? ''
        for (let i = 0; i < value.length; i++) map.push(start + i)
        text += value
        return
      }
      const leaf = child.type.spec.leafText ? child.type.spec.leafText(child) : ''
      for (let i = 0; i < leaf.length; i++) map.push(i === 0 ? start : start + 1)
      text += leaf
    })
    map.push(pos + node.nodeSize - 1)
    blocks.push({
      paraId: node.attrs.paraId ?? '',
      pos,
      offset,
      text,
      map,
      index: blocks.length,
      inTable: parent?.type.name === 'table_cell',
      styleId: node.attrs.props?.styleId
    })
    parts.push(text)
    offset += text.length + 1
    return false
  })
  const index = { doc, text: parts.join('\n'), blocks }
  cache.set(doc, index)
  return index
}

function blockAtOffset(index: TextIndex, offset: number): TextBlockEntry | null {
  let lo = 0
  let hi = index.blocks.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (index.blocks[mid].offset <= offset) lo = mid
    else hi = mid - 1
  }
  return index.blocks[lo] ?? null
}

export function offsetToPos(index: TextIndex, offset: number): number {
  const block = blockAtOffset(index, Math.max(0, offset))
  if (!block) return 1
  const local = Math.max(0, Math.min(block.text.length, offset - block.offset))
  return block.map[local]
}

export function blockAtPos(index: TextIndex, pos: number): TextBlockEntry | null {
  let lo = 0
  let hi = index.blocks.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (index.blocks[mid].pos <= pos) lo = mid
    else hi = mid - 1
  }
  return index.blocks[lo] ?? null
}

export function posToOffset(index: TextIndex, pos: number): number {
  const block = blockAtPos(index, pos)
  if (!block) return 0
  // first character whose position is >= pos
  let lo = 0
  let hi = block.map.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (block.map[mid] < pos) lo = mid + 1
    else hi = mid
  }
  return block.offset + Math.min(lo, block.text.length)
}

// ---------------------------------------------------------------------------- locator

const DASHES = /[‐-―−﹘﹣－]/g
const BRACKETS: Record<string, string> = {
  '（': '(',
  '）': ')',
  '［': '[',
  '］': ']',
  '【': '[',
  '】': ']',
  '｛': '{',
  '｝': '}'
}

/** Loose normalisation with a map from normalised index to original index. */
export function looseNormalize(value: string): { text: string; map: number[] } {
  let text = ''
  const map: number[] = []
  let lastSpace = false
  for (let i = 0; i < value.length; i++) {
    let ch = value[i]
    if (/\s| |　/.test(ch)) {
      if (lastSpace) continue
      ch = ' '
      lastSpace = true
    } else {
      lastSpace = false
      ch = BRACKETS[ch] ?? ch.replace(DASHES, '-')
    }
    text += ch
    map.push(i)
  }
  map.push(value.length)
  return { text, map }
}

export interface LocateResult {
  matches: Array<{ start: number; end: number }>
  mode: 'exact' | 'loose' | 'none'
}

function allIndexes(haystack: string, needle: string, limit = 50): number[] {
  const out: number[] = []
  if (!needle) return out
  let from = 0
  while (out.length < limit) {
    const found = haystack.indexOf(needle, from)
    if (found < 0) break
    out.push(found)
    from = found + 1
  }
  return out
}

export function locateText(index: TextIndex, query: string): LocateResult {
  const exact = allIndexes(index.text, query)
  if (exact.length) return { mode: 'exact', matches: exact.map((start) => ({ start, end: start + query.length })) }
  const hay = looseNormalize(index.text)
  const needle = looseNormalize(query.trim()).text
  const loose = allIndexes(hay.text, needle)
  if (loose.length) {
    return {
      mode: 'loose',
      matches: loose.map((start) => ({ start: hay.map[start], end: hay.map[start + needle.length - 1] + 1 }))
    }
  }
  return { mode: 'none', matches: [] }
}

/** Pick the match nearest to a range hint; null when ambiguous without a hint. */
export function pickMatch(
  result: LocateResult,
  hint?: { start: number; end: number }
): { start: number; end: number } | null {
  if (!result.matches.length) return null
  if (result.matches.length === 1) return result.matches[0]
  if (!hint) return null
  return result.matches.reduce((best, match) =>
    Math.abs(match.start - hint.start) < Math.abs(best.start - hint.start) ? match : best
  )
}
