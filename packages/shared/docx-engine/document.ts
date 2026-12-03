/**
 * DocxDocument: the package plus lazily built story indexes, id allocation and paragraph lookup.
 * Feature modules (text edits, comments, revisions, ...) operate on this object.
 */
import { DocxError } from './errors'
import { computeLayout, hashText, type ParagraphLayout } from './layout'
import { buildStoryIndex, type ParagraphEntry, type StoryIndex, type StoryKind } from './model'
import { DocxPackage, REL_TYPES, relTypeEquals } from './package'
import {
  childW,
  type Document,
  type Element,
  elementChildren,
  ensureIgnorable,
  isW,
  NS,
  nsAttr,
  walkElements
} from './xml'

export { DocxError }

/** Paragraph reference accepted by every edit API. */
export type ParagraphRef =
  | string
  | { paraId: string }
  | { index: number; part?: string }
  | { part: string; index: number }

export interface StoryInfo {
  part: string
  kind: StoryKind
  relId?: string
}

const STORY_REL_TYPES: Array<[StoryKind, string]> = [
  ['header', REL_TYPES.header],
  ['footer', REL_TYPES.footer],
  ['footnotes', REL_TYPES.footnotes],
  ['endnotes', REL_TYPES.endnotes],
  ['comments', REL_TYPES.comments]
]

export class DocxDocument {
  readonly pkg: DocxPackage
  private readonly indexes = new Map<string, StoryIndex>()
  private readonly paraIdMaps = new WeakMap<StoryIndex, Map<string, ParagraphEntry>>()
  private paraIds: Set<string> | null = null
  private maxNumericId: number | null = null
  private maxDocPrId: number | null = null

  constructor(pkg: DocxPackage) {
    this.pkg = pkg
  }

  static open(bytes: Uint8Array): DocxDocument {
    return new DocxDocument(DocxPackage.open(bytes))
  }

  save(): Uint8Array {
    return this.pkg.save()
  }

  get mainPart(): string {
    return this.pkg.mainDocumentPart
  }

  get mainDom(): Document {
    return this.pkg.getXml(this.mainPart)
  }

  get body(): Element {
    const body = childW(this.mainDom.documentElement as Element, 'body')
    if (!body) throw new DocxError('Main document has no w:body', 'invalid-document')
    return body
  }

  /** Main document + header/footer/footnote/endnote/comment stories (in relationship order). */
  stories(): StoryInfo[] {
    const main = this.mainPart
    const out: StoryInfo[] = [{ part: main, kind: 'document' }]
    const rels = this.pkg.rels(main)
    for (const rel of rels.list()) {
      for (const [kind, type] of STORY_REL_TYPES) {
        if (!relTypeEquals(rel.type, type)) continue
        const target = rels.targetPart(rel)
        if (target && this.pkg.hasPart(target)) out.push({ part: this.pkg.partName(target), kind, relId: rel.id })
      }
    }
    return out
  }

  storyKind(part: string): StoryKind {
    if (part.toLowerCase() === this.mainPart.toLowerCase()) return 'document'
    const story = this.stories().find((item) => item.part.toLowerCase() === part.toLowerCase())
    if (!story) throw new DocxError(`Not a story part: ${part}`, 'not-a-story')
    return story.kind
  }

  /** Paragraph/table/section index of a story part (cached until the part is touched). */
  index(part: string = this.mainPart): StoryIndex {
    const key = part.toLowerCase()
    let index = this.indexes.get(key)
    if (!index) {
      const kind = this.storyKind(part)
      const dom = this.pkg.getXml(part)
      const root = dom.documentElement as Element
      let roots: Array<{ el: Element; ownerId?: string }>
      if (kind === 'document') roots = [{ el: this.body }]
      else if (kind === 'header' || kind === 'footer') roots = [{ el: root }]
      else {
        const childName = kind === 'footnotes' ? 'footnote' : kind === 'endnotes' ? 'endnote' : 'comment'
        roots = elementChildren(root)
          .filter((el) => isW(el, childName))
          .map((el) => ({ el, ownerId: el.getAttributeNS(NS.w, 'id') || undefined }))
      }
      index = buildStoryIndex(this.pkg.partName(part), kind, roots)
      this.indexes.set(key, index)
    }
    return index
  }

  /** Mark a part as modified and drop cached indexes for it. */
  touch(part: string): void {
    this.pkg.markDirty(part)
    this.indexes.delete(part.toLowerCase())
  }

  invalidate(part?: string): void {
    if (part) this.indexes.delete(part.toLowerCase())
    else this.indexes.clear()
  }

  // ------------------------------------------------------------ paragraphs

  paraIdOf(el: Element): string | null {
    return nsAttr(el, NS.w14, 'paraId')
  }

  layoutOf(entry: ParagraphEntry): ParagraphLayout {
    return computeLayout(entry.el, entry.fieldsIn)
  }

  paragraphHash(layout: ParagraphLayout): string {
    return hashText(layout.text)
  }

  /** Resolve a paragraph reference (paraId searched in all stories; index in the main document by default). */
  resolveParagraph(ref: ParagraphRef): ParagraphEntry {
    if (typeof ref === 'string') return this.findByParaId(ref)
    if ('paraId' in ref) return this.findByParaId(ref.paraId)
    const part = ref.part ?? this.mainPart
    const entry = this.index(part).paragraphs[ref.index]
    if (!entry) throw new DocxError(`Paragraph index ${ref.index} out of range in ${part}`, 'paragraph-not-found')
    return entry
  }

  private paraIdMap(part: string): Map<string, ParagraphEntry> {
    const index = this.index(part)
    let map = this.paraIdMaps.get(index)
    if (!map) {
      map = new Map()
      for (const entry of index.paragraphs) {
        const id = this.paraIdOf(entry.el)
        if (id && !map.has(id.toUpperCase())) map.set(id.toUpperCase(), entry)
      }
      this.paraIdMaps.set(index, map)
    }
    return map
  }

  private findByParaId(paraId: string): ParagraphEntry {
    const wanted = paraId.toUpperCase()
    for (const story of this.stories()) {
      const entry = this.paraIdMap(story.part).get(wanted)
      if (entry && this.paraIdOf(entry.el)?.toUpperCase() === wanted) return entry
    }
    // ids assigned after the map was built
    for (const story of this.stories()) {
      for (const entry of this.index(story.part).paragraphs) {
        if (this.paraIdOf(entry.el)?.toUpperCase() === wanted) return entry
      }
    }
    throw new DocxError(`Paragraph with paraId ${paraId} not found`, 'paragraph-not-found', { paraId })
  }

  /** Ensure the paragraph has a w14:paraId; returns it. Marks the part dirty when an id is added. */
  ensureParaId(entry: ParagraphEntry): string {
    const existing = this.paraIdOf(entry.el)
    if (existing) return existing
    const id = this.newParaId()
    const dom = entry.el.ownerDocument
    ensureIgnorable(dom, 'w14', NS.w14)
    entry.el.setAttributeNS(NS.w14, 'w14:paraId', id)
    this.pkg.markDirty(entry.part)
    return id
  }

  /** Assign paraIds to every paragraph of a story lacking one. Returns the number assigned. */
  ensureAllParaIds(part: string = this.mainPart): number {
    let count = 0
    for (const entry of this.index(part).paragraphs) {
      if (!this.paraIdOf(entry.el)) {
        this.ensureParaId(entry)
        count++
      }
    }
    return count
  }

  // ------------------------------------------------------------ id allocation

  private idScanParts(): string[] {
    const parts = this.stories().map((story) => story.part)
    for (const name of this.pkg.partNames()) {
      if (/^word\/.*\.xml$/i.test(name) && !parts.some((part) => part.toLowerCase() === name.toLowerCase())) {
        if (/(header|footer|footnotes|endnotes|comments)\d*\.xml$/i.test(name)) parts.push(name)
      }
    }
    return parts
  }

  private scanIds(): void {
    const paraIds = new Set<string>()
    let maxId = 0
    let maxDocPr = 0
    for (const part of this.idScanParts()) {
      if (this.pkg.isParsed(part)) {
        walkElements(this.pkg.getXml(part), (el) => {
          const paraId = nsAttr(el, NS.w14, 'paraId')
          if (paraId) paraIds.add(paraId.toUpperCase())
          const textId = nsAttr(el, NS.w14, 'textId')
          if (textId) paraIds.add(textId.toUpperCase())
          const id = el.getAttributeNS(NS.w, 'id')
          if (id && /^-?\d+$/.test(id)) maxId = Math.max(maxId, Number(id))
          if (el.localName === 'docPr' && el.namespaceURI === NS.wp) {
            maxDocPr = Math.max(maxDocPr, Number(el.getAttribute('id')) || 0)
          }
        })
      } else {
        const text = this.pkg.getText(part)
        for (const match of text.matchAll(/\bw14:(?:paraId|textId)="([0-9A-Fa-f]+)"/g))
          paraIds.add(match[1].toUpperCase())
        for (const match of text.matchAll(/\bw:id="(-?\d+)"/g)) maxId = Math.max(maxId, Number(match[1]))
        for (const match of text.matchAll(/<wp:docPr\b[^>]*?\bid="(\d+)"/g))
          maxDocPr = Math.max(maxDocPr, Number(match[1]))
      }
    }
    this.paraIds = paraIds
    this.maxNumericId = maxId
    this.maxDocPrId = maxDocPr
  }

  /** New unique 8-hex paraId (< 0x80000000). */
  newParaId(): string {
    if (!this.paraIds) this.scanIds()
    const ids = this.paraIds as Set<string>
    for (;;) {
      const value = Math.floor(Math.random() * 0x7ffffffe) + 1
      const id = value.toString(16).toUpperCase().padStart(8, '0')
      if (!ids.has(id)) {
        ids.add(id)
        return id
      }
    }
  }

  /** New numeric id unique among all w:id values of all stories (revisions, bookmarks, comments). */
  newNumericId(): number {
    if (this.maxNumericId === null) this.scanIds()
    this.maxNumericId = (this.maxNumericId as number) + 1
    return this.maxNumericId
  }

  /** New unique wp:docPr id. */
  newDocPrId(): number {
    if (this.maxDocPrId === null) this.scanIds()
    this.maxDocPrId = (this.maxDocPrId as number) + 1
    return this.maxDocPrId
  }

  // ------------------------------------------------------------ related parts

  relatedPart(type: string): string | null {
    return this.pkg.relatedPart(this.mainPart, type)
  }

  stylesDom(): Document | null {
    return this.pkg.tryGetXml(this.relatedPart(REL_TYPES.styles))
  }

  settingsDom(): Document | null {
    return this.pkg.tryGetXml(this.relatedPart(REL_TYPES.settings))
  }

  numberingDom(): Document | null {
    return this.pkg.tryGetXml(this.relatedPart(REL_TYPES.numbering))
  }
}
