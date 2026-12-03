/**
 * OPC package layer: parts kept as raw (compressed) bytes, XML parsed lazily, untouched parts written
 * back verbatim. Maintains [Content_Types].xml and relationship parts for added parts.
 */
import { createNs, type Document, type Element, elementChildren, isNs, NS, parseXml, serializeXml } from './xml'
import { createZipEntry, inflateEntry, readZip, writeZip, type ZipEntry } from './zip'

const textDecoder = new TextDecoder('utf-8')
const textEncoder = new TextEncoder()

export const REL_TYPES = {
  officeDocument: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument',
  styles: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles',
  numbering: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering',
  settings: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings',
  header: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/header',
  footer: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer',
  footnotes: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes',
  endnotes: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/endnotes',
  comments: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments',
  commentsExtended: 'http://schemas.microsoft.com/office/2011/relationships/commentsExtended',
  commentsIds: 'http://schemas.microsoft.com/office/2016/09/relationships/commentsIds',
  commentsExtensible: 'http://schemas.microsoft.com/office/2018/08/relationships/commentsExtensible',
  people: 'http://schemas.microsoft.com/office/2011/relationships/people',
  image: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image',
  hyperlink: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink'
} as const

const STRICT_REL_PREFIX = 'http://purl.oclc.org/ooxml/officeDocument/relationships/'
const TRANSITIONAL_REL_PREFIX = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/'

/** Compare relationship types, treating Strict and Transitional URIs as equal. */
export function relTypeEquals(actual: string, expected: string): boolean {
  if (actual === expected) return true
  const strip = (value: string) =>
    value.startsWith(STRICT_REL_PREFIX)
      ? value.slice(STRICT_REL_PREFIX.length)
      : value.startsWith(TRANSITIONAL_REL_PREFIX)
        ? value.slice(TRANSITIONAL_REL_PREFIX.length)
        : value
  return strip(actual) === strip(expected)
}

export const CONTENT_TYPES = {
  document: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
  header: 'application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml',
  footer: 'application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml',
  footnotes: 'application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml',
  endnotes: 'application/vnd.openxmlformats-officedocument.wordprocessingml.endnotes+xml',
  comments: 'application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml',
  commentsExtended: 'application/vnd.openxmlformats-officedocument.wordprocessingml.commentsExtended+xml',
  commentsIds: 'application/vnd.openxmlformats-officedocument.wordprocessingml.commentsIds+xml',
  commentsExtensible: 'application/vnd.openxmlformats-officedocument.wordprocessingml.commentsExtensible+xml',
  people: 'application/vnd.openxmlformats-officedocument.wordprocessingml.people+xml',
  styles: 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml',
  settings: 'application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml',
  numbering: 'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml',
  relationships: 'application/vnd.openxmlformats-package.relationships+xml',
  xml: 'application/xml'
} as const

export const IMAGE_CONTENT_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  svg: 'image/svg+xml',
  emf: 'image/x-emf',
  wmf: 'image/x-wmf',
  webp: 'image/webp'
}

export interface Relationship {
  id: string
  type: string
  target: string
  targetMode?: string
  element: Element
}

interface PartState {
  name: string
  entry: ZipEntry | null
  /** Decompressed bytes (cached on first access). */
  bytes: Uint8Array | null
  dom: Document | null
  /** Content must be regenerated on save (DOM serialized or bytes replaced). */
  dirty: boolean
  /** When dirty, which representation is authoritative. */
  source: 'dom' | 'bytes' | null
}

function normalizePartName(name: string): string {
  return name.replace(/\\/g, '/').replace(/^\/+/, '')
}

function partKey(name: string): string {
  return normalizePartName(name).toLowerCase()
}

/** Resolve a relationship target relative to its source part. Returns a normalized part name. */
export function resolvePartTarget(sourcePart: string, target: string): string {
  const cleanTarget = target.split('#')[0]
  let segments: string[]
  if (cleanTarget.startsWith('/')) {
    segments = []
  } else {
    segments = normalizePartName(sourcePart).split('/')
    segments.pop()
  }
  for (const piece of cleanTarget.split('/')) {
    if (!piece || piece === '.') continue
    if (piece === '..') segments.pop()
    else segments.push(piece)
  }
  let resolved = segments.join('/')
  try {
    resolved = decodeURIComponent(resolved)
  } catch {
    // keep raw target when it is not valid percent-encoding
  }
  return resolved
}

/** Path of a relationship part for a source part ('' = package root). */
export function relsPartNameFor(sourcePart: string): string {
  const normalized = normalizePartName(sourcePart)
  if (!normalized) return '_rels/.rels'
  const slash = normalized.lastIndexOf('/')
  const dir = slash >= 0 ? normalized.slice(0, slash + 1) : ''
  const file = slash >= 0 ? normalized.slice(slash + 1) : normalized
  return `${dir}_rels/${file}.rels`
}

/** Relative target for a part referenced from `sourcePart` (same dir → bare file name). */
export function relativeTarget(sourcePart: string, targetPart: string): string {
  const from = normalizePartName(sourcePart).split('/')
  from.pop()
  const to = normalizePartName(targetPart).split('/')
  let common = 0
  while (common < from.length && common < to.length - 1 && from[common] === to[common]) common++
  const ups = from.length - common
  return [...Array(ups).fill('..'), ...to.slice(common)].join('/')
}

function decodeXmlBytes(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  return textDecoder.decode(bytes)
}

export class RelationshipSet {
  constructor(
    private readonly pkg: DocxPackage,
    readonly sourcePart: string,
    readonly relsPart: string
  ) {}

  private get dom(): Document | null {
    return this.pkg.hasPart(this.relsPart) ? this.pkg.getXml(this.relsPart) : null
  }

  list(): Relationship[] {
    const dom = this.dom
    if (!dom?.documentElement) return []
    return elementChildren(dom.documentElement)
      .filter((el) => el.localName === 'Relationship')
      .map((el) => ({
        id: el.getAttribute('Id') || '',
        type: el.getAttribute('Type') || '',
        target: el.getAttribute('Target') || '',
        targetMode: el.getAttribute('TargetMode') || undefined,
        element: el
      }))
  }

  get(id: string): Relationship | undefined {
    return this.list().find((rel) => rel.id === id)
  }

  byType(type: string): Relationship[] {
    return this.list().filter((rel) => relTypeEquals(rel.type, type))
  }

  /** Resolved part name for an internal relationship. */
  targetPart(rel: Relationship): string | null {
    if (rel.targetMode === 'External') return null
    return resolvePartTarget(this.sourcePart, rel.target)
  }

  private ensureDom(): Document {
    if (!this.pkg.hasPart(this.relsPart)) {
      this.pkg.setPartText(
        this.relsPart,
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="${NS.rels}"></Relationships>`,
        CONTENT_TYPES.relationships
      )
    }
    return this.pkg.getXml(this.relsPart)
  }

  nextId(): string {
    const used = new Set(this.list().map((rel) => rel.id))
    let n = used.size + 1
    while (used.has(`rId${n}`)) n++
    return `rId${n}`
  }

  add(type: string, target: string, targetMode?: 'External'): string {
    const dom = this.ensureDom()
    const id = this.nextId()
    const el = createNs(dom, NS.rels, 'Relationship', { Id: id, Type: type, Target: target })
    if (targetMode) el.setAttribute('TargetMode', targetMode)
    ;(dom.documentElement as Element).appendChild(el)
    this.pkg.markDirty(this.relsPart)
    return id
  }

  setTarget(id: string, target: string): void {
    const rel = this.get(id)
    if (!rel) throw new Error(`Relationship ${id} not found in ${this.relsPart}`)
    rel.element.setAttribute('Target', target)
    this.pkg.markDirty(this.relsPart)
  }

  remove(id: string): void {
    const rel = this.get(id)
    if (!rel) return
    rel.element.parentNode?.removeChild(rel.element)
    this.pkg.markDirty(this.relsPart)
  }
}

export class DocxPackage {
  private readonly parts = new Map<string, PartState>()
  /** Original/ordered part names (zip order); new parts appended. */
  private readonly order: string[] = []
  private readonly relSets = new Map<string, RelationshipSet>()
  /** Input archive, returned unchanged by save() while nothing was modified. */
  private originalBytes: Uint8Array | null = null
  private modified = false
  /** Incremented on every modification (cache key for derived data). */
  version = 0

  private constructor() {}

  static open(bytes: Uint8Array): DocxPackage {
    const pkg = new DocxPackage()
    for (const entry of readZip(bytes)) {
      const key = partKey(entry.name)
      if (pkg.parts.has(key)) continue
      pkg.parts.set(key, { name: entry.name, entry, bytes: null, dom: null, dirty: false, source: null })
      pkg.order.push(key)
    }
    if (!pkg.hasPart('[Content_Types].xml')) throw new Error('Not an OPC package: [Content_Types].xml missing')
    pkg.originalBytes = bytes
    return pkg
  }

  // ------------------------------------------------------------------ parts

  partNames(): string[] {
    return this.order.map((key) => (this.parts.get(key) as PartState).name).filter((name) => !name.endsWith('/'))
  }

  hasPart(name: string): boolean {
    return this.parts.has(partKey(name))
  }

  /** Canonical stored name of a part (preserves original casing). */
  partName(name: string): string {
    return this.parts.get(partKey(name))?.name ?? normalizePartName(name)
  }

  private state(name: string): PartState {
    const state = this.parts.get(partKey(name))
    if (!state) throw new Error(`Part not found: ${name}`)
    return state
  }

  isDirty(name: string): boolean {
    return this.parts.get(partKey(name))?.dirty ?? false
  }

  /** Parts that were modified/added (will be re-encoded on save). */
  dirtyParts(): string[] {
    return this.order.filter((key) => (this.parts.get(key) as PartState).dirty).map((key) => this.parts.get(key)!.name)
  }

  isParsed(name: string): boolean {
    return !!this.parts.get(partKey(name))?.dom
  }

  getBytes(name: string): Uint8Array {
    const state = this.state(name)
    if (state.dirty && state.source === 'dom' && state.dom) return textEncoder.encode(serializeXml(state.dom))
    if (!state.bytes) {
      if (!state.entry) return new Uint8Array(0)
      state.bytes = inflateEntry(state.entry)
    }
    return state.bytes
  }

  getText(name: string): string {
    const state = this.state(name)
    if (state.dom && state.dirty && state.source === 'dom') return serializeXml(state.dom)
    return decodeXmlBytes(this.getBytes(name))
  }

  /** Parsed DOM of an XML part (cached; edits must be followed by markDirty). */
  getXml(name: string): Document {
    const state = this.state(name)
    if (!state.dom) state.dom = parseXml(this.getText(name), state.name)
    return state.dom
  }

  tryGetXml(name: string | null | undefined): Document | null {
    if (!name || !this.hasPart(name)) return null
    return this.getXml(name)
  }

  /** True once any part was modified, added or removed. */
  get isModified(): boolean {
    return this.modified
  }

  private noteModified(): void {
    this.modified = true
    this.version++
  }

  markDirty(name: string): void {
    this.noteModified()
    const state = this.state(name)
    if (!state.dom) throw new Error(`markDirty: ${name} has no parsed DOM`)
    state.dirty = true
    state.source = 'dom'
  }

  /** Add or replace a part with raw bytes. */
  setPartBytes(name: string, bytes: Uint8Array, contentType?: string): void {
    this.noteModified()
    const key = partKey(name)
    let state = this.parts.get(key)
    if (!state) {
      state = { name: normalizePartName(name), entry: null, bytes: null, dom: null, dirty: false, source: null }
      this.parts.set(key, state)
      this.order.push(key)
    }
    state.bytes = bytes
    state.dom = null
    state.dirty = true
    state.source = 'bytes'
    if (contentType) this.setContentType(state.name, contentType)
  }

  setPartText(name: string, xml: string, contentType?: string): void {
    this.setPartBytes(name, textEncoder.encode(xml), contentType)
  }

  removePart(name: string): void {
    this.noteModified()
    const key = partKey(name)
    if (!this.parts.has(key)) return
    const stored = this.parts.get(key)!.name
    this.parts.delete(key)
    const index = this.order.indexOf(key)
    if (index >= 0) this.order.splice(index, 1)
    this.removeContentTypeOverride(stored)
    const rels = relsPartNameFor(stored)
    if (this.hasPart(rels)) this.removePart(rels)
    this.relSets.delete(partKey(stored))
  }

  /** First unused part name like word/header{n}.xml. */
  uniquePartName(prefix: string, extension: string, start = 1): string {
    for (let n = start; ; n++) {
      const candidate = `${prefix}${n}.${extension}`
      if (!this.hasPart(candidate)) return candidate
    }
  }

  // ---------------------------------------------------------- content types

  private get contentTypesDom(): Document {
    return this.getXml('[Content_Types].xml')
  }

  getContentType(name: string): string | null {
    const partName = `/${normalizePartName(name)}`.toLowerCase()
    const root = this.contentTypesDom.documentElement as Element
    let fallback: string | null = null
    const ext = partName.includes('.') ? partName.slice(partName.lastIndexOf('.') + 1) : ''
    for (const el of elementChildren(root)) {
      if (el.localName === 'Override' && (el.getAttribute('PartName') || '').toLowerCase() === partName) {
        return el.getAttribute('ContentType')
      }
      if (el.localName === 'Default' && (el.getAttribute('Extension') || '').toLowerCase() === ext) {
        fallback = el.getAttribute('ContentType')
      }
    }
    return fallback
  }

  hasDefaultContentType(extension: string): boolean {
    const root = this.contentTypesDom.documentElement as Element
    return elementChildren(root).some(
      (el) =>
        el.localName === 'Default' && (el.getAttribute('Extension') || '').toLowerCase() === extension.toLowerCase()
    )
  }

  ensureDefaultContentType(extension: string, contentType: string): void {
    if (this.hasDefaultContentType(extension)) return
    const dom = this.contentTypesDom
    const root = dom.documentElement as Element
    const el = createNs(dom, NS.ct, 'Default', { Extension: extension.toLowerCase(), ContentType: contentType })
    const firstOverride = elementChildren(root).find((child) => child.localName === 'Override')
    root.insertBefore(el, firstOverride ?? null)
    this.markDirty('[Content_Types].xml')
  }

  setContentType(name: string, contentType: string): void {
    const partName = `/${normalizePartName(name)}`
    const ext = partName.includes('.') ? partName.slice(partName.lastIndexOf('.') + 1).toLowerCase() : ''
    const dom = this.contentTypesDom
    const root = dom.documentElement as Element
    for (const el of elementChildren(root)) {
      if (el.localName === 'Override' && (el.getAttribute('PartName') || '').toLowerCase() === partName.toLowerCase()) {
        if (el.getAttribute('ContentType') !== contentType) {
          el.setAttribute('ContentType', contentType)
          this.markDirty('[Content_Types].xml')
        }
        return
      }
    }
    // A matching Default is enough (e.g. images, rels)
    const defaultMatch = elementChildren(root).find(
      (el) => el.localName === 'Default' && (el.getAttribute('Extension') || '').toLowerCase() === ext
    )
    if (defaultMatch && defaultMatch.getAttribute('ContentType') === contentType) return
    root.appendChild(createNs(dom, NS.ct, 'Override', { PartName: partName, ContentType: contentType }))
    this.markDirty('[Content_Types].xml')
  }

  private removeContentTypeOverride(name: string): void {
    if (!this.hasPart('[Content_Types].xml')) return
    const partName = `/${normalizePartName(name)}`.toLowerCase()
    const root = this.contentTypesDom.documentElement as Element
    for (const el of elementChildren(root)) {
      if (el.localName === 'Override' && (el.getAttribute('PartName') || '').toLowerCase() === partName) {
        root.removeChild(el)
        this.markDirty('[Content_Types].xml')
      }
    }
  }

  // ---------------------------------------------------------- relationships

  rels(sourcePart: string): RelationshipSet {
    const key = partKey(sourcePart)
    let set = this.relSets.get(key)
    if (!set) {
      const relsPart = relsPartNameFor(sourcePart ? this.partName(sourcePart) : '')
      set = new RelationshipSet(this, sourcePart ? this.partName(sourcePart) : '', relsPart)
      this.relSets.set(key, set)
    }
    return set
  }

  /** Main document part (target of the officeDocument relationship). */
  get mainDocumentPart(): string {
    const rel = this.rels('').byType(REL_TYPES.officeDocument)[0]
    if (rel) {
      const target = resolvePartTarget('', rel.target)
      if (this.hasPart(target)) return this.partName(target)
    }
    if (this.hasPart('word/document.xml')) return this.partName('word/document.xml')
    throw new Error('Main document part not found')
  }

  /** Target part of the first relationship of `type` from `sourcePart`. */
  relatedPart(sourcePart: string, type: string): string | null {
    const set = this.rels(sourcePart)
    for (const rel of set.byType(type)) {
      const target = set.targetPart(rel)
      if (target && this.hasPart(target)) return this.partName(target)
    }
    return null
  }

  /** Add a part + relationship (+ content type). Returns the relationship id. */
  addRelatedPart(sourcePart: string, partName: string, relType: string, contentType: string, xml: string): string {
    this.setPartText(partName, xml, contentType)
    return this.rels(sourcePart).add(relType, relativeTarget(sourcePart, partName))
  }

  // ------------------------------------------------------------------- save

  save(): Uint8Array {
    // nothing changed: hand back the original archive byte-for-byte (container included)
    if (!this.modified && this.originalBytes) return new Uint8Array(this.originalBytes)
    const entries: ZipEntry[] = []
    for (const key of this.order) {
      const state = this.parts.get(key) as PartState
      if (!state.dirty && state.entry) {
        entries.push(state.entry)
        continue
      }
      let bytes: Uint8Array
      if (state.source === 'dom' && state.dom) {
        bytes = textEncoder.encode(ensureUtf8Declaration(serializeXml(state.dom)))
      } else {
        bytes = state.bytes ?? new Uint8Array(0)
      }
      entries.push(createZipEntry(state.name, bytes, state.entry ?? undefined))
    }
    return writeZip(entries)
  }
}

function ensureUtf8Declaration(xml: string): string {
  if (!xml.startsWith('<?xml')) return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${xml}`
  return xml.replace(/^<\?xml([^?]*)encoding=["'][^"']*["']/, '<?xml$1encoding="UTF-8"')
}

export function isRelationshipElement(el: Element): boolean {
  return isNs(el, NS.rels, 'Relationship')
}
