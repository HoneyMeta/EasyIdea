/**
 * Editor bridge — write side. `applyParagraphEdit` rewrites a paragraph's inline content from the
 * item shape produced by `getEditorModel`:
 *
 * - old and new item sequences are aligned (word-level diff over text, atoms matched by handle);
 * - unchanged runs are moved back untouched (exact XML), partially kept runs are shallow clones
 *   with their original rPr, wrappers (hyperlinks, revisions, content controls) are reused;
 * - atoms are re-inserted from their handles (original nodes, never re-serialised);
 * - new / restyled text gets rPr derived from the marks: the source run's rPr plus only the
 *   properties that differ, written as direct formatting relative to the inherited style;
 * - with `tracked`, deletions become w:del, insertions w:ins, mark changes w:rPrChange.
 */
import { diffText } from '../diff'
import type { DocxDocument, ParagraphRef } from '../document'
import { DocxError } from '../errors'
import { removeIfEmpty } from '../inline'
import {
  buildRunContent,
  cloneRunProps,
  convertToDeleted,
  mergeAdjacentText,
  revisionDate,
  type TrackedOptions
} from '../inline'
import { RPR_ORDER } from '../styles'
import {
  childW,
  createW,
  type Element,
  elementChildren,
  isW,
  type Node,
  serializeXml,
  setDirectText,
  setOrderedChild,
  setWAttr,
  wAttr
} from '../xml'
import {
  type Chain,
  collectParagraph,
  type EditorInlineItem,
  type EditorTextItem,
  resolveHandle,
  type Unit,
  wrapperContent
} from './model'
import { applyMarkDelta, type EditorMarks, marksEqual, PropsResolver } from './props'

export interface ApplyParagraphEditOptions {
  tracked?: TrackedOptions
}

export interface ApplyParagraphEditResult {
  op: 'applyParagraphEdit'
  paraId: string
  changed: boolean
  insertedChars: number
  deletedChars: number
  formatChanges: number
  revisionIds: number[]
}

const NEW_ATOM_TEXT: Record<string, string> = { tab: '\t', break: '\n' }
const CREATABLE_ATOMS = new Set(['tab', 'break', 'pageBreak', 'columnBreak', 'noBreakHyphen', 'softHyphen'])

interface Piece {
  kind: 'keep' | 'insert' | 'delete'
  unit?: Unit
  /** New item (keep/insert). */
  item?: EditorInlineItem
  ch?: string
  /** New atom without handle. */
  newAtom?: string
}

function puaFor(index: number): string {
  return String.fromCodePoint(0xf0000 + index)
}

function sameChain(a: Chain, b: Chain): boolean {
  return a.length === b.length && a.every((el, i) => el === b[i])
}

/** Rewrite a paragraph from editor items. */
export function applyParagraphEdit(
  doc: DocxDocument,
  ref: ParagraphRef,
  items: EditorInlineItem[],
  options: ApplyParagraphEditOptions = {}
): ApplyParagraphEditResult {
  const entry = doc.resolveParagraph(ref)
  const p = entry.el
  const resolver = new PropsResolver(doc)
  let old = collectParagraph(doc, p, entry.fieldsIn, resolver, new Set(), entry.part)
  // atoms whose handles now live in another paragraph (undo, split, join): move them in first
  const present = new Set(old.units.map((unit) => unit.handle).filter(Boolean))
  let movedIn = 0
  for (const item of items) {
    if (item.type !== 'atom' || !item.handle || present.has(item.handle)) continue
    const nodes = resolveHandle(doc, item.handle)
    if (!nodes?.length) continue
    if (nodes[0].ownerDocument !== p.ownerDocument) {
      throw new DocxError(
        `Atom ${item.handle} belongs to another story part and cannot be moved here`,
        'foreign-handle'
      )
    }
    const parent = nodes[0].parentNode as Element | null
    if (parent && isW(parent, 'r')) {
      const onlyThis = elementChildren(parent).every((child) => isW(child, 'rPr') || nodes.includes(child))
      if (onlyThis) p.appendChild(parent)
      else {
        const run = parent.cloneNode(false) as Element
        const rPr = childW(parent, 'rPr')
        if (rPr) run.appendChild(rPr.cloneNode(true))
        for (const node of nodes) run.appendChild(node)
        p.appendChild(run)
      }
    } else {
      for (const node of nodes) p.appendChild(node)
    }
    if (parent && !isW(parent, 'p')) removeIfEmpty(parent)
    present.add(item.handle)
    movedIn++
  }
  if (movedIn) old = collectParagraph(doc, p, entry.fieldsIn, resolver, new Set(), entry.part)

  // --- encode old / new sequences as strings (atoms → private-use code points)
  const atomCode = new Map<string, string>()
  let oldStr = ''
  const oldUnitAt: number[] = []
  old.units.forEach((unit, index) => {
    if (unit.kind === 'char') {
      oldUnitAt.push(index)
      oldStr += unit.ch
    } else {
      const code = puaFor(atomCode.size)
      atomCode.set(unit.handle as string, code)
      oldUnitAt.push(index, index)
      oldStr += code
    }
  })
  let newStr = ''
  const newAt: Array<{ item: number; ch: string; atom?: string }> = []
  let fresh = atomCode.size + 1000
  const usedHandles = new Set<string>()
  items.forEach((item, itemIndex) => {
    if (item.type === 'text') {
      for (const ch of item.text) {
        for (let i = 0; i < ch.length; i++) newAt.push({ item: itemIndex, ch: ch[i] })
        newStr += ch
      }
      return
    }
    if (item.handle) {
      const code = atomCode.get(item.handle)
      if (!code)
        throw new DocxError(`Unknown or foreign atom handle ${item.handle} (stale editor model?)`, 'stale-handle', {
          handle: item.handle
        })
      if (usedHandles.has(item.handle)) throw new DocxError(`Atom handle ${item.handle} used twice`, 'duplicate-handle')
      usedHandles.add(item.handle)
      newAt.push({ item: itemIndex, ch: code }, { item: itemIndex, ch: code })
      newStr += code
      return
    }
    if (!CREATABLE_ATOMS.has(item.kind)) {
      throw new DocxError(
        `Cannot create a "${item.kind}" atom from the editor model; use the dedicated API`,
        'unsupported-atom'
      )
    }
    const text = NEW_ATOM_TEXT[item.kind]
    if (text) {
      newAt.push({ item: itemIndex, ch: text })
      newStr += text
    } else {
      const code = puaFor(fresh++)
      newAt.push({ item: itemIndex, ch: code, atom: item.kind }, { item: itemIndex, ch: code, atom: item.kind })
      newStr += code
    }
  })

  // --- align
  const atomic: Array<{ start: number; end: number }> = []
  const hunks = diffText(oldStr, newStr, atomic)
  const pieces: Piece[] = []
  let oldPos = 0
  let newPos = 0
  const keepRange = (length: number) => {
    for (let i = 0; i < length; i++) {
      const unitIndex = oldUnitAt[oldPos + i]
      const unit = old.units[unitIndex]
      const at = newAt[newPos + i]
      if (unit.kind === 'atom' && oldUnitAt[oldPos + i - 1] === unitIndex && i > 0) continue
      pieces.push({ kind: 'keep', unit, item: items[at.item], ch: unit.kind === 'char' ? unit.ch : undefined })
    }
    oldPos += length
    newPos += length
  }
  for (const hunk of hunks) {
    keepRange(hunk.start - oldPos)
    for (let i = hunk.start; i < hunk.end; i++) {
      const unitIndex = oldUnitAt[i]
      if (i > hunk.start && oldUnitAt[i - 1] === unitIndex) continue
      pieces.push({ kind: 'delete', unit: old.units[unitIndex] })
    }
    oldPos = hunk.end
    for (let i = 0; i < hunk.text.length; i++) {
      const at = newAt[newPos + i]
      if (i > 0 && newAt[newPos + i - 1].item === at.item && items[at.item].type === 'atom') continue
      pieces.push({ kind: 'insert', item: items[at.item], ch: at.atom ? undefined : at.ch, newAtom: at.atom })
    }
    newPos += hunk.text.length
  }
  keepRange(oldStr.length - oldPos)

  // atoms moved to another position: re-insert the original nodes there, drop the old slot
  const unitByHandle = new Map(old.units.filter((unit) => unit.handle).map((unit) => [unit.handle as string, unit]))
  const moved = new Set<string>()
  for (const piece of pieces) {
    if (piece.kind === 'insert' && piece.item?.type === 'atom' && piece.item.handle) {
      piece.kind = 'keep'
      piece.unit = unitByHandle.get(piece.item.handle)
      moved.add(piece.item.handle)
    }
  }
  const finalPieces = pieces.filter(
    (piece) => !(piece.kind === 'delete' && piece.unit?.handle && moved.has(piece.unit.handle))
  )

  // --- validation: deleted (tracked-deletion) text cannot be edited; protected atoms only removed
  for (const piece of pieces) {
    if (piece.kind === 'insert' && piece.item?.type === 'text' && piece.item.revision?.type === 'deletion') {
      throw new DocxError('Text marked as a tracked deletion cannot be inserted or modified', 'edit-deleted-text')
    }
  }

  const result: ApplyParagraphEditResult = {
    op: 'applyParagraphEdit',
    paraId: '',
    changed: false,
    insertedChars: finalPieces.filter((piece) => piece.kind === 'insert').length,
    deletedChars: finalPieces.filter((piece) => piece.kind === 'delete').length,
    formatChanges: 0,
    revisionIds: []
  }

  const backup = p.cloneNode(true) as Element
  try {
    const builder = new Builder(doc, p, resolver, options.tracked, result)
    builder.build(finalPieces, old.items)
    const visible = (list: EditorInlineItem[]) =>
      list
        .map((item) =>
          item.type === 'text' && item.revision?.type !== 'deletion' && item.revision?.type !== 'moveFrom'
            ? item.text
            : ''
        )
        .join('')
    const after = collectParagraph(doc, p, entry.fieldsIn, resolver)
    if (visible(after.items) !== visible(items)) {
      throw new DocxError('Internal error: rebuilt paragraph text does not match the editor items', 'verify-failed')
    }
    result.changed = result.insertedChars > 0 || result.deletedChars > 0 || result.formatChanges > 0
    if (!result.changed && serializeXml(backup) !== serializeXml(p)) result.changed = true
  } catch (error) {
    while (p.firstChild) p.removeChild(p.firstChild)
    while (backup.firstChild) p.appendChild(backup.firstChild)
    throw error
  }
  result.paraId = doc.ensureParaId(entry)
  doc.pkg.markDirty(entry.part)
  return result
}

// ---------------------------------------------------------------------------
// Output builder
// ---------------------------------------------------------------------------

type ChainKey = Element | 'ins' | 'del'

interface OpenWrapper {
  key: ChainKey
  el: Element
  content: Element
}

interface RunGroup {
  sourceRun: Element | null
  rPr: Element | null
  rPrKey: string
  chain: ChainKey[]
  nodes: Array<{ node: Element; from?: number; to?: number; whole: boolean }>
  /** Units kept with original rPr (for full-run reuse detection). */
  keptUnits: Unit[]
  pristine: boolean
}

class Builder {
  private readonly stack: OpenWrapper[] = []
  private readonly usedWrappers = new Set<Element>()
  private readonly usedRuns = new Set<Element>()
  private readonly usedNodes = new Set<Node>()
  private readonly builtRuns = new Set<Element>()
  private group: RunGroup | null = null
  private readonly paragraphStyleId: string | null

  constructor(
    private readonly doc: DocxDocument,
    private readonly p: Element,
    private readonly resolver: PropsResolver,
    private readonly tracked: TrackedOptions | undefined,
    private readonly result: ApplyParagraphEditResult
  ) {
    this.paragraphStyleId = resolver.paragraphStyleId(p)
  }

  build(pieces: Piece[], oldItems: EditorInlineItem[]): void {
    // detach everything except pPr
    for (const child of [...childNodes(this.p)]) if (!isW(child, 'pPr')) this.p.removeChild(child)
    pieces.forEach((piece, index) => {
      if (piece.kind === 'keep') this.keep(piece, oldItems)
      else if (piece.kind === 'delete') this.delete(piece)
      else this.insert(piece, pieces, index)
    })
    this.flush()
    this.mergeBuiltRuns()
  }

  // ----- chain handling

  private parent(): Element {
    return this.stack.length ? this.stack[this.stack.length - 1].content : this.p
  }

  private openChain(chain: ChainKey[]): void {
    let common = 0
    while (common < this.stack.length && common < chain.length && this.stack[common].key === chain[common]) common++
    if (common === this.stack.length && common === chain.length) return
    this.flush()
    this.stack.length = common
    for (let i = common; i < chain.length; i++) {
      const key = chain[i]
      let el: Element
      if (key === 'ins' || key === 'del') {
        const id = this.doc.newNumericId()
        el = createW(this.p.ownerDocument, key, {
          id,
          author: (this.tracked as TrackedOptions).author,
          date: revisionDate(this.tracked as TrackedOptions)
        })
        this.result.revisionIds.push(id)
      } else if (!this.usedWrappers.has(key)) {
        this.usedWrappers.add(key)
        el = key
        const content = wrapperContent(el)
        if (content)
          for (const child of [...childNodes(content)]) if (!isPropertyChild(child)) content.removeChild(child)
      } else {
        el = key.cloneNode(false) as Element
        for (const child of elementChildren(key)) if (isPropertyChild(child)) el.appendChild(child.cloneNode(true))
        if (isW(key, 'sdt')) el.appendChild(createW(this.p.ownerDocument, 'sdtContent'))
        if (
          (isW(el, 'ins') || isW(el, 'del') || isW(el, 'moveTo') || isW(el, 'moveFrom')) &&
          wAttr(el, 'id') !== null
        ) {
          setWAttr(el, 'id', this.doc.newNumericId())
        }
      }
      this.parent().appendChild(el)
      this.stack.push({ key, el, content: wrapperContent(el) ?? el })
    }
  }

  // ----- run grouping

  private flush(): void {
    const group = this.group
    this.group = null
    if (!group || group.nodes.length === 0) return
    const parent = this.parent()
    const source = group.sourceRun
    if (source && group.pristine && !this.usedRuns.has(source) && this.coversWholeRun(source, group)) {
      this.usedRuns.add(source)
      for (const item of group.nodes) this.usedNodes.add(item.node)
      parent.appendChild(source)
      return
    }
    const run = source ? (source.cloneNode(false) as Element) : createW(this.p.ownerDocument, 'r')
    if (group.rPr) run.appendChild(group.rPr.cloneNode(true))
    for (const item of group.nodes) {
      if (item.whole && !this.usedNodes.has(item.node)) {
        this.usedNodes.add(item.node)
        run.appendChild(item.node)
      } else if (item.from !== undefined && item.to !== undefined) {
        const t = item.node.cloneNode(false) as Element
        setDirectText(t, (item.node.textContent || '').slice(item.from, item.to))
        run.appendChild(t)
      } else {
        run.appendChild(item.node)
      }
    }
    parent.appendChild(run)
    this.builtRuns.add(run)
  }

  /** Merge adjacent runs created by the builder that ended up with identical properties. */
  private mergeBuiltRuns(): void {
    for (const run of this.builtRuns) {
      if (!run.parentNode) continue
      let next = run.nextSibling
      while (next && this.builtRuns.has(next as Element) && isW(next, 'r')) {
        const a = childW(run, 'rPr')
        const b = childW(next as Element, 'rPr')
        if ((a ? serializeXml(a) : '') !== (b ? serializeXml(b) : '')) break
        for (const child of [...childNodes(next as Element)]) if (!isW(child, 'rPr')) run.appendChild(child)
        const after: Node | null = next.nextSibling
        next.parentNode?.removeChild(next)
        next = after
      }
      mergeAdjacentText(run)
    }
  }

  private coversWholeRun(run: Element, group: RunGroup): boolean {
    const content = elementChildren(run).filter((child) => !isW(child, 'rPr'))
    if (content.length !== group.nodes.length) return false
    return content.every((node, i) => group.nodes[i].node === node && group.nodes[i].whole)
  }

  private addToGroup(
    sourceRun: Element | null,
    rPr: Element | null,
    rPrKey: string,
    chain: ChainKey[],
    node: Element,
    pristine: boolean,
    textRange?: { from: number; to: number; full: boolean }
  ): void {
    this.openChain(chain)
    const current = this.group
    const sameGroup =
      current &&
      current.sourceRun === sourceRun &&
      current.rPrKey === rPrKey &&
      current.chain.length === chain.length &&
      current.chain.every((key, i) => key === chain[i])
    if (!sameGroup) {
      this.flush()
      this.group = { sourceRun, rPr, rPrKey, chain, nodes: [], keptUnits: [], pristine: true }
    }
    const group = this.group as RunGroup
    group.pristine = group.pristine && pristine
    if (textRange) {
      const last = group.nodes[group.nodes.length - 1]
      if (last && last.node === node && last.to === textRange.from && !textRange.full) {
        last.to = textRange.to
        last.whole = last.from === 0 && last.to === (node.textContent || '').length
        return
      }
      group.nodes.push({ node, from: textRange.from, to: textRange.to, whole: textRange.full })
      return
    }
    group.nodes.push({ node, whole: true })
  }

  private emitNodes(chain: ChainKey[], nodes: Node[]): void {
    this.openChain(chain)
    this.flush()
    const parent = this.parent()
    for (const node of nodes) parent.appendChild(node)
  }

  // ----- pieces

  private chainKeys(chain: Chain, extra?: 'ins' | 'del'): ChainKey[] {
    const keys: ChainKey[] = [...chain]
    if (extra) keys.push(extra)
    return keys
  }

  private keep(piece: Piece, oldItems: EditorInlineItem[]): void {
    const unit = piece.unit as Unit
    if (unit.kind === 'atom') {
      if (!unit.run) {
        this.emitNodes(this.chainKeys(unit.chain), unit.nodes)
        return
      }
      const { rPr, key, pristine } = this.runPropsFor(unit, piece.item, oldItems)
      this.addToGroup(unit.run, rPr, key, this.chainKeys(unit.chain), unit.node as Element, pristine)
      return
    }
    const { rPr, key, pristine } = this.runPropsFor(unit, piece.item, oldItems)
    const node = unit.node as Element
    const length = (node.textContent || '').length
    this.addToGroup(unit.run, rPr, key, this.chainKeys(unit.chain), node, pristine, {
      from: unit.offsetInNode,
      to: unit.offsetInNode + 1,
      full: length === 1
    })
  }

  /** rPr decision for a kept unit: original (pristine) or modified by the new item's marks. */
  private readonly propsCache = new Map<
    EditorInlineItem | undefined,
    Map<number, { rPr: Element | null; key: string; pristine: boolean }>
  >()

  private runPropsFor(
    unit: Unit,
    item: EditorInlineItem | undefined,
    oldItems: EditorInlineItem[]
  ): { rPr: Element | null; key: string; pristine: boolean } {
    // one decision per (old item, new item) pair: O(items), not O(characters)
    let byUnit = this.propsCache.get(item)
    if (!byUnit) {
      byUnit = new Map()
      this.propsCache.set(item, byUnit)
    }
    const cached = byUnit.get(unit.itemIndex)
    if (cached) return cached
    const computed = this.computeRunProps(unit, item, oldItems)
    byUnit.set(unit.itemIndex, computed)
    return computed
  }

  private computeRunProps(
    unit: Unit,
    item: EditorInlineItem | undefined,
    oldItems: EditorInlineItem[]
  ): { rPr: Element | null; key: string; pristine: boolean } {
    const run = unit.run as Element
    const original = childW(run, 'rPr')
    const oldItem = oldItems[unit.itemIndex]
    const newMarks = item?.marks
    const oldMarks = oldItem?.marks
    if (!newMarks || !oldMarks || marksEqual(oldMarks, newMarks)) {
      return {
        rPr: original,
        key: `orig:${handleKey(run)}`,
        pristine: true
      }
    }
    const rPr = original ? (original.cloneNode(true) as Element) : createW(this.p.ownerDocument, 'rPr')
    const inherited = this.resolver.inheritedMarks(
      this.paragraphStyleId,
      newMarks.charStyleId ?? oldMarks.charStyleId ?? null
    )
    applyMarkDelta(rPr, oldMarks, newMarks, inherited)
    if (this.tracked && !childW(rPr, 'rPrChange')) {
      const change = createW(this.p.ownerDocument, 'rPrChange', {
        id: this.doc.newNumericId(),
        author: this.tracked.author,
        date: revisionDate(this.tracked)
      })
      const oldProps = original ? (original.cloneNode(true) as Element) : createW(this.p.ownerDocument, 'rPr')
      for (const child of elementChildren(oldProps)) if (isW(child, 'rPrChange')) oldProps.removeChild(child)
      change.appendChild(oldProps)
      setOrderedChild(rPr, change, RPR_ORDER)
      this.result.revisionIds.push(Number(wAttr(change, 'id')))
    }
    this.result.formatChanges++
    const finalRPr = rPr.firstChild ? rPr : null
    return { rPr: finalRPr, key: `mod:${finalRPr ? serializeXml(finalRPr) : ''}`, pristine: false }
  }

  private delete(piece: Piece): void {
    const unit = piece.unit as Unit
    if (!this.tracked) return // untracked: the unit is simply not re-emitted
    const revision = [...unit.chain]
      .reverse()
      .find((el) => isW(el, 'ins') || isW(el, 'del') || isW(el, 'moveFrom') || isW(el, 'moveTo'))
    if (revision && (isW(revision, 'del') || isW(revision, 'moveFrom'))) return // accepting an existing deletion
    if (revision && isW(revision, 'ins') && wAttr(revision, 'author') === this.tracked.author) return // own insertion: remove
    if (unit.kind === 'atom' && !unit.run) {
      const isMathOrSimple = (node: Node) =>
        node.nodeType === 1 &&
        ((node as Element).localName === 'oMath' ||
          (node as Element).localName === 'oMathPara' ||
          isW(node, 'fldSimple'))
      if (unit.nodes.some(isMathOrSimple)) {
        throw new DocxError(
          'Tracked deletion of equations / simple fields is not supported',
          'unsupported-tracked-delete'
        )
      }
      if (unit.nodes.some((node) => isW(node, 'r'))) {
        // complex field: wrap its runs in w:del
        for (const node of unit.nodes) if (node.nodeType === 1) convertToDeleted(node as Element)
        this.emitNodes(this.chainKeys(unit.chain, 'del'), unit.nodes)
      }
      return // zero-width markers removed by the editor are dropped
    }
    const run = unit.run as Element
    const original = childW(run, 'rPr')
    const rPr = original
    const node = unit.node as Element
    if (unit.kind === 'char') {
      this.addDeleted(run, rPr, unit.chain, node, unit.offsetInNode)
      return
    }
    this.addToGroup(run, rPr, `del:${handleKey(run)}`, this.chainKeys(unit.chain, 'del'), node, false)
  }

  private addDeleted(run: Element, rPr: Element | null, chain: Chain, node: Element, offset: number): void {
    const keys = this.chainKeys(chain, 'del')
    this.openChain(keys)
    const current = this.group
    const key = `del:${handleKey(run)}`
    const last = current?.nodes[current.nodes.length - 1]
    if (
      current &&
      current.rPrKey === key &&
      current.sourceRun === run &&
      last &&
      (last as { delSource?: Element }).delSource === node &&
      last.to === offset
    ) {
      last.to = offset + 1
      setDirectText(last.node, (node.textContent || '').slice(last.from as number, last.to))
      return
    }
    if (!current || current.rPrKey !== key || current.sourceRun !== run || !sameKeys(current.chain, keys)) {
      this.flush()
      this.group = { sourceRun: run, rPr, rPrKey: key, chain: keys, nodes: [], keptUnits: [], pristine: false }
    }
    const delText = createW(this.p.ownerDocument, 'delText')
    setDirectText(delText, (node.textContent || '').slice(offset, offset + 1))
    const entry = { node: delText, from: offset, to: offset + 1, whole: true, delSource: node }
    ;(this.group as RunGroup).nodes.push(entry)
  }

  private readonly insertCache = new Map<
    EditorInlineItem,
    Map<Element | null, { chain: ChainKey[]; rPr: Element | null; key: string }>
  >()
  private lastNeighbour: { index: number; unit: Unit | undefined } | null = null

  private insert(piece: Piece, pieces: Piece[], index: number): void {
    const item = piece.item as EditorInlineItem
    // consecutive insertions share the neighbour lookup (avoids O(n^2) scans)
    const neighbour =
      this.lastNeighbour && this.lastNeighbour.index === index - 1 && pieces[index - 1]?.kind === 'insert'
        ? this.lastNeighbour.unit
        : this.neighbour(pieces, index)
    this.lastNeighbour = { index, unit: neighbour }
    let byRun = this.insertCache.get(item)
    if (!byRun) {
      byRun = new Map()
      this.insertCache.set(item, byRun)
    }
    let decision = byRun.get(neighbour?.run ?? null)
    if (!decision) {
      decision = this.insertDecision(item, neighbour)
      byRun.set(neighbour?.run ?? null, decision)
    }
    this.emitInsert(piece, decision)
  }

  private insertDecision(
    item: EditorInlineItem,
    neighbour: Unit | undefined
  ): { chain: ChainKey[]; rPr: Element | null; key: string } {
    const linkMatches = (unit: Unit | undefined) => {
      if (!unit) return false
      const hyperlink = [...unit.chain].reverse().find((el) => isW(el, 'hyperlink'))
      const link = item.link
      if (!hyperlink) return !link
      if (!link) return false
      return true
    }
    let chain: ChainKey[] = []
    if (neighbour) {
      chain = neighbour.chain.filter((el) => {
        if (isW(el, 'hyperlink') && !linkMatches(neighbour)) return false
        if (this.tracked && (isW(el, 'ins') || isW(el, 'del') || isW(el, 'moveTo') || isW(el, 'moveFrom'))) return false
        if (isW(el, 'del') || isW(el, 'moveFrom') || isW(el, 'fldSimple')) return false
        return true
      })
    }
    if (this.tracked) chain = [...chain, 'ins']
    // formatting
    const sourceRun = neighbour?.run ?? null
    const sourceMarks = sourceRun ? this.marksOfRun(sourceRun) : null
    const targetMarks: EditorMarks = item.marks ?? sourceMarks ?? {}
    let rPr: Element | null
    if (sourceRun) {
      rPr = cloneRunProps(childW(sourceRun, 'rPr')) ?? createW(this.p.ownerDocument, 'rPr')
      const inherited = this.resolver.inheritedMarks(
        this.paragraphStyleId,
        targetMarks.charStyleId ?? sourceMarks?.charStyleId ?? null
      )
      if (sourceMarks && !marksEqual(sourceMarks, targetMarks)) applyMarkDelta(rPr, sourceMarks, targetMarks, inherited)
    } else {
      rPr = createW(this.p.ownerDocument, 'rPr')
      const inherited = this.resolver.inheritedMarks(this.paragraphStyleId, targetMarks.charStyleId ?? null)
      applyMarkDelta(rPr, inherited, targetMarks, inherited)
    }
    if (rPr && !rPr.firstChild) rPr = null
    return { chain, rPr, key: `new:${rPr ? serializeXml(rPr) : ''}` }
  }

  private emitInsert(piece: Piece, decision: { chain: ChainKey[]; rPr: Element | null; key: string }): void {
    const { chain, rPr, key } = decision
    const nodes: Element[] = piece.newAtom
      ? [
          createW(
            this.p.ownerDocument,
            'br',
            piece.newAtom === 'pageBreak'
              ? { type: 'page' }
              : piece.newAtom === 'columnBreak'
                ? { type: 'column' }
                : undefined
          )
        ]
      : buildRunContent(this.p.ownerDocument, piece.ch as string)
    if (piece.newAtom === 'noBreakHyphen' || piece.newAtom === 'softHyphen')
      nodes[0] = createW(this.p.ownerDocument, piece.newAtom)
    for (const node of nodes) {
      if (isW(node, 't')) {
        // extend the previous new w:t when possible
        this.openChain(chain)
        const current = this.group
        const last = current?.nodes[current.nodes.length - 1]
        if (
          current &&
          current.rPrKey === key &&
          sameKeys(current.chain, chain) &&
          current.sourceRun === null &&
          last &&
          isW(last.node, 't') &&
          (last as { fresh?: boolean }).fresh
        ) {
          setDirectText(last.node, (last.node.textContent || '') + (node.textContent || ''))
          continue
        }
        this.addToGroup(null, rPr, key, chain, node, false)
        const added = (this.group as RunGroup).nodes[(this.group as RunGroup).nodes.length - 1]
        ;(added as { fresh?: boolean }).fresh = true
      } else {
        this.addToGroup(null, rPr ? (rPr.cloneNode(true) as Element) : null, key, chain, node, false)
      }
    }
  }

  private neighbour(pieces: Piece[], index: number): Unit | undefined {
    for (let i = index - 1; i >= 0; i--) {
      const unit = pieces[i].unit
      if (pieces[i].kind === 'keep' && unit?.run && unit.kind === 'char') return unit
    }
    for (let i = index + 1; i < pieces.length; i++) {
      const unit = pieces[i].unit
      if (pieces[i].kind === 'keep' && unit?.run && unit.kind === 'char') return unit
    }
    return undefined
  }

  private marksOfRun(run: Element): EditorMarks {
    return this.resolver.runMarks(this.paragraphStyleId, childW(run, 'rPr'))
  }
}

function sameKeys(a: ChainKey[], b: ChainKey[]): boolean {
  return a.length === b.length && a.every((key, i) => key === b[i])
}

const HANDLE_KEYS = new WeakMap<Element, number>()
let handleCounter = 0
function handleKey(el: Element): number {
  let key = HANDLE_KEYS.get(el)
  if (key === undefined) {
    key = ++handleCounter
    HANDLE_KEYS.set(el, key)
  }
  return key
}

function childNodes(el: Element): Node[] {
  const out: Node[] = []
  for (let child = el.firstChild; child; child = child.nextSibling) out.push(child)
  return out
}

function isPropertyChild(node: Node): boolean {
  return (
    node.nodeType === 1 &&
    (isW(node, 'smartTagPr') ||
      isW(node, 'customXmlPr') ||
      isW(node, 'sdtPr') ||
      isW(node, 'sdtEndPr') ||
      isW(node, 'sdtContent'))
  )
}

export function textItemsEqual(a: EditorTextItem, b: EditorTextItem): boolean {
  return a.text === b.text && marksEqual(a.marks, b.marks)
}

export { sameChain }
