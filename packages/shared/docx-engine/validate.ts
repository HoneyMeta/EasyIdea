/**
 * Package validation: well-formed XML, relationship targets, content types, unique ids, and a
 * schema-ish sanity check of WordprocessingML stories (structure the engine itself produces).
 */
import type { DocxDocument } from './document'
import { relsPartNameFor, resolvePartTarget } from './package'
import {
  type Document,
  type Element,
  elementChildren,
  isW,
  NS,
  nsAttr,
  parseXmlLenient,
  walkElements,
  wAttr
} from './xml'

export interface ValidationIssue {
  level: 'error' | 'warning'
  code: string
  part: string
  message: string
}

export interface ValidateOptions {
  /** Only run story sanity checks on these parts (default: all story parts). */
  parts?: string[]
  /** Parse every XML part for well-formedness (default true). */
  checkWellFormed?: boolean
}

const P_CHILDREN = new Set([
  'pPr',
  'r',
  'hyperlink',
  'fldSimple',
  'ins',
  'del',
  'moveFrom',
  'moveTo',
  'smartTag',
  'customXml',
  'sdt',
  'dir',
  'bdo',
  'bookmarkStart',
  'bookmarkEnd',
  'commentRangeStart',
  'commentRangeEnd',
  'proofErr',
  'permStart',
  'permEnd',
  'moveFromRangeStart',
  'moveFromRangeEnd',
  'moveToRangeStart',
  'moveToRangeEnd',
  'customXmlInsRangeStart',
  'customXmlInsRangeEnd',
  'customXmlDelRangeStart',
  'customXmlDelRangeEnd',
  'customXmlMoveFromRangeStart',
  'customXmlMoveFromRangeEnd',
  'customXmlMoveToRangeStart',
  'customXmlMoveToRangeEnd',
  'subDoc'
])
const R_CHILDREN = new Set([
  'rPr',
  't',
  'delText',
  'instrText',
  'delInstrText',
  'tab',
  'br',
  'cr',
  'sym',
  'noBreakHyphen',
  'softHyphen',
  'fldChar',
  'drawing',
  'pict',
  'object',
  'footnoteReference',
  'endnoteReference',
  'commentReference',
  'annotationRef',
  'footnoteRef',
  'endnoteRef',
  'separator',
  'continuationSeparator',
  'lastRenderedPageBreak',
  'ptab',
  'pgNum',
  'dayShort',
  'monthShort',
  'yearShort',
  'dayLong',
  'monthLong',
  'yearLong',
  'ruby',
  'contentPart',
  'embeddedObject',
  'control'
])

/**
 * Only XML parts are checked for well-formedness. Matching "xml" anywhere in the content type is not
 * enough: binary parts such as embedded OLE objects are typed application/vnd.openxmlformats-...oleObject.
 */
function isXmlPart(name: string, contentType: string | null): boolean {
  if (/\.(xml|rels)$/i.test(name)) return true
  if (/\.(bin|png|jpe?g|gif|bmp|tiff?|emf|wmf|wdp|ico|odttf|ttf|otf|fntdata|docx|xlsx|pptx|vsdx|xlsb|pdf)$/i.test(name))
    return false
  const type = (contentType || '').toLowerCase().split(';')[0].trim()
  return type === 'application/xml' || type === 'text/xml' || type.endsWith('+xml')
}

function checkStory(dom: Document, part: string, issues: ValidationIssue[]): void {
  const push = (code: string, message: string, level: 'error' | 'warning' = 'error') =>
    issues.push({ level, code, part, message })
  walkElements(dom, (el) => {
    if (!isW(el)) return
    const local = el.localName as string
    if (local === 'p') {
      const children = elementChildren(el)
      children.forEach((child, index) => {
        if (isW(child, 'pPr') && index !== 0) push('pPr-not-first', 'w:pPr must be the first child of w:p')
        if (isW(child) && !P_CHILDREN.has(child.localName as string))
          push('unexpected-p-child', `Unexpected w:${child.localName} in w:p`, 'warning')
        if (isW(child, 't')) push('text-outside-run', 'w:t directly inside w:p')
      })
    } else if (local === 'r') {
      const children = elementChildren(el)
      children.forEach((child, index) => {
        if (isW(child, 'rPr') && index !== 0) push('rPr-not-first', 'w:rPr must be the first child of w:r')
        if (isW(child) && !R_CHILDREN.has(child.localName as string))
          push('unexpected-r-child', `Unexpected w:${child.localName} in w:r`, 'warning')
      })
      const deleted = !!ancestor(el, ['del', 'moveFrom'])
      for (const child of children) {
        if (deleted && isW(child, 't')) push('t-in-deletion', 'w:t inside a deletion (should be w:delText)')
        if (!deleted && isW(child, 'delText')) push('deltext-outside-deletion', 'w:delText outside a deletion')
      }
    } else if (local === 'tc') {
      const blocks = elementChildren(el).filter((child) => !isW(child, 'tcPr'))
      const last = blocks[blocks.length - 1]
      if (!last) push('empty-cell', 'w:tc without block content')
      else if (!isW(last, 'p') && !isW(last, 'sdt') && !isW(last, 'customXml'))
        push('cell-not-ending-with-p', 'w:tc must end with a paragraph', 'warning')
    } else if (local === 'tbl') {
      if (!elementChildren(el).some((child) => isW(child, 'tblGrid')))
        push('table-without-grid', 'w:tbl without w:tblGrid')
    } else if (local === 'ins' || local === 'del') {
      const parent = el.parentNode as Element
      if (!isW(parent, 'rPr') && !isW(parent, 'trPr') && !isW(parent, 'numPr') && wAttr(el, 'author') === null) {
        push('revision-without-author', `w:${local} without w:author`)
      }
    }
  })
  // tmp markers left behind
  walkElements(dom, (el) => {
    if (el.namespaceURI === 'urn:easyidea:docx-engine:tmp')
      push('tmp-marker', 'internal temporary marker left in document')
  })
}

function ancestor(el: Element, locals: string[]): Element | null {
  for (let cur = el.parentNode; cur; cur = cur.parentNode) {
    if (isW(cur) && locals.includes((cur as Element).localName as string)) return cur as Element
    if (isW(cur, 'p')) return null
  }
  return null
}

export function validateDocx(doc: DocxDocument, options: ValidateOptions = {}): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const pkg = doc.pkg
  const names = pkg.partNames()
  // well-formedness and content types
  for (const name of names) {
    const contentType = name === '[Content_Types].xml' ? 'ct' : pkg.getContentType(name)
    if (!contentType && !name.endsWith('/')) {
      issues.push({ level: 'error', code: 'missing-content-type', part: name, message: `No content type for /${name}` })
    }
    if (options.checkWellFormed !== false && isXmlPart(name, contentType)) {
      if (pkg.isParsed(name) && !pkg.isDirty(name)) continue
      const { errors } = parseXmlLenient(pkg.getText(name))
      for (const error of errors)
        issues.push({ level: 'error', code: 'xml-not-well-formed', part: name, message: error })
    }
  }
  // relationships
  for (const name of names) {
    if (!name.endsWith('.rels')) continue
    const source = name === '_rels/.rels' ? '' : name.replace(/_rels\/([^/]+)\.rels$/, '$1')
    if (source && !pkg.hasPart(source)) {
      issues.push({
        level: 'warning',
        code: 'orphan-rels',
        part: name,
        message: `Relationship part for missing source ${source}`
      })
      continue
    }
    if (relsPartNameFor(source).toLowerCase() !== name.toLowerCase()) continue
    const ids = new Set<string>()
    for (const rel of pkg.rels(source).list()) {
      if (ids.has(rel.id))
        issues.push({
          level: 'error',
          code: 'duplicate-rel-id',
          part: name,
          message: `Duplicate relationship id ${rel.id}`
        })
      ids.add(rel.id)
      if (rel.targetMode === 'External') continue
      const target = resolvePartTarget(source, rel.target)
      if (!pkg.hasPart(target)) {
        issues.push({
          level: 'error',
          code: 'missing-rel-target',
          part: name,
          message: `${rel.id} → ${rel.target} does not exist`
        })
      }
    }
  }
  // ids across stories
  const paraIds = new Map<string, string>()
  const docPrIds = new Map<number, string>()
  const stories = doc.stories()
  const storyParts = options.parts ?? stories.map((story) => story.part)
  for (const story of stories) {
    const dom = pkg.getXml(story.part)
    const bookmarks = new Set<string>()
    const relIds = new Set(
      pkg
        .rels(story.part)
        .list()
        .map((rel) => rel.id)
    )
    walkElements(dom, (el) => {
      const paraId = nsAttr(el, NS.w14, 'paraId')
      if (paraId && isW(el, 'p')) {
        const key = paraId.toUpperCase()
        if (paraIds.has(key))
          issues.push({
            level: 'warning',
            code: 'duplicate-paraId',
            part: story.part,
            message: `w14:paraId ${paraId} also used in ${paraIds.get(key)}`
          })
        else paraIds.set(key, story.part)
        if (Number.parseInt(paraId, 16) >= 0x80000000)
          issues.push({
            level: 'warning',
            code: 'paraId-out-of-range',
            part: story.part,
            message: `w14:paraId ${paraId} >= 0x80000000`
          })
      }
      if (el.localName === 'docPr' && el.namespaceURI === NS.wp) {
        const id = Number(el.getAttribute('id'))
        if (docPrIds.has(id))
          issues.push({
            level: 'warning',
            code: 'duplicate-docPr-id',
            part: story.part,
            message: `wp:docPr id ${id} duplicated`
          })
        else docPrIds.set(id, story.part)
      }
      if (isW(el, 'bookmarkStart')) {
        const id = wAttr(el, 'id') || ''
        if (bookmarks.has(id))
          issues.push({
            level: 'warning',
            code: 'duplicate-bookmark-id',
            part: story.part,
            message: `bookmark id ${id} duplicated`
          })
        bookmarks.add(id)
      }
      for (const attr of ['id', 'embed', 'link']) {
        const value = nsAttr(el, NS.r, attr)
        if (
          value &&
          !relIds.has(value) &&
          !(
            attr === 'id' &&
            el.namespaceURI === NS.w &&
            !/Reference$|^hyperlink$|^altChunk$|^object$|^control$|^subDoc$|^printerSettings$/.test(
              el.localName as string
            )
          )
        ) {
          issues.push({
            level: 'error',
            code: 'missing-rel-id',
            part: story.part,
            message: `${el.nodeName} r:${attr}="${value}" has no relationship`
          })
        }
      }
    })
    if (storyParts.some((part) => part.toLowerCase() === story.part.toLowerCase())) checkStory(dom, story.part, issues)
  }
  // comments: ids unique and anchors refer to existing comments
  const commentsStory = stories.find((story) => story.kind === 'comments')
  const commentIds = new Set<string>()
  if (commentsStory) {
    for (const el of elementChildren(pkg.getXml(commentsStory.part).documentElement as Element)) {
      if (!isW(el, 'comment')) continue
      const id = wAttr(el, 'id') || ''
      if (commentIds.has(id))
        issues.push({
          level: 'error',
          code: 'duplicate-comment-id',
          part: commentsStory.part,
          message: `comment id ${id} duplicated`
        })
      commentIds.add(id)
    }
  }
  for (const story of stories) {
    if (story.kind === 'comments') continue
    const starts = new Map<string, number>()
    const ends = new Map<string, number>()
    walkElements(pkg.getXml(story.part), (el) => {
      if (isW(el, 'commentRangeStart') || isW(el, 'commentRangeEnd') || isW(el, 'commentReference')) {
        const id = wAttr(el, 'id') || ''
        if (!commentIds.has(id))
          issues.push({
            level: 'warning',
            code: 'dangling-comment-anchor',
            part: story.part,
            message: `${el.localName} for missing comment ${id}`
          })
        if (el.localName === 'commentRangeStart') starts.set(id, (starts.get(id) ?? 0) + 1)
        if (el.localName === 'commentRangeEnd') ends.set(id, (ends.get(id) ?? 0) + 1)
      }
    })
    for (const [id, count] of starts) {
      if (ends.get(id) !== count)
        issues.push({
          level: 'warning',
          code: 'unbalanced-comment-range',
          part: story.part,
          message: `comment ${id} range start/end mismatch`
        })
    }
  }
  return issues
}

/** Issues in `after` that were not present in `before` (by code+part+message). */
export function newIssues(before: ValidationIssue[], after: ValidationIssue[]): ValidationIssue[] {
  const key = (issue: ValidationIssue) => `${issue.code}|${issue.part}|${issue.message}`
  const seen = new Set(before.map(key))
  return after.filter((issue) => !seen.has(key(issue)))
}
