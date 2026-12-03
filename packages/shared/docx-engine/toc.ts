/**
 * Table of contents: insert or update a TOC field whose cached result is generated from the
 * document's headings (hyperlinked to _Toc bookmarks). Page numbers are NOT computed (no layout
 * engine): each entry carries a PAGEREF field with a placeholder result, and the TOC field is
 * marked dirty so Word/WPS refresh it on open.
 */
import type { DocxDocument, ParagraphRef } from './document'
import { DocxError } from './errors'
import { buildRunContent, createRun } from './inline'
import { computeLayout } from './layout'
import type { ParagraphEntry } from './model'
import { REL_TYPES } from './package'
import { fieldRuns } from './sections'
import { ensureNamedStyle, getStyleSheet, paragraphHeadingLevel } from './styles'
import { textWidthTwips } from './tables'
import {
  childW,
  createW,
  type Document,
  type Element,
  elementChildren,
  insertAfter,
  isW,
  NS,
  walkElements,
  wAttr
} from './xml'

export interface TocOptions {
  /** Heading levels to include, e.g. [1, 3] (default). */
  levels?: [number, number]
  /** Title paragraph text (e.g. "目录"); omitted → no title. */
  title?: string
  /** Placeholder shown as page number until the field is updated (default ""). */
  pagePlaceholder?: string
  /** Insert after this paragraph (default: at the start of the body). */
  after?: ParagraphRef
  /** Also set w:updateFields in settings.xml so Word asks to refresh fields on open. */
  updateFieldsOnOpen?: boolean
}

interface Heading {
  entry: ParagraphEntry
  level: number
  text: string
}

function collectHeadings(doc: DocxDocument, min: number, max: number, exclude: Set<Element>): Heading[] {
  const sheet = getStyleSheet(doc)
  const out: Heading[] = []
  for (const entry of doc.index().paragraphs) {
    if (exclude.has(entry.el)) continue
    const level = paragraphHeadingLevel(sheet, entry.el)
    if (level === null || level < min || level > max) continue
    const text = computeLayout(entry.el, entry.fieldsIn)
      .text.replace(/[\t\n￼]+/g, ' ')
      .trim()
    if (text) out.push({ entry, level, text })
  }
  return out
}

function tocBookmark(doc: DocxDocument, heading: Heading): string {
  // reuse an existing _Toc bookmark at the paragraph start
  for (const child of elementChildren(heading.entry.el)) {
    if (isW(child, 'bookmarkStart') && (wAttr(child, 'name') || '').startsWith('_Toc'))
      return wAttr(child, 'name') as string
  }
  const name = `_Toc${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`
  const dom = heading.entry.el.ownerDocument
  const id = doc.newNumericId()
  const start = createW(dom, 'bookmarkStart', { id, name })
  const end = createW(dom, 'bookmarkEnd', { id })
  const pPr = childW(heading.entry.el, 'pPr')
  heading.entry.el.insertBefore(start, pPr ? pPr.nextSibling : heading.entry.el.firstChild)
  heading.entry.el.appendChild(end)
  doc.pkg.markDirty(heading.entry.part)
  return name
}

function tocStyle(doc: DocxDocument, level: number, width: number): string {
  return ensureNamedStyle(
    doc,
    'paragraph',
    `toc ${level}`,
    `TOC${level}`,
    `<w:basedOn w:val="${getStyleSheet(doc).defaultStyle('paragraph')?.id ?? 'Normal'}"/><w:next w:val="${getStyleSheet(doc).defaultStyle('paragraph')?.id ?? 'Normal'}"/><w:uiPriority w:val="39"/><w:unhideWhenUsed/><w:pPr><w:tabs><w:tab w:val="right" w:leader="dot" w:pos="${width}"/></w:tabs><w:spacing w:after="100"/><w:ind w:left="${(level - 1) * 420}"/></w:pPr>`
  )
}

function buildTocParagraphs(
  doc: DocxDocument,
  dom: Document | null,
  headings: Heading[],
  options: TocOptions,
  instr: string
): Element[] {
  const width = textWidthTwips(doc)
  const paragraphs: Element[] = []
  const newParagraph = (styleId: string | null) => {
    const p = createW(dom, 'p')
    p.setAttributeNS(NS.w14, 'w14:paraId', doc.newParaId())
    if (styleId) p.appendChild(createW(dom, 'pPr', undefined, [createW(dom, 'pStyle', { val: styleId })]))
    return p
  }
  const [begin, instrRun, separate, , end] = fieldRuns(dom, instr, '', null)
  ;(childW(begin, 'fldChar') as Element).setAttributeNS(NS.w, 'w:dirty', 'true')
  if (headings.length === 0) {
    const p = newParagraph(null)
    p.appendChild(begin)
    p.appendChild(instrRun)
    p.appendChild(separate)
    p.appendChild(createRun(dom, null, buildRunContent(dom, '未找到目录项。No table of contents entries found.')))
    p.appendChild(end)
    return [p]
  }
  headings.forEach((heading, index) => {
    const p = newParagraph(tocStyle(doc, heading.level, width))
    if (index === 0) {
      p.appendChild(begin)
      p.appendChild(instrRun)
      p.appendChild(separate)
    }
    const bookmark = tocBookmark(doc, heading)
    const link = createW(dom, 'hyperlink', { anchor: bookmark, history: 1 })
    link.appendChild(createRun(dom, null, buildRunContent(dom, heading.text)))
    link.appendChild(createRun(dom, null, [createW(dom, 'tab')]))
    for (const run of fieldRuns(dom, `PAGEREF ${bookmark} \\h`, options.pagePlaceholder ?? '', null))
      link.appendChild(run)
    p.appendChild(link)
    if (index === headings.length - 1) p.appendChild(end)
    paragraphs.push(p)
  })
  return paragraphs
}

/** Remove empty placeholder runs (PAGEREF results with empty text are fine, but `fieldRuns` writes "1" for ''). */
function fixEmptyResults(paragraphs: Element[], placeholder: string): void {
  if (placeholder) return
  for (const p of paragraphs) {
    walkElements(p, (el) => {
      if (isW(el, 'instrText') && /PAGEREF/.test(el.textContent || '')) {
        // runs: begin, instr, separate, result, end → clear the result run text
        const instrRun = el.parentNode as Element
        const separateRun = instrRun.nextSibling as Element | null
        const resultRun = separateRun?.nextSibling as Element | null
        const t = resultRun ? childW(resultRun, 't') : null
        if (resultRun && t) resultRun.parentNode?.removeChild(resultRun)
      }
    })
  }
}

function setUpdateFields(doc: DocxDocument): void {
  const settings = doc.settingsDom()
  if (!settings?.documentElement) return
  const root = settings.documentElement
  if (childW(root, 'updateFields')) return
  const el = createW(settings, 'updateFields', { val: 'true' })
  const anchor = elementChildren(root).find((child) =>
    ['hdrShapeDefaults', 'footnotePr', 'endnotePr', 'compat', 'docVars', 'rsids'].includes(child.localName as string)
  )
  root.insertBefore(el, anchor ?? null)
  doc.touch(doc.relatedPart(REL_TYPES.settings) as string)
}

interface TocField {
  beginParagraph: ParagraphEntry
  endParagraph: ParagraphEntry
  instr: string
}

function findTocFields(doc: DocxDocument): TocField[] {
  const out: TocField[] = []
  const paragraphs = doc.index().paragraphs
  for (let i = 0; i < paragraphs.length; i++) {
    const entry = paragraphs[i]
    const layout = computeLayout(entry.el, entry.fieldsIn)
    const field = layout.fields.find((item) => !item.continuesFromPrevious && /^TOC\b/i.test(item.instr))
    if (!field) continue
    let j = i
    if (field.continuesToNext) {
      j = i + 1
      while (j < paragraphs.length) {
        const next = computeLayout(paragraphs[j].el, paragraphs[j].fieldsIn)
        const first = next.fields[0]
        if (!first?.continuesFromPrevious || !first.continuesToNext) break
        j++
      }
      if (j >= paragraphs.length) j = paragraphs.length - 1
    }
    out.push({ beginParagraph: entry, endParagraph: paragraphs[j], instr: field.instr })
    i = j
  }
  return out
}

function parseLevels(instr: string): [number, number] {
  const match = /\\o\s+"(\d)-(\d)"/.exec(instr)
  return match ? [Number(match[1]), Number(match[2])] : [1, 3]
}

export interface TocChangeSummary {
  op: 'insertToc' | 'updateToc'
  entries: number
  paraIds: string[]
  levels: [number, number]
  pageNumbersComputed: false
}

export function insertToc(doc: DocxDocument, options: TocOptions = {}): TocChangeSummary {
  const levels = options.levels ?? [1, 3]
  const dom = doc.mainDom
  const instr = `TOC \\o "${levels[0]}-${levels[1]}" \\h \\z \\u`
  const headings = collectHeadings(doc, levels[0], levels[1], new Set())
  const paragraphs = buildTocParagraphs(doc, dom, headings, options, instr)
  fixEmptyResults(paragraphs, options.pagePlaceholder ?? '')
  const blocks: Element[] = []
  if (options.title) {
    const titleStyle = getStyleSheet(doc).resolve('TOC Heading', 'paragraph')
    const title = createW(dom, 'p')
    title.setAttributeNS(NS.w14, 'w14:paraId', doc.newParaId())
    if (titleStyle) title.appendChild(createW(dom, 'pPr', undefined, [createW(dom, 'pStyle', { val: titleStyle.id })]))
    else title.appendChild(createW(dom, 'pPr', undefined, [createW(dom, 'jc', { val: 'center' })]))
    title.appendChild(
      createRun(
        dom,
        titleStyle ? null : createW(dom, 'rPr', undefined, [createW(dom, 'b')]),
        buildRunContent(dom, options.title)
      )
    )
    blocks.push(title)
  }
  blocks.push(...paragraphs)
  const anchor = options.after !== undefined ? doc.resolveParagraph(options.after) : undefined
  if (anchor) {
    let ref: Element = anchor.el
    for (const block of blocks) {
      insertAfter(block, ref)
      ref = block
    }
  } else {
    const body = doc.body
    const first = elementChildren(body)[0] ?? null
    for (const block of blocks) body.insertBefore(block, first)
  }
  if (options.updateFieldsOnOpen) setUpdateFields(doc)
  doc.touch(doc.mainPart)
  return {
    op: 'insertToc',
    entries: headings.length,
    paraIds: blocks.map((el) => el.getAttributeNS(NS.w14, 'paraId') as string),
    levels,
    pageNumbersComputed: false
  }
}

/** Regenerate the cached result of existing TOC fields (or insert one when none exists). */
export function updateToc(doc: DocxDocument, options: TocOptions = {}): TocChangeSummary {
  const fields = findTocFields(doc)
  if (fields.length === 0) return insertToc(doc, options)
  let entries = 0
  const paraIds: string[] = []
  let levels: [number, number] = [1, 3]
  for (const field of fields.reverse()) {
    levels = options.levels ?? parseLevels(field.instr)
    const all = doc.index().paragraphs
    const tocParagraphs = all.slice(field.beginParagraph.index, field.endParagraph.index + 1)
    const firstLayout = computeLayout(field.beginParagraph.el, field.beginParagraph.fieldsIn)
    const tocField = firstLayout.fields.find((item) => /^TOC\b/i.test(item.instr))
    if (tocField && tocField.start > 0 && firstLayout.text.slice(0, tocField.start).trim()) {
      throw new DocxError(
        'TOC field shares its first paragraph with other text; cannot regenerate safely',
        'unsupported-toc'
      )
    }
    const exclude = new Set(tocParagraphs.map((entry) => entry.el))
    const headings = collectHeadings(doc, levels[0], levels[1], exclude)
    const paragraphs = buildTocParagraphs(doc, field.beginParagraph.el.ownerDocument, headings, options, field.instr)
    fixEmptyResults(paragraphs, options.pagePlaceholder ?? '')
    const firstEl = field.beginParagraph.el
    const parent = firstEl.parentNode as Element
    for (const p of paragraphs) parent.insertBefore(p, firstEl)
    // keep a section break carried by the last TOC paragraph
    const lastPPr = childW(field.endParagraph.el, 'pPr')
    const sectPr = lastPPr ? childW(lastPPr, 'sectPr') : null
    if (sectPr) {
      const last = paragraphs[paragraphs.length - 1]
      let pPr = childW(last, 'pPr')
      if (!pPr) {
        pPr = createW(last.ownerDocument, 'pPr')
        last.insertBefore(pPr, last.firstChild)
      }
      pPr.appendChild(sectPr)
    }
    for (const entry of tocParagraphs) entry.el.parentNode?.removeChild(entry.el)
    entries += headings.length
    paraIds.push(...paragraphs.map((el) => el.getAttributeNS(NS.w14, 'paraId') as string))
    doc.touch(doc.mainPart)
  }
  if (options.updateFieldsOnOpen) setUpdateFields(doc)
  return { op: 'updateToc', entries, paraIds, levels, pageNumbersComputed: false }
}
