/**
 * Resolution of run marks and paragraph properties through the style hierarchy
 * (docDefaults → paragraph style chain → character style chain → direct formatting), and
 * the inverse: writing a mark delta back as direct formatting.
 *
 * Simplifications: toggle properties use override (not XOR) semantics; table-style conditional
 * formatting and theme font resolution are not applied (theme fonts are reported as "theme:<name>").
 */
import type { DocxDocument } from '../document'
import { revisionKeyOf } from '../revisions'
import { getStyleSheet, PPR_ORDER, RPR_ORDER, type StyleSheet } from '../styles'
import { childW, createW, type Element, isW, onOff, setOrderedChild, wAttr } from '../xml'

export interface EditorMarks {
  bold?: boolean
  italic?: boolean
  /** Underline style (single, double, wave...) or null for none. */
  underline?: string | null
  strike?: boolean
  dstrike?: boolean
  vertAlign?: 'superscript' | 'subscript' | null
  /** Hex color (RRGGBB) or null for auto. */
  color?: string | null
  highlight?: string | null
  /** Shading fill (RRGGBB) or null. */
  shading?: string | null
  fontAscii?: string | null
  fontEastAsia?: string | null
  sizeHalfPoints?: number | null
  caps?: boolean
  smallCaps?: boolean
  /** Character style id. */
  charStyleId?: string | null
}

export const MARK_KEYS: Array<keyof EditorMarks> = [
  'bold',
  'italic',
  'underline',
  'strike',
  'dstrike',
  'vertAlign',
  'color',
  'highlight',
  'shading',
  'fontAscii',
  'fontEastAsia',
  'sizeHalfPoints',
  'caps',
  'smallCaps',
  'charStyleId'
]

const DEFAULT_MARKS: Required<EditorMarks> = {
  bold: false,
  italic: false,
  underline: null,
  strike: false,
  dstrike: false,
  vertAlign: null,
  color: null,
  highlight: null,
  shading: null,
  fontAscii: null,
  fontEastAsia: null,
  sizeHalfPoints: null,
  caps: false,
  smallCaps: false,
  charStyleId: null
}

/** Marks explicitly present in an rPr element. */
export function readRunProps(rPr: Element | null): EditorMarks {
  const out: EditorMarks = {}
  if (!rPr) return out
  const toggle = (local: string, key: keyof EditorMarks) => {
    const el = childW(rPr, local)
    if (el) (out as Record<string, unknown>)[key] = onOff(el)
  }
  toggle('b', 'bold')
  toggle('i', 'italic')
  toggle('strike', 'strike')
  toggle('dstrike', 'dstrike')
  toggle('caps', 'caps')
  toggle('smallCaps', 'smallCaps')
  const u = childW(rPr, 'u')
  if (u) {
    const val = wAttr(u, 'val') ?? 'single'
    out.underline = val === 'none' ? null : val
  }
  const vertAlign = childW(rPr, 'vertAlign')
  if (vertAlign) {
    const val = wAttr(vertAlign, 'val')
    out.vertAlign = val === 'superscript' || val === 'subscript' ? val : null
  }
  const color = childW(rPr, 'color')
  if (color) {
    const val = wAttr(color, 'val')
    out.color = !val || val === 'auto' ? null : val.toUpperCase()
  }
  const highlight = childW(rPr, 'highlight')
  if (highlight) {
    const val = wAttr(highlight, 'val')
    out.highlight = !val || val === 'none' ? null : val
  }
  const shd = childW(rPr, 'shd')
  if (shd) {
    const fill = wAttr(shd, 'fill')
    out.shading = !fill || fill === 'auto' ? null : fill.toUpperCase()
  }
  const fonts = childW(rPr, 'rFonts')
  if (fonts) {
    const ascii = wAttr(fonts, 'ascii') ?? (wAttr(fonts, 'asciiTheme') ? `theme:${wAttr(fonts, 'asciiTheme')}` : null)
    const eastAsia =
      wAttr(fonts, 'eastAsia') ?? (wAttr(fonts, 'eastAsiaTheme') ? `theme:${wAttr(fonts, 'eastAsiaTheme')}` : null)
    if (ascii) out.fontAscii = ascii
    if (eastAsia) out.fontEastAsia = eastAsia
  }
  const sz = childW(rPr, 'sz')
  if (sz && wAttr(sz, 'val') && Number.isFinite(Number(wAttr(sz, 'val')))) out.sizeHalfPoints = Number(wAttr(sz, 'val'))
  const rStyle = childW(rPr, 'rStyle')
  if (rStyle) out.charStyleId = wAttr(rStyle, 'val')
  return out
}

function styleChainRPr(sheet: StyleSheet, styleId: string | null | undefined): EditorMarks {
  const chain = sheet.chain(styleId).reverse()
  const out: EditorMarks = {}
  for (const style of chain) Object.assign(out, withoutStyleId(readRunProps(childW(style.el, 'rPr'))))
  return out
}

function withoutStyleId(marks: EditorMarks): EditorMarks {
  const copy = { ...marks }
  delete copy.charStyleId
  return copy
}

export class PropsResolver {
  readonly sheet: StyleSheet
  private readonly defaults: EditorMarks
  private readonly defaultPPr: Element | null
  private readonly paraCache = new Map<string, EditorMarks>()
  private readonly charCache = new Map<string, EditorMarks>()

  constructor(readonly doc: DocxDocument) {
    this.sheet = getStyleSheet(doc)
    const root = this.sheet.dom?.documentElement ?? null
    const docDefaults = root ? childW(root, 'docDefaults') : null
    const rPrDefault = docDefaults ? childW(docDefaults, 'rPrDefault') : null
    const pPrDefault = docDefaults ? childW(docDefaults, 'pPrDefault') : null
    this.defaults = { ...DEFAULT_MARKS, ...readRunProps(rPrDefault ? childW(rPrDefault, 'rPr') : null) }
    this.defaultPPr = pPrDefault ? childW(pPrDefault, 'pPr') : null
  }

  paragraphStyleId(p: Element): string | null {
    const pPr = childW(p, 'pPr')
    const pStyle = pPr ? childW(pPr, 'pStyle') : null
    return (pStyle ? wAttr(pStyle, 'val') : null) ?? this.sheet.defaultStyle('paragraph')?.id ?? null
  }

  /** Marks a run inherits without its direct formatting (defaults + paragraph style + char style). */
  inheritedMarks(paragraphStyleId: string | null, charStyleId: string | null): Required<EditorMarks> {
    const key = `${paragraphStyleId ?? ''}|${charStyleId ?? ''}`
    let cached = this.paraCache.get(key)
    if (!cached) {
      let para = this.charCache.get(`p:${paragraphStyleId ?? ''}`)
      if (!para) {
        para = styleChainRPr(this.sheet, paragraphStyleId)
        this.charCache.set(`p:${paragraphStyleId ?? ''}`, para)
      }
      const char = charStyleId ? styleChainRPr(this.sheet, charStyleId) : {}
      cached = { ...this.defaults, ...para, ...char, charStyleId: charStyleId ?? null }
      this.paraCache.set(key, cached)
    }
    return cached as Required<EditorMarks>
  }

  /** Fully resolved marks of a run in a paragraph. */
  runMarks(paragraphStyleId: string | null, rPr: Element | null): Required<EditorMarks> {
    const direct = readRunProps(rPr)
    const inherited = this.inheritedMarks(paragraphStyleId, direct.charStyleId ?? null)
    return { ...inherited, ...direct, charStyleId: direct.charStyleId ?? null } as Required<EditorMarks>
  }

  /** Paragraph properties chain: docDefaults pPr, style chain pPr (root first), direct pPr. */
  paragraphPPrChain(p: Element): Element[] {
    const chain: Element[] = []
    if (this.defaultPPr) chain.push(this.defaultPPr)
    for (const style of this.sheet.chain(this.paragraphStyleId(p)).reverse()) {
      const pPr = childW(style.el, 'pPr')
      if (pPr) chain.push(pPr)
    }
    const direct = childW(p, 'pPr')
    if (direct) chain.push(direct)
    return chain
  }
}

export function marksEqual(a: EditorMarks, b: EditorMarks): boolean {
  for (const key of MARK_KEYS) {
    const va = a[key] ?? DEFAULT_MARKS[key]
    const vb = b[key] ?? DEFAULT_MARKS[key]
    if (va !== vb) return false
  }
  return true
}

function setToggle(rPr: Element, local: string, desired: boolean, inherited: boolean): void {
  const existing = childW(rPr, local)
  if (desired === inherited) {
    if (existing) rPr.removeChild(existing)
    return
  }
  setOrderedChild(rPr, createW(rPr.ownerDocument, local, desired ? undefined : { val: 0 }), RPR_ORDER)
}

function setValued(
  rPr: Element,
  local: string,
  value: string | null,
  inherited: string | null,
  attrs: (v: string) => Record<string, string>
): void {
  const existing = childW(rPr, local)
  if (value === inherited) {
    if (existing) rPr.removeChild(existing)
    return
  }
  if (value === null) {
    const none: Record<string, Record<string, string>> = {
      u: { val: 'none' },
      vertAlign: { val: 'baseline' },
      color: { val: 'auto' },
      highlight: { val: 'none' },
      shd: { val: 'clear', color: 'auto', fill: 'auto' }
    }
    if (none[local]) setOrderedChild(rPr, createW(rPr.ownerDocument, local, none[local]), RPR_ORDER)
    else if (existing) rPr.removeChild(existing)
    return
  }
  setOrderedChild(rPr, createW(rPr.ownerDocument, local, attrs(value)), RPR_ORDER)
}

/**
 * Apply the difference between `from` (current resolved marks) and `to` (wanted marks) to an rPr
 * element as direct formatting, writing only what differs from `inherited`.
 */
export function applyMarkDelta(
  rPr: Element,
  from: EditorMarks,
  to: EditorMarks,
  inherited: Required<EditorMarks>
): void {
  const want = (key: keyof EditorMarks) => (to[key] === undefined ? (from[key] ?? DEFAULT_MARKS[key]) : to[key])
  const changed = (key: keyof EditorMarks) => (want(key) ?? DEFAULT_MARKS[key]) !== (from[key] ?? DEFAULT_MARKS[key])
  if (changed('charStyleId')) {
    const value = want('charStyleId') as string | null
    const existing = childW(rPr, 'rStyle')
    if (!value) {
      if (existing) rPr.removeChild(existing)
    } else setOrderedChild(rPr, createW(rPr.ownerDocument, 'rStyle', { val: value }), RPR_ORDER)
  }
  const toggles: Array<[keyof EditorMarks, string]> = [
    ['bold', 'b'],
    ['italic', 'i'],
    ['strike', 'strike'],
    ['dstrike', 'dstrike'],
    ['caps', 'caps'],
    ['smallCaps', 'smallCaps']
  ]
  for (const [key, local] of toggles) {
    if (changed(key)) setToggle(rPr, local, !!want(key), !!inherited[key])
  }
  if (changed('underline'))
    setValued(rPr, 'u', want('underline') as string | null, inherited.underline, (v) => ({ val: v }))
  if (changed('vertAlign'))
    setValued(rPr, 'vertAlign', want('vertAlign') as string | null, inherited.vertAlign, (v) => ({ val: v }))
  if (changed('color')) setValued(rPr, 'color', want('color') as string | null, inherited.color, (v) => ({ val: v }))
  if (changed('highlight'))
    setValued(rPr, 'highlight', want('highlight') as string | null, inherited.highlight, (v) => ({ val: v }))
  if (changed('shading')) {
    setValued(rPr, 'shd', want('shading') as string | null, inherited.shading, (v) => ({
      val: 'clear',
      color: 'auto',
      fill: v
    }))
  }
  if (changed('sizeHalfPoints')) {
    const value = want('sizeHalfPoints') as number | null
    const same = value === inherited.sizeHalfPoints
    for (const local of ['sz', 'szCs']) {
      const existing = childW(rPr, local)
      if (same || value === null) {
        if (existing) rPr.removeChild(existing)
      } else setOrderedChild(rPr, createW(rPr.ownerDocument, local, { val: value }), RPR_ORDER)
    }
  }
  if (changed('fontAscii') || changed('fontEastAsia')) {
    let fonts = childW(rPr, 'rFonts')
    if (!fonts) fonts = setOrderedChild(rPr, createW(rPr.ownerDocument, 'rFonts'), RPR_ORDER)
    const ascii = want('fontAscii') as string | null
    const eastAsia = want('fontEastAsia') as string | null
    const setFont = (attrs: string[], value: string | null, inheritedValue: string | null) => {
      for (const attr of attrs) {
        fonts?.removeAttributeNS(fonts.namespaceURI, attr)
        fonts?.removeAttributeNS(fonts.namespaceURI, `${attr}Theme`)
      }
      if (value && value !== inheritedValue && !value.startsWith('theme:')) {
        for (const attr of attrs) fonts?.setAttributeNS(fonts.namespaceURI, `w:${attr}`, value)
      }
    }
    if (changed('fontAscii')) setFont(['ascii', 'hAnsi'], ascii, inherited.fontAscii)
    if (changed('fontEastAsia')) setFont(['eastAsia'], eastAsia, inherited.fontEastAsia)
    if (fonts.attributes.length === 0) rPr.removeChild(fonts)
  }
}

// ---------------------------------------------------------------------------
// Paragraph properties
// ---------------------------------------------------------------------------

export interface ResolvedParagraphProps {
  styleId: string | null
  styleName: string | null
  alignment: string | null
  indent: {
    left: number | null
    right: number | null
    firstLine: number | null
    hanging: number | null
    leftChars: number | null
    rightChars: number | null
    firstLineChars: number | null
    hangingChars: number | null
  }
  spacing: {
    before: number | null
    after: number | null
    line: number | null
    lineRule: string | null
    beforeLines: number | null
    afterLines: number | null
    beforeAutospacing: boolean
    afterAutospacing: boolean
  }
  outlineLevel: number | null
  keepNext: boolean
  keepLines: boolean
  pageBreakBefore: boolean
  widowControl: boolean
  contextualSpacing: boolean
  numbering: { numId: string; ilvl: number; label: string | null } | null
  /** Paragraph mark revision: inserted / deleted paragraph mark. */
  markRevision: {
    type: 'insertion' | 'deletion'
    revisionKey?: string
    id: string | null
    author: string | null
    date: string | null
  } | null
  hasSectionBreak: boolean
}

function num(el: Element | null, attr: string): number | null {
  if (!el) return null
  const value = wAttr(el, attr)
  return value !== null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null
}

export function resolveParagraphProps(resolver: PropsResolver, p: Element): Omit<ResolvedParagraphProps, 'numbering'> {
  const out: Omit<ResolvedParagraphProps, 'numbering'> = {
    styleId: null,
    styleName: null,
    alignment: null,
    indent: {
      left: null,
      right: null,
      firstLine: null,
      hanging: null,
      leftChars: null,
      rightChars: null,
      firstLineChars: null,
      hangingChars: null
    },
    spacing: {
      before: null,
      after: null,
      line: null,
      lineRule: null,
      beforeLines: null,
      afterLines: null,
      beforeAutospacing: false,
      afterAutospacing: false
    },
    outlineLevel: null,
    keepNext: false,
    keepLines: false,
    pageBreakBefore: false,
    widowControl: true,
    contextualSpacing: false,
    markRevision: null,
    hasSectionBreak: false
  }
  const styleId = resolver.paragraphStyleId(p)
  out.styleId = styleId
  out.styleName = resolver.sheet.get(styleId)?.name ?? null
  for (const pPr of resolver.paragraphPPrChain(p)) {
    const jc = childW(pPr, 'jc')
    if (jc) out.alignment = wAttr(jc, 'val')
    const ind = childW(pPr, 'ind')
    if (ind) {
      const set = (key: keyof ResolvedParagraphProps['indent'], ...attrs: string[]) => {
        for (const attr of attrs) {
          const value = num(ind, attr)
          if (value !== null) {
            out.indent[key] = value
            return
          }
        }
      }
      set('left', 'left', 'start')
      set('right', 'right', 'end')
      set('leftChars', 'leftChars', 'startChars')
      set('rightChars', 'rightChars', 'endChars')
      if (num(ind, 'firstLine') !== null || num(ind, 'firstLineChars') !== null) {
        out.indent.hanging = null
        out.indent.hangingChars = null
      }
      if (num(ind, 'hanging') !== null || num(ind, 'hangingChars') !== null) {
        out.indent.firstLine = null
        out.indent.firstLineChars = null
      }
      set('firstLine', 'firstLine')
      set('hanging', 'hanging')
      set('firstLineChars', 'firstLineChars')
      set('hangingChars', 'hangingChars')
    }
    const spacing = childW(pPr, 'spacing')
    if (spacing) {
      for (const key of ['before', 'after', 'line', 'beforeLines', 'afterLines'] as const) {
        const value = num(spacing, key)
        if (value !== null) out.spacing[key] = value
      }
      if (wAttr(spacing, 'lineRule')) out.spacing.lineRule = wAttr(spacing, 'lineRule')
      if (wAttr(spacing, 'beforeAutospacing') !== null)
        out.spacing.beforeAutospacing = ['1', 'true', 'on'].includes(wAttr(spacing, 'beforeAutospacing') as string)
      if (wAttr(spacing, 'afterAutospacing') !== null)
        out.spacing.afterAutospacing = ['1', 'true', 'on'].includes(wAttr(spacing, 'afterAutospacing') as string)
    }
    const outline = childW(pPr, 'outlineLvl')
    if (outline) {
      const value = num(outline, 'val')
      out.outlineLevel = value !== null && value <= 8 ? value : null
    }
    for (const [local, key] of [
      ['keepNext', 'keepNext'],
      ['keepLines', 'keepLines'],
      ['pageBreakBefore', 'pageBreakBefore'],
      ['widowControl', 'widowControl'],
      ['contextualSpacing', 'contextualSpacing']
    ] as const) {
      const el = childW(pPr, local)
      if (el) out[key] = onOff(el)
    }
  }
  if (out.outlineLevel === null) {
    const level = resolver.sheet.headingLevelOfStyle(styleId)
    if (level !== null) out.outlineLevel = level - 1
  }
  const direct = childW(p, 'pPr')
  const markRPr = direct ? childW(direct, 'rPr') : null
  if (markRPr) {
    for (const child of [
      childW(markRPr, 'ins'),
      childW(markRPr, 'del'),
      childW(markRPr, 'moveTo'),
      childW(markRPr, 'moveFrom')
    ]) {
      if (!child) continue
      out.markRevision = {
        type: child.localName === 'ins' || child.localName === 'moveTo' ? 'insertion' : 'deletion',
        revisionKey: revisionKeyOf(resolver.doc, child),
        id: wAttr(child, 'id'),
        author: wAttr(child, 'author'),
        date: wAttr(child, 'date')
      }
    }
  }
  out.hasSectionBreak = !!(direct && childW(direct, 'sectPr'))
  return out
}

// ---------------------------------------------------------------------------
// Writing paragraph properties
// ---------------------------------------------------------------------------

export interface ParagraphPropsPatch {
  styleId?: string | null
  alignment?: string | null
  indent?: Partial<ResolvedParagraphProps['indent']> | null
  spacing?: Partial<Omit<ResolvedParagraphProps['spacing'], 'beforeAutospacing' | 'afterAutospacing'>> | null
  outlineLevel?: number | null
  keepNext?: boolean | null
  keepLines?: boolean | null
  pageBreakBefore?: boolean | null
  widowControl?: boolean | null
  contextualSpacing?: boolean | null
  numbering?: { numId: string | number; ilvl?: number } | null
}

/** Apply a patch to a paragraph's direct properties (null removes the direct property). */
export function patchParagraphProps(p: Element, patch: ParagraphPropsPatch): void {
  const doc = p.ownerDocument
  let pPr = childW(p, 'pPr')
  if (!pPr) {
    pPr = createW(doc, 'pPr')
    p.insertBefore(pPr, p.firstChild)
  }
  const remove = (local: string) => {
    const existing = childW(pPr as Element, local)
    if (existing) pPr?.removeChild(existing)
  }
  if (patch.styleId !== undefined) {
    if (patch.styleId === null) remove('pStyle')
    else setOrderedChild(pPr, createW(doc, 'pStyle', { val: patch.styleId }), PPR_ORDER)
  }
  if (patch.alignment !== undefined) {
    if (patch.alignment === null) remove('jc')
    else setOrderedChild(pPr, createW(doc, 'jc', { val: patch.alignment }), PPR_ORDER)
  }
  if (patch.indent !== undefined) {
    if (patch.indent === null) remove('ind')
    else {
      const ind = childW(pPr, 'ind') ?? setOrderedChild(pPr, createW(doc, 'ind'), PPR_ORDER)
      const attrs: Record<string, string[]> = {
        left: ['left', 'start'],
        right: ['right', 'end'],
        leftChars: ['leftChars', 'startChars'],
        rightChars: ['rightChars', 'endChars'],
        firstLine: ['firstLine'],
        hanging: ['hanging'],
        firstLineChars: ['firstLineChars'],
        hangingChars: ['hangingChars']
      }
      for (const [key, value] of Object.entries(patch.indent)) {
        const names = attrs[key]
        if (!names) continue
        for (const name of names) ind.removeAttributeNS(ind.namespaceURI, name)
        if (key === 'firstLine' || key === 'firstLineChars') {
          if (value !== null && value !== undefined) {
            ind.removeAttributeNS(ind.namespaceURI, 'hanging')
            ind.removeAttributeNS(ind.namespaceURI, 'hangingChars')
          }
        }
        if (key === 'hanging' || key === 'hangingChars') {
          if (value !== null && value !== undefined) {
            ind.removeAttributeNS(ind.namespaceURI, 'firstLine')
            ind.removeAttributeNS(ind.namespaceURI, 'firstLineChars')
          }
        }
        if (value !== null && value !== undefined)
          ind.setAttributeNS(ind.namespaceURI, `w:${names[0]}`, String(Math.round(value)))
      }
      if (ind.attributes.length === 0) pPr.removeChild(ind)
    }
  }
  if (patch.spacing !== undefined) {
    if (patch.spacing === null) remove('spacing')
    else {
      const spacing = childW(pPr, 'spacing') ?? setOrderedChild(pPr, createW(doc, 'spacing'), PPR_ORDER)
      for (const [key, value] of Object.entries(patch.spacing)) {
        spacing.removeAttributeNS(spacing.namespaceURI, key)
        if (value !== null && value !== undefined)
          spacing.setAttributeNS(spacing.namespaceURI, `w:${key}`, String(value))
      }
      if (spacing.attributes.length === 0) pPr.removeChild(spacing)
    }
  }
  if (patch.outlineLevel !== undefined) {
    if (patch.outlineLevel === null) remove('outlineLvl')
    else setOrderedChild(pPr, createW(doc, 'outlineLvl', { val: patch.outlineLevel }), PPR_ORDER)
  }
  for (const key of ['keepNext', 'keepLines', 'pageBreakBefore', 'widowControl', 'contextualSpacing'] as const) {
    const value = patch[key]
    if (value === undefined) continue
    if (value === null) remove(key)
    else setOrderedChild(pPr, createW(doc, key, value ? undefined : { val: 0 }), PPR_ORDER)
  }
  if (patch.numbering !== undefined) {
    if (patch.numbering === null) remove('numPr')
    else {
      const numPr = createW(doc, 'numPr', undefined, [
        createW(doc, 'ilvl', { val: patch.numbering.ilvl ?? 0 }),
        createW(doc, 'numId', { val: patch.numbering.numId })
      ])
      setOrderedChild(pPr, numPr, PPR_ORDER)
    }
  }
  if (!pPr.firstChild && pPr.attributes.length === 0) p.removeChild(pPr)
  void isW
}
