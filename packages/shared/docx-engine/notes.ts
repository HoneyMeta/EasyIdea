/**
 * Footnotes / endnotes and hyperlinks.
 */
import type { DocxDocument, ParagraphRef } from './document'
import { DocxError } from './errors'
import { boundaryPosition, buildRunContent, createRun, isolateOffsets, splitRunAfter, splitRunBefore } from './inline'
import { computeLayout } from './layout'
import { CONTENT_TYPES, REL_TYPES } from './package'
import { ensureNamedStyle, getStyleSheet, RPR_ORDER } from './styles'
import {
  childW,
  createW,
  type Element,
  elementChildren,
  isW,
  NS,
  setOrderedChild,
  wAttr,
  WORD_NAMESPACE_DECLS
} from './xml'

const DECLS = Object.entries(WORD_NAMESPACE_DECLS)
  .map(([prefix, uri]) => `xmlns:${prefix}="${uri}"`)
  .join(' ')

function ensureNotesPart(doc: DocxDocument, kind: 'footnote' | 'endnote'): { part: string; created: boolean } {
  const relType = kind === 'footnote' ? REL_TYPES.footnotes : REL_TYPES.endnotes
  const existing = doc.relatedPart(relType)
  if (existing) return { part: existing, created: false }
  const name = doc.pkg.hasPart(`word/${kind}s.xml`)
    ? doc.pkg.uniquePartName(`word/${kind}s`, 'xml', 2)
    : `word/${kind}s.xml`
  const root = `${kind}s`
  doc.pkg.addRelatedPart(
    doc.mainPart,
    name,
    relType,
    kind === 'footnote' ? CONTENT_TYPES.footnotes : CONTENT_TYPES.endnotes,
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:${root} ${DECLS} mc:Ignorable="w14"><w:${kind} w:type="separator" w:id="-1"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:separator/></w:r></w:p></w:${kind}><w:${kind} w:type="continuationSeparator" w:id="0"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:continuationSeparator/></w:r></w:p></w:${kind}></w:${root}>`
  )
  return { part: name, created: true }
}

export interface AddNoteOptions {
  paragraph: ParagraphRef
  /** Reference position (default: end of paragraph, or after `quote`). */
  offset?: number
  quote?: string
  text: string
  kind?: 'footnote' | 'endnote'
}

export function addFootnote(
  doc: DocxDocument,
  options: AddNoteOptions
): { op: string; noteId: number; partCreated: boolean; paraId: string } {
  const kind = options.kind ?? 'footnote'
  const entry = doc.resolveParagraph(options.paragraph)
  const layout0 = computeLayout(entry.el, entry.fieldsIn)
  let offset = options.offset ?? layout0.text.length
  if (options.quote) {
    const found = layout0.text.indexOf(options.quote)
    if (found < 0) throw new DocxError(`Quoted text "${options.quote}" not found`, 'text-not-found')
    offset = found + options.quote.length
  }
  if (offset < 0 || offset > layout0.text.length) throw new DocxError('offset out of range', 'range-out-of-bounds')
  const { part, created } = ensureNotesPart(doc, kind)
  const notesDom = doc.pkg.getXml(part)
  const root = notesDom.documentElement as Element
  const ids = elementChildren(root)
    .filter((el) => isW(el, kind))
    .map((el) => Number(wAttr(el, 'id')))
    .filter(Number.isFinite)
  const noteId = Math.max(0, ...ids) + 1
  const refStyle = ensureNamedStyle(
    doc,
    'character',
    `${kind} reference`,
    kind === 'footnote' ? 'FootnoteReference' : 'EndnoteReference',
    '<w:basedOn w:val="DefaultParagraphFont"/><w:uiPriority w:val="99"/><w:unhideWhenUsed/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr>'
  )
  const textStyle = ensureNamedStyle(
    doc,
    'paragraph',
    `${kind} text`,
    kind === 'footnote' ? 'FootnoteText' : 'EndnoteText',
    '<w:uiPriority w:val="99"/><w:unhideWhenUsed/><w:pPr><w:snapToGrid w:val="0"/></w:pPr><w:rPr><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr>'
  )
  const note = createW(notesDom, kind, { id: noteId })
  options.text.split(/\r?\n/).forEach((line, index) => {
    const p = createW(notesDom, 'p')
    p.setAttributeNS(NS.w14, 'w14:paraId', doc.newParaId())
    p.appendChild(createW(notesDom, 'pPr', undefined, [createW(notesDom, 'pStyle', { val: textStyle })]))
    if (index === 0) {
      p.appendChild(
        createRun(notesDom, createW(notesDom, 'rPr', undefined, [createW(notesDom, 'rStyle', { val: refStyle })]), [
          createW(notesDom, kind === 'footnote' ? 'footnoteRef' : 'endnoteRef')
        ])
      )
      line = ` ${line}`
    }
    if (line) p.appendChild(createRun(notesDom, null, buildRunContent(notesDom, line)))
    note.appendChild(p)
  })
  if (!root.getAttributeNS(NS.xmlns, 'w14')) root.setAttributeNS(NS.xmlns, 'xmlns:w14', NS.w14)
  root.appendChild(note)
  doc.touch(part)

  const dom = entry.el.ownerDocument
  const layout = isolateOffsets(entry.el, entry.fieldsIn, [offset])
  const position = boundaryPosition(layout, offset, 'left')
  const run = createRun(dom, createW(dom, 'rPr', undefined, [createW(dom, 'rStyle', { val: refStyle })]), [
    createW(dom, kind === 'footnote' ? 'footnoteReference' : 'endnoteReference', { id: noteId })
  ])
  position.parent.insertBefore(run, position.before)
  const paraId = doc.ensureParaId(entry)
  doc.pkg.markDirty(entry.part)
  return { op: kind === 'footnote' ? 'addFootnote' : 'addEndnote', noteId, partCreated: created, paraId }
}

export interface AddHyperlinkOptions {
  paragraph: ParagraphRef
  start?: number
  end?: number
  quote?: string
  url?: string
  /** Internal bookmark name (instead of url). */
  anchor?: string
  tooltip?: string
}

/** Wrap a text range in a hyperlink (the range must lie within one container and avoid fields). */
export function addHyperlink(
  doc: DocxDocument,
  options: AddHyperlinkOptions
): { op: 'addHyperlink'; relId: string | null; paraId: string } {
  if (!options.url && !options.anchor) throw new DocxError('url or anchor is required', 'invalid-argument')
  const entry = doc.resolveParagraph(options.paragraph)
  const base = computeLayout(entry.el, entry.fieldsIn)
  let start = options.start ?? 0
  let end = options.end ?? base.text.length
  if (options.quote) {
    const found = base.text.indexOf(options.quote)
    if (found < 0) throw new DocxError(`Quoted text "${options.quote}" not found`, 'text-not-found')
    start = found
    end = found + options.quote.length
  }
  if (start < 0 || end > base.text.length || end <= start)
    throw new DocxError('Invalid hyperlink range', 'range-out-of-bounds')
  for (const span of base.spans) {
    if (span.end > span.start && span.start < end && start < span.end) {
      throw new DocxError(`Hyperlink range overlaps a protected ${span.kind}`, 'edit-cuts-protected')
    }
  }
  const layout = isolateOffsets(entry.el, entry.fieldsIn, [start, end])
  const segs = layout.segs.filter((seg) => seg.start >= start && seg.end <= end)
  const first = segs[0]
  const last = segs[segs.length - 1]
  if (!first?.run || !last?.run) throw new DocxError('Nothing to link', 'range-out-of-bounds')
  const firstRun = splitRunBefore(first.run, first.node) ?? first.run
  const lastRun = last.run === first.run ? firstRun : last.run
  splitRunAfter(lastRun, last.node)
  if (firstRun.parentNode !== lastRun.parentNode) {
    throw new DocxError('Hyperlink range spans different containers (hyperlinks, revisions...)', 'unsupported-range')
  }
  if (isW(firstRun.parentNode, 'hyperlink'))
    throw new DocxError('Range is already inside a hyperlink', 'unsupported-range')
  const dom = entry.el.ownerDocument
  const link = createW(dom, 'hyperlink')
  let relId: string | null = null
  if (options.url) {
    relId = doc.pkg.rels(entry.part).add(REL_TYPES.hyperlink, options.url, 'External')
    link.setAttributeNS(NS.r, 'r:id', relId)
  } else link.setAttributeNS(NS.w, 'w:anchor', options.anchor as string)
  if (options.tooltip) link.setAttributeNS(NS.w, 'w:tooltip', options.tooltip)
  link.setAttributeNS(NS.w, 'w:history', '1')
  const sheet = getStyleSheet(doc)
  const styleId =
    sheet.resolve('Hyperlink', 'character')?.id ??
    ensureNamedStyle(
      doc,
      'character',
      'Hyperlink',
      'Hyperlink',
      '<w:basedOn w:val="DefaultParagraphFont"/><w:uiPriority w:val="99"/><w:unhideWhenUsed/><w:rPr><w:color w:val="0563C1" w:themeColor="hyperlink"/><w:u w:val="single"/></w:rPr>'
    )
  firstRun.parentNode?.insertBefore(link, firstRun)
  let cur: Element | null = firstRun
  for (;;) {
    const next: Element | null = cur.nextSibling as Element | null
    link.appendChild(cur)
    if (isW(cur, 'r')) {
      let rPr = childW(cur, 'rPr')
      if (!rPr) {
        rPr = createW(dom, 'rPr')
        cur.insertBefore(rPr, cur.firstChild)
      }
      setOrderedChild(rPr, createW(dom, 'rStyle', { val: styleId }), RPR_ORDER)
    }
    if (cur === lastRun || !next) break
    cur = next
  }
  const paraId = doc.ensureParaId(entry)
  doc.pkg.markDirty(entry.part)
  return { op: 'addHyperlink', relId, paraId }
}
