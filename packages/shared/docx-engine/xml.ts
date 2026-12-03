/**
 * XML helpers over @xmldom/xmldom.
 *
 * Everything in the engine works on namespace URIs + local names (prefix-agnostic
 * when reading). New elements are created with the conventional prefixes
 * (`w:`, `m:`, `r:` ...) which every real-world DOCX declares on the root.
 */
import type { Attr, Document, Element, Node } from '@xmldom/xmldom'
import { DOMParser, XMLSerializer } from '@xmldom/xmldom'

export type { Attr, Document, Element, Node }

declare const ooxmlBrand: unique symbol
/**
 * Element narrowed by a namespace check. The (type-only) brand keeps negative narrowing sound:
 * `if (!isW(el)) ...` on an `Element` leaves `Element`, not `never`.
 */
export type OoxmlElement = Element & { readonly [ooxmlBrand]: true }

/** Owner document of a node (throws for detached nodes without one). */
export function docOf(node: Node): Document {
  const doc = node.nodeType === 9 ? (node as unknown as Document) : node.ownerDocument
  if (!doc) throw new Error('Node has no owner document')
  return doc
}

export const NS = {
  w: 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  wStrict: 'http://purl.oclc.org/ooxml/wordprocessingml/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  rStrict: 'http://purl.oclc.org/ooxml/officeDocument/relationships',
  m: 'http://schemas.openxmlformats.org/officeDocument/2006/math',
  mStrict: 'http://purl.oclc.org/ooxml/officeDocument/math',
  mc: 'http://schemas.openxmlformats.org/markup-compatibility/2006',
  w14: 'http://schemas.microsoft.com/office/word/2010/wordml',
  w15: 'http://schemas.microsoft.com/office/word/2012/wordml',
  w16cid: 'http://schemas.microsoft.com/office/word/2016/wordml/cid',
  w16cex: 'http://schemas.microsoft.com/office/word/2018/wordml/cex',
  wp: 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
  wp14: 'http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing',
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  pic: 'http://schemas.openxmlformats.org/drawingml/2006/picture',
  asvg: 'http://schemas.microsoft.com/office/drawing/2016/SVG/main',
  v: 'urn:schemas-microsoft-com:vml',
  o: 'urn:schemas-microsoft-com:office:office',
  xml: 'http://www.w3.org/XML/1998/namespace',
  xmlns: 'http://www.w3.org/2000/xmlns/',
  rels: 'http://schemas.openxmlformats.org/package/2006/relationships',
  ct: 'http://schemas.openxmlformats.org/package/2006/content-types'
} as const

/** Namespace declarations used when building new parts / parsing fragments. */
export const WORD_NAMESPACE_DECLS: Record<string, string> = {
  w: NS.w,
  r: NS.r,
  m: NS.m,
  mc: NS.mc,
  w14: NS.w14,
  w15: NS.w15,
  w16cid: NS.w16cid,
  w16cex: NS.w16cex,
  wp: NS.wp,
  wp14: NS.wp14,
  a: NS.a,
  pic: NS.pic,
  v: NS.v,
  o: NS.o
}

export const ELEMENT_NODE = 1
export const TEXT_NODE = 3
export const CDATA_SECTION_NODE = 4
export const PROCESSING_INSTRUCTION_NODE = 7
export const COMMENT_NODE = 8
export const DOCUMENT_NODE = 9

export class XmlParseError extends Error {
  constructor(
    message: string,
    readonly part?: string
  ) {
    super(message)
    this.name = 'XmlParseError'
  }
}

export interface ParseResult {
  doc: Document
  errors: string[]
}

/** Parse XML, collecting warnings/errors instead of throwing (fatal errors still throw). */
export function parseXmlLenient(xml: string): ParseResult {
  const errors: string[] = []
  let doc: Document
  try {
    doc = new DOMParser({
      onError: (level, message) => {
        if (level !== 'warning') errors.push(`${level}: ${message}`)
      }
    }).parseFromString(xml, 'text/xml')
  } catch (error) {
    errors.push(`fatalError: ${(error as Error).message}`)
    doc = new DOMParser().parseFromString('<invalid/>', 'text/xml')
  }
  if (!doc.documentElement) errors.push('fatalError: no root element')
  return { doc, errors }
}

export function parseXml(xml: string, partName?: string): Document {
  const { doc, errors } = parseXmlLenient(xml)
  if (errors.length > 0) {
    throw new XmlParseError(`XML parse error${partName ? ` in ${partName}` : ''}: ${errors[0]}`, partName)
  }
  return doc
}

const serializer = new XMLSerializer()

export function serializeXml(node: Node): string {
  return serializer.serializeToString(node)
}

// ---------------------------------------------------------------------------
// Node predicates and traversal
// ---------------------------------------------------------------------------

export function isElement(node: Node | null | undefined): node is Element {
  return !!node && node.nodeType === ELEMENT_NODE
}

/** True when `node` is a WordprocessingML element (optionally with the given local name). */
export function isW(node: Node | null | undefined, local?: string): node is OoxmlElement {
  if (!node || node.nodeType !== ELEMENT_NODE) return false
  const ns = node.namespaceURI
  if (ns !== NS.w && ns !== NS.wStrict) return false
  return local === undefined || node.localName === local
}

export function isM(node: Node | null | undefined, local?: string): node is OoxmlElement {
  if (!node || node.nodeType !== ELEMENT_NODE) return false
  const ns = node.namespaceURI
  if (ns !== NS.m && ns !== NS.mStrict) return false
  return local === undefined || node.localName === local
}

export function isNs(node: Node | null | undefined, ns: string, local?: string): node is OoxmlElement {
  if (!node || node.nodeType !== ELEMENT_NODE) return false
  if (node.namespaceURI !== ns) return false
  return local === undefined || node.localName === local
}

export function elementChildren(el: Node): Element[] {
  const out: Element[] = []
  for (let child = el.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === ELEMENT_NODE) out.push(child as Element)
  }
  return out
}

export function firstElementChild(el: Node): Element | null {
  for (let child = el.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === ELEMENT_NODE) return child as Element
  }
  return null
}

export function childW(el: Node, local: string): Element | null {
  for (let child = el.firstChild; child; child = child.nextSibling) {
    if (isW(child, local)) return child
  }
  return null
}

export function childrenW(el: Node, local: string): Element[] {
  const out: Element[] = []
  for (let child = el.firstChild; child; child = child.nextSibling) {
    if (isW(child, local)) out.push(child)
  }
  return out
}

export function childM(el: Node, local: string): Element | null {
  for (let child = el.firstChild; child; child = child.nextSibling) {
    if (isM(child, local)) return child
  }
  return null
}

export function childNs(el: Node, ns: string, local: string): Element | null {
  for (let child = el.firstChild; child; child = child.nextSibling) {
    if (isNs(child, ns, local)) return child
  }
  return null
}

/** Pre-order traversal of element descendants. Return `false` from visit to skip a subtree. */
export function walkElements(root: Node, visit: (el: Element) => boolean | void): void {
  const stack: Node[] = []
  for (let child = root.lastChild; child; child = child.previousSibling) stack.push(child)
  while (stack.length > 0) {
    const node = stack.pop() as Node
    if (node.nodeType !== ELEMENT_NODE) continue
    if (visit(node as Element) === false) continue
    for (let child = node.lastChild; child; child = child.previousSibling) {
      if (child.nodeType === ELEMENT_NODE) stack.push(child)
    }
  }
}

/** All descendant elements matching ns/local (document order). */
export function descendants(root: Node, ns: string | string[], local: string): Element[] {
  const nsList = Array.isArray(ns) ? ns : [ns]
  const out: Element[] = []
  walkElements(root, (el) => {
    if (el.localName === local && nsList.includes(el.namespaceURI as string)) out.push(el)
  })
  return out
}

export function descendantsW(root: Node, local: string): Element[] {
  return descendants(root, [NS.w, NS.wStrict], local)
}

export function ancestorW(node: Node, local: string, stopAt?: Node): Element | null {
  for (let cur = node.parentNode; cur && cur !== stopAt; cur = cur.parentNode) {
    if (isW(cur, local)) return cur
  }
  return null
}

// ---------------------------------------------------------------------------
// Attributes
// ---------------------------------------------------------------------------

/** Read a w:-namespaced attribute (transitional or strict). */
export function wAttr(el: Element, local: string): string | null {
  const value = el.getAttributeNS(NS.w, local)
  if (value !== null && value !== '') return value
  if (el.hasAttributeNS(NS.w, local)) return value
  const strict = el.getAttributeNS(NS.wStrict, local)
  return strict !== null && el.hasAttributeNS(NS.wStrict, local) ? strict : null
}

export function setWAttr(el: Element, local: string, value: string | number): void {
  const ns = el.hasAttributeNS(NS.wStrict, local) ? NS.wStrict : NS.w
  el.setAttributeNS(ns, `w:${local}`, String(value))
}

export function nsAttr(el: Element, ns: string, local: string): string | null {
  return el.hasAttributeNS(ns, local) ? el.getAttributeNS(ns, local) : null
}

export function rAttr(el: Element, local: string): string | null {
  return nsAttr(el, NS.r, local) ?? nsAttr(el, NS.rStrict, local)
}

/** Value of `<w:x w:val="..."/>` child, or null when absent. */
export function childVal(el: Element | null, local: string): string | null {
  if (!el) return null
  const child = childW(el, local)
  return child ? wAttr(child, 'val') : null
}

/** OOXML on/off semantics: present without val → true; val false/0/off → false. */
export function onOff(el: Element | null): boolean {
  if (!el) return false
  const val = wAttr(el, 'val')
  return val === null || !['0', 'false', 'off'].includes(val)
}

// ---------------------------------------------------------------------------
// Creation / mutation
// ---------------------------------------------------------------------------

export function wNamespaceOf(doc: Document): string {
  const root = doc.documentElement
  return root && root.namespaceURI === NS.wStrict ? NS.wStrict : NS.w
}

export function createW(
  docOrNull: Document | null,
  local: string,
  attrs?: Record<string, string | number | undefined | null>,
  children?: Array<Node | string | null | undefined>
): Element {
  const doc = docOrNull as Document
  if (!doc) throw new Error('createW: missing owner document')
  const el = doc.createElementNS(wNamespaceOf(doc), `w:${local}`)
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null) continue
      setQualifiedAttr(el, key.includes(':') ? key : `w:${key}`, String(value))
    }
  }
  if (children) appendChildren(el, children)
  return el
}

export function createNs(
  docOrNull: Document | null,
  ns: string,
  qname: string,
  attrs?: Record<string, string | number | undefined | null>,
  children?: Array<Node | string | null | undefined>
): Element {
  const doc = docOrNull as Document
  if (!doc) throw new Error('createNs: missing owner document')
  const el = doc.createElementNS(ns, qname)
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null) continue
      setQualifiedAttr(el, key, String(value))
    }
  }
  if (children) appendChildren(el, children)
  return el
}

const PREFIX_NS: Record<string, string> = {
  ...WORD_NAMESPACE_DECLS,
  xml: NS.xml,
  w16cid: NS.w16cid,
  w16cex: NS.w16cex,
  asvg: NS.asvg
}

/** Set an attribute given a qualified name with a well-known prefix (`w:val`, `r:id`, `xml:space`...). */
export function setQualifiedAttr(el: Element, qname: string, value: string): void {
  const colon = qname.indexOf(':')
  if (colon < 0) {
    el.setAttribute(qname, value)
    return
  }
  const prefix = qname.slice(0, colon)
  let ns = PREFIX_NS[prefix]
  if (prefix === 'w' && el.ownerDocument) ns = wNamespaceOf(el.ownerDocument)
  if (!ns) {
    ns = el.lookupNamespaceURI(prefix) ?? ''
    if (!ns) throw new Error(`Unknown namespace prefix "${prefix}"`)
  }
  el.setAttributeNS(ns, qname, value)
}

export function appendChildren(el: Element, children: Array<Node | string | null | undefined>): void {
  const doc = docOf(el)
  for (const child of children) {
    if (child === null || child === undefined) continue
    if (typeof child === 'string') el.appendChild(doc.createTextNode(child))
    else el.appendChild(child)
  }
}

export function insertAfter(newNode: Node, ref: Node): void {
  const parent = ref.parentNode
  if (!parent) throw new Error('insertAfter: reference node has no parent')
  parent.insertBefore(newNode, ref.nextSibling)
}

export function removeNode(node: Node): void {
  node.parentNode?.removeChild(node)
}

/** Replace an element by its children. */
export function unwrapElement(el: Element): Node[] {
  const parent = el.parentNode
  if (!parent) return []
  const moved: Node[] = []
  while (el.firstChild) {
    const child = el.firstChild
    parent.insertBefore(child, el)
    moved.push(child)
  }
  parent.removeChild(el)
  return moved
}

export function replaceNode(oldNode: Node, newNode: Node): void {
  oldNode.parentNode?.replaceChild(newNode, oldNode)
}

/** Text content of the direct text/CDATA children of an element. */
export function directText(el: Element): string {
  let out = ''
  for (let child = el.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === TEXT_NODE || child.nodeType === CDATA_SECTION_NODE) out += (child as any).data
  }
  return out
}

export function setDirectText(el: Element, text: string): void {
  while (el.firstChild) el.removeChild(el.firstChild)
  if (text) el.appendChild(docOf(el).createTextNode(text))
  if (isW(el, 't') || isW(el, 'delText') || isW(el, 'instrText') || isW(el, 'delInstrText')) {
    if (/^\s|\s$/.test(text) || text.includes('  ')) el.setAttributeNS(NS.xml, 'xml:space', 'preserve')
  }
}

/** Insert `child` into `parent` respecting a schema sequence (by local name). Replaces an existing same-name child. */
export function setOrderedChild(parent: Element, child: Element, order: readonly string[], replace = true): Element {
  const name = child.localName as string
  if (replace) {
    const existing = childW(parent, name)
    if (existing) {
      parent.replaceChild(child, existing)
      return child
    }
  }
  const rank = order.indexOf(name)
  if (rank < 0) {
    parent.appendChild(child)
    return child
  }
  for (let cur = parent.firstChild; cur; cur = cur.nextSibling) {
    if (cur.nodeType !== ELEMENT_NODE) continue
    const curRank = order.indexOf((cur as Element).localName as string)
    if (curRank > rank) {
      parent.insertBefore(child, cur)
      return child
    }
  }
  parent.appendChild(child)
  return child
}

export function getOrCreateOrderedChild(parent: Element, local: string, order: readonly string[]): Element {
  const existing = childW(parent, local)
  if (existing) return existing
  return setOrderedChild(parent, createW(parent.ownerDocument, local), order, false)
}

/** Ensure `xmlns:prefix="uri"` is declared on the document root. */
export function ensureRootNamespace(doc: Document | null, prefix: string, uri: string): void {
  const root = doc?.documentElement
  if (!root) return
  const existing = root.getAttributeNS(NS.xmlns, prefix)
  if (existing === uri) return
  if (existing && existing !== uri) throw new Error(`Prefix ${prefix} is bound to another namespace on the root`)
  root.setAttributeNS(NS.xmlns, `xmlns:${prefix}`, uri)
}

/** Ensure `prefix` is in the root's mc:Ignorable list (declares mc + prefix namespaces if needed). */
export function ensureIgnorable(doc: Document | null, prefix: string, uri: string): void {
  ensureRootNamespace(doc, prefix, uri)
  ensureRootNamespace(doc, 'mc', NS.mc)
  const root = doc?.documentElement
  if (!root) return
  const current = root.getAttributeNS(NS.mc, 'Ignorable') || ''
  const list = current.split(/\s+/).filter(Boolean)
  if (!list.includes(prefix)) {
    list.push(prefix)
    root.setAttributeNS(NS.mc, 'mc:Ignorable', list.join(' '))
  }
}

/**
 * Parse an XML fragment (one or more elements) in the context of `doc` and import the nodes.
 * Common OOXML prefixes are pre-declared so callers can pass `<m:oMath>...` without xmlns.
 */
export function parseFragment(docOrNull: Document | null, fragment: string): Element[] {
  const decls = Object.entries(WORD_NAMESPACE_DECLS)
    .map(([prefix, uri]) => `xmlns:${prefix}="${uri}"`)
    .join(' ')
  const doc = docOrNull as Document
  if (!doc) throw new Error('parseFragment: missing owner document')
  const wrapped = `<fragment-root ${decls}>${fragment}</fragment-root>`
  const parsed = parseXml(wrapped, 'fragment')
  const root = parsed.documentElement as Element
  const out: Element[] = []
  for (let child = root.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === ELEMENT_NODE) out.push(doc.importNode(child, true) as Element)
  }
  return out
}

export function escapeXmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export function escapeXmlAttr(value: string): string {
  return escapeXmlText(value).replace(/"/g, '&quot;')
}

/** Remove characters that are illegal in XML 1.0 text. */
export function sanitizeXmlText(value: string): string {
  let out = ''
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    const legal = code === 0x9 || code === 0xa || code === 0xd || (code >= 0x20 && code !== 0xfffe && code !== 0xffff)
    if (legal) out += value[i]
  }
  return out
}

// ---------------------------------------------------------------------------
// Canonical form (for round-trip comparisons)
// ---------------------------------------------------------------------------

/**
 * A canonical string for an XML document: elements with namespace URI + local name, attributes
 * (including namespace declarations) sorted, adjacent text merged, comments and PIs kept.
 * The XML declaration is ignored. Whitespace-only text between elements is kept (it is content
 * for xml:space="preserve" runs), so two documents are equal only if they carry the same text.
 */
export function canonicalXml(input: string | Document | Element): string {
  const doc: Node = typeof input === 'string' ? parseXml(input) : input
  const out: string[] = []
  const visit = (node: Node): void => {
    switch (node.nodeType) {
      case ELEMENT_NODE: {
        const el = node as Element
        const attrs: string[] = []
        for (let i = 0; i < el.attributes.length; i++) {
          const attr = el.attributes.item(i) as Attr
          attrs.push(
            `${attr.namespaceURI ?? ''}|${attr.localName ?? attr.name}${attr.prefix === 'xmlns' || attr.name === 'xmlns' ? `|${attr.name}` : ''}=${attr.value}`
          )
        }
        attrs.sort()
        out.push(`<{${el.namespaceURI ?? ''}}${el.localName}${attrs.length ? ` ${attrs.join(' ')}` : ''}>`)
        let pendingText = ''
        for (let child = el.firstChild; child; child = child.nextSibling) {
          if (child.nodeType === TEXT_NODE || child.nodeType === CDATA_SECTION_NODE) {
            pendingText += (child as any).data
            continue
          }
          if (pendingText) {
            out.push(`#${JSON.stringify(pendingText)}`)
            pendingText = ''
          }
          visit(child)
        }
        if (pendingText) out.push(`#${JSON.stringify(pendingText)}`)
        out.push('</>')
        break
      }
      case COMMENT_NODE:
        out.push(`<!--${(node as any).data}-->`)
        break
      case PROCESSING_INSTRUCTION_NODE:
        if ((node as any).target !== 'xml') out.push(`<?${(node as any).target} ${(node as any).data}?>`)
        break
      default:
        break
    }
  }
  for (let child = doc.firstChild; child; child = child.nextSibling) visit(child)
  return out.join('\n')
}
