/**
 * MathML (presentation markup, MathML 3) → OMML converter.
 *
 * Written from the MathML 3 and ECMA-376 Part 1 §22.1 specifications. Covers the constructs that
 * LaTeX→MathML converters (KaTeX, MathJax, Pandoc) commonly produce: tokens, rows, fractions,
 * scripts, radicals, n-ary operators, under/over scripts (limits, accents, bars, braces),
 * fences, matrices / equation arrays, enclosures, phantoms and function application.
 *
 * Output is an OMML string (`<m:oMath>` or `<m:oMathPara>`) without namespace declarations
 * unless `declareNamespaces` is set; callers normally import it into a document that already
 * declares `m:` and `w:`.
 */
import type { Element } from '../xml'
import { elementChildren, NS, parseXmlLenient } from '../xml'

export interface MathmlToOmmlOptions {
  /** Force display (m:oMathPara) or inline (m:oMath). Defaults to the <math display> attribute. */
  display?: boolean
  /** Declare xmlns:m and xmlns:w on the returned root element. */
  declareNamespaces?: boolean
}

const MATHML_NS = 'http://www.w3.org/1998/Math/MathML'

const NAMED_ENTITIES: Record<string, number> = {
  nbsp: 0xa0,
  ensp: 0x2002,
  emsp: 0x2003,
  thinsp: 0x2009,
  ThinSpace: 0x2009,
  MediumSpace: 0x205f,
  NegativeThinSpace: 0x200b,
  ZeroWidthSpace: 0x200b,
  InvisibleTimes: 0x2062,
  it: 0x2062,
  ApplyFunction: 0x2061,
  af: 0x2061,
  InvisibleComma: 0x2063,
  ic: 0x2063,
  times: 0xd7,
  divide: 0xf7,
  minus: 0x2212,
  plusmn: 0xb1,
  pm: 0xb1,
  mnplus: 0x2213,
  le: 0x2264,
  leq: 0x2264,
  ge: 0x2265,
  geq: 0x2265,
  ne: 0x2260,
  equiv: 0x2261,
  asymp: 0x224d,
  approx: 0x2248,
  sim: 0x223c,
  prop: 0x221d,
  infin: 0x221e,
  sum: 0x2211,
  prod: 0x220f,
  int: 0x222b,
  Integral: 0x222b,
  rarr: 0x2192,
  larr: 0x2190,
  harr: 0x2194,
  rArr: 0x21d2,
  lArr: 0x21d0,
  hArr: 0x21d4,
  RightArrow: 0x2192,
  LeftArrow: 0x2190,
  sdot: 0x22c5,
  middot: 0xb7,
  cdot: 0xb7,
  deg: 0xb0,
  prime: 0x2032,
  Prime: 0x2033,
  hellip: 0x2026,
  part: 0x2202,
  PartialD: 0x2202,
  nabla: 0x2207,
  isin: 0x2208,
  notin: 0x2209,
  sub: 0x2282,
  sup: 0x2283,
  sube: 0x2286,
  supe: 0x2287,
  cup: 0x222a,
  cap: 0x2229,
  and: 0x2227,
  or: 0x2228,
  not: 0xac,
  forall: 0x2200,
  exist: 0x2203,
  empty: 0x2205,
  lang: 0x27e8,
  rang: 0x27e9,
  langle: 0x27e8,
  rangle: 0x27e9,
  lceil: 0x2308,
  rceil: 0x2309,
  lfloor: 0x230a,
  rfloor: 0x230b,
  verbar: 0x7c,
  vert: 0x7c,
  Vert: 0x2016,
  lbrace: 0x7b,
  rbrace: 0x7d,
  OverBar: 0xaf,
  UnderBar: 0x5f,
  alpha: 0x3b1,
  beta: 0x3b2,
  gamma: 0x3b3,
  delta: 0x3b4,
  epsilon: 0x3b5,
  epsi: 0x3b5,
  zeta: 0x3b6,
  eta: 0x3b7,
  theta: 0x3b8,
  iota: 0x3b9,
  kappa: 0x3ba,
  lambda: 0x3bb,
  mu: 0x3bc,
  nu: 0x3bd,
  xi: 0x3be,
  omicron: 0x3bf,
  pi: 0x3c0,
  rho: 0x3c1,
  sigma: 0x3c3,
  tau: 0x3c4,
  upsilon: 0x3c5,
  phi: 0x3c6,
  chi: 0x3c7,
  psi: 0x3c8,
  omega: 0x3c9,
  Gamma: 0x393,
  Delta: 0x394,
  Theta: 0x398,
  Lambda: 0x39b,
  Xi: 0x39e,
  Pi: 0x3a0,
  Sigma: 0x3a3,
  Upsilon: 0x3a5,
  Phi: 0x3a6,
  Psi: 0x3a8,
  Omega: 0x3a9
}

const XML_ENTITIES = new Set(['amp', 'lt', 'gt', 'quot', 'apos'])

const NARY_CHARS = new Set([
  '∑',
  '∏',
  '∐',
  '∫',
  '∬',
  '∭',
  '∮',
  '∯',
  '∰',
  '∱',
  '∲',
  '∳',
  '⨌',
  '⋃',
  '⋂',
  '⋁',
  '⋀',
  '⨀',
  '⨁',
  '⨂',
  '⨄',
  '⨆'
])
const INTEGRAL_CHARS = new Set(['∫', '∬', '∭', '∮', '∯', '∰', '∱', '∲', '∳', '⨌'])

const OPEN = '([{⟨⌊⌈〈'
const CLOSE = ')]}⟩⌋⌉〉'
const RELATIONS = new Set([
  '=',
  '<',
  '>',
  '≤',
  '≥',
  '≠',
  '≈',
  '≡',
  '∼',
  '≅',
  '∝',
  '→',
  '←',
  '↔',
  '⇒',
  '⇐',
  '⇔',
  '≪',
  '≫',
  '⊂',
  '⊃',
  '⊆',
  '⊇',
  '≜',
  '≔',
  '⩽',
  '⩾'
])
const ADDITIVE = new Set(['+', '-', '−', '±', '∓'])

const FUNCTION_NAMES = new Set([
  'sin',
  'cos',
  'tan',
  'cot',
  'sec',
  'csc',
  'log',
  'ln',
  'lg',
  'exp',
  'lim',
  'max',
  'min',
  'det',
  'sup',
  'inf',
  'arg',
  'deg',
  'dim',
  'gcd',
  'hom',
  'ker',
  'Pr',
  'sinh',
  'cosh',
  'tanh',
  'coth',
  'arcsin',
  'arccos',
  'arctan',
  'limsup',
  'liminf'
])

/** Accent characters (as produced by MathML converters) → OMML combining accent character. */
const ACCENTS: Record<string, string> = {
  '^': '̂',
  ˆ: '̂',
  '̂': '̂',
  '~': '̃',
  '˜': '̃',
  '̃': '̃',
  '˙': '̇',
  '̇': '̇',
  '¨': '̈',
  '̈': '̈',
  '→': '⃗',
  '⃗': '⃗',
  '´': '́',
  '́': '́',
  '`': '̀',
  '̀': '̀',
  ˇ: '̌',
  '̌': '̌',
  '˘': '̆',
  '̆': '̆',
  ˉ: '̅',
  '¯': '̅',
  '̅': '̅',
  '⃛': '⃛',
  '⃡': '⃡'
}

const TOP_GROUP = new Set(['⏞', '⏜', '⎴'])
const BOTTOM_GROUP = new Set(['⏟', '⏝', '⎵'])

type Style = { sty?: 'p' | 'b' | 'i' | 'bi'; scr?: string; nor?: boolean }

function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escAttr(text: string): string {
  return esc(text).replace(/"/g, '&quot;')
}

function local(el: Element): string {
  return (el.localName ?? el.nodeName.replace(/^.*:/, '')) as string
}

function kids(el: Element): Element[] {
  return elementChildren(el)
}

function tokenText(el: Element): string {
  return (el.textContent ?? '').replace(/^[ \t\n\r]+|[ \t\n\r]+$/g, '').replace(/[ \t\n\r]+/g, ' ')
}

function moText(el: Element | undefined): string | null {
  if (!el || local(el) !== 'mo') return null
  return tokenText(el)
}

function isInvisible(el: Element): boolean {
  const text = moText(el)
  return text !== null && /^[⁡-⁤]*$/.test(text)
}

function attr(el: Element, name: string): string | null {
  return el.hasAttribute(name) ? el.getAttribute(name) : null
}

/** Unwrap single-child mrow/mstyle wrappers. */
function unwrapSingle(el: Element): Element {
  let cur = el
  while (['mrow', 'mstyle', 'mpadded'].includes(local(cur))) {
    const children = kids(cur)
    if (children.length !== 1) break
    cur = children[0]
  }
  return cur
}

function run(text: string, style: Style = {}): string {
  if (!text) return ''
  let rPr = ''
  if (style.nor) rPr = '<m:nor/>'
  else {
    if (style.scr) rPr += `<m:scr m:val="${style.scr}"/>`
    if (style.sty) rPr += `<m:sty m:val="${style.sty}"/>`
  }
  const space = /^\s|\s$/.test(text) ? ' xml:space="preserve"' : ''
  return `<m:r>${rPr ? `<m:rPr>${rPr}</m:rPr>` : ''}<m:t${space}>${esc(text)}</m:t></m:r>`
}

function variantStyle(variant: string | null): Style | null {
  if (!variant) return null
  const bold = variant.includes('bold')
  const italic = variant.includes('italic')
  const sty: Style['sty'] = bold && italic ? 'bi' : bold ? 'b' : italic ? 'i' : 'p'
  const scripts: Array<[string, string]> = [
    ['double-struck', 'double-struck'],
    ['fraktur', 'fraktur'],
    ['script', 'script'],
    ['sans-serif', 'sans-serif'],
    ['monospace', 'monospace']
  ]
  for (const [key, scr] of scripts) if (variant.includes(key)) return { scr, sty }
  return { sty }
}

function e(content: string): string {
  return `<m:e>${content}</m:e>`
}

function buildD(beg: string, end: string, items: string[], sep?: string): string {
  let pr = ''
  if (beg !== '(') pr += `<m:begChr m:val="${escAttr(beg)}"/>`
  if (sep !== undefined && sep !== '|' && items.length > 1) pr += `<m:sepChr m:val="${escAttr(sep)}"/>`
  if (end !== ')') pr += `<m:endChr m:val="${escAttr(end)}"/>`
  const body = (items.length ? items : ['']).map(e).join('')
  return `<m:d>${pr ? `<m:dPr>${pr}</m:dPr>` : ''}${body}</m:d>`
}

/** Index of the closer matching the opener at `start`, or -1. */
function matchingClose(nodes: Element[], start: number): number {
  let depth = 0
  for (let i = start; i < nodes.length; i++) {
    const t = moText(nodes[i])
    if (t === null || t.length !== 1) continue
    if (OPEN.includes(t)) depth++
    else if (CLOSE.includes(t)) {
      depth--
      if (depth === 0) return i
      if (depth < 0) return -1
    }
  }
  return -1
}

interface NaryInfo {
  char: string
  sub: Element | null
  sup: Element | null
  limLoc: 'subSup' | 'undOvr'
}

function naryInfo(el: Element): NaryInfo | null {
  const name = local(el)
  const bare = moText(el)
  if (bare !== null) return NARY_CHARS.has(bare) ? { char: bare, sub: null, sup: null, limLoc: 'subSup' } : null
  if (!['msub', 'msup', 'msubsup', 'munder', 'mover', 'munderover'].includes(name)) return null
  const children = kids(el)
  if (children.length < 2) return null
  const base = unwrapSingle(children[0])
  const baseName = local(base)
  if (baseName !== 'mo' && baseName !== 'mi') return null
  const char = tokenText(base)
  if (!NARY_CHARS.has(char)) return null
  const under = name.startsWith('mu') || name === 'mover'
  let sub: Element | null = null
  let sup: Element | null = null
  if (name === 'msub' || name === 'munder') sub = children[1]
  else if (name === 'msup' || name === 'mover') sup = children[1]
  else {
    sub = children[1]
    sup = children[2] ?? null
  }
  let limLoc: NaryInfo['limLoc'] = under ? 'undOvr' : 'subSup'
  if (!under && !INTEGRAL_CHARS.has(char) && attr(el, 'displaystyle') === 'true') limLoc = 'undOvr'
  return { char, sub, sup, limLoc }
}

function buildNary(info: NaryInfo, operand: string): string {
  let pr = ''
  if (info.char !== '∫') pr += `<m:chr m:val="${escAttr(info.char)}"/>`
  pr += `<m:limLoc m:val="${info.limLoc}"/>`
  if (!info.sub) pr += '<m:subHide m:val="1"/>'
  if (!info.sup) pr += '<m:supHide m:val="1"/>'
  const sub = info.sub ? convertNode(info.sub) : ''
  const sup = info.sup ? convertNode(info.sup) : ''
  return `<m:nary><m:naryPr>${pr}</m:naryPr><m:sub>${sub}</m:sub><m:sup>${sup}</m:sup>${e(operand)}</m:nary>`
}

function headName(el: Element): string | null {
  const name = local(el)
  if (name === 'mi' || name === 'mo') return tokenText(el)
  if (['msub', 'msup', 'msubsup', 'munder', 'mover', 'munderover'].includes(name)) {
    const base = kids(el)[0]
    if (!base) return null
    const inner = unwrapSingle(base)
    return local(inner) === 'mi' || local(inner) === 'mo' ? tokenText(inner) : null
  }
  return null
}

function nextVisible(nodes: Element[], start: number): number {
  let k = start
  while (k < nodes.length && isInvisible(nodes[k])) k++
  return k
}

function isFenceMo(el: Element | undefined): boolean {
  return !!el && local(el) === 'mo' && attr(el, 'fence') === 'true'
}

/** mrow-level fences: `\left( ... \right)`, `|x|`, cases (`{` without closer). */
function tryFenceRow(nodes: Element[]): string | null {
  if (nodes.length < 2) return null
  const first = nodes[0]
  const last = nodes[nodes.length - 1]
  const firstText = moText(first)
  const lastText = moText(last)
  const splitMiddle = (inner: Element[]): { items: string[]; sep?: string } => {
    const items: string[] = []
    let current: Element[] = []
    let sep: string | undefined
    for (const node of inner) {
      if (isFenceMo(node)) {
        sep = sep ?? (moText(node) as string)
        items.push(convertSeq(current))
        current = []
      } else current.push(node)
    }
    items.push(convertSeq(current))
    return { items, sep }
  }
  const middleBrackets = nodes.slice(1, -1).some((node) => {
    const t = moText(node)
    return isFenceMo(node) && t !== null && t.length === 1 && (OPEN.includes(t) || CLOSE.includes(t))
  })
  if (isFenceMo(first) && isFenceMo(last) && !middleBrackets) {
    const { items, sep } = splitMiddle(nodes.slice(1, -1))
    return buildD(firstText ?? '', lastText ?? '', items, sep)
  }
  if (firstText !== null && firstText === lastText && (firstText === '|' || firstText === '‖')) {
    const inner = nodes.slice(1, -1)
    if (!inner.some((node) => moText(node) === firstText)) return buildD(firstText, lastText, [convertSeq(inner)])
  }
  if (isFenceMo(first) && (firstText === '' || OPEN.includes(firstText as string) || firstText === '|')) {
    if (lastText === null || !CLOSE.includes(lastText)) return buildD(firstText ?? '', '', [convertSeq(nodes.slice(1))])
  }
  if (isFenceMo(last) && !isFenceMo(first) && (lastText === '' || CLOSE.includes(lastText as string))) {
    if (firstText === null || !OPEN.includes(firstText))
      return buildD('', lastText ?? '', [convertSeq(nodes.slice(0, -1))])
  }
  return null
}

function convertSeq(nodes: Element[]): string {
  const fenced = tryFenceRow(nodes)
  if (fenced !== null) return fenced
  let out = ''
  let i = 0
  while (i < nodes.length) {
    const node = nodes[i]
    if (isInvisible(node)) {
      i++
      continue
    }
    const nary = naryInfo(node)
    if (nary) {
      const integral = INTEGRAL_CHARS.has(nary.char)
      let j = i + 1
      let depth = 0
      for (; j < nodes.length; j++) {
        const t = moText(nodes[j])
        if (t === null) continue
        if (t.length === 1 && OPEN.includes(t)) depth++
        else if (t.length === 1 && CLOSE.includes(t)) {
          if (depth === 0) break
          depth--
        } else if (depth === 0 && (RELATIONS.has(t) || t === ',' || t === ';' || (!integral && ADDITIVE.has(t)))) {
          break
        }
      }
      out += buildNary(nary, convertSeq(nodes.slice(i + 1, j)))
      i = j
      continue
    }
    const name = headName(node)
    if (name) {
      const applied = i + 1 < nodes.length && moText(nodes[i + 1]) === '⁡'
      if (applied || FUNCTION_NAMES.has(name)) {
        const k = nextVisible(nodes, i + 1)
        if (k < nodes.length) {
          let operand: string
          let next: number
          const t = moText(nodes[k])
          const close = t !== null && t.length === 1 && OPEN.includes(t) ? matchingClose(nodes, k) : -1
          if (close > k) {
            operand = convertSeq(nodes.slice(k, close + 1))
            next = close + 1
          } else {
            operand = convertNode(nodes[k])
            next = k + 1
          }
          out += `<m:func><m:fName>${convertNode(node)}</m:fName>${e(operand)}</m:func>`
          i = next
          continue
        }
      }
    }
    const t = moText(node)
    if (t !== null && t.length === 1 && OPEN.includes(t)) {
      const close = matchingClose(nodes, i)
      if (close > i) {
        out += buildD(t, moText(nodes[close]) as string, [convertSeq(nodes.slice(i + 1, close))])
        i = close + 1
        continue
      }
    }
    out += convertNode(node)
    i++
  }
  return out
}

function convertToken(el: Element): string {
  const name = local(el)
  const text = tokenText(el)
  switch (name) {
    case 'mi': {
      if (/^[⁡-⁤]*$/.test(text)) return ''
      const style = variantStyle(attr(el, 'mathvariant'))
      if (style) return run(text, style)
      return run(text, Array.from(text).length > 1 ? { sty: 'p' } : {})
    }
    case 'mn':
      return run(text, variantStyle(attr(el, 'mathvariant')) ?? {})
    case 'mo': {
      if (/^[⁡-⁤]*$/.test(text)) return ''
      const style = variantStyle(attr(el, 'mathvariant'))
      if (style) return run(text, style)
      return run(text, /^\p{L}{2,}$/u.test(text) ? { sty: 'p' } : {})
    }
    case 'mtext':
      return run(text, { nor: true })
    case 'ms':
      return run(`"${text}"`, { nor: true })
    default:
      return ''
  }
}

function convertUnderOver(el: Element): string {
  const name = local(el)
  const children = kids(el)
  const base = convertNode(children[0])
  if (name === 'munderover') {
    const lower = `<m:limLow>${e(base)}<m:lim>${convertNode(children[1])}</m:lim></m:limLow>`
    return `<m:limUpp>${e(lower)}<m:lim>${children[2] ? convertNode(children[2]) : ''}</m:lim></m:limUpp>`
  }
  const script = children[1]
  const scriptInner = script ? unwrapSingle(script) : undefined
  const scriptText = scriptInner ? moText(scriptInner) : null
  const stretchy = scriptInner ? attr(scriptInner, 'stretchy') === 'true' : false
  if (name === 'mover') {
    if (scriptText === '‾' || scriptText === '̅' || (scriptText === '¯' && stretchy)) {
      return `<m:bar><m:barPr><m:pos m:val="top"/></m:barPr>${e(base)}</m:bar>`
    }
    if (scriptText !== null && TOP_GROUP.has(scriptText)) {
      return `<m:groupChr><m:groupChrPr><m:chr m:val="${scriptText}"/><m:pos m:val="top"/><m:vertJc m:val="bot"/></m:groupChrPr>${e(base)}</m:groupChr>`
    }
    if (scriptText !== null && (ACCENTS[scriptText] || attr(el, 'accent') === 'true')) {
      const chr = ACCENTS[scriptText] ?? scriptText
      return `<m:acc><m:accPr><m:chr m:val="${escAttr(chr)}"/></m:accPr>${e(base)}</m:acc>`
    }
    return `<m:limUpp>${e(base)}<m:lim>${script ? convertNode(script) : ''}</m:lim></m:limUpp>`
  }
  // munder
  if (scriptText === '_' || scriptText === '̲' || scriptText === '‾' || (scriptText === '¯' && stretchy)) {
    return `<m:bar><m:barPr><m:pos m:val="bot"/></m:barPr>${e(base)}</m:bar>`
  }
  if (scriptText !== null && BOTTOM_GROUP.has(scriptText)) {
    return `<m:groupChr><m:groupChrPr><m:chr m:val="${scriptText}"/></m:groupChrPr>${e(base)}</m:groupChr>`
  }
  return `<m:limLow>${e(base)}<m:lim>${script ? convertNode(script) : ''}</m:lim></m:limLow>`
}

function tableRows(table: Element): Element[][] {
  const rows: Element[][] = []
  for (const row of kids(table)) {
    const rowName = local(row)
    if (rowName !== 'mtr' && rowName !== 'mlabeledtr') continue
    const cells = kids(row).filter((cell) => local(cell) === 'mtd')
    rows.push(rowName === 'mlabeledtr' ? cells.slice(1) : cells)
  }
  return rows
}

function isAlignedTable(table: Element): boolean {
  const align = (attr(table, 'columnalign') ?? '').trim().split(/\s+/)
  return align.length >= 2 && align[0] === 'right' && align[1] === 'left'
}

function convertEqArr(table: Element): string {
  const rows = tableRows(table).map((cells) => e(cells.map((cell) => convertSeq(kids(cell))).join('')))
  return `<m:eqArr>${rows.join('') || e('')}</m:eqArr>`
}

function convertMatrix(table: Element): string {
  const rows = tableRows(table)
  const columns = Math.max(1, ...rows.map((cells) => cells.length))
  const align = (attr(table, 'columnalign') ?? 'center').trim().split(/\s+/)
  let mcs = ''
  for (let c = 0; c < columns; c++) {
    const value = align[Math.min(c, align.length - 1)]
    const jc = value === 'left' || value === 'right' ? value : 'center'
    mcs += `<m:mc><m:mcPr><m:count m:val="1"/><m:mcJc m:val="${jc}"/></m:mcPr></m:mc>`
  }
  const body = (rows.length ? rows : [[]])
    .map((cells) => {
      let row = ''
      for (let c = 0; c < columns; c++) row += e(cells[c] ? convertSeq(kids(cells[c])) : '')
      return `<m:mr>${row}</m:mr>`
    })
    .join('')
  return `<m:m><m:mPr><m:mcs>${mcs}</m:mcs></m:mPr>${body}</m:m>`
}

function convertMultiscripts(el: Element): string {
  const children = kids(el)
  const base = children[0] ? convertNode(children[0]) : ''
  const preIndex = children.findIndex((child) => local(child) === 'mprescripts')
  const post = preIndex < 0 ? children.slice(1) : children.slice(1, preIndex)
  const pre = preIndex < 0 ? [] : children.slice(preIndex + 1)
  const script = (node: Element | undefined): string => (node && local(node) !== 'none' ? convertNode(node) : '')
  let result = base
  if (post.length) {
    result = `<m:sSubSup>${e(result)}<m:sub>${script(post[0])}</m:sub><m:sup>${script(post[1])}</m:sup></m:sSubSup>`
  }
  if (pre.length) {
    result = `<m:sPre><m:sub>${script(pre[0])}</m:sub><m:sup>${script(pre[1])}</m:sup>${e(result)}</m:sPre>`
  }
  return result
}

function convertNode(el: Element): string {
  const name = local(el)
  switch (name) {
    case 'math':
    case 'mrow':
    case 'mstyle':
    case 'mpadded':
    case 'merror':
    case 'mtd':
    case 'mtr':
      return convertSeq(kids(el))
    case 'semantics': {
      const first = kids(el).find((child) => !local(child).startsWith('annotation'))
      return first ? convertNode(first) : ''
    }
    case 'annotation':
    case 'annotation-xml':
    case 'none':
    case 'mprescripts':
    case 'malignmark':
    case 'maligngroup':
    case 'mspace':
    case 'mglyph':
      return ''
    case 'maction': {
      const first = kids(el)[0]
      return first ? convertNode(first) : ''
    }
    case 'mi':
    case 'mn':
    case 'mo':
    case 'mtext':
    case 'ms':
      return convertToken(el)
    case 'mfrac': {
      const [num, den] = kids(el)
      const thickness = attr(el, 'linethickness')
      let type = ''
      if (thickness !== null && Number.parseFloat(thickness) === 0) type = 'noBar'
      else if (attr(el, 'bevelled') === 'true') type = 'skw'
      const pr = type ? `<m:fPr><m:type m:val="${type}"/></m:fPr>` : ''
      return `<m:f>${pr}<m:num>${num ? convertNode(num) : ''}</m:num><m:den>${den ? convertNode(den) : ''}</m:den></m:f>`
    }
    case 'msqrt':
      return `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/>${e(convertSeq(kids(el)))}</m:rad>`
    case 'mroot': {
      const [base, index] = kids(el)
      return `<m:rad><m:deg>${index ? convertNode(index) : ''}</m:deg>${e(base ? convertNode(base) : '')}</m:rad>`
    }
    case 'msub':
    case 'msup':
    case 'msubsup': {
      const nary = naryInfo(el)
      if (nary) return buildNary(nary, '')
      const [base, a, b] = kids(el)
      const baseOmml = e(base ? convertNode(base) : '')
      if (name === 'msub') return `<m:sSub>${baseOmml}<m:sub>${a ? convertNode(a) : ''}</m:sub></m:sSub>`
      if (name === 'msup') return `<m:sSup>${baseOmml}<m:sup>${a ? convertNode(a) : ''}</m:sup></m:sSup>`
      return `<m:sSubSup>${baseOmml}<m:sub>${a ? convertNode(a) : ''}</m:sub><m:sup>${b ? convertNode(b) : ''}</m:sup></m:sSubSup>`
    }
    case 'munder':
    case 'mover':
    case 'munderover': {
      const nary = naryInfo(el)
      if (nary) return buildNary(nary, '')
      if (kids(el).length === 0) return ''
      return convertUnderOver(el)
    }
    case 'mmultiscripts':
      return convertMultiscripts(el)
    case 'mfenced': {
      const open = attr(el, 'open') ?? '('
      const close = attr(el, 'close') ?? ')'
      const separators = attr(el, 'separators') ?? ','
      const children = kids(el)
      const sepChars = Array.from(separators.replace(/\s+/g, ''))
      if (sepChars.length === 0) return buildD(open, close, [convertSeq(children)])
      return buildD(
        open,
        close,
        children.map((child) => convertNode(child)),
        sepChars[0]
      )
    }
    case 'mtable':
      return convertMatrix(el)
    case 'menclose':
      return `<m:borderBox>${e(convertSeq(kids(el)))}</m:borderBox>`
    case 'mphantom':
      return `<m:phant><m:phantPr><m:show m:val="0"/></m:phantPr>${e(convertSeq(kids(el)))}</m:phant>`
    default:
      return convertSeq(kids(el))
  }
}

function replaceEntities(input: string): string {
  return input.replace(/&([A-Za-z][A-Za-z0-9]*);/g, (match, name: string) => {
    if (XML_ENTITIES.has(name)) return match
    const code = NAMED_ENTITIES[name]
    return code === undefined ? match : `&#${code};`
  })
}

function extractMath(input: string): string {
  const source = input.trim()
  const open = /<((?:[A-Za-z_][\w.-]*:)?)math(?=[\s>/])/.exec(source)
  if (!open) return `<math xmlns="${MATHML_NS}">${source}</math>`
  const prefix = open[1]
  const closeTag = `</${prefix}math>`
  const start = open.index
  const end = source.indexOf(closeTag, start)
  let math: string
  if (end < 0) {
    const selfClose = source.indexOf('/>', start)
    const tagEnd = source.indexOf('>', start)
    if (selfClose >= 0 && selfClose + 1 === tagEnd) math = source.slice(start, tagEnd + 1)
    else throw new Error('Invalid MathML: missing closing </math> tag')
  } else {
    math = source.slice(start, end + closeTag.length)
  }
  if (prefix) {
    const p = prefix.slice(0, -1)
    if (!new RegExp(`xmlns:${p}\\s*=`).test(math.slice(0, math.indexOf('>')))) {
      math = math.replace(`<${prefix}math`, `<${prefix}math xmlns:${p}="${MATHML_NS}"`)
    }
  }
  return math
}

function unwrapTop(root: Element): Element {
  let cur = root
  for (;;) {
    const name = local(cur)
    if (name === 'semantics') {
      const first = kids(cur).find((child) => !local(child).startsWith('annotation'))
      if (!first) return cur
      cur = first
      continue
    }
    if (['math', 'mrow', 'mstyle', 'mpadded'].includes(name)) {
      const children = kids(cur)
      if (children.length !== 1) return cur
      cur = children[0]
      continue
    }
    return cur
  }
}

/** Convert presentation MathML (or KaTeX/MathJax HTML containing a <math> element) to OMML. */
export function mathmlToOmml(mathml: string, options: MathmlToOmmlOptions = {}): string {
  if (typeof mathml !== 'string' || !mathml.trim()) throw new Error('Invalid MathML: empty input')
  const source = replaceEntities(extractMath(mathml))
  const { doc, errors } = parseXmlLenient(source)
  const root = doc.documentElement as Element | null
  if (errors.length > 0 || !root) throw new Error(`Invalid MathML: ${errors[0] ?? 'no root element'}`)
  if (local(root) !== 'math') throw new Error(`Invalid MathML: expected <math> root, got <${root.nodeName}>`)
  const displayAttr = attr(root, 'display') === 'block' || attr(root, 'mode') === 'display'
  const display = options.display ?? displayAttr
  const top = unwrapTop(root)
  const body = local(top) === 'mtable' && isAlignedTable(top) ? convertEqArr(top) : convertNode(root)
  const ns = options.declareNamespaces ? ` xmlns:m="${NS.m}" xmlns:w="${NS.w}"` : ''
  return display ? `<m:oMathPara${ns}><m:oMath>${body}</m:oMath></m:oMathPara>` : `<m:oMath${ns}>${body}</m:oMath>`
}
