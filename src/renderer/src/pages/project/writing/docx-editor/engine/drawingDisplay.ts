/**
 * Display-only facts about a drawing element (w:drawing, w:pict or mc:AlternateContent): where a
 * floating shape sits, its simple solid fill and its text box paragraphs. Nothing here is written
 * back; the XML stays untouched.
 */
import { type Element, elementChildren, isW, NS, walkElements } from '@shared/docx-engine/xml'

import type { DrawingAnchor, TextBoxParagraph } from './types'

const WPS_NS = 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape'
const W10_NS = 'urn:schemas-microsoft-com:office:word'
const O_NS = 'urn:schemas-microsoft-com:office:office'
const VML_SHAPES = new Set(['shape', 'rect', 'roundrect', 'oval', 'group', 'line', 'polyline', 'arc', 'image'])
const MAX_TEXTBOX_PARAGRAPHS = 40
const MAX_TEXTBOX_CHARS = 4000

export interface DrawingDisplay {
  anchor?: DrawingAnchor
  textBox?: TextBoxParagraph[]
  textAnchor?: 'top' | 'middle' | 'bottom'
  fill?: string
  /** Neither fill nor outline (layout helpers): nothing to draw. */
  invisible?: boolean
  widthEmu?: number
  heightEmu?: number
}

/** Pre-order search that never enters mc:Fallback (it duplicates the mc:Choice content). */
function find(root: Element, accept: (el: Element) => boolean): Element | undefined {
  let found: Element | undefined
  walkElements(root, (el) => {
    if (found) return false
    if (el.namespaceURI === NS.mc && el.localName === 'Fallback') return false
    if (accept(el)) {
      found = el
      return false
    }
    return true
  })
  return found
}

function findAll(root: Element, accept: (el: Element) => boolean, skipFallback: boolean): Element[] {
  const out: Element[] = []
  walkElements(root, (el) => {
    if (skipFallback && el.namespaceURI === NS.mc && el.localName === 'Fallback') return false
    if (accept(el)) {
      out.push(el)
      return false
    }
    return true
  })
  return out
}

const child = (el: Element, local: string): Element | undefined =>
  elementChildren(el).find((item) => item.localName === local)

/** CSS-ish length (VML style) to EMU; VML treats unitless numbers as px. */
export function lengthToEmu(value: string | undefined): number | undefined {
  if (!value) return undefined
  const match = /^(-?\d*\.?\d+)(pt|px|in|cm|mm|pc|emu)?$/.exec(value.trim())
  if (!match) return undefined
  const n = Number(match[1])
  switch (match[2]) {
    case 'pt':
      return Math.round(n * 12700)
    case 'in':
      return Math.round(n * 914400)
    case 'cm':
      return Math.round(n * 360000)
    case 'mm':
      return Math.round(n * 36000)
    case 'pc':
      return Math.round(n * 152400)
    case 'emu':
      return Math.round(n)
    default:
      return Math.round(n * 9525)
  }
}

function parseStyle(style: string | null): Map<string, string> {
  const out = new Map<string, string>()
  for (const part of (style ?? '').split(';')) {
    const index = part.indexOf(':')
    if (index > 0) out.set(part.slice(0, index).trim().toLowerCase(), part.slice(index + 1).trim())
  }
  return out
}

function hexColor(value: string | null | undefined): string | undefined {
  const match = /^#?([0-9a-f]{6})\b/i.exec(value?.trim() ?? '')
  return match ? `#${match[1].toLowerCase()}` : undefined
}

const WRAPS = new Set(['none', 'square', 'tight', 'through', 'topAndBottom'])

function drawingMLAnchor(anchor: Element): DrawingAnchor {
  const position = (name: string, fallback: string) => {
    const el = child(anchor, name)
    const offset = el ? child(el, 'posOffset') : undefined
    const align = el ? child(el, 'align') : undefined
    return {
      relative: el?.getAttribute('relativeFrom') || fallback,
      align: align?.textContent?.trim() || undefined,
      offset: offset ? Number(offset.textContent) || 0 : undefined
    }
  }
  const h = position('positionH', 'column')
  const v = position('positionV', 'paragraph')
  const wrapLocal = elementChildren(anchor).find((el) => el.localName?.startsWith('wrap'))?.localName ?? ''
  const wrapName = wrapLocal ? wrapLocal.slice(4, 5).toLowerCase() + wrapLocal.slice(5) : undefined
  const behind = anchor.getAttribute('behindDoc')
  return {
    hRelative: h.relative,
    hAlign: h.align,
    hOffsetEmu: h.offset,
    vRelative: v.relative,
    vAlign: v.align,
    vOffsetEmu: v.offset,
    wrap: wrapName && WRAPS.has(wrapName) ? (wrapName as DrawingAnchor['wrap']) : undefined,
    behindText: behind === '1' || behind === 'true',
    layoutInCell: !['0', 'false'].includes(anchor.getAttribute('layoutInCell') ?? '')
  }
}

const VML_H_RELATIVE: Record<string, string> = {
  text: 'column',
  page: 'page',
  margin: 'margin',
  char: 'character',
  'left-margin-area': 'leftMargin',
  'right-margin-area': 'rightMargin',
  'inner-margin-area': 'insideMargin',
  'outer-margin-area': 'outsideMargin'
}
const VML_V_RELATIVE: Record<string, string> = {
  text: 'paragraph',
  page: 'page',
  margin: 'margin',
  line: 'line',
  'top-margin-area': 'topMargin',
  'bottom-margin-area': 'bottomMargin',
  'inner-margin-area': 'insideMargin',
  'outer-margin-area': 'outsideMargin'
}

function vmlAnchor(shape: Element, style: Map<string, string>): DrawingAnchor | undefined {
  if (style.get('position') !== 'absolute') return undefined
  const sum = (a?: string, b?: string) =>
    lengthToEmu(a) === undefined && lengthToEmu(b) === undefined
      ? undefined
      : (lengthToEmu(a) ?? 0) + (lengthToEmu(b) ?? 0)
  const hAlign = style.get('mso-position-horizontal')
  const vAlign = style.get('mso-position-vertical')
  const wrapType = find(shape, (el) => el.namespaceURI === W10_NS && el.localName === 'wrap')?.getAttribute('type')
  const zIndex = Number(style.get('z-index') ?? 0)
  return {
    hRelative: VML_H_RELATIVE[style.get('mso-position-horizontal-relative') ?? 'text'] ?? 'column',
    hAlign: hAlign && hAlign !== 'absolute' ? hAlign : undefined,
    hOffsetEmu: sum(style.get('left'), style.get('margin-left')) ?? 0,
    vRelative: VML_V_RELATIVE[style.get('mso-position-vertical-relative') ?? 'text'] ?? 'paragraph',
    vAlign: vAlign && vAlign !== 'absolute' ? vAlign : undefined,
    vOffsetEmu: sum(style.get('top'), style.get('margin-top')) ?? 0,
    wrap: wrapType && WRAPS.has(wrapType) ? (wrapType as DrawingAnchor['wrap']) : 'none',
    behindText: zIndex < 0,
    layoutInCell: !['f', 'false'].includes(shape.getAttributeNS(O_NS, 'allowincell') ?? '')
  }
}

function textBoxParagraphs(root: Element, skipFallback: boolean): TextBoxParagraph[] | undefined {
  const contents = findAll(root, (el) => isW(el, 'txbxContent'), skipFallback)
  if (!contents.length) return undefined
  const out: TextBoxParagraph[] = []
  let chars = 0
  for (const content of contents) {
    for (const p of findAll(content, (el) => isW(el, 'p'), true)) {
      if (out.length >= MAX_TEXTBOX_PARAGRAPHS || chars >= MAX_TEXTBOX_CHARS) return out
      let text = ''
      let firstRun: Element | undefined
      walkElements(p, (el) => {
        if (isW(el, 'txbxContent') || isW(el, 'delText') || isW(el, 'instrText') || isW(el, 'pPr')) return false
        if (isW(el, 't')) {
          text += el.textContent ?? ''
          if (!firstRun && el.parentNode && isW(el.parentNode, 'r')) firstRun = el.parentNode as Element
        } else if (isW(el, 'tab')) text += '\t'
        else if (isW(el, 'br') || isW(el, 'cr')) text += '\n'
        return true
      })
      chars += text.length
      const para: TextBoxParagraph = { text }
      const jc = child(child(p, 'pPr') ?? p, 'jc')?.getAttributeNS(NS.w, 'val')
      if (jc === 'center') para.align = 'center'
      else if (jc === 'right' || jc === 'end') para.align = 'right'
      else if (jc === 'both' || jc === 'distribute') para.align = 'both'
      const rPr = firstRun ? child(firstRun, 'rPr') : undefined
      if (rPr) {
        const val = (local: string) => child(rPr, local)?.getAttributeNS(NS.w, 'val')
        const bold = child(rPr, 'b')
        if (bold) para.bold = !['0', 'false', 'off'].includes(bold.getAttributeNS(NS.w, 'val') ?? '')
        const size = Number(val('sz'))
        if (size > 0) para.size = size
        const color = hexColor(val('color'))
        if (color) para.color = color
        const fonts = child(rPr, 'rFonts')
        const font = fonts?.getAttributeNS(NS.w, 'eastAsia') || fonts?.getAttributeNS(NS.w, 'ascii')
        if (font) para.font = font
      }
      out.push(para)
    }
  }
  return out
}

/** Display facts of a drawing-like run child; `undefined` fields are unknown. */
export function drawingDisplay(root: Element): DrawingDisplay {
  const out: DrawingDisplay = {}
  const anchor = find(root, (el) => el.namespaceURI === NS.wp && el.localName === 'anchor')
  const inline = anchor ? undefined : find(root, (el) => el.namespaceURI === NS.wp && el.localName === 'inline')
  if (anchor || inline) {
    // DrawingML (the mc:Choice branch when there is one)
    if (anchor) out.anchor = drawingMLAnchor(anchor)
    const container = (anchor ?? inline) as Element
    const spPr = find(container, (el) => el.localName === 'spPr')
    const solid = spPr ? child(spPr, 'solidFill') : undefined
    const srgb = solid ? child(solid, 'srgbClr') : undefined
    out.fill = hexColor(srgb?.getAttribute('val'))
    const line = spPr ? child(spPr, 'ln') : undefined
    if (spPr && child(spPr, 'noFill') && (!line || child(line, 'noFill'))) out.invisible = true
    out.textBox = textBoxParagraphs(container, true)
    const bodyPr = find(container, (el) => el.namespaceURI === WPS_NS && el.localName === 'bodyPr')
    const anchorAttr = bodyPr?.getAttribute('anchor')
    out.textAnchor = anchorAttr === 'ctr' ? 'middle' : anchorAttr === 'b' ? 'bottom' : undefined
    return out
  }
  // VML (w:pict / w:object / the mc:Fallback of older writers)
  let shape: Element | undefined
  walkElements(root, (el) => {
    if (shape) return false
    if (el.namespaceURI === NS.v && VML_SHAPES.has(el.localName ?? '')) {
      shape = el
      return false
    }
    return true
  })
  if (!shape) return out
  const style = parseStyle(shape.getAttribute('style'))
  out.widthEmu = lengthToEmu(style.get('width'))
  out.heightEmu = lengthToEmu(style.get('height'))
  out.anchor = vmlAnchor(shape, style)
  const filled = shape.getAttribute('filled')
  const off = (value: string | null) => value === 'f' || value === 'false'
  if (!off(filled)) out.fill = hexColor(shape.getAttribute('fillcolor'))
  else if (off(shape.getAttribute('stroked'))) out.invisible = true
  out.textBox = textBoxParagraphs(shape, false)
  const textAnchor = style.get('v-text-anchor') ?? ''
  out.textAnchor = textAnchor.startsWith('middle') ? 'middle' : textAnchor.startsWith('bottom') ? 'bottom' : undefined
  return out
}
