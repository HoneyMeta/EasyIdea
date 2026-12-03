/**
 * Images: insert inline pictures (PNG/JPEG/GIF/BMP, SVG with PNG fallback), replace image bytes by
 * relationship id, list images.
 */
import type { DocxDocument, ParagraphRef } from './document'
import { DocxError } from './errors'
import { boundaryPosition, isolateOffsets } from './inline'
import { computeLayout } from './layout'
import { drawingExtentOf, imageRelIdsOf } from './model'
import { IMAGE_CONTENT_TYPES, REL_TYPES, relativeTarget } from './package'
import { toTwips } from './sections'
import { textWidthTwips } from './tables'
import { createW, type Element, escapeXmlAttr, insertAfter, NS, parseFragment, walkElements } from './xml'

export const EMU_PER_TWIP = 635
export const EMU_PER_PIXEL = 9525

export interface ImageInfo {
  width: number
  height: number
  type: 'png' | 'jpeg' | 'gif' | 'bmp' | 'svg' | 'webp' | 'unknown'
}

/** Pixel size of common image formats (null when unknown). */
export function imageInfo(data: Uint8Array): ImageInfo | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (data.length >= 24 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) {
    return { width: view.getUint32(16), height: view.getUint32(20), type: 'png' }
  }
  if (data.length >= 10 && data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46) {
    return { width: view.getUint16(6, true), height: view.getUint16(8, true), type: 'gif' }
  }
  if (data.length >= 26 && data[0] === 0x42 && data[1] === 0x4d) {
    return { width: Math.abs(view.getInt32(18, true)), height: Math.abs(view.getInt32(22, true)), type: 'bmp' }
  }
  if (data.length >= 4 && data[0] === 0xff && data[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < data.length) {
      if (data[offset] !== 0xff) {
        offset++
        continue
      }
      const marker = data[offset + 1]
      const length = view.getUint16(offset + 2)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: view.getUint16(offset + 5), width: view.getUint16(offset + 7), type: 'jpeg' }
      }
      offset += 2 + length
    }
    return { width: 0, height: 0, type: 'jpeg' }
  }
  if (data.length >= 30 && data[8] === 0x57 && data[9] === 0x45 && data[10] === 0x42 && data[11] === 0x50) {
    return { width: 0, height: 0, type: 'webp' }
  }
  const head = new TextDecoder().decode(data.subarray(0, Math.min(data.length, 4096)))
  if (/<svg[\s>]/i.test(head)) {
    const tag = head.slice(head.search(/<svg[\s>]/i))
    const num = (name: string) => {
      const match = new RegExp(`\\s${name}\\s*=\\s*["']\\s*([\\d.]+)(px)?\\s*["']`, 'i').exec(
        tag.slice(0, tag.indexOf('>'))
      )
      return match ? Number(match[1]) : 0
    }
    let width = num('width')
    let height = num('height')
    if (!width || !height) {
      const viewBox = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(tag)
      if (viewBox) {
        width = Number(viewBox[1])
        height = Number(viewBox[2])
      }
    }
    return { width, height, type: 'svg' }
  }
  return null
}

function extensionFor(info: ImageInfo | null, contentType?: string): string {
  if (contentType) {
    const entry = Object.entries(IMAGE_CONTENT_TYPES).find(([, type]) => type === contentType)
    if (entry) return entry[0] === 'jpg' ? 'jpeg' : entry[0]
  }
  if (info && info.type !== 'unknown') return info.type
  throw new DocxError('Unknown image format; pass contentType', 'invalid-image')
}

function addMediaPart(
  doc: DocxDocument,
  sourcePart: string,
  data: Uint8Array,
  ext: string
): { relId: string; partName: string } {
  const partName = doc.pkg.uniquePartName('word/media/image', ext)
  doc.pkg.ensureDefaultContentType(ext, IMAGE_CONTENT_TYPES[ext] ?? 'application/octet-stream')
  doc.pkg.setPartBytes(partName, data)
  const relId = doc.pkg.rels(sourcePart).add(REL_TYPES.image, relativeTarget(sourcePart, partName))
  return { relId, partName }
}

export interface InsertImageOptions {
  data: Uint8Array
  contentType?: string
  /** PNG fallback for SVG images (required by older Word versions; recommended). */
  fallbackPng?: Uint8Array
  /** Display size: numbers are EMU; strings accept mm/cm/in/pt/px. Missing dimension keeps aspect ratio. */
  width?: number | string
  height?: number | string
  altText?: string
  name?: string
  /** Insert as a new paragraph after this one. */
  after?: ParagraphRef
  /** Or insert inline into this paragraph at `offset` (default end). */
  paragraph?: ParagraphRef
  offset?: number
  align?: 'left' | 'center' | 'right'
}

function toEmu(value: number | string): number {
  if (typeof value === 'number') return Math.round(value)
  const px = /^\s*([\d.]+)\s*px\s*$/i.exec(value)
  if (px) return Math.round(Number(px[1]) * EMU_PER_PIXEL)
  return toTwips(value) * EMU_PER_TWIP
}

export interface ImageChangeSummary {
  op: string
  relId: string
  partName: string
  paraId: string
  docPrId?: number
  extent: { cx: number; cy: number }
}

function drawingXml(
  relId: string,
  svgRelId: string | null,
  cx: number,
  cy: number,
  docPrId: number,
  name: string,
  alt: string
): string {
  const ext = svgRelId
    ? `<a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="${NS.asvg}" r:embed="${svgRelId}"/></a:ext></a:extLst>`
    : ''
  return `<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${docPrId}" name="${escapeXmlAttr(name)}"${alt ? ` descr="${escapeXmlAttr(alt)}"` : ''}/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="${escapeXmlAttr(name)}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${relId}">${ext}</a:blip><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`
}

export function insertImage(doc: DocxDocument, options: InsertImageOptions): ImageChangeSummary {
  const info = imageInfo(options.data)
  const ext = extensionFor(info, options.contentType)
  const target =
    options.paragraph !== undefined
      ? doc.resolveParagraph(options.paragraph)
      : options.after !== undefined
        ? doc.resolveParagraph(options.after)
        : null
  const part = target ? target.part : doc.mainPart
  let mainData = options.data
  let mainExt = ext
  let svgRelId: string | null = null
  let svgPart: string | null = null
  if (ext === 'svg') {
    if (options.fallbackPng) {
      const svg = addMediaPart(doc, part, options.data, 'svg')
      svgRelId = svg.relId
      svgPart = svg.partName
      mainData = options.fallbackPng
      mainExt = 'png'
    }
  }
  const media = addMediaPart(doc, part, mainData, mainExt)
  const pixel = info && info.width > 0 && info.height > 0 ? info : imageInfo(mainData)
  const ratio = pixel && pixel.width > 0 && pixel.height > 0 ? pixel.height / pixel.width : 0.75
  let cx = options.width !== undefined ? toEmu(options.width) : 0
  let cy = options.height !== undefined ? toEmu(options.height) : 0
  if (!cx && !cy) {
    cx = pixel && pixel.width > 0 ? pixel.width * EMU_PER_PIXEL : 4 * 914400
    const maxCx = textWidthTwips(doc, target ?? undefined) * EMU_PER_TWIP
    if (cx > maxCx) cx = maxCx
    cy = Math.round(cx * ratio)
  } else if (!cy) cy = Math.round(cx * ratio)
  else if (!cx) cx = Math.round(cy / ratio)
  const docPrId = doc.newDocPrId()
  const name = options.name ?? `Picture ${docPrId}`
  const dom = target ? target.el.ownerDocument : doc.mainDom
  const [drawing] = parseFragment(dom, drawingXml(media.relId, svgRelId, cx, cy, docPrId, name, options.altText ?? ''))
  const run = createW(dom, 'r', undefined, [drawing])
  let paraId: string
  if (options.paragraph !== undefined && target) {
    const layout = isolateOffsets(target.el, target.fieldsIn, [
      options.offset ?? computeLayout(target.el, target.fieldsIn).text.length
    ])
    const offset = options.offset ?? layout.text.length
    const position = boundaryPosition(layout, offset, 'left')
    position.parent.insertBefore(run, position.before)
    paraId = doc.ensureParaId(target)
  } else {
    const p = createW(dom, 'p')
    paraId = doc.newParaId()
    p.setAttributeNS(NS.w14, 'w14:paraId', paraId)
    if (options.align) p.appendChild(createW(dom, 'pPr', undefined, [createW(dom, 'jc', { val: options.align })]))
    p.appendChild(run)
    if (target) insertAfter(p, target.el)
    else {
      const body = doc.body
      const sectPr = Array.from({ length: body.childNodes.length }, (_, i) => body.childNodes.item(i)).find(
        (node) => node?.nodeType === 1 && (node as Element).localName === 'sectPr'
      )
      body.insertBefore(p, sectPr ?? null)
    }
  }
  doc.touch(part)
  void svgPart
  return { op: 'insertImage', relId: media.relId, partName: media.partName, paraId, docPrId, extent: { cx, cy } }
}

export interface ReplaceImageOptions {
  relId: string
  /** Story part owning the relationship (default main document). */
  part?: string
  data: Uint8Array
  contentType?: string
  /** 'keepWidth' adjusts heights of drawings using this image to the new aspect ratio. */
  fit?: 'keepExtent' | 'keepWidth'
}

export function replaceImage(
  doc: DocxDocument,
  options: ReplaceImageOptions
): ImageChangeSummary & { drawingsUpdated: number } {
  const part = options.part ?? doc.mainPart
  const rels = doc.pkg.rels(part)
  const rel = rels.get(options.relId)
  if (!rel) throw new DocxError(`Relationship ${options.relId} not found in ${part}`, 'image-not-found')
  const oldPart = rels.targetPart(rel)
  if (!oldPart || !doc.pkg.hasPart(oldPart))
    throw new DocxError('Image relationship has no target part', 'image-not-found')
  const info = imageInfo(options.data)
  const ext = extensionFor(info, options.contentType)
  const oldExt = oldPart.slice(oldPart.lastIndexOf('.') + 1).toLowerCase()
  let partName = doc.pkg.partName(oldPart)
  if (oldExt === ext || (oldExt === 'jpg' && ext === 'jpeg')) {
    doc.pkg.setPartBytes(partName, options.data)
  } else {
    partName = doc.pkg.uniquePartName('word/media/image', ext)
    doc.pkg.ensureDefaultContentType(ext, IMAGE_CONTENT_TYPES[ext] ?? 'application/octet-stream')
    doc.pkg.setPartBytes(partName, options.data)
    rels.setTarget(options.relId, relativeTarget(part, partName))
    if (!isPartReferenced(doc, oldPart)) doc.pkg.removePart(oldPart)
  }
  let updated = 0
  let extent = { cx: 0, cy: 0 }
  const dom = doc.pkg.getXml(part)
  walkElements(dom, (el) => {
    if (el.localName !== 'drawing' || !imageRelIdsOf(el).includes(options.relId)) return
    const current = drawingExtentOf(el)
    if (current) extent = current
    if (options.fit === 'keepWidth' && info && info.width > 0 && info.height > 0 && current) {
      const cy = Math.round((current.cx * info.height) / info.width)
      walkElements(el, (node) => {
        if (
          (node.localName === 'extent' && node.namespaceURI === NS.wp) ||
          (node.localName === 'ext' && node.namespaceURI === NS.a && node.hasAttribute('cy'))
        ) {
          node.setAttribute('cy', String(cy))
        }
      })
      extent = { cx: current.cx, cy }
      updated++
    }
    return false
  })
  if (updated) doc.pkg.markDirty(part)
  return { op: 'replaceImage', relId: options.relId, partName, paraId: '', extent, drawingsUpdated: updated }
}

function isPartReferenced(doc: DocxDocument, partName: string): boolean {
  const wanted = partName.toLowerCase()
  for (const name of doc.pkg.partNames()) {
    if (!name.endsWith('.rels')) continue
    const source = name.replace(/_rels\/([^/]+)\.rels$/, '$1')
    const rels = doc.pkg.rels(source === '.rels' ? '' : source)
    for (const rel of rels.list()) {
      if (rels.targetPart(rel)?.toLowerCase() === wanted) return true
    }
  }
  return false
}

export interface ImageListItem {
  relId: string
  partName: string | null
  contentType: string | null
  part: string
  paragraphIndex: number
  paraId: string | null
  extent: { cx: number; cy: number } | null
  docPrId: number | null
  name: string | null
  description: string | null
  inline: boolean
}

export function listImages(doc: DocxDocument, part: string = doc.mainPart): ImageListItem[] {
  const out: ImageListItem[] = []
  const rels = doc.pkg.rels(part)
  for (const entry of doc.index(part).paragraphs) {
    const layout = computeLayout(entry.el, entry.fieldsIn)
    for (const seg of layout.segs) {
      if (seg.kind !== 'object') continue
      let docPr: Element | null = null
      let inline = true
      walkElements(seg.node, (el) => {
        if (el.localName === 'docPr' && el.namespaceURI === NS.wp && !docPr) docPr = el
        if (el.localName === 'anchor' && el.namespaceURI === NS.wp) inline = false
      })
      for (const relId of imageRelIdsOf(seg.node)) {
        const rel = rels.get(relId)
        const target = rel ? rels.targetPart(rel) : null
        const dp = docPr as Element | null
        out.push({
          relId,
          partName: target,
          contentType: target ? doc.pkg.getContentType(target) : null,
          part,
          paragraphIndex: entry.index,
          paraId: doc.paraIdOf(entry.el),
          extent: drawingExtentOf(seg.node),
          docPrId: dp ? Number(dp.getAttribute('id')) : null,
          name: dp ? dp.getAttribute('name') : null,
          description: dp ? dp.getAttribute('descr') : null,
          inline
        })
      }
    }
  }
  return out
}
