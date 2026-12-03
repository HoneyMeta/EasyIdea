/**
 * Paragraph text layout: maps the visible text of a paragraph to the DOM nodes that produce it.
 *
 * Visible text rules (shared by getPlainText, getStructure and every text edit):
 * - `w:t` text of runs, including runs inside hyperlinks, smart tags, inline content controls,
 *   simple fields (cached result), complex field *results* and `w:ins` / `w:moveTo`.
 * - Excluded: `w:del` / `w:moveFrom` content, `w:delText`, field instructions.
 * - Single-character atoms: `w:tab`/`w:ptab` → "\t", `w:br`/`w:cr` → "\n",
 *   `w:noBreakHyphen` → U+2011, `w:softHyphen` → U+00AD, `w:sym` → its code point.
 * - Inline drawings / pictures / embedded objects → U+FFFC (one char, protected).
 * - Math (`m:oMath`, `m:oMathPara`) → linear text (protected).
 * - Zero-width: bookmarks, comment ranges/references, note references, proofErr, field chars...
 *
 * Protected spans: field results (simple or complex), math, drawings. Text edits may not cut
 * through them; deleting a whole span is only allowed when explicitly requested.
 */
import { ommlToLinear } from './math/linear'
import type { FieldFrameState } from './model'
import { isDrawingLike } from './model'
import { type Element, isM, isW, wAttr } from './xml'

export const OBJECT_CHAR = '￼'

export type SegKind = 'text' | 'atom' | 'object' | 'math'

export interface Seg {
  kind: SegKind
  start: number
  end: number
  /** w:t element, atom element (w:tab ...), drawing element, or m:oMath/m:oMathPara. */
  node: Element
  /** Enclosing w:r (null for math). */
  run: Element | null
  /** Protected span index or -1. */
  span: number
}

export type ProtectedKind = 'field' | 'fieldSimple' | 'math' | 'object'

export interface ProtectedSpan {
  kind: ProtectedKind
  start: number
  end: number
  instr?: string
  /** Elements to remove/wrap when the whole construct is deleted; null = cannot be deleted (spans paragraphs). */
  members: Element[] | null
  /** Element representing the construct (fldSimple / math / drawing / first field run). */
  node: Element | null
}

export interface Marker {
  kind:
    | 'commentRangeStart'
    | 'commentRangeEnd'
    | 'commentReference'
    | 'bookmarkStart'
    | 'bookmarkEnd'
    | 'footnoteReference'
    | 'endnoteReference'
  id: string
  name?: string
  offset: number
  node: Element
}

export interface FieldInfo {
  kind: 'complex' | 'simple'
  instr: string
  start: number
  end: number
  /** Field began in an earlier paragraph / ends in a later one. */
  continuesFromPrevious: boolean
  continuesToNext: boolean
}

export interface ParagraphLayout {
  el: Element
  text: string
  segs: Seg[]
  spans: ProtectedSpan[]
  markers: Marker[]
  fields: FieldInfo[]
  fieldsOut: FieldFrameState[]
  /** Text of tracked deletions in this paragraph (for diagnostics/listing). */
  deletedText: string
}

interface Frame extends FieldFrameState {
  span: number
  field: number
  startedHere: boolean
}

const RUN_WRAPPERS = new Set(['hyperlink', 'smartTag', 'customXml', 'dir', 'bdo', 'ins', 'moveTo'])
const DELETED_WRAPPERS = new Set(['del', 'moveFrom'])
const MARKER_KINDS = new Set(['commentRangeStart', 'commentRangeEnd', 'bookmarkStart', 'bookmarkEnd'])

function symChar(el: Element): string {
  const code = Number.parseInt(wAttr(el, 'char') || '', 16)
  if (!Number.isFinite(code) || code <= 0) return '�'
  try {
    return String.fromCodePoint(code)
  } catch {
    return '�'
  }
}

export function computeLayout(paragraph: Element, fieldsIn: FieldFrameState[] = []): ParagraphLayout {
  const parts: string[] = []
  let offset = 0
  let deletedText = ''
  const segs: Seg[] = []
  const spans: ProtectedSpan[] = []
  const markers: Marker[] = []
  const fields: FieldInfo[] = []
  const stack: Frame[] = []

  // Fields open at paragraph start: one protected span from 0 (cannot be deleted from here).
  if (fieldsIn.length > 0) {
    spans.push({ kind: 'field', start: 0, end: -1, instr: fieldsIn[0].instr, members: null, node: null })
    fields.push({
      kind: 'complex',
      instr: fieldsIn[0].instr.trim(),
      start: 0,
      end: -1,
      continuesFromPrevious: true,
      continuesToNext: false
    })
    for (const frame of fieldsIn) {
      stack.push({ ...frame, span: 0, field: 0, startedHere: false })
    }
  }

  let simpleFieldSpan = -1

  const currentSpan = (): number => (stack.length ? stack[0].span : simpleFieldSpan)
  const visible = (): boolean => stack.every((frame) => frame.phase === 'result')

  const push = (kind: SegKind, text: string, node: Element, run: Element | null, spanOverride?: number): void => {
    if (!text) return
    const start = offset
    offset += text.length
    parts.push(text)
    segs.push({ kind, start, end: offset, node, run, span: spanOverride ?? currentSpan() })
  }

  const memberRun = (run: Element): void => {
    if (stack.length && stack[0].startedHere) {
      const members = spans[stack[0].span].members
      if (members && members[members.length - 1] !== run) members.push(run)
    }
  }

  const visitRun = (run: Element, deleted: boolean): void => {
    let memberAdded = false
    const addMember = () => {
      if (!memberAdded) {
        memberRun(run)
        memberAdded = true
      }
    }
    if (stack.length) addMember()
    for (let child = run.firstChild; child; child = child.nextSibling) {
      if (child.nodeType !== 1) continue
      const el = child as Element
      if (!isW(el)) {
        if (!deleted && visible() && isDrawingLike(el)) pushObject(el, run)
        continue
      }
      const local = el.localName as string
      switch (local) {
        case 'rPr':
          break
        case 'fldChar': {
          const type = wAttr(el, 'fldCharType')
          if (type === 'begin') {
            if (stack.length === 0) {
              spans.push({ kind: 'field', start: offset, end: -1, instr: '', members: [], node: run })
              fields.push({
                kind: 'complex',
                instr: '',
                start: offset,
                end: -1,
                continuesFromPrevious: false,
                continuesToNext: false
              })
              stack.push({
                phase: 'instr',
                instr: '',
                span: spans.length - 1,
                field: fields.length - 1,
                startedHere: true
              })
              addMember()
            } else {
              stack.push({ phase: 'instr', instr: '', span: stack[0].span, field: stack[0].field, startedHere: true })
            }
          } else if (type === 'separate') {
            if (stack.length) stack[stack.length - 1].phase = 'result'
          } else if (type === 'end') {
            if (stack.length) {
              const frame = stack.pop() as Frame
              if (stack.length === 0) {
                const span = spans[frame.span]
                span.end = offset
                if (!frame.startedHere) span.members = null
                const field = fields[frame.field]
                field.end = offset
              }
            }
          }
          break
        }
        case 'instrText':
        case 'delInstrText':
          if (stack.length) {
            const text = el.textContent || ''
            stack[stack.length - 1].instr += text
            if (stack.length === 1) {
              spans[stack[0].span].instr = (spans[stack[0].span].instr || '') + text
              fields[stack[0].field].instr = (fields[stack[0].field].instr + text).trimStart()
            }
          }
          break
        case 't':
          if (deleted) deletedText += el.textContent || ''
          else if (visible()) push('text', el.textContent || '', el, run)
          break
        case 'delText':
          deletedText += el.textContent || ''
          break
        case 'tab':
        case 'ptab':
          if (!deleted && visible()) push('atom', '\t', el, run)
          break
        case 'br':
        case 'cr':
          if (!deleted && visible()) push('atom', '\n', el, run)
          break
        case 'noBreakHyphen':
          if (!deleted && visible()) push('atom', '‑', el, run)
          break
        case 'softHyphen':
          if (!deleted && visible()) push('atom', '­', el, run)
          break
        case 'sym':
          if (!deleted && visible()) push('atom', symChar(el), el, run)
          break
        case 'footnoteReference':
        case 'endnoteReference':
        case 'commentReference':
          if (!deleted) markers.push({ kind: local, id: wAttr(el, 'id') || '', offset, node: el })
          break
        default:
          if (!deleted && visible() && isDrawingLike(el)) pushObject(el, run)
          break
      }
    }
  }

  const pushObject = (el: Element, run: Element): void => {
    if (currentSpan() >= 0) {
      push('object', OBJECT_CHAR, el, run)
      return
    }
    spans.push({ kind: 'object', start: offset, end: offset + 1, members: [el], node: el })
    push('object', OBJECT_CHAR, el, run, spans.length - 1)
  }

  const visitContainer = (container: Element, deleted: boolean): void => {
    for (let child = container.firstChild; child; child = child.nextSibling) {
      if (child.nodeType !== 1) continue
      const el = child as Element
      if (isM(el, 'oMath') || isM(el, 'oMathPara')) {
        if (deleted || !visible()) continue
        const text = ommlToLinear(el) || OBJECT_CHAR
        if (currentSpan() >= 0) push('math', text, el, null)
        else {
          spans.push({ kind: 'math', start: offset, end: offset + text.length, members: [el], node: el })
          push('math', text, el, null, spans.length - 1)
        }
        continue
      }
      if (!isW(el)) continue
      const local = el.localName as string
      if (local === 'r') {
        visitRun(el, deleted)
      } else if (RUN_WRAPPERS.has(local)) {
        visitContainer(el, deleted)
      } else if (DELETED_WRAPPERS.has(local)) {
        visitContainer(el, true)
      } else if (local === 'sdt') {
        for (let sdtChild = el.firstChild; sdtChild; sdtChild = sdtChild.nextSibling) {
          if (isW(sdtChild, 'sdtContent')) visitContainer(sdtChild, deleted)
        }
      } else if (local === 'fldSimple') {
        const outer = currentSpan() >= 0
        if (!outer && !deleted) {
          spans.push({
            kind: 'fieldSimple',
            start: offset,
            end: -1,
            instr: wAttr(el, 'instr') || '',
            members: [el],
            node: el
          })
          simpleFieldSpan = spans.length - 1
          const fieldIndex = fields.length
          fields.push({
            kind: 'simple',
            instr: (wAttr(el, 'instr') || '').trim(),
            start: offset,
            end: -1,
            continuesFromPrevious: false,
            continuesToNext: false
          })
          visitContainer(el, deleted)
          spans[simpleFieldSpan].end = offset
          fields[fieldIndex].end = offset
          simpleFieldSpan = -1
        } else {
          visitContainer(el, deleted)
        }
      } else if (MARKER_KINDS.has(local)) {
        if (!deleted) {
          markers.push({
            kind: local as Marker['kind'],
            id: wAttr(el, 'id') || '',
            name: local === 'bookmarkStart' ? wAttr(el, 'name') || undefined : undefined,
            offset,
            node: el
          })
        }
      }
    }
  }

  visitContainer(paragraph, false)

  // Close fields still open at paragraph end: they continue in the next paragraph.
  if (stack.length) {
    const span = spans[stack[0].span]
    span.end = offset
    span.members = null
    fields[stack[0].field].end = offset
    fields[stack[0].field].continuesToNext = true
  }
  for (const span of spans) if (span.end < 0) span.end = offset
  for (const field of fields) field.instr = field.instr.trim()

  return {
    el: paragraph,
    text: parts.join(''),
    segs,
    spans,
    markers,
    fields,
    fieldsOut: stack.map((frame) => ({ phase: frame.phase, instr: frame.instr })),
    deletedText
  }
}

/** Fast 53-bit string hash (cyrb53), hex encoded. */
export function hashText(text: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed
  let h2 = 0x41c6ce57 ^ seed
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0')
}
