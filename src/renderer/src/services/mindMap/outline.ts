/**
 * The compact text of a mind map that goes to the quick model: topics only (questions are counted),
 * each under a short ref (t1, t2, …) instead of its id. A large map is cut down to the roots plus the
 * parts most related to the question. Everything here is pure.
 */
import type { MindMapNodeRecord } from '@renderer/types/mindMap'

import { ancestorsOf, childrenOf, type MindMapIndex, rootsOf, walk } from './tree'

/** Short refs used in prompts, both ways. */
export interface OutlineRefs {
  refToId: Map<string, string>
  idToRef: Map<string, string>
  issued: { t: number; q: number }
}

export const emptyRefs = (): OutlineRefs => ({ refToId: new Map(), idToRef: new Map(), issued: { t: 0, q: 0 } })

function refFor(refs: OutlineRefs, prefix: 't' | 'q', id: string): string {
  const known = refs.idToRef.get(id)
  if (known) return known
  refs.issued[prefix] += 1
  const ref = `${prefix}${refs.issued[prefix]}`
  refs.refToId.set(ref, id)
  refs.idToRef.set(id, ref)
  return ref
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'how',
  'what',
  'why',
  'with',
  'can',
  'you',
  'are',
  'is',
  'to',
  'of',
  'in'
])

/** Words of Latin text and character pairs of CJK text, lower-cased. */
export function textTokens(text: string): Set<string> {
  const lower = String(text || '').toLowerCase()
  const tokens = new Set<string>()
  for (const word of lower.match(/[a-z0-9][a-z0-9+#-]*/g) ?? []) {
    if (word.length >= 2 && !STOP_WORDS.has(word)) tokens.add(word)
  }
  for (const run of lower.match(/[㐀-鿿豈-﫿]+/g) ?? []) {
    if (run.length === 1) tokens.add(run)
    for (let at = 0; at < run.length - 1; at += 1) tokens.add(run.slice(at, at + 2))
  }
  return tokens
}

const overlap = (left: Set<string>, right: Set<string>) => {
  let shared = 0
  for (const token of left) if (right.has(token)) shared += 1
  return shared
}

const isTopic = (node: MindMapNodeRecord) => node.kind === 'topic'

const questionLeavesOf = (index: MindMapIndex, id: string) =>
  childrenOf(index, id).filter((child) => child.kind === 'question')

/** How related each topic is to `text`: shared tokens with its title (double weight) and its question leaves. */
export function relatedness(index: MindMapIndex, text: string): Map<string, number> {
  const wanted = textTokens(text)
  const scores = new Map<string, number>()
  if (wanted.size === 0) return scores
  for (const { node } of walk(index)) {
    if (!isTopic(node)) continue
    const leaves = questionLeavesOf(index, node.id)
      .slice(-8)
      .map((leaf) => leaf.title)
      .join(' ')
    const score = overlap(wanted, textTokens(node.title)) * 2 + overlap(wanted, textTokens(leaves))
    if (score > 0) scores.set(node.id, score)
  }
  return scores
}

export interface PlacementOutline {
  text: string
  refs: OutlineRefs
  /** topics left out to stay under the cap */
  omitted: number
}

export interface OutlineLimits {
  maxLines?: number
  maxChars?: number
}

const DEFAULT_LIMITS: Required<OutlineLimits> = { maxLines: 160, maxChars: 5000 }

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/**
 * The topic outline for filing `question`. When every topic fits under the limits they are all
 * listed; otherwise the roots, then the topics most related to the question (with their ancestors
 * and child topics), then the first-level topics while room is left. Hidden topics are counted on a
 * "…" line under their parent.
 */
export function buildPlacementOutline(
  index: MindMapIndex,
  question: string,
  limits: OutlineLimits = {}
): PlacementOutline {
  const { maxLines, maxChars } = { ...DEFAULT_LIMITS, ...limits }
  const topics = walk(index).filter(({ node }) => isTopic(node))
  const lineOf = (node: MindMapNodeRecord, depth: number, ref: string) => {
    const filed = questionLeavesOf(index, node.id).length
    return `${'  '.repeat(depth)}${ref} ${oneLine(node.title)}${filed ? ` (${filed})` : ''}`
  }

  let chosen: Set<string>
  const fullSize = topics.reduce((size, { node, depth }) => size + lineOf(node, depth, 't000').length + 1, 0)
  if (topics.length <= maxLines && fullSize <= maxChars) {
    chosen = new Set(topics.map(({ node }) => node.id))
  } else {
    chosen = new Set()
    let lines = 0
    let chars = 0
    const depthOf = new Map(topics.map(({ node, depth }) => [node.id, depth]))
    const take = (node: MindMapNodeRecord) => {
      if (chosen.has(node.id) || !isTopic(node)) return true
      const cost = lineOf(node, depthOf.get(node.id) ?? 0, 't000').length + 1
      if (lines + 1 > maxLines || chars + cost > maxChars) return false
      chosen.add(node.id)
      lines += 1
      chars += cost
      return true
    }
    for (const root of rootsOf(index)) if (!take(root)) break
    const scores = relatedness(index, question)
    const ranked = [...scores.entries()].sort((left, right) => right[1] - left[1]).map(([id]) => id)
    outer: for (const id of ranked) {
      const node = index.byId.get(id)
      if (!node) continue
      for (const part of [...ancestorsOf(index, id), node, ...childrenOf(index, id).filter(isTopic)]) {
        if (!take(part)) break outer
      }
    }
    for (const root of rootsOf(index)) {
      for (const child of childrenOf(index, root.id).filter(isTopic)) if (!take(child)) break
    }
  }

  const refs = emptyRefs()
  const lines: string[] = []
  for (const { node, depth } of topics) {
    if (!chosen.has(node.id)) continue
    lines.push(lineOf(node, depth, refFor(refs, 't', node.id)))
    const hidden = childrenOf(index, node.id).filter((child) => isTopic(child) && !chosen.has(child.id)).length
    if (hidden > 0) lines.push(`${'  '.repeat(depth + 1)}… ${hidden} more`)
  }
  const hiddenRoots = rootsOf(index).filter((root) => isTopic(root) && !chosen.has(root.id)).length
  if (hiddenRoots > 0) lines.push(`… ${hiddenRoots} more roots`)
  return { text: lines.join('\n'), refs, omitted: topics.length - chosen.size }
}

const DAY_MS = 24 * 60 * 60 * 1000

/** "2026-11-02" */
const isoDay = (time: number) => new Date(time).toISOString().slice(0, 10)

export interface RestructureOutline {
  text: string
  refs: OutlineRefs
  omitted: number
}

/** Topics with more questions than this are offered for splitting (all their questions are listed). */
export const SPLIT_THRESHOLD = 12

/**
 * The outline the restructure sees: every topic with its question count, the day of its latest
 * question and a [locked] mark, then a few sample question titles (all of them, up to 30, for
 * topics big enough to split) under q refs.
 */
export function buildRestructureOutline(
  index: MindMapIndex,
  options: { maxChars?: number; samples?: number } = {}
): RestructureOutline {
  const maxChars = options.maxChars ?? 14000
  const samples = options.samples ?? 3
  const refs = emptyRefs()
  const lines: string[] = []
  let chars = 0
  let omitted = 0
  for (const { node, depth } of walk(index)) {
    if (!isTopic(node)) continue
    const leaves = questionLeavesOf(index, node.id)
    const latest = leaves.reduce((time, leaf) => Math.max(time, leaf.createdAt), 0)
    const shown = leaves.length > SPLIT_THRESHOLD ? leaves.slice(-30) : leaves.slice(-samples)
    const blockOf = (topicRef: string, leafRef: (id: string) => string) => [
      [
        `${'  '.repeat(depth)}${topicRef} ${oneLine(node.title)}`,
        leaves.length ? `(${leaves.length})` : '',
        latest ? `last ${isoDay(latest)}` : '',
        node.locked ? '[locked]' : ''
      ]
        .filter(Boolean)
        .join(' '),
      ...shown.map((leaf) => `${'  '.repeat(depth + 2)}${leafRef(leaf.id)} · ${oneLine(leaf.title)}`)
    ]
    const cost = blockOf('t000', () => 'q000').reduce((size, line) => size + line.length + 1, 0)
    if (chars + cost > maxChars) {
      omitted += 1
      continue
    }
    chars += cost
    lines.push(...blockOf(refFor(refs, 't', node.id), (id) => refFor(refs, 'q', id)))
  }
  if (omitted > 0) lines.push(`… ${omitted} more topics not shown`)
  return { text: lines.join('\n'), refs, omitted }
}

/** True when `time` is older than `days` days before `now`. */
export const olderThan = (time: number, days: number, now: number) => now - time > days * DAY_MS
