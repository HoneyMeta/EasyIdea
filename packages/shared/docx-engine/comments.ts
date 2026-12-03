/**
 * Comments: list (with anchor text, replies, done state), add (range or quote anchored), reply,
 * resolve, remove. Maintains comments.xml and — when the document uses them or a reply/done state
 * needs them — commentsExtended.xml, plus commentsIds.xml / commentsExtensible.xml / people.xml
 * when already present.
 */
import type { DocxDocument, ParagraphRef } from './document'
import { DocxError } from './errors'
import { boundaryPosition, createRun, isolateOffsets, removeIfEmpty, revisionDate, wordDateToUtc } from './inline'
import { computeLayout, type ParagraphLayout } from './layout'
import type { ParagraphEntry } from './model'
import { CONTENT_TYPES, REL_TYPES } from './package'
import { getStyleSheet } from './styles'
import {
  createNs,
  createW,
  docOf,
  type Document,
  type Element,
  elementChildren,
  ensureIgnorable,
  insertAfter,
  isNs,
  isW,
  NS,
  nsAttr,
  setDirectText,
  walkElements,
  wAttr
} from './xml'

export interface CommentAnchor {
  part: string
  startParagraphIndex: number
  startParaId: string | null
  startOffset: number
  endParagraphIndex: number
  endParaId: string | null
  endOffset: number
}

export interface CommentInfo {
  id: string
  author: string
  initials: string | null
  date: string | null
  text: string
  /** paraId of the comment's last paragraph (key for commentsExtended). */
  paraId: string | null
  parentId: string | null
  replyIds: string[]
  done: boolean
  durableId: string | null
  anchorText: string
  anchor: CommentAnchor | null
}

function commentsPart(doc: DocxDocument): string | null {
  return doc.relatedPart(REL_TYPES.comments)
}

function extPart(doc: DocxDocument, type: string): string | null {
  return doc.relatedPart(type)
}

function commentElements(dom: Document): Element[] {
  return elementChildren(dom.documentElement as Element).filter((el) => isW(el, 'comment'))
}

function commentText(comment: Element): string {
  return elementChildren(comment)
    .filter((el) => isW(el, 'p'))
    .map((p) => computeLayout(p).text)
    .join('\n')
}

function lastParaId(comment: Element): string | null {
  const paragraphs = elementChildren(comment).filter((el) => isW(el, 'p'))
  const last = paragraphs[paragraphs.length - 1]
  return last ? nsAttr(last, NS.w14, 'paraId') : null
}

interface ExtendedEntry {
  el: Element
  paraId: string
  parentParaId: string | null
  done: boolean
}

function readExtended(doc: DocxDocument): Map<string, ExtendedEntry> {
  const map = new Map<string, ExtendedEntry>()
  const part = extPart(doc, REL_TYPES.commentsExtended)
  const dom = doc.pkg.tryGetXml(part)
  if (!dom?.documentElement) return map
  for (const el of elementChildren(dom.documentElement)) {
    if (el.localName !== 'commentEx') continue
    const paraId = nsAttr(el, NS.w15, 'paraId')
    if (!paraId) continue
    map.set(paraId.toUpperCase(), {
      el,
      paraId,
      parentParaId: nsAttr(el, NS.w15, 'paraIdParent'),
      done: ['1', 'true'].includes(nsAttr(el, NS.w15, 'done') || '')
    })
  }
  return map
}

function readDurableIds(doc: DocxDocument): Map<string, string> {
  const map = new Map<string, string>()
  const dom = doc.pkg.tryGetXml(extPart(doc, REL_TYPES.commentsIds))
  if (!dom?.documentElement) return map
  for (const el of elementChildren(dom.documentElement)) {
    const paraId = nsAttr(el, NS.w16cid, 'paraId')
    const durableId = nsAttr(el, NS.w16cid, 'durableId')
    if (paraId && durableId) map.set(paraId.toUpperCase(), durableId)
  }
  return map
}

/** Compute anchor text/positions of all comment ranges in the given stories. */
export function collectCommentAnchors(
  doc: DocxDocument,
  layoutOf?: (entry: ParagraphEntry) => ParagraphLayout
): Map<string, { text: string; anchor: CommentAnchor }> {
  const result = new Map<string, { text: string; anchor: CommentAnchor }>()
  const getLayout = layoutOf ?? ((entry: ParagraphEntry) => computeLayout(entry.el, entry.fieldsIn))
  for (const story of doc.stories()) {
    if (story.kind === 'comments') continue
    const open = new Map<string, { parts: string[]; anchor: CommentAnchor }>()
    for (const entry of doc.index(story.part).paragraphs) {
      const hasMarkers = hasCommentMarkers(entry.el)
      if (!hasMarkers && open.size === 0) continue
      const layout = getLayout(entry)
      let cursor = 0
      const paraId = doc.paraIdOf(entry.el)
      for (const marker of layout.markers) {
        if (
          marker.kind !== 'commentRangeStart' &&
          marker.kind !== 'commentRangeEnd' &&
          marker.kind !== 'commentReference'
        ) {
          continue
        }
        if (open.size) for (const item of open.values()) item.parts.push(layout.text.slice(cursor, marker.offset))
        cursor = marker.offset
        if (marker.kind === 'commentRangeStart') {
          open.set(marker.id, {
            parts: [],
            anchor: {
              part: story.part,
              startParagraphIndex: entry.index,
              startParaId: paraId,
              startOffset: marker.offset,
              endParagraphIndex: entry.index,
              endParaId: paraId,
              endOffset: marker.offset
            }
          })
        } else if (marker.kind === 'commentRangeEnd') {
          const item = open.get(marker.id)
          if (item) {
            item.anchor.endParagraphIndex = entry.index
            item.anchor.endParaId = paraId
            item.anchor.endOffset = marker.offset
            result.set(marker.id, { text: item.parts.join(''), anchor: item.anchor })
            open.delete(marker.id)
          }
        } else if (!result.has(marker.id) && !open.has(marker.id)) {
          result.set(marker.id, {
            text: '',
            anchor: {
              part: story.part,
              startParagraphIndex: entry.index,
              startParaId: paraId,
              startOffset: marker.offset,
              endParagraphIndex: entry.index,
              endParaId: paraId,
              endOffset: marker.offset
            }
          })
        }
      }
      if (open.size) for (const item of open.values()) item.parts.push(`${layout.text.slice(cursor)}\n`)
    }
  }
  return result
}

function hasCommentMarkers(p: Element): boolean {
  let found = false
  walkElements(p, (el) => {
    if (found) return false
    if (isW(el, 'commentRangeStart') || isW(el, 'commentRangeEnd') || isW(el, 'commentReference')) found = true
    return !found
  })
  return found
}

export function listComments(doc: DocxDocument, layoutOf?: (entry: ParagraphEntry) => ParagraphLayout): CommentInfo[] {
  const part = commentsPart(doc)
  const dom = doc.pkg.tryGetXml(part)
  if (!dom?.documentElement) return []
  const extended = readExtended(doc)
  const durable = readDurableIds(doc)
  const anchors = collectCommentAnchors(doc, layoutOf)
  const comments: CommentInfo[] = commentElements(dom).map((el) => {
    const id = wAttr(el, 'id') || ''
    const paraId = lastParaId(el)
    const ext = paraId ? extended.get(paraId.toUpperCase()) : undefined
    const anchor = anchors.get(id)
    return {
      id,
      author: wAttr(el, 'author') || '',
      initials: wAttr(el, 'initials'),
      date: wAttr(el, 'date'),
      text: commentText(el),
      paraId,
      parentId: null,
      replyIds: [],
      done: ext?.done ?? false,
      durableId: paraId ? (durable.get(paraId.toUpperCase()) ?? null) : null,
      anchorText: anchor?.text ?? '',
      anchor: anchor?.anchor ?? null,
      _parentParaId: ext?.parentParaId ?? null
    } as CommentInfo & { _parentParaId: string | null }
  })
  const byParaId = new Map<string, CommentInfo>()
  for (const comment of comments) if (comment.paraId) byParaId.set(comment.paraId.toUpperCase(), comment)
  for (const comment of comments as Array<CommentInfo & { _parentParaId: string | null }>) {
    const parent = comment._parentParaId ? byParaId.get(comment._parentParaId.toUpperCase()) : undefined
    if (parent) {
      comment.parentId = parent.id
      parent.replyIds.push(comment.id)
    }
    delete (comment as Partial<typeof comment>)._parentParaId
  }
  return comments
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

const COMMENTS_ROOT_DECLS = `xmlns:w="${NS.w}" xmlns:r="${NS.r}" xmlns:mc="${NS.mc}" xmlns:w14="${NS.w14}" xmlns:w15="${NS.w15}" mc:Ignorable="w14 w15"`

function ensureCommentsDom(doc: DocxDocument): { dom: Document; part: string } {
  let part = commentsPart(doc)
  if (!part) {
    part = doc.pkg.hasPart('word/comments.xml')
      ? doc.pkg.uniquePartName('word/comments', 'xml', 2)
      : 'word/comments.xml'
    doc.pkg.addRelatedPart(
      doc.mainPart,
      part,
      REL_TYPES.comments,
      CONTENT_TYPES.comments,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:comments ${COMMENTS_ROOT_DECLS}></w:comments>`
    )
  }
  const dom = doc.pkg.getXml(part)
  ensureIgnorable(dom, 'w14', NS.w14)
  return { dom, part }
}

function ensureExtendedDom(doc: DocxDocument, create: boolean): { dom: Document; part: string } | null {
  let part = extPart(doc, REL_TYPES.commentsExtended)
  if (!part) {
    if (!create) return null
    part = doc.pkg.hasPart('word/commentsExtended.xml')
      ? doc.pkg.uniquePartName('word/commentsExtended', 'xml', 2)
      : 'word/commentsExtended.xml'
    doc.pkg.addRelatedPart(
      doc.mainPart,
      part,
      REL_TYPES.commentsExtended,
      CONTENT_TYPES.commentsExtended,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w15:commentsEx xmlns:mc="${NS.mc}" xmlns:w15="${NS.w15}" mc:Ignorable="w15"></w15:commentsEx>`
    )
  }
  return { dom: doc.pkg.getXml(part), part }
}

function randomDurableId(): string {
  return (Math.floor(Math.random() * 0x7ffffffe) + 1).toString(16).toUpperCase().padStart(8, '0')
}

export interface CommentAnchorSpec {
  paragraph: ParagraphRef
  /** Start offset in the paragraph's visible text (default 0). */
  start?: number
  /** End offset (default: end of paragraph, or of endParagraph). */
  end?: number
  /** Anchor the end in another (later) paragraph of the same story. */
  endParagraph?: ParagraphRef
  /** Alternative to start/end: quoted text within the paragraph. */
  quote?: string
  /** 1-based occurrence of `quote` (default 1). */
  occurrence?: number
}

export interface AddCommentOptions {
  anchor: CommentAnchorSpec
  text: string
  author: string
  initials?: string
  date?: string
}

export interface CommentChangeSummary {
  op: string
  commentId: string
  paraId: string | null
  durableId?: string
  partsCreated: string[]
}

function buildCommentElement(
  doc: DocxDocument,
  dom: Document,
  id: number,
  options: { text: string; author: string; initials?: string; date?: string }
): { el: Element; lastParaId: string } {
  const sheet = getStyleSheet(doc)
  const commentTextStyle = sheet.resolve('annotation text', 'paragraph')?.id ?? sheet.get('CommentText')?.id
  const commentRefStyle = sheet.resolve('annotation reference', 'character')?.id ?? sheet.get('CommentReference')?.id
  const el = createW(dom, 'comment', {
    id,
    author: options.author,
    date: revisionDate({ author: options.author, date: options.date }),
    initials: options.initials ?? initialsOf(options.author)
  })
  let lastId = ''
  options.text.split(/\r?\n/).forEach((line, index) => {
    const p = createW(dom, 'p')
    lastId = doc.newParaId()
    p.setAttributeNS(NS.w14, 'w14:paraId', lastId)
    p.setAttributeNS(NS.w14, 'w14:textId', '77777777')
    if (commentTextStyle)
      p.appendChild(createW(dom, 'pPr', undefined, [createW(dom, 'pStyle', { val: commentTextStyle })]))
    if (index === 0) {
      const rPr = commentRefStyle
        ? createW(dom, 'rPr', undefined, [createW(dom, 'rStyle', { val: commentRefStyle })])
        : null
      p.appendChild(createRun(dom, rPr, [createW(dom, 'annotationRef')]))
    }
    if (line) {
      const t = createW(dom, 't')
      setDirectText(t, line)
      p.appendChild(createRun(dom, null, [t]))
    }
    el.appendChild(p)
  })
  return { el, lastParaId: lastId }
}

function initialsOf(author: string): string {
  const words = author.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return ''
  if (/[一-鿿]/.test(author)) return author.trim().slice(0, 2)
  return words
    .map((word) => word[0])
    .join('')
    .slice(0, 4)
    .toUpperCase()
}

function addExtensions(
  doc: DocxDocument,
  paraId: string,
  options: { parentParaId?: string | null; author: string; date?: string; forceExtended: boolean },
  created: string[]
): string | undefined {
  const hadExtended = !!extPart(doc, REL_TYPES.commentsExtended)
  const extended = ensureExtendedDom(doc, options.forceExtended)
  if (extended) {
    if (!hadExtended) created.push(extended.part)
    const el = createNs(extended.dom, NS.w15, 'w15:commentEx', { 'w15:paraId': paraId })
    if (options.parentParaId) el.setAttributeNS(NS.w15, 'w15:paraIdParent', options.parentParaId)
    el.setAttributeNS(NS.w15, 'w15:done', '0')
    ;(extended.dom.documentElement as Element).appendChild(el)
    doc.touch(extended.part)
  }
  let durableId: string | undefined
  const idsPart = extPart(doc, REL_TYPES.commentsIds)
  const extensiblePart = extPart(doc, REL_TYPES.commentsExtensible)
  if (idsPart || extensiblePart) durableId = randomDurableId()
  if (idsPart && durableId) {
    const dom = doc.pkg.getXml(idsPart)
    const el = dom.createElementNS(NS.w16cid, 'w16cid:commentId')
    el.setAttributeNS(NS.w16cid, 'w16cid:paraId', paraId)
    el.setAttributeNS(NS.w16cid, 'w16cid:durableId', durableId)
    ;(dom.documentElement as Element).appendChild(el)
    doc.touch(idsPart)
  }
  if (extensiblePart && durableId) {
    const dom = doc.pkg.getXml(extensiblePart)
    const el = dom.createElementNS(NS.w16cex, 'w16cex:commentExtensible')
    el.setAttributeNS(NS.w16cex, 'w16cex:durableId', durableId)
    el.setAttributeNS(NS.w16cex, 'w16cex:dateUtc', wordDateToUtc(options.date))
    ;(dom.documentElement as Element).appendChild(el)
    doc.touch(extensiblePart)
  }
  const peoplePart = extPart(doc, REL_TYPES.people)
  if (peoplePart) {
    const dom = doc.pkg.getXml(peoplePart)
    const root = dom.documentElement as Element
    const exists = elementChildren(root).some((el) => nsAttr(el, NS.w15, 'author') === options.author)
    if (!exists) {
      const person = dom.createElementNS(NS.w15, 'w15:person')
      person.setAttributeNS(NS.w15, 'w15:author', options.author)
      const presence = dom.createElementNS(NS.w15, 'w15:presenceInfo')
      presence.setAttributeNS(NS.w15, 'w15:providerId', 'None')
      presence.setAttributeNS(NS.w15, 'w15:userId', options.author)
      person.appendChild(presence)
      root.appendChild(person)
      doc.touch(peoplePart)
    }
  }
  return durableId
}

function resolveAnchorRange(
  doc: DocxDocument,
  spec: CommentAnchorSpec
): { startEntry: ParagraphEntry; endEntry: ParagraphEntry; start: number; end: number } {
  const startEntry = doc.resolveParagraph(spec.paragraph)
  const endEntry = spec.endParagraph ? doc.resolveParagraph(spec.endParagraph) : startEntry
  if (endEntry.part !== startEntry.part || endEntry.index < startEntry.index) {
    throw new DocxError('endParagraph must follow paragraph in the same story', 'invalid-anchor')
  }
  const startLayout = computeLayout(startEntry.el, startEntry.fieldsIn)
  const endLayout = endEntry === startEntry ? startLayout : computeLayout(endEntry.el, endEntry.fieldsIn)
  let start = spec.start ?? 0
  let end = spec.end ?? endLayout.text.length
  if (spec.quote !== undefined) {
    if (!spec.quote) throw new DocxError('quote must not be empty', 'invalid-anchor')
    let from = 0
    let found = -1
    for (let n = 0; n < (spec.occurrence ?? 1); n++) {
      found = startLayout.text.indexOf(spec.quote, from)
      if (found < 0) break
      from = found + spec.quote.length
    }
    if (found < 0) {
      throw new DocxError(`Quoted text "${spec.quote}" not found in paragraph`, 'text-not-found', {
        paragraphText: startLayout.text
      })
    }
    start = found
    end = found + spec.quote.length
  }
  if (start < 0 || start > startLayout.text.length || end < 0 || end > endLayout.text.length) {
    throw new DocxError('Comment anchor offsets out of range', 'range-out-of-bounds')
  }
  if (endEntry === startEntry && end < start) throw new DocxError('Comment anchor end before start', 'invalid-anchor')
  // widen to protected construct boundaries
  for (const span of startLayout.spans) if (span.start < start && start < span.end) start = span.start
  for (const span of endLayout.spans) if (span.start < end && end < span.end) end = span.end
  return { startEntry, endEntry, start, end }
}

/** Insert an element at a run-level boundary of a paragraph. */
function placeAt(entry: ParagraphEntry, offset: number, el: Element, prefer: 'left' | 'right'): void {
  const layout = isolateOffsets(entry.el, entry.fieldsIn, [offset])
  const position = boundaryPosition(layout, offset, prefer)
  position.parent.insertBefore(el, position.before)
}

function referenceRun(doc: DocxDocument, dom: Document, id: number | string): Element {
  const sheet = getStyleSheet(doc)
  const refStyle = sheet.resolve('annotation reference', 'character')?.id ?? sheet.get('CommentReference')?.id
  const rPr = refStyle ? createW(dom, 'rPr', undefined, [createW(dom, 'rStyle', { val: refStyle })]) : null
  return createRun(dom, rPr, [createW(dom, 'commentReference', { id })])
}

/** Add a comment anchored to a range of text. */
export function addComment(doc: DocxDocument, options: AddCommentOptions): CommentChangeSummary {
  if (!options.author) throw new DocxError('author is required', 'invalid-argument')
  const range = resolveAnchorRange(doc, options.anchor)
  const created: string[] = []
  const hadComments = !!commentsPart(doc)
  const { dom, part } = ensureCommentsDom(doc)
  if (!hadComments) created.push(part)
  const id = doc.newNumericId()
  const { el, lastParaId: paraId } = buildCommentElement(doc, dom, id, options)
  ;(dom.documentElement as Element).appendChild(el)
  doc.touch(part)

  const storyDom = range.startEntry.el.ownerDocument
  const startMarker = createW(storyDom, 'commentRangeStart', { id })
  const endMarker = createW(storyDom, 'commentRangeEnd', { id })
  const sameSpot = range.startEntry === range.endEntry && range.start === range.end
  placeAt(range.startEntry, range.start, startMarker, 'right')
  if (sameSpot) insertAfter(endMarker, startMarker)
  else placeAt(range.endEntry, range.end, endMarker, 'left')
  insertAfter(referenceRun(doc, docOf(endMarker), id), endMarker)
  doc.ensureParaId(range.startEntry)
  doc.pkg.markDirty(range.startEntry.part)

  const durableId = addExtensions(
    doc,
    paraId,
    { author: options.author, date: options.date, forceExtended: false },
    created
  )
  return { op: 'addComment', commentId: String(id), paraId, durableId, partsCreated: created }
}

function findCommentElement(dom: Document, id: string): Element {
  const el = commentElements(dom).find((comment) => wAttr(comment, 'id') === String(id))
  if (!el) throw new DocxError(`Comment ${id} not found`, 'comment-not-found', { commentId: id })
  return el
}

/** Ensure every paragraph of a comment has a paraId; returns the last one. */
function ensureCommentParaId(doc: DocxDocument, comment: Element, part: string): string {
  const paragraphs: Element[] = elementChildren(comment).filter((el) => isW(el, 'p'))
  if (paragraphs.length === 0) {
    const p = createW(comment.ownerDocument, 'p')
    comment.appendChild(p)
    paragraphs.push(p)
  }
  let last = ''
  for (const p of paragraphs) {
    let id = nsAttr(p, NS.w14, 'paraId')
    if (!id) {
      id = doc.newParaId()
      ensureIgnorable(comment.ownerDocument, 'w14', NS.w14)
      p.setAttributeNS(NS.w14, 'w14:paraId', id)
      doc.touch(part)
    }
    last = id
  }
  return last
}

/** Reply to an existing comment (same anchor; linked through commentsExtended). */
export function replyToComment(
  doc: DocxDocument,
  parentId: string,
  options: { text: string; author: string; initials?: string; date?: string }
): CommentChangeSummary {
  const partName = commentsPart(doc)
  if (!partName) throw new DocxError('Document has no comments', 'comment-not-found')
  const { dom, part } = ensureCommentsDom(doc)
  const parent = findCommentElement(dom, parentId)
  const parentParaId = ensureCommentParaId(doc, parent, part)
  const created: string[] = []
  const id = doc.newNumericId()
  const { el, lastParaId: paraId } = buildCommentElement(doc, dom, id, options)
  insertAfter(el, lastReplyElement(doc, dom, parent))
  doc.touch(part)

  // anchors: next to the parent's markers in every story
  let anchored = false
  for (const story of doc.stories()) {
    if (story.kind === 'comments') continue
    const storyDom = doc.pkg.getXml(story.part)
    let touched = false
    walkElements(storyDom, (node) => {
      if (!isW(node) || wAttr(node, 'id') !== String(parentId)) return undefined
      if (node.localName === 'commentRangeStart') {
        insertAfter(createW(storyDom, 'commentRangeStart', { id }), node)
        touched = true
      } else if (node.localName === 'commentRangeEnd') {
        insertAfter(createW(storyDom, 'commentRangeEnd', { id }), node)
        touched = true
        return undefined
      } else if (node.localName === 'commentReference') {
        const run = node.parentNode as Element
        insertAfter(referenceRun(doc, storyDom, id), run)
        touched = true
        anchored = true
        return false
      }
      return undefined
    })
    if (touched) doc.pkg.markDirty(story.part)
  }
  if (!anchored) throw new DocxError(`Comment ${parentId} has no reference in the document`, 'comment-not-anchored')
  const durableId = addExtensions(
    doc,
    paraId,
    { parentParaId, author: options.author, date: options.date, forceExtended: true },
    created
  )
  return { op: 'replyToComment', commentId: String(id), paraId, durableId, partsCreated: created }
}

function lastReplyElement(doc: DocxDocument, dom: Document, parent: Element): Element {
  const comments = listComments(doc)
  const parentInfo = comments.find((comment) => comment.id === wAttr(parent, 'id'))
  let last = parent
  for (const replyId of parentInfo?.replyIds ?? []) {
    const el = commentElements(dom).find((comment) => wAttr(comment, 'id') === replyId)
    if (el) last = el
  }
  return last
}

/** Mark a comment (thread) as done / not done. */
export function resolveComment(doc: DocxDocument, commentId: string, done = true): CommentChangeSummary {
  const part = commentsPart(doc)
  if (!part) throw new DocxError('Document has no comments', 'comment-not-found')
  const dom = doc.pkg.getXml(part)
  const comment = findCommentElement(dom, commentId)
  const paraId = ensureCommentParaId(doc, comment, part)
  const created: string[] = []
  const hadExtended = !!extPart(doc, REL_TYPES.commentsExtended)
  const extended = ensureExtendedDom(doc, true) as { dom: Document; part: string }
  if (!hadExtended) created.push(extended.part)
  const root = extended.dom.documentElement as Element
  let entry = elementChildren(root).find(
    (el) => el.localName === 'commentEx' && (nsAttr(el, NS.w15, 'paraId') || '').toUpperCase() === paraId.toUpperCase()
  )
  if (!entry) {
    entry = createNs(extended.dom, NS.w15, 'w15:commentEx', { 'w15:paraId': paraId })
    root.appendChild(entry)
  }
  entry.setAttributeNS(NS.w15, 'w15:done', done ? '1' : '0')
  doc.touch(extended.part)
  return { op: done ? 'resolveComment' : 'reopenComment', commentId: String(commentId), paraId, partsCreated: created }
}

/** Remove a comment, its replies, anchors and extension entries. */
export function removeComment(doc: DocxDocument, commentId: string): { op: 'removeComment'; removedIds: string[] } {
  const part = commentsPart(doc)
  if (!part) throw new DocxError('Document has no comments', 'comment-not-found')
  const dom = doc.pkg.getXml(part)
  const comments = listComments(doc)
  const target = comments.find((comment) => comment.id === String(commentId))
  if (!target) throw new DocxError(`Comment ${commentId} not found`, 'comment-not-found', { commentId })
  const ids = new Set<string>([target.id])
  const collect = (comment: CommentInfo) => {
    for (const replyId of comment.replyIds) {
      if (ids.has(replyId)) continue
      ids.add(replyId)
      const reply = comments.find((item) => item.id === replyId)
      if (reply) collect(reply)
    }
  }
  collect(target)
  const paraIds = new Set<string>()
  const durableIds = new Set<string>()
  for (const comment of comments) {
    if (!ids.has(comment.id)) continue
    const el = commentElements(dom).find((item) => wAttr(item, 'id') === comment.id)
    if (el) {
      for (const p of elementChildren(el).filter((child) => isW(child, 'p'))) {
        const paraId = nsAttr(p, NS.w14, 'paraId')
        if (paraId) paraIds.add(paraId.toUpperCase())
      }
      el.parentNode?.removeChild(el)
    }
    if (comment.durableId) durableIds.add(comment.durableId.toUpperCase())
  }
  doc.touch(part)

  // extension parts
  const removeFrom = (partName: string | null, predicate: (el: Element) => boolean) => {
    const extDom = doc.pkg.tryGetXml(partName)
    if (!partName || !extDom?.documentElement) return
    let changed = false
    for (const el of elementChildren(extDom.documentElement)) {
      if (predicate(el)) {
        extDom.documentElement.removeChild(el)
        changed = true
      }
    }
    if (changed) doc.touch(partName)
  }
  removeFrom(extPart(doc, REL_TYPES.commentsExtended), (el) =>
    paraIds.has((nsAttr(el, NS.w15, 'paraId') || '').toUpperCase())
  )
  removeFrom(extPart(doc, REL_TYPES.commentsIds), (el) =>
    paraIds.has((nsAttr(el, NS.w16cid, 'paraId') || '').toUpperCase())
  )
  removeFrom(extPart(doc, REL_TYPES.commentsExtensible), (el) =>
    durableIds.has((nsAttr(el, NS.w16cex, 'durableId') || '').toUpperCase())
  )

  // anchors
  for (const story of doc.stories()) {
    if (story.kind === 'comments') continue
    const storyDom = doc.pkg.getXml(story.part)
    const doomed: Element[] = []
    walkElements(storyDom, (el) => {
      if (
        (isW(el, 'commentRangeStart') || isW(el, 'commentRangeEnd') || isW(el, 'commentReference')) &&
        ids.has(wAttr(el, 'id') || '')
      ) {
        doomed.push(el)
      }
    })
    for (const el of doomed) {
      const parent = el.parentNode as Element
      parent.removeChild(el)
      if (isW(parent, 'r')) removeIfEmpty(parent)
    }
    if (doomed.length) doc.pkg.markDirty(story.part)
  }
  return { op: 'removeComment', removedIds: [...ids] }
}

export { isNs }

/**
 * Replace the text of an existing comment or reply (lines → paragraphs). The annotation reference
 * run, the first paragraph's properties and the last paragraph's paraId (the key used by
 * commentsExtended / commentsIds for threading and done state) are kept.
 */
export function updateCommentText(
  doc: DocxDocument,
  commentId: string,
  text: string
): { op: 'updateCommentText'; commentId: string; paraId: string } {
  const part = commentsPart(doc)
  if (!part) throw new DocxError('Document has no comments', 'comment-not-found')
  const dom = doc.pkg.getXml(part)
  const comment = findCommentElement(dom, commentId)
  const lastParaId = ensureCommentParaId(doc, comment, part)
  const paragraphs = elementChildren(comment).filter((el) => isW(el, 'p'))
  const first = paragraphs[0]
  const pPr = first ? elementChildren(first).find((el) => isW(el, 'pPr')) : undefined
  const annotationRun = first
    ? elementChildren(first).find(
        (el) => isW(el, 'r') && elementChildren(el).some((child) => isW(child, 'annotationRef'))
      )
    : undefined
  const textRun = paragraphs
    .flatMap((p) => elementChildren(p).filter((el) => isW(el, 'r')))
    .find((run) => elementChildren(run).some((child) => isW(child, 't')))
  const rPr = textRun ? elementChildren(textRun).find((el) => isW(el, 'rPr')) : undefined
  for (const p of paragraphs) comment.removeChild(p)
  const lines = text.split(/\r?\n/)
  lines.forEach((line, index) => {
    const p = createW(dom, 'p')
    const paraId = index === lines.length - 1 ? lastParaId : doc.newParaId()
    p.setAttributeNS(NS.w14, 'w14:paraId', paraId)
    if (pPr) p.appendChild(pPr.cloneNode(true))
    if (index === 0 && annotationRun) p.appendChild(annotationRun)
    if (line) {
      const t = createW(dom, 't')
      setDirectText(t, line)
      p.appendChild(createRun(dom, rPr ? (rPr.cloneNode(true) as Element) : null, [t]))
    }
    comment.appendChild(p)
  })
  doc.touch(part)
  return { op: 'updateCommentText', commentId: String(commentId), paraId: lastParaId }
}
