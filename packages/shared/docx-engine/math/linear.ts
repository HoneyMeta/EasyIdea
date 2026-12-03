/**
 * OMML (Office Math Markup Language, ECMA-376 Part 1 §22.1) → readable linear text.
 *
 * The output is a UnicodeMath-like string meant for humans and LLMs (search, previews,
 * equation locators). It is NOT guaranteed to be parseable UnicodeMath. Conventions:
 *
 * - fraction            num/den            (operands parenthesised unless atomic: `a/(b+1)`)
 *   no-bar fraction     num¦den
 * - superscript         base^sup           subscript `base_sub`, both `base_sub^sup`
 * - pre-scripts         (_sub^sup)base
 * - radical             √x, ∛x, ∜x, other degrees `√(n&x)`
 * - n-ary               ∑_(i=1)^n a_i      (operator, limits, one space, operand)
 * - delimiters          begChr + items joined by sepChr + endChr (defaults `(`, `|`, `)`)
 * - matrix              ■(a&b@c&d)         (cells joined by `&`, rows by `@`)
 * - equation array      █(row1@row2)
 * - function            sin x, but sin(x) when the argument starts with a bracket
 * - accent              x̂ (combining char appended; base parenthesised when not atomic)
 * - bar                 ¯x (top) / ▁x (bottom)
 * - group character     ⏟(x)
 * - lower/upper limit   lim_(n→∞) / base^(over)
 * - border box          ▭(x)
 * - phantom             content, or nothing when m:show is off
 * - oMathPara           one line per m:oMath
 *
 * Tracked deletions inside math (w:del / w:moveFrom) are excluded; unknown elements contribute
 * the concatenation of their children. Property elements (`*Pr`) are ignored.
 */
import type { Element, Node } from '../xml'
import { childM, directText, ELEMENT_NODE, elementChildren, isM, isNs, isW, NS, nsAttr } from '../xml'

function mVal(el: Element | null): string | null {
  if (!el) return null
  return nsAttr(el, NS.m, 'val') ?? nsAttr(el, NS.mStrict, 'val')
}

function propEl(el: Element, prName: string, name: string): Element | null {
  const pr = childM(el, prName)
  return pr ? childM(pr, name) : null
}

/** Property value; `undefined` when the property element is absent, '' when present without a value. */
function propVal(el: Element, prName: string, name: string): string | undefined {
  const p = propEl(el, prName, name)
  if (!p) return undefined
  return mVal(p) ?? ''
}

function propOn(el: Element, prName: string, name: string): boolean {
  const p = propEl(el, prName, name)
  if (!p) return false
  const val = mVal(p)
  return val === null || !['0', 'false', 'off'].includes(val)
}

function isEnclosed(text: string): boolean {
  const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' }
  const close = pairs[text[0]]
  if (!close || text[text.length - 1] !== close) return false
  let depth = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === text[0]) depth++
    else if (ch === close) {
      depth--
      if (depth === 0 && i < text.length - 1) return false
    }
  }
  return depth === 0
}

const ATOMIC = /^(?:\p{L}\p{M}*|\p{N}+(?:\.\p{N}+)?|[^\s\p{L}\p{N}()[\]{}]\p{M}*)$/u

/** Parenthesise an operand unless it is a single token or already bracketed. */
function wrap(text: string): string {
  const t = text.trim()
  if (!t) return '()'
  if (ATOMIC.test(t) || isEnclosed(t)) return t
  return `(${t})`
}

function seq(el: Node): string {
  let out = ''
  for (let child = el.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === ELEMENT_NODE) out += lin(child as Element)
  }
  return out
}

function part(el: Element, name: string): string {
  const child = childM(el, name)
  return child ? seq(child).trim() : ''
}

function runText(el: Element): string {
  let out = ''
  for (let child = el.firstChild; child; child = child.nextSibling) {
    if (isM(child, 't') || isW(child, 't')) out += directText(child)
    else if (isW(child, 'tab')) out += '\t'
  }
  return out
}

function lin(el: Element): string {
  if (isW(el as Node)) {
    switch (el.localName) {
      case 'del':
      case 'moveFrom':
      case 'rPr':
      case 'pPr':
        return ''
      case 'r':
        return runText(el)
      case 't':
        return directText(el)
      default:
        return seq(el)
    }
  }
  if (isNs(el as Node, NS.mc, 'AlternateContent')) {
    const first = elementChildren(el)[0]
    return first ? seq(first) : ''
  }
  if (!isM(el as Node)) return seq(el)
  const name = el.localName as string
  if (name.endsWith('Pr')) return ''
  switch (name) {
    case 'oMathPara':
      return elementChildren(el)
        .filter((child) => isM(child, 'oMath'))
        .map((child) => seq(child).trim())
        .join('\n')
    case 'r':
      return runText(el)
    case 't':
      return directText(el)
    case 'f': {
      const type = propVal(el, 'fPr', 'type')
      const sep = type === 'noBar' ? '¦' : '/'
      return `${wrap(part(el, 'num'))}${sep}${wrap(part(el, 'den'))}`
    }
    case 'sSup':
      return `${wrap(part(el, 'e'))}^${wrap(part(el, 'sup'))}`
    case 'sSub':
      return `${wrap(part(el, 'e'))}_${wrap(part(el, 'sub'))}`
    case 'sSubSup':
      return `${wrap(part(el, 'e'))}_${wrap(part(el, 'sub'))}^${wrap(part(el, 'sup'))}`
    case 'sPre':
      return `(_${wrap(part(el, 'sub'))}^${wrap(part(el, 'sup'))})${wrap(part(el, 'e'))}`
    case 'rad': {
      const deg = part(el, 'deg')
      const body = part(el, 'e')
      if (propOn(el, 'radPr', 'degHide') || !deg) return `√${wrap(body)}`
      if (deg === '3') return `∛${wrap(body)}`
      if (deg === '4') return `∜${wrap(body)}`
      return `√(${deg}&${body})`
    }
    case 'nary': {
      const chr = propVal(el, 'naryPr', 'chr') || '∫'
      let out = chr
      const sub = part(el, 'sub')
      const sup = part(el, 'sup')
      if (sub && !propOn(el, 'naryPr', 'subHide')) out += `_${wrap(sub)}`
      if (sup && !propOn(el, 'naryPr', 'supHide')) out += `^${wrap(sup)}`
      const body = part(el, 'e')
      return body ? `${out} ${body}` : out
    }
    case 'd': {
      const beg = propVal(el, 'dPr', 'begChr') ?? '('
      const end = propVal(el, 'dPr', 'endChr') ?? ')'
      const sep = propVal(el, 'dPr', 'sepChr') ?? '|'
      const items = elementChildren(el)
        .filter((child) => isM(child, 'e'))
        .map((child) => seq(child).trim())
      return `${beg}${items.join(sep)}${end}`
    }
    case 'm': {
      const rows = elementChildren(el)
        .filter((child) => isM(child, 'mr'))
        .map((row) =>
          elementChildren(row)
            .filter((cell) => isM(cell, 'e'))
            .map((cell) => seq(cell).trim())
            .join('&')
        )
      return `■(${rows.join('@')})`
    }
    case 'eqArr': {
      const rows = elementChildren(el)
        .filter((child) => isM(child, 'e'))
        .map((row) => seq(row).trim())
      return `█(${rows.join('@')})`
    }
    case 'func': {
      const fname = part(el, 'fName')
      const arg = part(el, 'e')
      if (!arg) return fname
      return /^[([{|‖⟨⌊⌈]/.test(arg) ? `${fname}${arg}` : `${fname} ${arg}`
    }
    case 'acc': {
      const chr = propVal(el, 'accPr', 'chr') || '̂'
      const base = part(el, 'e')
      if (/^\p{M}$/u.test(chr)) {
        return ATOMIC.test(base) && Array.from(base).length === 1 ? `${base}${chr}` : `(${base})${chr}`
      }
      return `${wrap(base)}${chr}`
    }
    case 'bar': {
      const pos = propVal(el, 'barPr', 'pos') || 'bot'
      return `${pos === 'top' ? '¯' : '▁'}${wrap(part(el, 'e'))}`
    }
    case 'groupChr': {
      const chr = propVal(el, 'groupChrPr', 'chr') || '⏟'
      return `${chr}${wrap(part(el, 'e'))}`
    }
    case 'limLow':
      return `${part(el, 'e')}_${wrap(part(el, 'lim'))}`
    case 'limUpp':
      return `${part(el, 'e')}^${wrap(part(el, 'lim'))}`
    case 'borderBox':
      return `▭(${part(el, 'e')})`
    case 'phant': {
      const show = propEl(el, 'phantPr', 'show')
      if (show) {
        const val = mVal(show)
        if (val !== null && ['0', 'false', 'off'].includes(val)) return ''
      }
      return part(el, 'e')
    }
    default:
      return seq(el)
  }
}

/** Readable linear text for an m:oMath / m:oMathPara (or any OMML element). */
export function ommlToLinear(el: Element): string {
  return lin(el).trim()
}
