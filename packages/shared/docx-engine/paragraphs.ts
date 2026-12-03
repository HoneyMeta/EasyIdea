/**
 * Paragraph-level operations: style apply, heading normalisation, paragraph insertion.
 */
import type { DocxDocument, ParagraphRef } from './document'
import { DocxError } from './errors'
import { buildRunContent, createRevisionWrapper, createRun, type TrackedOptions } from './inline'
import { computeLayout } from './layout'
import type { ParagraphEntry } from './model'
import { ensureHeadingStyle, getPPr, getStyleSheet, paragraphHeadingLevel, paragraphStyleId, PPR_ORDER } from './styles'
import { childW, createW, type Element, elementChildren, insertAfter, isW, NS, setOrderedChild } from './xml'

export function setParagraphStyleId(p: Element, styleId: string | null): void {
  const pPr = getPPr(p, styleId !== null)
  if (!pPr) return
  const existing = childW(pPr, 'pStyle')
  if (styleId === null) {
    if (existing) pPr.removeChild(existing)
    return
  }
  setOrderedChild(pPr, createW(p.ownerDocument, 'pStyle', { val: styleId }), PPR_ORDER)
}

export interface StyleChangeSummary {
  op: string
  changed: Array<{ paraId: string; paragraphIndex: number; from: string | null; to: string | null }>
  createdStyles: string[]
}

/** Apply a paragraph style (by id or name) to paragraphs. */
export function applyParagraphStyle(
  doc: DocxDocument,
  refs: ParagraphRef | ParagraphRef[],
  style: string
): StyleChangeSummary {
  const sheet = getStyleSheet(doc)
  const info = sheet.resolve(style, 'paragraph')
  const createdStyles: string[] = []
  let styleId = info?.id
  if (!styleId) {
    const heading = /^(?:heading|标题)\s*([1-9])$/i.exec(style.trim())
    if (!heading) throw new DocxError(`Paragraph style "${style}" not found`, 'style-not-found', { style })
    const created = ensureHeadingStyle(doc, Number(heading[1]))
    styleId = created.styleId
    if (created.created) createdStyles.push(styleId)
  }
  const summary: StyleChangeSummary = { op: 'applyParagraphStyle', changed: [], createdStyles }
  for (const ref of Array.isArray(refs) ? refs : [refs]) {
    const entry = doc.resolveParagraph(ref)
    const from = paragraphStyleId(entry.el)
    setParagraphStyleId(entry.el, styleId)
    summary.changed.push({ paraId: doc.ensureParaId(entry), paragraphIndex: entry.index, from, to: styleId })
    doc.pkg.markDirty(entry.part)
  }
  return summary
}

export interface NormalizeHeadingsOptions {
  /** Explicit levels per paragraph; when omitted, paragraphs with an implied heading level are normalised. */
  levels?: Array<{ paragraph: ParagraphRef; level: number }>
  /** Shift all detected levels (e.g. -1 to promote). */
  shift?: number
  /** Remove direct w:outlineLvl from normalised paragraphs (default true). */
  removeDirectOutline?: boolean
  dryRun?: boolean
}

/**
 * Map heading paragraphs to the built-in "heading N" styles (creating missing ones).
 * Detection uses direct outline level, the style chain's outline level or a "heading N" style name.
 */
export function normalizeHeadings(
  doc: DocxDocument,
  options: NormalizeHeadingsOptions = {}
): StyleChangeSummary & {
  headings: Array<{ paraId: string | null; paragraphIndex: number; level: number; text: string }>
} {
  const sheet = getStyleSheet(doc)
  const targets: Array<{ entry: ParagraphEntry; level: number }> = []
  if (options.levels) {
    for (const item of options.levels) targets.push({ entry: doc.resolveParagraph(item.paragraph), level: item.level })
  } else {
    for (const entry of doc.index().paragraphs) {
      const level = paragraphHeadingLevel(sheet, entry.el)
      if (level === null) continue
      if (!computeLayout(entry.el, entry.fieldsIn).text.trim()) continue
      targets.push({ entry, level: Math.min(9, Math.max(1, level + (options.shift ?? 0))) })
    }
  }
  const summary = {
    op: 'normalizeHeadings',
    changed: [] as StyleChangeSummary['changed'],
    createdStyles: [] as string[],
    headings: [] as Array<{ paraId: string | null; paragraphIndex: number; level: number; text: string }>
  }
  for (const { entry, level } of targets) {
    if (!(level >= 1 && level <= 9)) throw new DocxError(`Heading level ${level} out of range`, 'invalid-argument')
    summary.headings.push({
      paraId: doc.paraIdOf(entry.el),
      paragraphIndex: entry.index,
      level,
      text: computeLayout(entry.el, entry.fieldsIn).text
    })
    if (options.dryRun) continue
    const { styleId, created } = ensureHeadingStyle(doc, level)
    if (created) summary.createdStyles.push(styleId)
    const from = paragraphStyleId(entry.el)
    const pPr = childW(entry.el, 'pPr')
    const directOutline = pPr ? childW(pPr, 'outlineLvl') : null
    if (from === styleId && !directOutline) continue
    setParagraphStyleId(entry.el, styleId)
    if (directOutline && options.removeDirectOutline !== false) pPr?.removeChild(directOutline)
    summary.changed.push({ paraId: doc.ensureParaId(entry), paragraphIndex: entry.index, from, to: styleId })
    doc.pkg.markDirty(entry.part)
  }
  return summary
}

export interface InsertParagraphOptions {
  text?: string
  style?: string
  /** Copy paragraph properties (minus section break) from the reference paragraph (default false). */
  inheritProperties?: boolean
  tracked?: TrackedOptions
}

/** Insert a new paragraph after (or before) a reference paragraph. */
export function insertParagraph(
  doc: DocxDocument,
  ref: ParagraphRef,
  position: 'after' | 'before',
  options: InsertParagraphOptions = {}
): { op: string; paraId: string } {
  const entry = doc.resolveParagraph(ref)
  const dom = entry.el.ownerDocument
  const p = createW(dom, 'p')
  const paraId = doc.newParaId()
  p.setAttributeNS(NS.w14, 'w14:paraId', paraId)
  let pPr: Element | null = null
  if (options.inheritProperties) {
    const source = childW(entry.el, 'pPr')
    if (source) {
      pPr = source.cloneNode(true) as Element
      for (const child of elementChildren(pPr))
        if (isW(child, 'sectPr') || isW(child, 'pPrChange')) pPr.removeChild(child)
      const markRPr = childW(pPr, 'rPr')
      if (markRPr)
        for (const child of elementChildren(markRPr))
          if (['ins', 'del', 'moveFrom', 'moveTo', 'rPrChange'].includes(child.localName as string))
            markRPr.removeChild(child)
    }
  }
  if (pPr) p.appendChild(pPr)
  if (options.style) {
    const style = getStyleSheet(doc).resolve(options.style, 'paragraph')
    if (!style) throw new DocxError(`Paragraph style "${options.style}" not found`, 'style-not-found')
    setParagraphStyleId(p, style.id)
  }
  if (options.tracked) {
    const props = getPPr(p, true) as Element
    const rPr = childW(props, 'rPr') ?? setOrderedChild(props, createW(dom, 'rPr'), PPR_ORDER)
    rPr.insertBefore(createRevisionWrapper(dom, 'ins', doc.newNumericId(), options.tracked), rPr.firstChild)
  }
  if (options.text) {
    const run = createRun(dom, null, buildRunContent(dom, options.text))
    if (options.tracked) {
      const ins = createRevisionWrapper(dom, 'ins', doc.newNumericId(), options.tracked)
      ins.appendChild(run)
      p.appendChild(ins)
    } else p.appendChild(run)
  }
  if (position === 'after') {
    // a paragraph carrying a section break ends its section: the new paragraph starts the next one
    insertAfter(p, entry.el)
  } else entry.el.parentNode?.insertBefore(p, entry.el)
  doc.touch(entry.part)
  return { op: 'insertParagraph', paraId }
}
