/**
 * Decoration-only plugins. None of them writes formatting into the document:
 * - numbering: list labels computed from numbering definitions (render existing numbering.xml)
 * - review: comment ranges and EasyIdea review-target overlays (kind colours, active state)
 * - find: search hits
 * - anchors: runtime selection anchors (`rsel-…`) mapped through every edit
 */
import type { Node as PMNode, Slice } from '@tiptap/pm/model'
import { type EditorState, Plugin, PluginKey, type Transaction } from '@tiptap/pm/state'
import { ReplaceStep } from '@tiptap/pm/transform'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

import type { NumberingLevelDef, ReviewTargetKind } from './engine/types'
import { cssText, runCss, type StyleContext } from './styleContext'
import { symbolFontChar, toChineseCount, toLetters, toRoman, twipsToPx } from './units'

// ---------------------------------------------------------------------------- helpers

/** True when the transaction only edited inline content inside single textblocks. */
export function isInlineOnlyChange(tr: Transaction): boolean {
  for (let index = 0; index < tr.steps.length; index++) {
    const step = tr.steps[index]
    if (!(step instanceof ReplaceStep)) return false
    const doc = tr.docs[index]
    const { from, to, slice } = step as unknown as { from: number; to: number; slice: Slice }
    if (slice.openStart > 0 || slice.openEnd > 0) return false
    let block = false
    slice.content.forEach((node) => {
      if (node.isBlock) block = true
    })
    if (block) return false
    const $from = doc.resolve(from)
    const $to = doc.resolve(to)
    if (!$from.sameParent($to) || !$from.parent.isTextblock) return false
  }
  return true
}

/** True when the step ranges (old doc) or inserted content contain a node matching `test`. */
export function touchesNodes(tr: Transaction, test: (node: PMNode) => boolean): boolean {
  for (let index = 0; index < tr.steps.length; index++) {
    const step = tr.steps[index] as unknown as { from?: number; to?: number; slice?: Slice }
    if (step.from === undefined || step.to === undefined) return true
    const doc = tr.docs[index]
    let hit = false
    if (step.to > step.from) {
      doc.nodesBetween(step.from, step.to, (node) => {
        if (hit) return false
        if (test(node)) hit = true
        return !hit
      })
    }
    step.slice?.content.descendants((node) => {
      if (hit) return false
      if (test(node)) hit = true
      return !hit
    })
    if (hit) return true
  }
  return false
}

// ---------------------------------------------------------------------------- numbering

export const numberingKey = new PluginKey<DecorationSet>('docx-numbering')

export function formatNumber(n: number, format: string): string {
  switch (format) {
    case 'decimal':
      return String(n)
    case 'decimalZero':
      return n < 10 ? `0${n}` : String(n)
    case 'lowerRoman':
      return toRoman(n).toLowerCase()
    case 'upperRoman':
      return toRoman(n)
    case 'lowerLetter':
      return toLetters(n).toLowerCase()
    case 'upperLetter':
      return toLetters(n)
    case 'chineseCounting':
    case 'chineseCountingThousand':
    case 'chineseLegalSimplified':
    case 'ideographTraditional':
    case 'taiwaneseCounting':
      return toChineseCount(n)
    case 'decimalEnclosedCircle':
    case 'decimalEnclosedCircleChinese':
      return n >= 1 && n <= 20 ? String.fromCharCode(0x2460 + n - 1) : `(${n})`
    case 'decimalEnclosedParen':
      return `(${n})`
    case 'ordinal':
      return `${n}.`
    case 'none':
      return ''
    default:
      return String(n)
  }
}

export interface NumberingLabelInfo {
  text: string
  level: NumberingLevelDef
}

/** Compute list labels for every numbered paragraph, in document order. */
export function computeNumberingLabels(doc: PMNode, styles: StyleContext): Map<number, NumberingLabelInfo> {
  const out = new Map<number, NumberingLabelInfo>()
  const counters = new Map<string, number[]>()
  doc.descendants((node, pos) => {
    if (node.type.name !== 'paragraph') return true
    const resolved = styles.resolveParagraph(node.attrs.props ?? {})
    const numbering = resolved.props.numbering
    if (!numbering || numbering.numId === '0') return false
    const instance = styles.numbering[numbering.numId]
    if (!instance) return false
    const ilvl = Math.max(0, Math.min(8, numbering.ilvl ?? 0))
    const level = instance.levels.find((lvl) => lvl.ilvl === ilvl)
    if (!level) return false
    const key = instance.abstractId || instance.numId
    let values = counters.get(key)
    if (!values) {
      values = instance.levels.map((lvl) => (instance.startOverrides?.[lvl.ilvl] ?? lvl.start) - 1)
      counters.set(key, values)
    }
    const startOf = (index: number): number =>
      instance.startOverrides?.[index] ?? instance.levels.find((lvl) => lvl.ilvl === index)?.start ?? 1
    values[ilvl] = (values[ilvl] ?? startOf(ilvl) - 1) + 1
    for (let deeper = ilvl + 1; deeper < 9; deeper++) values[deeper] = startOf(deeper) - 1
    let text: string
    if (level.format === 'bullet') {
      // Wingdings / Symbol bullets (U+F0xx or 0x20–0xFF in those fonts) → Unicode
      const font = level.marks?.fontAscii ?? level.marks?.fontHAnsi
      text = [...level.text].map((ch) => symbolFontChar(ch, font) ?? ch).join('') || '•'
    } else {
      text = level.text.replace(/%([1-9])/g, (_match, digit: string) => {
        const index = Number(digit) - 1
        const def = instance.levels.find((lvl) => lvl.ilvl === index)
        const value = values?.[index] ?? startOf(index)
        const format = level.isLegal ? 'decimal' : (def?.format ?? 'decimal')
        return formatNumber(Math.max(value, 0) || startOf(index), format)
      })
    }
    out.set(pos, { text, level })
    return false
  })
  return out
}

function numberingDecorations(doc: PMNode, styles: StyleContext): DecorationSet {
  const labels = computeNumberingLabels(doc, styles)
  const decorations: Decoration[] = []
  for (const [pos, info] of labels) {
    const hanging = info.level.indent?.hanging ? twipsToPx(info.level.indent.hanging) : 0
    const style = cssText({
      ...runCss(info.level.marks ?? {}),
      ...(info.level.suffix === 'nothing'
        ? {}
        : info.level.suffix === 'space'
          ? { 'padding-right': '0.3em' }
          : { 'min-width': `${Math.max(hanging, 8).toFixed(1)}px`, 'padding-right': '0.2em' })
    })
    decorations.push(
      Decoration.widget(
        pos + 1,
        () => {
          const span = document.createElement('span')
          span.className = 'docx-num-label'
          span.contentEditable = 'false'
          span.textContent = info.text
          span.setAttribute('style', style)
          return span
        },
        { side: -1, key: `num-${info.text}-${style}`, ignoreSelection: true, marks: [] }
      )
    )
  }
  return DecorationSet.create(doc, decorations)
}

export function numberingPlugin(styles: StyleContext): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: numberingKey,
    state: {
      init: (_config, state) => numberingDecorations(state.doc, styles),
      apply(tr, value, _old, state) {
        if (tr.getMeta(numberingKey)) return numberingDecorations(state.doc, styles)
        if (!tr.docChanged) return value
        if (isInlineOnlyChange(tr)) return value.map(tr.mapping, tr.doc)
        return numberingDecorations(state.doc, styles)
      }
    },
    props: { decorations: (state) => numberingKey.getState(state) }
  })
}

// ---------------------------------------------------------------------------- contextual spacing

export const contextualSpacingKey = new PluginKey<DecorationSet>('docx-contextual-spacing')

/**
 * w:contextualSpacing ("don't add space between paragraphs of the same style", set on List Paragraph
 * in Word's default template): such a paragraph drops its space before / after where the neighbouring
 * paragraph has the same style. Spacing is a margin (or padding when spacing adds up), so a node
 * decoration zeroes that side.
 */
export function contextualSpacingDecorations(doc: PMNode, styles: StyleContext): DecorationSet {
  const decorations: Decoration[] = []
  const zero = (node: PMNode, pos: number, side: 'top' | 'bottom'): void => {
    decorations.push(
      Decoration.node(pos, pos + node.nodeSize, { style: `margin-${side}:0;padding-${side}:0` }, { contextual: side })
    )
  }
  const visit = (parent: PMNode, start: number): void => {
    let prev: { node: PMNode; pos: number; style: string; contextual: boolean } | null = null
    parent.forEach((child, offset) => {
      const pos = start + offset
      if (child.type.name !== 'paragraph') {
        prev = null
        if (!child.isTextblock && !child.isAtom && child.childCount) visit(child, pos + 1)
        return
      }
      const props = child.attrs.props ?? {}
      const style = props.styleId ?? styles.defaultParagraphStyleId ?? ''
      const contextual = Boolean(styles.resolveParagraph(props).props.contextualSpacing)
      if (prev && prev.style === style) {
        if (prev.contextual) zero(prev.node, prev.pos, 'bottom')
        if (contextual) zero(child, pos, 'top')
      }
      prev = { node: child, pos, style, contextual }
    })
  }
  visit(doc, 0)
  return decorations.length ? DecorationSet.create(doc, decorations) : DecorationSet.empty
}

export function contextualSpacingPlugin(styles: StyleContext): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: contextualSpacingKey,
    state: {
      init: (_config, state) => contextualSpacingDecorations(state.doc, styles),
      apply(tr, value, _old, state) {
        if (tr.getMeta(contextualSpacingKey)) return contextualSpacingDecorations(state.doc, styles)
        if (!tr.docChanged) return value
        if (isInlineOnlyChange(tr)) return value.map(tr.mapping, tr.doc)
        return contextualSpacingDecorations(state.doc, styles)
      }
    },
    props: { decorations: (state) => contextualSpacingKey.getState(state) }
  })
}

// ---------------------------------------------------------------------------- CJK / Latin spacing

export const autospaceKey = new PluginKey<DecorationSet>('docx-autospace')

/** Ideographs, kana and hangul (not CJK punctuation). */
const IDEOGRAPH = /[⺀-⿿々-〇〡-〩〸-〼぀-ゟァ-ヺー-ヿ㄀-ㄯ㆐-ㇿ㐀-䶿一-鿿가-힯豈-﫿]/
const LATIN_LETTER = /[A-Za-zÀ-ɏͰ-ϿЀ-ӿ]/
const DIGIT = /[0-9]/

type CharClass = 'ideo' | 'latin' | 'digit' | null

function charClass(ch: string): CharClass {
  if (IDEOGRAPH.test(ch)) return 'ideo'
  if (LATIN_LETTER.test(ch)) return 'latin'
  if (DIGIT.test(ch)) return 'digit'
  return null
}

function autospaceInBlock(block: PMNode, start: number, styles: StyleContext, out: Decoration[]): void {
  const props = block.attrs.props ?? {}
  const resolved = styles.resolveParagraph(props).props
  const letters = resolved.autoSpaceDE !== false
  const digits = resolved.autoSpaceDN !== false
  if (!letters && !digits) return
  let prev: CharClass = null
  block.forEach((child, offset) => {
    if (!child.isText || !child.text) {
      prev = null // fields, math and other atoms get no extra space (as in Word)
      return
    }
    const text = child.text
    for (let i = 0; i < text.length; i++) {
      const kind = charClass(text[i])
      const other = prev === 'ideo' ? kind : kind === 'ideo' ? prev : null
      if (other && ((other === 'latin' && letters) || (other === 'digit' && digits))) {
        const pos = start + offset + i
        out.push(Decoration.inline(pos, pos + 1, { class: 'docx-autospace' }))
      }
      prev = kind
    }
  })
}

/**
 * Word's w:autoSpaceDE / w:autoSpaceDN (on unless a paragraph turns them off): a quarter em between
 * CJK characters and Latin letters / digits, none around punctuation or math (measured in Word). The
 * browser's text-autospace is narrower and also spaces ASCII punctuation, so this marks the character
 * after each such boundary instead (CSS adds the space before it).
 */
export function autospaceDecorations(doc: PMNode, styles: StyleContext): DecorationSet {
  const out: Decoration[] = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    autospaceInBlock(node, pos + 1, styles, out)
    return false
  })
  return out.length ? DecorationSet.create(doc, out) : DecorationSet.empty
}

export function autospacePlugin(styles: StyleContext): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: autospaceKey,
    state: {
      init: (_config, state) => autospaceDecorations(state.doc, styles),
      apply(tr, value, _old, state) {
        if (tr.getMeta(autospaceKey)) return autospaceDecorations(state.doc, styles)
        if (!tr.docChanged) return value
        if (!isInlineOnlyChange(tr)) return autospaceDecorations(state.doc, styles)
        // typing: redo only the textblocks the steps touched
        let set = value.map(tr.mapping, tr.doc)
        const blocks = new Map<number, PMNode>()
        tr.mapping.maps.forEach((map, index) => {
          map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
            const rest = tr.mapping.slice(index + 1)
            const from = rest.map(newStart, -1)
            const to = rest.map(newEnd, 1)
            for (const pos of [from, to]) {
              const $pos = tr.doc.resolve(Math.min(pos, tr.doc.content.size))
              if ($pos.parent.isTextblock) blocks.set($pos.before(), $pos.parent)
            }
          })
        })
        for (const [before, block] of blocks) {
          set = set.remove(set.find(before + 1, before + block.nodeSize - 1))
          const fresh: Decoration[] = []
          autospaceInBlock(block, before + 1, styles, fresh)
          set = set.add(tr.doc, fresh)
        }
        return set
      }
    },
    props: { decorations: (state) => autospaceKey.getState(state) }
  })
}

// ---------------------------------------------------------------------------- review overlay

export interface ReviewTargetOverlay {
  id: string
  kind: ReviewTargetKind
  commentId?: string
  anchorId?: string
  status: string
  open: boolean
}

export interface ReviewState {
  decorations: DecorationSet
  /** commentId → [from, to] (from the range markers). */
  ranges: Map<string, { from: number; to: number }>
  targets: ReviewTargetOverlay[]
  activeCommentId: string | null
  activeTargetId: string | null
  showComments: boolean
}

export const reviewKey = new PluginKey<ReviewState>('docx-review')

export function collectCommentRanges(doc: PMNode): Map<string, { from: number; to: number }> {
  const starts = new Map<string, number>()
  const ranges = new Map<string, { from: number; to: number }>()
  doc.descendants((node, pos) => {
    if (node.type.name !== 'docx_marker') return !node.isInline
    const commentId = node.attrs.data?.commentId as string | undefined
    if (!commentId) return false
    if (node.attrs.kind === 'commentStart') starts.set(commentId, pos)
    else if (node.attrs.kind === 'commentEnd') {
      ranges.set(commentId, { from: starts.get(commentId) ?? pos, to: pos + 1 })
    } else if (node.attrs.kind === 'commentRef' && !ranges.has(commentId)) {
      ranges.set(commentId, { from: starts.get(commentId) ?? pos, to: pos + 1 })
    }
    return false
  })
  for (const [commentId, from] of starts) if (!ranges.has(commentId)) ranges.set(commentId, { from, to: from + 1 })
  return ranges
}

function reviewDecorations(
  doc: PMNode,
  ranges: Map<string, { from: number; to: number }>,
  targets: ReviewTargetOverlay[],
  anchors: Map<string, { from: number; to: number }>,
  activeCommentId: string | null,
  activeTargetId: string | null,
  showComments: boolean
): DecorationSet {
  const decorations: Decoration[] = []
  const targetByComment = new Map<string, ReviewTargetOverlay>()
  for (const target of targets) if (target.commentId && target.open) targetByComment.set(target.commentId, target)
  for (const [commentId, range] of ranges) {
    if (range.to <= range.from + 1) continue
    const target = targetByComment.get(commentId)
    if (!showComments && !target) continue
    const active = commentId === activeCommentId || (target && target.id === activeTargetId)
    const classes = ['docx-comment-range']
    if (target) classes.push(`docx-target-${target.kind}`)
    if (active) classes.push('is-active')
    decorations.push(
      Decoration.inline(
        range.from,
        range.to,
        { class: classes.join(' '), 'data-comment-id': commentId },
        { inclusiveEnd: false }
      )
    )
  }
  // targets anchored by runtime selection anchors (no comment)
  for (const target of targets) {
    if (!target.open || target.commentId || !target.anchorId) continue
    const range = anchors.get(target.anchorId)
    if (!range || range.to <= range.from) continue
    const classes = ['docx-target-range', `docx-target-${target.kind}`]
    if (target.id === activeTargetId) classes.push('is-active')
    decorations.push(Decoration.inline(range.from, range.to, { class: classes.join(' '), 'data-target-id': target.id }))
  }
  return DecorationSet.create(doc, decorations)
}

export function reviewPlugin(): Plugin<ReviewState> {
  const rebuild = (state: EditorState, value: Omit<ReviewState, 'decorations'>): ReviewState => ({
    ...value,
    decorations: reviewDecorations(
      state.doc,
      value.ranges,
      value.targets,
      anchorsKey.getState(state)?.anchors ?? new Map(),
      value.activeCommentId,
      value.activeTargetId,
      value.showComments
    )
  })
  return new Plugin<ReviewState>({
    key: reviewKey,
    state: {
      init: (_config, state) =>
        rebuild(state, {
          ranges: collectCommentRanges(state.doc),
          targets: [],
          activeCommentId: null,
          activeTargetId: null,
          showComments: true
        }),
      apply(tr, value, _old, state) {
        const meta = tr.getMeta(reviewKey) as Partial<Omit<ReviewState, 'decorations' | 'ranges'>> | undefined
        let next: Omit<ReviewState, 'decorations'> = value
        let dirty = false
        if (meta) {
          next = { ...next, ...meta }
          dirty = true
        }
        if (tr.docChanged) {
          const markers = touchesNodes(tr, (node) => node.type.name === 'docx_marker')
          const ranges = markers
            ? collectCommentRanges(state.doc)
            : new Map(
                [...next.ranges].map(([id, range]) => [
                  id,
                  { from: tr.mapping.map(range.from, 1), to: tr.mapping.map(range.to, -1) }
                ])
              )
          next = { ...next, ranges }
          dirty = true
        }
        if (tr.getMeta(anchorsKey)) dirty = true
        return dirty ? rebuild(state, next) : value
      }
    },
    props: { decorations: (state) => reviewKey.getState(state)?.decorations }
  })
}

// ---------------------------------------------------------------------------- find

export interface FindOptions {
  caseSensitive?: boolean
  wholeWord?: boolean
  regex?: boolean
}

export interface FindState {
  query: string
  options: FindOptions
  matches: Array<{ from: number; to: number }>
  current: number
  decorations: DecorationSet
}

export const findKey = new PluginKey<FindState>('docx-find')

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function buildFindRegExp(query: string, options: FindOptions): RegExp | null {
  if (!query) return null
  let source = options.regex ? query : escapeRegExp(query)
  if (options.wholeWord) source = `(?<![\\p{L}\\p{N}_])${source}(?![\\p{L}\\p{N}_])`
  try {
    return new RegExp(source, `gu${options.caseSensitive ? '' : 'i'}`)
  } catch {
    return null
  }
}

/** Matches inside textblocks; atoms break matches; deleted (tracked) text is skipped. */
export function findMatches(doc: PMNode, query: string, options: FindOptions): Array<{ from: number; to: number }> {
  const re = buildFindRegExp(query, options)
  if (!re) return []
  const out: Array<{ from: number; to: number }> = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    let text = ''
    const map: number[] = []
    node.forEach((child, offset) => {
      const start = pos + 1 + offset
      if (child.isText && !child.marks.some((mark) => mark.type.name === 'deletion')) {
        const value = child.text ?? ''
        for (let i = 0; i < value.length; i++) map.push(start + i)
        text += value
      } else {
        map.push(start)
        text += '￼'
      }
    })
    if (!text) return false
    re.lastIndex = 0
    for (let match = re.exec(text); match; match = re.exec(text)) {
      if (!match[0].length) {
        re.lastIndex++
        continue
      }
      const from = map[match.index]
      const to = map[match.index + match[0].length - 1] + 1
      if (!match[0].includes('￼')) out.push({ from, to })
      if (out.length > 5000) return false
    }
    return false
  })
  return out
}

function findDecorations(doc: PMNode, matches: Array<{ from: number; to: number }>, current: number): DecorationSet {
  return DecorationSet.create(
    doc,
    matches.map((match, index) =>
      Decoration.inline(match.from, match.to, {
        class: index === current ? 'docx-find-hit is-current' : 'docx-find-hit'
      })
    )
  )
}

export function findPlugin(): Plugin<FindState> {
  return new Plugin<FindState>({
    key: findKey,
    state: {
      init: () => ({ query: '', options: {}, matches: [], current: -1, decorations: DecorationSet.empty }),
      apply(tr, value, _old, state) {
        const meta = tr.getMeta(findKey) as Partial<Pick<FindState, 'query' | 'options' | 'current'>> | undefined
        if (meta) {
          const query = meta.query ?? value.query
          const options = meta.options ?? value.options
          const matches =
            meta.query !== undefined || meta.options !== undefined || tr.docChanged
              ? findMatches(state.doc, query, options)
              : value.matches
          const current = Math.min(meta.current ?? (matches.length ? 0 : -1), matches.length - 1)
          return { query, options, matches, current, decorations: findDecorations(state.doc, matches, current) }
        }
        if (!tr.docChanged || !value.query) return value
        const matches = findMatches(state.doc, value.query, value.options)
        const current = Math.min(value.current, matches.length - 1)
        return { ...value, matches, current, decorations: findDecorations(state.doc, matches, current) }
      }
    },
    props: { decorations: (state) => findKey.getState(state)?.decorations }
  })
}

// ---------------------------------------------------------------------------- runtime anchors

export interface AnchorsState {
  anchors: Map<string, { from: number; to: number }>
}

export const anchorsKey = new PluginKey<AnchorsState>('docx-anchors')

export type AnchorsMeta =
  | { type: 'add'; id: string; from: number; to: number }
  | { type: 'remove'; id: string }
  | { type: 'clear' }

const MAX_ANCHORS = 2000

export function anchorsPlugin(): Plugin<AnchorsState> {
  return new Plugin<AnchorsState>({
    key: anchorsKey,
    state: {
      init: () => ({ anchors: new Map() }),
      apply(tr, value) {
        const meta = tr.getMeta(anchorsKey) as AnchorsMeta | undefined
        let anchors = value.anchors
        if (tr.docChanged && anchors.size) {
          const mapped = new Map<string, { from: number; to: number }>()
          for (const [id, range] of anchors) {
            const from = tr.mapping.mapResult(range.from, 1)
            const to = tr.mapping.mapResult(range.to, -1)
            if (from.deletedAfter && to.deletedBefore && to.pos <= from.pos) continue
            mapped.set(id, { from: from.pos, to: Math.max(from.pos, to.pos) })
          }
          anchors = mapped
        }
        if (meta) {
          anchors = new Map(anchors)
          if (meta.type === 'add') {
            anchors.set(meta.id, { from: meta.from, to: meta.to })
            if (anchors.size > MAX_ANCHORS) anchors.delete(anchors.keys().next().value as string)
          } else if (meta.type === 'remove') anchors.delete(meta.id)
          else anchors.clear()
        }
        return anchors === value.anchors ? value : { anchors }
      }
    }
  })
}

let anchorCounter = 0
export function newAnchorId(prefix = 'rsel'): string {
  anchorCounter = (anchorCounter + 1) % 0xffff
  return `${prefix}-${Date.now().toString(36)}-${anchorCounter.toString(36)}${Math.random().toString(36).slice(2, 6)}`
}
