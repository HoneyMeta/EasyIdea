/**
 * styles.xml / numbering.xml helpers: style lookup, heading levels, list labels, style creation.
 */
import type { DocxDocument } from './document'
import { DocxError } from './errors'
import { CONTENT_TYPES, REL_TYPES } from './package'
import {
  childVal,
  childW,
  createW,
  type Document,
  type Element,
  elementChildren,
  isW,
  parseFragment,
  wAttr,
  WORD_NAMESPACE_DECLS
} from './xml'

export interface StyleInfo {
  id: string
  type: string
  name: string
  basedOn: string | null
  isDefault: boolean
  outlineLevel: number | null
  numId: string | null
  ilvl: number | null
  el: Element
}

/** Built-in style names (lower case) Word uses as the default of each type. */
const BUILT_IN_DEFAULT_STYLES: Record<string, string[]> = {
  paragraph: ['normal'],
  character: ['default paragraph font'],
  table: ['normal table', 'table normal'],
  numbering: ['no list']
}

export class StyleSheet {
  readonly styles = new Map<string, StyleInfo>()
  private readonly byName = new Map<string, string>()

  constructor(readonly dom: Document | null) {
    if (!dom?.documentElement) return
    for (const el of elementChildren(dom.documentElement)) {
      if (!isW(el, 'style')) continue
      const id = wAttr(el, 'styleId') || ''
      const pPr = childW(el, 'pPr')
      const outline = childVal(pPr, 'outlineLvl')
      const numPr = pPr ? childW(pPr, 'numPr') : null
      const info: StyleInfo = {
        id,
        type: wAttr(el, 'type') || 'paragraph',
        name: childVal(el, 'name') || id,
        basedOn: childVal(el, 'basedOn'),
        isDefault: ['1', 'true', 'on'].includes(wAttr(el, 'default') || ''),
        outlineLevel: outline !== null && /^\d+$/.test(outline) ? Number(outline) : null,
        numId: numPr ? childVal(numPr, 'numId') : null,
        ilvl: numPr && childVal(numPr, 'ilvl') !== null ? Number(childVal(numPr, 'ilvl')) : null,
        el
      }
      if (!this.styles.has(id)) this.styles.set(id, info)
      const key = `${info.type}:${info.name.toLowerCase()}`
      if (!this.byName.has(key)) this.byName.set(key, id)
    }
    this.flagBuiltInDefaults()
  }

  /**
   * Word falls back to the built-in default styles when none is flagged w:default (generated
   * documents often omit the flag): unstyled paragraphs still take "Normal".
   */
  private flagBuiltInDefaults(): void {
    for (const [type, names] of Object.entries(BUILT_IN_DEFAULT_STYLES)) {
      if ([...this.styles.values()].some((style) => style.type === type && style.isDefault)) continue
      for (const name of names) {
        const byName = this.byName.get(`${type}:${name}`)
        const compact = name.replace(/\s+/g, '')
        const style = byName
          ? this.styles.get(byName)
          : [...this.styles.values()].find((s) => s.type === type && s.id.toLowerCase() === compact)
        if (style) {
          style.isDefault = true
          break
        }
      }
    }
  }

  get(id: string | null | undefined): StyleInfo | undefined {
    return id ? this.styles.get(id) : undefined
  }

  /** Resolve a style by id or (case-insensitive) name. */
  resolve(idOrName: string, type = 'paragraph'): StyleInfo | undefined {
    const direct = this.styles.get(idOrName)
    if (direct && direct.type === type) return direct
    const byName = this.byName.get(`${type}:${idOrName.toLowerCase()}`)
    return byName ? this.styles.get(byName) : direct
  }

  defaultStyle(type = 'paragraph'): StyleInfo | undefined {
    for (const style of this.styles.values()) if (style.type === type && style.isDefault) return style
    return undefined
  }

  /** Walk the basedOn chain (cycle-safe). */
  chain(id: string | null | undefined): StyleInfo[] {
    const out: StyleInfo[] = []
    const seen = new Set<string>()
    let current = this.get(id)
    while (current && !seen.has(current.id)) {
      out.push(current)
      seen.add(current.id)
      current = this.get(current.basedOn)
    }
    return out
  }

  /** Heading level (1-9) implied by a style, or null. */
  headingLevelOfStyle(id: string | null | undefined): number | null {
    for (const style of this.chain(id)) {
      if (style.outlineLevel !== null) return style.outlineLevel <= 8 ? style.outlineLevel + 1 : null
      const match = /^(?:heading|标题)\s*([1-9])$/i.exec(style.name.trim())
      if (match) return Number(match[1])
    }
    return null
  }

  numPrOfStyle(id: string | null | undefined): { numId: string; ilvl: number } | null {
    for (const style of this.chain(id)) {
      if (style.numId !== null) return { numId: style.numId, ilvl: style.ilvl ?? 0 }
    }
    return null
  }

  /** Style id used for built-in heading level N (by name "heading N"), if present. */
  headingStyleId(level: number): string | null {
    const byName = this.byName.get(`paragraph:heading ${level}`)
    if (byName) return byName
    const direct = this.styles.get(`Heading${level}`)
    return direct && direct.type === 'paragraph' ? direct.id : null
  }
}

const STYLE_CACHE = new WeakMap<DocxDocument, { dom: Document | null; sheet: StyleSheet }>()

export function getStyleSheet(doc: DocxDocument): StyleSheet {
  const dom = doc.stylesDom()
  const cached = STYLE_CACHE.get(doc)
  if (cached && cached.dom === dom) return cached.sheet
  const sheet = new StyleSheet(dom)
  STYLE_CACHE.set(doc, { dom, sheet })
  return sheet
}

export function invalidateStyles(doc: DocxDocument): void {
  STYLE_CACHE.delete(doc)
}

function stylesPartName(doc: DocxDocument): string | null {
  return doc.relatedPart(REL_TYPES.styles)
}

/** Ensure styles.xml exists; returns its DOM. */
export function ensureStylesDom(doc: DocxDocument): { dom: Document; part: string } {
  let part = stylesPartName(doc)
  if (!part) {
    part = 'word/styles.xml'
    const decls = Object.entries(WORD_NAMESPACE_DECLS)
      .filter(([prefix]) => ['w', 'r', 'mc', 'w14'].includes(prefix))
      .map(([prefix, uri]) => `xmlns:${prefix}="${uri}"`)
      .join(' ')
    doc.pkg.addRelatedPart(
      doc.mainPart,
      part,
      REL_TYPES.styles,
      CONTENT_TYPES.styles,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:styles ${decls} mc:Ignorable="w14"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style></w:styles>`
    )
  }
  return { dom: doc.pkg.getXml(part), part }
}

/** Add a style definition (XML fragment of one w:style) unless a style with that id exists. */
export function ensureStyleXml(doc: DocxDocument, styleId: string, styleXml: string): boolean {
  const sheet = getStyleSheet(doc)
  if (sheet.get(styleId)) return false
  const { dom, part } = ensureStylesDom(doc)
  const [el] = parseFragment(dom, styleXml)
  ;(dom.documentElement as Element).appendChild(el)
  doc.touch(part)
  invalidateStyles(doc)
  return true
}

const HEADING_SIZES = [32, 28, 26, 24, 24, 22, 22, 21, 21]

/** Heading style id for level N, creating a "heading N" style when missing. */
export function ensureHeadingStyle(doc: DocxDocument, level: number): { styleId: string; created: boolean } {
  if (level < 1 || level > 9) throw new DocxError(`Heading level ${level} out of range 1-9`, 'invalid-argument')
  const sheet = getStyleSheet(doc)
  const existing = sheet.headingStyleId(level)
  if (existing) return { styleId: existing, created: false }
  let styleId = `Heading${level}`
  for (let n = 1; sheet.get(styleId); n++) styleId = `Heading${level}_${n}`
  const normal = sheet.defaultStyle('paragraph')?.id
  const size = HEADING_SIZES[level - 1]
  ensureStyleXml(
    doc,
    styleId,
    `<w:style w:type="paragraph" w:styleId="${styleId}"><w:name w:val="heading ${level}"/>${normal ? `<w:basedOn w:val="${normal}"/><w:next w:val="${normal}"/>` : ''}<w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${level - 1}"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`
  )
  return { styleId, created: true }
}

/** Ensure a simple character/paragraph style by name (used for Hyperlink, FootnoteReference ...). */
export function ensureNamedStyle(
  doc: DocxDocument,
  type: 'paragraph' | 'character',
  name: string,
  preferredId: string,
  body: string
): string {
  const sheet = getStyleSheet(doc)
  const existing = sheet.resolve(name, type) ?? sheet.resolve(preferredId, type)
  if (existing && existing.type === type) return existing.id
  let styleId = preferredId
  for (let n = 1; sheet.get(styleId); n++) styleId = `${preferredId}${n}`
  ensureStyleXml(
    doc,
    styleId,
    `<w:style w:type="${type}" w:styleId="${styleId}"><w:name w:val="${name}"/>${body}</w:style>`
  )
  return styleId
}

// ---------------------------------------------------------------------------
// Paragraph properties helpers
// ---------------------------------------------------------------------------

export const PPR_ORDER = [
  'pStyle',
  'keepNext',
  'keepLines',
  'pageBreakBefore',
  'framePr',
  'widowControl',
  'numPr',
  'suppressLineNumbers',
  'pBdr',
  'shd',
  'tabs',
  'suppressAutoHyphens',
  'kinsoku',
  'wordWrap',
  'overflowPunct',
  'topLinePunct',
  'autoSpaceDE',
  'autoSpaceDN',
  'bidi',
  'adjustRightInd',
  'snapToGrid',
  'spacing',
  'ind',
  'contextualSpacing',
  'mirrorIndents',
  'suppressOverlap',
  'jc',
  'textDirection',
  'textAlignment',
  'textboxTightWrap',
  'outlineLvl',
  'divId',
  'cnfStyle',
  'rPr',
  'sectPr',
  'pPrChange'
] as const

export const RPR_ORDER = [
  'ins',
  'del',
  'moveFrom',
  'moveTo',
  'rStyle',
  'rFonts',
  'b',
  'bCs',
  'i',
  'iCs',
  'caps',
  'smallCaps',
  'strike',
  'dstrike',
  'outline',
  'shadow',
  'emboss',
  'imprint',
  'noProof',
  'snapToGrid',
  'vanish',
  'webHidden',
  'color',
  'spacing',
  'w',
  'kern',
  'position',
  'sz',
  'szCs',
  'highlight',
  'u',
  'effect',
  'bdr',
  'shd',
  'fitText',
  'vertAlign',
  'rtl',
  'cs',
  'em',
  'lang',
  'eastAsianLayout',
  'specVanish',
  'oMath',
  'rPrChange'
] as const

export function getPPr(p: Element, create: boolean): Element | null {
  const existing = childW(p, 'pPr')
  if (existing || !create) return existing
  const pPr = createW(p.ownerDocument, 'pPr')
  p.insertBefore(pPr, p.firstChild)
  return pPr
}

export function paragraphStyleId(p: Element): string | null {
  return childVal(childW(p, 'pPr'), 'pStyle')
}

/** Direct + style heading level of a paragraph (1-9) or null. */
export function paragraphHeadingLevel(sheet: StyleSheet, p: Element): number | null {
  const pPr = childW(p, 'pPr')
  const direct = childVal(pPr, 'outlineLvl')
  if (direct !== null && /^\d+$/.test(direct)) {
    const level = Number(direct)
    return level <= 8 ? level + 1 : null
  }
  const styleId = paragraphStyleId(p) ?? sheet.defaultStyle('paragraph')?.id
  return sheet.headingLevelOfStyle(styleId)
}

// ---------------------------------------------------------------------------
// Numbering
// ---------------------------------------------------------------------------

interface LevelDef {
  start: number
  numFmt: string
  lvlText: string
}

export class Numbering {
  private readonly abstracts = new Map<string, LevelDef[]>()
  private readonly nums = new Map<string, { abstractId: string; starts: Map<number, number> }>()
  private readonly counters = new Map<string, number[]>()
  private readonly startedNums = new Set<string>()

  constructor(dom: Document | null) {
    if (!dom?.documentElement) return
    for (const el of elementChildren(dom.documentElement)) {
      if (isW(el, 'abstractNum')) {
        const levels: LevelDef[] = []
        for (const lvl of elementChildren(el).filter((child) => isW(child, 'lvl'))) {
          const ilvl = Number(wAttr(lvl, 'ilvl') ?? levels.length)
          levels[ilvl] = {
            start: Number(childVal(lvl, 'start') ?? 1),
            numFmt: childVal(lvl, 'numFmt') ?? 'decimal',
            lvlText: childVal(lvl, 'lvlText') ?? ''
          }
        }
        this.abstracts.set(wAttr(el, 'abstractNumId') || '', levels)
      } else if (isW(el, 'num')) {
        const starts = new Map<number, number>()
        for (const override of elementChildren(el).filter((child) => isW(child, 'lvlOverride'))) {
          const start = childVal(override, 'startOverride')
          if (start !== null) starts.set(Number(wAttr(override, 'ilvl') ?? 0), Number(start))
        }
        this.nums.set(wAttr(el, 'numId') || '', { abstractId: childVal(el, 'abstractNumId') || '', starts })
      }
    }
  }

  format(numId: string, ilvl: number): { numFmt: string; lvlText: string } | null {
    const num = this.nums.get(numId)
    const level = num ? this.abstracts.get(num.abstractId)?.[ilvl] : undefined
    return level ? { numFmt: level.numFmt, lvlText: level.lvlText } : null
  }

  /** Advance counters for a numbered paragraph and return its label (document-order traversal). */
  next(numId: string, ilvl: number): string | null {
    const num = this.nums.get(numId)
    if (!num || numId === '0') return null
    const levels = this.abstracts.get(num.abstractId)
    if (!levels?.[ilvl]) return null
    let counters = this.counters.get(num.abstractId)
    if (!counters) {
      counters = levels.map((level) => (level ? level.start - 1 : 0))
      this.counters.set(num.abstractId, counters)
    }
    if (!this.startedNums.has(numId)) {
      this.startedNums.add(numId)
      for (const [level, start] of num.starts) counters[level] = start - 1
    }
    counters[ilvl] = (counters[ilvl] ?? 0) + 1
    for (let deeper = ilvl + 1; deeper < counters.length; deeper++) {
      counters[deeper] = levels[deeper] ? levels[deeper].start - 1 : 0
    }
    const level = levels[ilvl]
    if (level.numFmt === 'bullet') return level.lvlText
    if (level.numFmt === 'none') return ''
    return level.lvlText.replace(/%([1-9])/g, (_whole, digit: string) => {
      const index = Number(digit) - 1
      const fmt = levels[index]?.numFmt ?? 'decimal'
      return formatNumber(counters[index] ?? 0, index === ilvl ? level.numFmt : fmt)
    })
  }
}

const CHINESE_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九']

function toChinese(n: number): string {
  if (n <= 0) return CHINESE_DIGITS[0]
  if (n < 10) return CHINESE_DIGITS[n]
  if (n < 20) return `十${n % 10 ? CHINESE_DIGITS[n % 10] : ''}`
  if (n < 100) return `${CHINESE_DIGITS[Math.floor(n / 10)]}十${n % 10 ? CHINESE_DIGITS[n % 10] : ''}`
  return String(n)
}

function toRoman(n: number): string {
  if (n <= 0 || n >= 4000) return String(n)
  const table: Array<[number, string]> = [
    [1000, 'm'],
    [900, 'cm'],
    [500, 'd'],
    [400, 'cd'],
    [100, 'c'],
    [90, 'xc'],
    [50, 'l'],
    [40, 'xl'],
    [10, 'x'],
    [9, 'ix'],
    [5, 'v'],
    [4, 'iv'],
    [1, 'i']
  ]
  let out = ''
  let rest = n
  for (const [value, symbol] of table) {
    while (rest >= value) {
      out += symbol
      rest -= value
    }
  }
  return out
}

function toLetters(n: number): string {
  if (n <= 0) return ''
  const letter = String.fromCharCode(97 + ((n - 1) % 26))
  return letter.repeat(Math.floor((n - 1) / 26) + 1)
}

export function formatNumber(n: number, fmt: string): string {
  switch (fmt) {
    case 'lowerLetter':
      return toLetters(n)
    case 'upperLetter':
      return toLetters(n).toUpperCase()
    case 'lowerRoman':
      return toRoman(n)
    case 'upperRoman':
      return toRoman(n).toUpperCase()
    case 'decimalZero':
      return n < 10 ? `0${n}` : String(n)
    case 'chineseCounting':
    case 'chineseCountingThousand':
    case 'chineseLegalSimplified':
    case 'ideographTraditional':
    case 'japaneseCounting':
      return toChinese(n)
    case 'decimalEnclosedCircle':
    case 'decimalEnclosedCircleChinese':
      return n >= 1 && n <= 20 ? String.fromCharCode(0x2460 + n - 1) : String(n)
    case 'decimalFullWidth':
    case 'decimalFullWidth2':
      return String(n).replace(/\d/g, (d) => String.fromCharCode(0xff10 + Number(d)))
    default:
      return String(n)
  }
}

/** Direct or style numbering of a paragraph. */
export function paragraphNumPr(sheet: StyleSheet, p: Element): { numId: string; ilvl: number } | null {
  const pPr = childW(p, 'pPr')
  const numPr = pPr ? childW(pPr, 'numPr') : null
  if (numPr) {
    const numId = childVal(numPr, 'numId')
    const ilvl = childVal(numPr, 'ilvl')
    if (numId !== null) return numId === '0' ? null : { numId, ilvl: ilvl !== null ? Number(ilvl) : 0 }
  }
  const styleId = paragraphStyleId(p) ?? sheet.defaultStyle('paragraph')?.id
  const fromStyle = sheet.numPrOfStyle(styleId)
  if (fromStyle && numPr) {
    const ilvl = childVal(numPr, 'ilvl')
    if (ilvl !== null) return { numId: fromStyle.numId, ilvl: Number(ilvl) }
  }
  return fromStyle && fromStyle.numId !== '0' ? fromStyle : null
}
