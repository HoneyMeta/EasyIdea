/**
 * OMML (ECMA-376 Part 1 §22.1) → Presentation MathML, so existing equations can be rendered
 * natively (MathML / KaTeX-compatible markup) instead of as linear text.
 *
 * Covered: runs (letters → mi, digits → mn, other characters → mo; m:sty p / m:nor → normal
 * variant or mtext), fractions (bar / noBar / linear / skewed), scripts (sSub, sSup, sSubSup, sPre),
 * radicals, n-ary operators (limLoc, subHide/supHide), delimiters (begChr/endChr/sepChr), matrices,
 * equation arrays, functions, accents, bars, group characters, lower/upper limits, boxes,
 * phantoms, oMathPara (several equations → one row per equation). Tracked deletions inside math
 * are skipped; unknown elements contribute their children.
 */
import type { Element } from '../xml'
import { childM, elementChildren, escapeXmlText, isM, isNs, isW, NS, nsAttr } from '../xml'

const NARY_INTEGRALS = new Set(['∫', '∬', '∭', '∮', '∯', '∰', '∱', '∲', '∳'])

function mVal(el: Element | null): string | null {
  if (!el) return null
  return nsAttr(el, NS.m, 'val') ?? nsAttr(el, NS.mStrict, 'val')
}

function prop(el: Element, prName: string, name: string): Element | null {
  const pr = childM(el, prName)
  return pr ? childM(pr, name) : null
}

function propVal(el: Element, prName: string, name: string): string | undefined {
  const p = prop(el, prName, name)
  if (!p) return undefined
  return mVal(p) ?? ''
}

function propOn(el: Element, prName: string, name: string): boolean {
  const p = prop(el, prName, name)
  if (!p) return false
  const val = mVal(p)
  return val === null || !['0', 'false', 'off'].includes(val)
}

const esc = escapeXmlText

/** Number of top-level elements in a MathML fragment (one run can yield several tokens). */
function topLevelCount(xml: string): number {
  let depth = 0
  let count = 0
  for (const match of xml.matchAll(/<(\/?)[a-zA-Z][^>]*?(\/?)>/g)) {
    if (match[1]) depth--
    else if (match[2]) {
      if (depth === 0) count++
    } else {
      if (depth === 0) count++
      depth++
    }
  }
  return count
}

/** Exactly one MathML element: script, fraction, root and under/over arguments must be one child. */
function single(xml: string): string {
  if (!xml) return '<mrow></mrow>'
  return topLevelCount(xml) === 1 ? xml : `<mrow>${xml}</mrow>`
}

function row(parts: string[]): string {
  const content = parts.filter(Boolean)
  if (content.length === 1) return content[0]
  return `<mrow>${content.join('')}</mrow>`
}

function arg(el: Element | null): string {
  if (!el) return '<mrow></mrow>'
  return single(children(el))
}

function children(el: Element): string {
  const parts: string[] = []
  for (const child of elementChildren(el)) {
    if (child.localName?.endsWith('Pr')) continue
    parts.push(convert(child))
  }
  return row(parts)
}

/** Function names Word's math sets upright (its "math autocorrect" recognized functions). */
const FUNCTION_NAMES = new Set([
  'sin',
  'cos',
  'tan',
  'cot',
  'sec',
  'csc',
  'sinh',
  'cosh',
  'tanh',
  'coth',
  'arcsin',
  'arccos',
  'arctan',
  'log',
  'ln',
  'lg',
  'exp',
  'lim',
  'max',
  'min',
  'sup',
  'inf',
  'det',
  'dim',
  'arg',
  'deg',
  'gcd',
  'mod',
  'Pr',
  'ker',
  'hom'
])

const BRACKETS = new Set(['(', ')', '[', ']', '{', '}', '|', '‖', '⟨', '⟩', '⌈', '⌉', '⌊', '⌋'])

function tokenize(text: string, plain: boolean, normalText: boolean): string {
  if (normalText) return `<mtext>${esc(text)}</mtext>`
  const parts: string[] = []
  const re = /(\d+(?:\.\d+)?)|(\p{L}+)|(\s+)|([\s\S])/gu
  for (const match of text.matchAll(re)) {
    if (match[1]) parts.push(`<mn>${match[1]}</mn>`)
    else if (match[2]) {
      const word = match[2]
      if (plain || FUNCTION_NAMES.has(word)) {
        // plain style and function names are one upright identifier
        parts.push(`<mi mathvariant="normal">${esc(word)}</mi>`)
      } else {
        // Word sets every letter of other math text as an italic variable (Convlocal → 𝐶𝑜𝑛𝑣𝑙𝑜𝑐𝑎𝑙)
        for (const letter of word) parts.push(`<mi>${esc(letter)}</mi>`)
      }
    } else if (match[3]) parts.push('<mspace width="0.25em"></mspace>')
    else if (BRACKETS.has(match[4])) {
      // brackets typed as text keep their size in Word (only m:d delimiters grow with the content)
      parts.push(`<mo stretchy="false">${esc(match[4])}</mo>`)
    } else parts.push(`<mo>${esc(match[4])}</mo>`)
  }
  return parts.join('')
}

function runText(r: Element): string {
  let text = ''
  for (const child of elementChildren(r)) {
    if (isM(child, 't') || isW(child, 't')) text += child.textContent || ''
  }
  return text
}

function convertRun(r: Element): string {
  const rPr = childM(r, 'rPr')
  const sty = rPr ? mVal(childM(rPr, 'sty')) : null
  const nor = rPr ? !!childM(rPr, 'nor') : false
  const text = runText(r)
  if (!text) return ''
  const plain = sty === 'p' || sty === 'b'
  let out = tokenize(text, plain, nor)
  if (sty === 'b' || sty === 'bi') out = `<mstyle mathvariant="${sty === 'b' ? 'bold' : 'bold-italic'}">${out}</mstyle>`
  return out
}

/** Ceiling/floor brackets: Chromium's stretched form of these looks like [ ] around short content. */
const CORNER_FENCES = new Set(['⌈', '⌉', '⌊', '⌋'])
const TALL_CONTENT = /<(mfrac|munderover|munder|mover|mtable|msqrt|mroot)\b/

function fence(ch: string | undefined, fallback: string, grow: boolean, inner: string): string {
  const value = ch === undefined ? fallback : ch
  if (!value) return ''
  const stretchy = grow && (!CORNER_FENCES.has(value) || TALL_CONTENT.test(inner))
  return `<mo fence="true" stretchy="${stretchy}">${esc(value)}</mo>`
}

function convert(el: Element): string {
  if (isW(el)) {
    if (el.localName === 'del' || el.localName === 'moveFrom') return ''
    if (el.localName === 'r') return `<mtext>${esc(runText(el))}</mtext>`
    return children(el)
  }
  if (isNs(el, NS.mc)) {
    const branch = elementChildren(el)[0]
    return branch ? children(branch) : ''
  }
  if (!isM(el)) return ''
  switch (el.localName) {
    case 'oMathPara': {
      const maths = elementChildren(el).filter((child) => isM(child, 'oMath'))
      if (maths.length <= 1) return maths[0] ? children(maths[0]) : ''
      return `<mtable>${maths.map((m) => `<mtr><mtd>${children(m)}</mtd></mtr>`).join('')}</mtable>`
    }
    case 'oMath':
    case 'e':
    case 'num':
    case 'den':
    case 'sub':
    case 'sup':
    case 'deg':
    case 'lim':
    case 'fName':
      return children(el)
    case 'r':
      return convertRun(el)
    case 'f': {
      const type = propVal(el, 'fPr', 'type')
      const num = arg(childM(el, 'num'))
      const den = arg(childM(el, 'den'))
      if (type === 'lin') return `<mrow>${num}<mo>/</mo>${den}</mrow>`
      if (type === 'noBar') return `<mfrac linethickness="0">${num}${den}</mfrac>`
      if (type === 'skw') return `<mfrac bevelled="true">${num}${den}</mfrac>`
      return `<mfrac>${num}${den}</mfrac>`
    }
    case 'sSub':
      return `<msub>${arg(childM(el, 'e'))}${arg(childM(el, 'sub'))}</msub>`
    case 'sSup':
      return `<msup>${arg(childM(el, 'e'))}${arg(childM(el, 'sup'))}</msup>`
    case 'sSubSup':
      return `<msubsup>${arg(childM(el, 'e'))}${arg(childM(el, 'sub'))}${arg(childM(el, 'sup'))}</msubsup>`
    case 'sPre':
      return `<mmultiscripts>${arg(childM(el, 'e'))}<mprescripts></mprescripts>${arg(childM(el, 'sub'))}${arg(childM(el, 'sup'))}</mmultiscripts>`
    case 'rad': {
      const base = arg(childM(el, 'e'))
      const deg = childM(el, 'deg')
      if (propOn(el, 'radPr', 'degHide') || !deg || !deg.firstChild) return `<msqrt>${base}</msqrt>`
      return `<mroot>${base}${arg(deg)}</mroot>`
    }
    case 'nary': {
      const chr = propVal(el, 'naryPr', 'chr') || '∫'
      const limLoc = propVal(el, 'naryPr', 'limLoc') ?? (NARY_INTEGRALS.has(chr) ? 'subSup' : 'undOvr')
      const subHide = propOn(el, 'naryPr', 'subHide')
      const supHide = propOn(el, 'naryPr', 'supHide')
      const op = `<mo largeop="true" movablelimits="false">${esc(chr)}</mo>`
      const sub = subHide ? '' : arg(childM(el, 'sub'))
      const sup = supHide ? '' : arg(childM(el, 'sup'))
      let head: string
      if (!sub && !sup) head = op
      else if (limLoc === 'subSup')
        head =
          sub && sup
            ? `<msubsup>${op}${sub}${sup}</msubsup>`
            : sub
              ? `<msub>${op}${sub}</msub>`
              : `<msup>${op}${sup}</msup>`
      else
        head =
          sub && sup
            ? `<munderover>${op}${sub}${sup}</munderover>`
            : sub
              ? `<munder>${op}${sub}</munder>`
              : `<mover>${op}${sup}</mover>`
      return `<mrow>${head}${arg(childM(el, 'e'))}</mrow>`
    }
    case 'd': {
      const beg = propVal(el, 'dPr', 'begChr')
      const end = propVal(el, 'dPr', 'endChr')
      const sep = propVal(el, 'dPr', 'sepChr') ?? '|'
      const items = elementChildren(el)
        .filter((child) => isM(child, 'e'))
        .map((child) => arg(child))
      const inner = items.join(`<mo separator="true">${esc(sep)}</mo>`)
      // m:grow (on by default) lets the delimiters grow with their content
      const grow = propVal(el, 'dPr', 'grow') === undefined || propOn(el, 'dPr', 'grow')
      return `<mrow>${fence(beg, '(', grow, inner)}${inner}${fence(end, ')', grow, inner)}</mrow>`
    }
    case 'm': {
      const rows = elementChildren(el).filter((child) => isM(child, 'mr'))
      return `<mtable>${rows
        .map(
          (mr) =>
            `<mtr>${elementChildren(mr)
              .filter((cell) => isM(cell, 'e'))
              .map((cell) => `<mtd>${arg(cell)}</mtd>`)
              .join('')}</mtr>`
        )
        .join('')}</mtable>`
    }
    case 'eqArr': {
      const rows = elementChildren(el).filter((child) => isM(child, 'e'))
      return `<mtable columnalign="left">${rows.map((row) => `<mtr><mtd>${arg(row)}</mtd></mtr>`).join('')}</mtable>`
    }
    case 'func':
      return `<mrow>${arg(childM(el, 'fName'))}<mo>&#x2061;</mo>${arg(childM(el, 'e'))}</mrow>`
    case 'acc': {
      const chr = propVal(el, 'accPr', 'chr') || '̂'
      return `<mover accent="true">${arg(childM(el, 'e'))}<mo>${esc(chr)}</mo></mover>`
    }
    case 'bar': {
      const pos = propVal(el, 'barPr', 'pos') ?? 'bot'
      return pos === 'top'
        ? `<mover accent="true">${arg(childM(el, 'e'))}<mo>&#x203E;</mo></mover>`
        : `<munder accentunder="true">${arg(childM(el, 'e'))}<mo>_</mo></munder>`
    }
    case 'groupChr': {
      const chr = propVal(el, 'groupChrPr', 'chr') || '⏟'
      const pos = propVal(el, 'groupChrPr', 'pos') ?? 'bot'
      const op = `<mo stretchy="true">${esc(chr)}</mo>`
      return pos === 'top'
        ? `<mover>${arg(childM(el, 'e'))}${op}</mover>`
        : `<munder>${arg(childM(el, 'e'))}${op}</munder>`
    }
    case 'limLow':
      return `<munder>${arg(childM(el, 'e'))}${arg(childM(el, 'lim'))}</munder>`
    case 'limUpp':
      return `<mover>${arg(childM(el, 'e'))}${arg(childM(el, 'lim'))}</mover>`
    case 'box':
      return arg(childM(el, 'e'))
    case 'borderBox':
      return `<menclose notation="box">${arg(childM(el, 'e'))}</menclose>`
    case 'phant': {
      const show = propVal(el, 'phantPr', 'show')
      const inner = arg(childM(el, 'e'))
      return show === '0' || show === 'off' || show === 'false' ? `<mphantom>${inner}</mphantom>` : inner
    }
    default:
      return children(el)
  }
}

export interface OmmlToMathmlOptions {
  /** Force display mode; default: true for m:oMathPara, false for m:oMath. */
  display?: boolean
}

/** Convert an m:oMath / m:oMathPara element to a MathML string (`<math xmlns=...>`). */
export function ommlToMathml(el: Element, options: OmmlToMathmlOptions = {}): string {
  const display = options.display ?? el.localName === 'oMathPara'
  const body = convert(el)
  return `<math xmlns="http://www.w3.org/1998/Math/MathML"${display ? ' display="block"' : ''}>${body || '<mrow></mrow>'}</math>`
}
