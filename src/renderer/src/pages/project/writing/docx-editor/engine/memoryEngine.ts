/**
 * In-memory DocxEngineAdapter over a JSON EditorModel. Used by unit tests and the dev harness while
 * the OOXML engine is not wired. It records every write call so tests can assert that untouched
 * paragraphs are never rewritten.
 */
import type {
  BlockPosition,
  CommentAnchorAt,
  CommentBody,
  DocxEngineAdapter,
  EditOptions,
  EditorBlock,
  EditorModel,
  EditorParagraph,
  EditorTable,
  EngineActionResult,
  EngineChangeSet,
  HeaderFooterVariant,
  InlineItem,
  InsertParagraphRequest,
  InsertPoint,
  NumberingInstance,
  ParagraphEdit,
  ReviewTargetMeta,
  StoryModel,
  StyleSummary
} from './types'

export interface MemoryDoc {
  model: EditorModel
  media: Map<string, { bytes: Uint8Array; contentType: string }>
  calls: Array<{ op: string; id?: string; detail?: unknown }>
  nextId: number
  dirty: boolean
}

function atomVisibleLength(item: InlineItem): number {
  if (item.type !== 'atom') return 0
  if (item.kind === 'tab' || item.kind === 'break' || item.kind === 'drawing') return 1
  if (item.kind === 'math') return (item.data.linear ?? '').length
  if (item.kind === 'field' || item.kind === 'sym') return (item.data.text ?? '').length
  return 0
}

const clone = <T>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value)))

export function emptyModel(): EditorModel {
  return {
    blocks: [],
    sections: [
      {
        index: 0,
        pageWidth: 11906,
        pageHeight: 16838,
        orientation: 'portrait',
        margins: { top: 1440, right: 1800, bottom: 1440, left: 1800, header: 851, footer: 992, gutter: 0 },
        headers: {},
        footers: {}
      }
    ],
    stories: {},
    notes: {},
    comments: [],
    targets: [],
    styles: [
      { styleId: 'Normal', name: 'Normal', type: 'paragraph', isDefault: true },
      ...[1, 2, 3, 4, 5, 6].map(
        (level): StyleSummary => ({
          styleId: `Heading${level}`,
          name: `heading ${level}`,
          type: 'paragraph',
          basedOn: 'Normal',
          next: 'Normal',
          paragraph: { outlineLevel: level - 1, keepNext: true, spacing: { before: 240, after: 120 } },
          run: { bold: true, size: Math.max(24, 36 - level * 2) }
        })
      ),
      { styleId: 'Caption', name: 'caption', type: 'paragraph', basedOn: 'Normal', run: { size: 18 } }
    ],
    numbering: {},
    docDefaults: { run: { size: 21, fontAscii: 'Times New Roman', fontEastAsia: '宋体' } }
  }
}

type Container = { blocks: EditorBlock[] }

function walkContainers(blocks: EditorBlock[], visit: (container: Container) => boolean | void): boolean {
  const root: Container = { blocks }
  if (visit(root)) return true
  for (const block of blocks) {
    if (block.type !== 'table') continue
    for (const row of block.rows) {
      for (const cell of row.cells) {
        if (walkContainers(cell.blocks, visit)) return true
        // walkContainers visits cell.blocks as its own root container
      }
    }
  }
  return false
}

function blockId(block: EditorBlock): string {
  if (block.type === 'paragraph') return block.paraId
  if (block.type === 'table') return block.tableId
  return block.handle
}

export class MemoryEngine implements DocxEngineAdapter<MemoryDoc> {
  readonly name = 'memory'

  create(model: EditorModel = emptyModel()): MemoryDoc {
    return { model: clone(model), media: new Map(), calls: [], nextId: 1, dirty: false }
  }

  open(bytes: Uint8Array): MemoryDoc {
    const text = new TextDecoder().decode(bytes)
    const parsed = text.trim() ? (JSON.parse(text) as EditorModel) : emptyModel()
    return this.create(parsed)
  }

  save(doc: MemoryDoc): Uint8Array {
    doc.calls.push({ op: 'save' })
    doc.dirty = false
    return new TextEncoder().encode(JSON.stringify(doc.model))
  }

  getEditorModel(doc: MemoryDoc): EditorModel {
    return clone(doc.model)
  }

  private allRoots(doc: MemoryDoc): EditorBlock[][] {
    return [doc.model.blocks, ...Object.values(doc.model.stories).map((story) => story.blocks)]
  }

  private locate(doc: MemoryDoc, id: string): { container: Container; index: number } | null {
    for (const root of this.allRoots(doc)) {
      let found: { container: Container; index: number } | null = null
      walkContainers(root, (container) => {
        const index = container.blocks.findIndex((block) => blockId(block) === id)
        if (index >= 0) {
          found = { container, index }
          return true
        }
        return false
      })
      if (found) return found
    }
    return null
  }

  getBlock(doc: MemoryDoc, id: string): EditorBlock | null {
    const found = this.locate(doc, id)
    return found ? clone(found.container.blocks[found.index]) : null
  }

  getStory(doc: MemoryDoc, storyId: string): StoryModel | null {
    return doc.model.stories[storyId] ? clone(doc.model.stories[storyId]) : null
  }

  getMedia(doc: MemoryDoc, part: string): { bytes: Uint8Array; contentType: string } | null {
    return doc.media.get(part) ?? null
  }

  private paragraph(doc: MemoryDoc, paraId: string): EditorParagraph {
    const found = this.locate(doc, paraId)
    const block = found?.container.blocks[found.index]
    if (!block || block.type !== 'paragraph') throw new Error(`paragraph ${paraId} not found`)
    return block
  }

  private uniqueParaId(doc: MemoryDoc, proposed?: string): string {
    if (proposed && /^[0-9A-F]{8}$/i.test(proposed) && !this.locate(doc, proposed)) return proposed
    for (;;) {
      const id = (0x10000000 + doc.nextId++).toString(16).toUpperCase()
      if (!this.locate(doc, id)) return id
    }
  }

  applyParagraphEdit(doc: MemoryDoc, paraId: string, edit: ParagraphEdit, options?: EditOptions): { changed: boolean } {
    const paragraph = this.paragraph(doc, paraId)
    doc.calls.push({ op: 'applyParagraphEdit', id: paraId, detail: { edit: clone(edit), options } })
    if (edit.items) paragraph.items = clone(edit.items)
    if (edit.props) paragraph.props = clone(edit.props)
    if (edit.markInsertion !== undefined) {
      if (edit.markInsertion) paragraph.markInsertion = clone(edit.markInsertion)
      else delete paragraph.markInsertion
    }
    if (edit.markDeletion !== undefined) {
      if (edit.markDeletion) paragraph.markDeletion = clone(edit.markDeletion)
      else delete paragraph.markDeletion
    }
    if (edit.sectionIndex !== undefined) {
      if (edit.sectionIndex === null) delete paragraph.sectionIndex
      else paragraph.sectionIndex = edit.sectionIndex
    }
    this.assignHandles(doc, paragraph)
    doc.dirty = true
    return { changed: true }
  }

  /** New atoms get handles once written, like the real engine. */
  private assignHandles(doc: MemoryDoc, paragraph: EditorParagraph): void {
    for (const item of paragraph.items) {
      if (item.type === 'atom' && !item.handle) item.handle = `h${doc.nextId++}`
    }
  }

  private insertAt(doc: MemoryDoc, position: BlockPosition, block: EditorBlock): void {
    if ('atStartOf' in position) {
      const target =
        position.atStartOf === 'body' ? doc.model.blocks : doc.model.stories[position.atStartOf.story]?.blocks
      if (!target) throw new Error('unknown story')
      target.unshift(block)
      return
    }
    const ref = 'after' in position ? position.after : position.before
    const found = this.locate(doc, ref)
    if (!found) throw new Error(`block ${ref} not found`)
    found.container.blocks.splice(found.index + ('after' in position ? 1 : 0), 0, block)
  }

  insertParagraph(
    doc: MemoryDoc,
    position: BlockPosition,
    request: InsertParagraphRequest,
    options?: EditOptions
  ): { paraId: string } {
    const paraId = this.uniqueParaId(doc, request.paraId)
    const paragraph: EditorParagraph = {
      type: 'paragraph',
      paraId,
      props: clone(request.props ?? {}),
      items: clone(request.items ?? [])
    }
    if (request.markInsertion) paragraph.markInsertion = clone(request.markInsertion)
    if (request.sectionBreakFrom !== undefined) paragraph.sectionIndex = request.sectionBreakFrom
    this.assignHandles(doc, paragraph)
    this.insertAt(doc, position, paragraph)
    doc.calls.push({ op: 'insertParagraph', id: paraId, detail: { position, request: clone(request), options } })
    doc.dirty = true
    return { paraId }
  }

  private adoptTable(doc: MemoryDoc, table: EditorTable): Record<string, string> {
    const map: Record<string, string> = {}
    const seen = new Set<string>()
    const visit = (blocks: EditorBlock[]): void => {
      for (const block of blocks) {
        if (block.type === 'paragraph') {
          const keep = /^[0-9A-F]{8}$/i.test(block.paraId) && !seen.has(block.paraId) && !this.locate(doc, block.paraId)
          const id = keep ? block.paraId : this.uniqueParaId(doc)
          if (id !== block.paraId) map[block.paraId] = id
          block.paraId = id
          seen.add(id)
          this.assignHandles(doc, block)
        } else if (block.type === 'table') {
          if (!block.tableId) block.tableId = `tbl${doc.nextId++}`
          for (const row of block.rows) for (const cell of row.cells) visit(cell.blocks)
        }
      }
    }
    for (const row of table.rows) for (const cell of row.cells) visit(cell.blocks)
    return map
  }

  insertTable(
    doc: MemoryDoc,
    position: BlockPosition,
    table: EditorTable,
    options?: EditOptions
  ): { tableId: string; paraIds: Record<string, string> } {
    const copy = clone(table)
    copy.tableId = copy.tableId && !this.locate(doc, copy.tableId) ? copy.tableId : `tbl${doc.nextId++}`
    const paraIds = this.adoptTable(doc, copy)
    this.insertAt(doc, position, copy)
    doc.calls.push({ op: 'insertTable', id: copy.tableId, detail: { position, options } })
    doc.dirty = true
    return { tableId: copy.tableId, paraIds }
  }

  replaceTable(
    doc: MemoryDoc,
    tableId: string,
    table: EditorTable,
    options?: EditOptions
  ): { tableId: string; paraIds: Record<string, string> } {
    const found = this.locate(doc, tableId)
    if (!found) throw new Error(`table ${tableId} not found`)
    const copy = clone(table)
    copy.tableId = tableId
    // reuse existing paragraph content by paraId is implicit: the editor sends full content
    found.container.blocks.splice(found.index, 1)
    const paraIds = this.adoptTable(doc, copy)
    found.container.blocks.splice(found.index, 0, copy)
    doc.calls.push({ op: 'replaceTable', id: tableId, detail: { options } })
    doc.dirty = true
    return { tableId, paraIds }
  }

  deleteBlock(doc: MemoryDoc, id: string, options?: EditOptions): void {
    const found = this.locate(doc, id)
    if (!found) throw new Error(`block ${id} not found`)
    found.container.blocks.splice(found.index, 1)
    doc.calls.push({ op: 'deleteBlock', id, detail: { options } })
    doc.dirty = true
  }

  setSection(doc: MemoryDoc, sectionIndex: number, patch: Partial<EditorModel['sections'][number]>): EngineChangeSet {
    const section = doc.model.sections[sectionIndex]
    if (!section) throw new Error(`section ${sectionIndex} not found`)
    Object.assign(section, clone(patch))
    doc.calls.push({ op: 'setSection', id: String(sectionIndex), detail: clone(patch) })
    doc.dirty = true
    return { sections: true }
  }

  ensureHeaderFooter(
    doc: MemoryDoc,
    sectionIndex: number,
    kind: 'header' | 'footer',
    variant: HeaderFooterVariant
  ): { storyId: string; changes: EngineChangeSet } {
    const section = doc.model.sections[sectionIndex]
    const refs = kind === 'header' ? section.headers : section.footers
    const existing = refs[variant]
    if (existing && doc.model.stories[existing]) return { storyId: existing, changes: {} }
    const storyId = `${kind}${doc.nextId++}`
    doc.model.stories[storyId] = {
      id: storyId,
      kind,
      part: `word/${storyId}.xml`,
      blocks: [{ type: 'paragraph', paraId: this.uniqueParaId(doc), props: {}, items: [] }]
    }
    refs[variant] = storyId
    doc.calls.push({ op: 'ensureHeaderFooter', id: storyId })
    doc.dirty = true
    return { storyId, changes: { sections: true, stories: [storyId] } }
  }

  addMedia(doc: MemoryDoc, bytes: Uint8Array, contentType: string): { mediaPart: string } {
    const ext = contentType.split('/')[1] ?? 'bin'
    const mediaPart = `word/media/image${doc.nextId++}.${ext}`
    doc.media.set(mediaPart, { bytes, contentType })
    doc.calls.push({ op: 'addMedia', id: mediaPart })
    return { mediaPart }
  }

  mathmlToOmml(mathml: string): string {
    return `<m:oMath data-mathml="${encodeURIComponent(mathml)}"/>`
  }

  upsertComment(doc: MemoryDoc, body: CommentBody): { commentId: string } {
    const id = body.id ?? String(doc.nextId++)
    const existing = doc.model.comments.find((comment) => comment.id === id)
    const value = {
      id,
      author: body.author,
      initials: body.initials,
      date: body.date,
      text: body.text,
      parentId: body.parentId,
      done: body.done
    }
    if (existing) Object.assign(existing, value)
    else doc.model.comments.push(value)
    doc.calls.push({ op: 'upsertComment', id })
    doc.dirty = true
    return { commentId: id }
  }

  deleteComment(doc: MemoryDoc, commentId: string): EngineChangeSet {
    doc.model.comments = doc.model.comments.filter(
      (comment) => comment.id !== commentId && comment.parentId !== commentId
    )
    // anchors go with the body
    const paraIds: string[] = []
    for (const root of this.allRoots(doc)) {
      walkContainers(root, (container) => {
        for (const block of container.blocks) {
          if (block.type !== 'paragraph') continue
          const kept = block.items.filter((item) => !(item.type === 'atom' && item.data.commentId === commentId))
          if (kept.length !== block.items.length) {
            block.items = kept
            paraIds.push(block.paraId)
          }
        }
        return false
      })
    }
    doc.calls.push({ op: 'deleteComment', id: commentId })
    doc.dirty = true
    return { comments: true, paraIds }
  }

  /** Insert atoms at a visible-text offset of a paragraph (splitting text items). */
  private insertAtoms(doc: MemoryDoc, at: InsertPoint, atoms: InlineItem[]): void {
    const paragraph = this.paragraph(doc, at.paraId)
    const out: InlineItem[] = []
    let offset = 0
    let placed = false
    for (const item of paragraph.items) {
      const length = item.deletion ? 0 : item.type === 'text' ? item.text.length : atomVisibleLength(item)
      if (!placed && item.type === 'text' && at.offset > offset && at.offset < offset + length) {
        const cut = at.offset - offset
        out.push({ ...item, text: item.text.slice(0, cut) }, ...atoms, { ...item, text: item.text.slice(cut) })
        placed = true
      } else {
        if (!placed && at.offset <= offset) {
          out.push(...atoms)
          placed = true
        }
        out.push(item)
      }
      offset += length
    }
    if (!placed) out.push(...atoms)
    paragraph.items = out
    this.assignHandles(doc, paragraph)
    doc.dirty = true
  }

  addCommentAt(
    doc: MemoryDoc,
    anchor: CommentAnchorAt,
    body: CommentBody
  ): { commentId: string; changes: EngineChangeSet } {
    const commentId = String(doc.nextId++)
    // end first so the start offsets stay valid when both are in one paragraph
    this.insertAtoms(doc, { paraId: anchor.endParaId, offset: anchor.endOffset }, [
      { type: 'atom', kind: 'commentEnd', handle: null, data: { commentId } },
      { type: 'atom', kind: 'commentRef', handle: null, data: { commentId } }
    ])
    this.insertAtoms(doc, { paraId: anchor.startParaId, offset: anchor.startOffset }, [
      { type: 'atom', kind: 'commentStart', handle: null, data: { commentId } }
    ])
    doc.model.comments.push({
      id: commentId,
      author: body.author,
      initials: body.initials,
      date: body.date,
      text: body.text
    })
    doc.calls.push({ op: 'addCommentAt', id: commentId })
    return { commentId, changes: { paraIds: [...new Set([anchor.startParaId, anchor.endParaId])], comments: true } }
  }

  insertImageAt(
    doc: MemoryDoc,
    at: InsertPoint,
    image: { mediaPart: string; widthEmu?: number; heightEmu?: number }
  ): EngineChangeSet {
    this.insertAtoms(doc, at, [{ type: 'atom', kind: 'drawing', handle: null, data: { ...image } }])
    doc.calls.push({ op: 'insertImageAt', id: at.paraId })
    return { paraIds: [at.paraId] }
  }

  insertEquationAt(
    doc: MemoryDoc,
    at: InsertPoint,
    math: { mathml?: string; omml?: string; display?: boolean }
  ): EngineChangeSet {
    this.insertAtoms(doc, at, [
      { type: 'atom', kind: 'math', handle: null, data: { mathml: math.mathml, display: math.display, linear: '' } }
    ])
    doc.calls.push({ op: 'insertEquationAt', id: at.paraId })
    return { paraIds: [at.paraId] }
  }

  insertNoteAt(
    doc: MemoryDoc,
    at: InsertPoint,
    kind: 'footnote' | 'endnote',
    text: string
  ): { noteId: string; changes: EngineChangeSet } {
    const noteId = String(doc.nextId++)
    doc.model.notes[`${kind}:${noteId}`] = {
      id: noteId,
      kind,
      blocks: [
        { type: 'paragraph', paraId: this.uniqueParaId(doc), props: {}, items: text ? [{ type: 'text', text }] : [] }
      ]
    }
    this.insertAtoms(doc, at, [
      {
        type: 'atom',
        kind: kind === 'footnote' ? 'footnoteRef' : 'endnoteRef',
        handle: null,
        data: { noteId, text: '' }
      }
    ])
    doc.calls.push({ op: 'insertNoteAt', id: noteId })
    return { noteId, changes: { paraIds: [at.paraId], notes: true } }
  }

  resizeDrawing(
    doc: MemoryDoc,
    handle: string,
    size: { widthEmu?: number; heightEmu?: number; altText?: string }
  ): EngineChangeSet {
    for (const root of this.allRoots(doc)) {
      let found: string | null = null
      walkContainers(root, (container) => {
        for (const block of container.blocks) {
          if (block.type !== 'paragraph') continue
          for (const item of block.items) {
            if (item.type !== 'atom' || item.handle !== handle) continue
            const ratio = item.data.widthEmu && item.data.heightEmu ? item.data.heightEmu / item.data.widthEmu : 1
            if (size.widthEmu) item.data.widthEmu = size.widthEmu
            item.data.heightEmu =
              size.heightEmu ?? (size.widthEmu ? Math.round(size.widthEmu * ratio) : item.data.heightEmu)
            if (size.altText !== undefined) item.data.description = size.altText
            found = block.paraId
          }
        }
        return Boolean(found)
      })
      if (found) {
        doc.calls.push({ op: 'resizeDrawing', id: handle })
        doc.dirty = true
        return { paraIds: [found] }
      }
    }
    throw new Error(`drawing ${handle} not found`)
  }

  insertFieldAt(doc: MemoryDoc, at: InsertPoint, instr: string, text: string): EngineChangeSet {
    const fieldType = instr.trim().split(/\s+/)[0]?.toUpperCase()
    this.insertAtoms(doc, at, [{ type: 'atom', kind: 'field', handle: null, data: { instr, text, fieldType } }])
    doc.calls.push({ op: 'insertFieldAt', id: at.paraId })
    return { paraIds: [at.paraId] }
  }

  private revisionOp(doc: MemoryDoc, id: string | null, accept: boolean): EngineChangeSet {
    const paraIds: string[] = []
    for (const root of this.allRoots(doc)) {
      walkContainers(root, (container) => {
        for (const block of container.blocks) {
          if (block.type !== 'paragraph') continue
          let touched = false
          block.items = block.items.filter((item) => {
            const ins = item.insertion && (id === null || item.insertion.id === id)
            const del = item.deletion && (id === null || item.deletion.id === id)
            if (ins) {
              touched = true
              if (!accept) return false
              delete item.insertion
            }
            if (del) {
              touched = true
              if (accept) return false
              delete item.deletion
            }
            return true
          })
          if (touched) paraIds.push(block.paraId)
        }
      })
    }
    doc.calls.push({ op: accept ? 'acceptRevision' : 'rejectRevision', id: id ?? '*' })
    doc.dirty = true
    return { paraIds }
  }

  resolveRevisions(doc: MemoryDoc, ids: string[], accept: boolean): EngineChangeSet {
    const undo = clone(doc.model.blocks)
    const paraIds = new Set<string>()
    for (const id of ids) for (const paraId of this.revisionOp(doc, id, accept).paraIds ?? []) paraIds.add(paraId)
    return { paraIds: [...paraIds], undo }
  }

  restoreSnapshot(doc: MemoryDoc, token: unknown): { paraIds: string[]; inverse: unknown } {
    const inverse = clone(doc.model.blocks)
    doc.model.blocks = clone(token as EditorBlock[])
    const paraIds: string[] = []
    walkContainers(doc.model.blocks, (container) => {
      for (const block of container.blocks) if (block.type === 'paragraph') paraIds.push(block.paraId)
      return false
    })
    doc.calls.push({ op: 'restoreSnapshot' })
    doc.dirty = true
    return { paraIds, inverse }
  }

  listRevisions(
    doc: MemoryDoc,
    paraIds?: string[]
  ): Array<{ id: string; type: string; author: string | null; paraId: string | null }> {
    const out: Array<{ id: string; type: string; author: string | null; paraId: string | null }> = []
    for (const root of this.allRoots(doc)) {
      walkContainers(root, (container) => {
        for (const block of container.blocks) {
          if (block.type !== 'paragraph' || (paraIds && !paraIds.includes(block.paraId))) continue
          for (const item of block.items) {
            const info = item.insertion ?? item.deletion
            if (info?.id) {
              out.push({
                id: info.id,
                type: item.insertion ? 'insertion' : 'deletion',
                author: info.author ?? null,
                paraId: block.paraId
              })
            }
          }
        }
        return false
      })
    }
    return out
  }

  acceptRevision(doc: MemoryDoc, id: string): EngineChangeSet {
    return this.revisionOp(doc, id, true)
  }

  rejectRevision(doc: MemoryDoc, id: string): EngineChangeSet {
    return this.revisionOp(doc, id, false)
  }

  acceptAllRevisions(doc: MemoryDoc): EngineChangeSet {
    const undo = clone(doc.model.blocks)
    return { ...this.revisionOp(doc, null, true), undo }
  }

  rejectAllRevisions(doc: MemoryDoc): EngineChangeSet {
    const undo = clone(doc.model.blocks)
    return { ...this.revisionOp(doc, null, false), undo }
  }

  setTargets(doc: MemoryDoc, targets: ReviewTargetMeta[]): void {
    doc.model.targets = clone(targets)
    doc.calls.push({ op: 'setTargets', detail: targets.length })
    doc.dirty = true
  }

  ensureStyle(doc: MemoryDoc, styleId: string): StyleSummary | null {
    const existing = doc.model.styles.find((style) => style.styleId === styleId)
    if (existing) return clone(existing)
    const heading = /^Heading([1-9])$/.exec(styleId)
    const style: StyleSummary = heading
      ? {
          styleId,
          name: `heading ${heading[1]}`,
          type: 'paragraph',
          basedOn: 'Normal',
          paragraph: { outlineLevel: Number(heading[1]) - 1 },
          run: { bold: true }
        }
      : { styleId, name: styleId, type: 'paragraph', basedOn: 'Normal' }
    doc.model.styles.push(style)
    doc.calls.push({ op: 'ensureStyle', id: styleId })
    return clone(style)
  }

  ensureNumbering(doc: MemoryDoc, kind: 'bullet' | 'decimal' | 'multilevel' | 'chinese'): NumberingInstance {
    const numId = String(Object.keys(doc.model.numbering).length + 1)
    const levels = Array.from({ length: 9 }, (_, ilvl) => ({
      ilvl,
      format: kind === 'bullet' ? 'bullet' : kind === 'chinese' && ilvl === 0 ? 'chineseCounting' : 'decimal',
      text:
        kind === 'bullet'
          ? '•'
          : kind === 'multilevel'
            ? Array.from({ length: ilvl + 1 }, (__, index) => `%${index + 1}`).join('.')
            : kind === 'chinese' && ilvl === 0
              ? '%1、'
              : `%${ilvl + 1}.`,
      start: 1,
      indent: { left: 420 * (ilvl + 1), hanging: 420 }
    }))
    const instance: NumberingInstance = { numId, abstractId: numId, levels }
    doc.model.numbering[numId] = instance
    doc.calls.push({ op: 'ensureNumbering', id: numId })
    doc.dirty = true
    return clone(instance)
  }

  setTrackRevisions(doc: MemoryDoc, on: boolean): void {
    doc.model.settings = { ...doc.model.settings, trackRevisions: on }
    doc.dirty = true
  }

  runAction(doc: MemoryDoc, action: string, args: Record<string, unknown>): EngineActionResult {
    doc.calls.push({ op: 'runAction', id: action, detail: clone(args) })
    if (action === 'test.setParagraphText') {
      const paragraph = this.paragraph(doc, String(args.paraId))
      paragraph.items = [{ type: 'text', text: String(args.text ?? '') }]
      doc.dirty = true
      return { ok: true, changes: { paraIds: [paragraph.paraId] } }
    }
    if (action === 'test.appendParagraph') {
      doc.model.blocks.push({
        type: 'paragraph',
        paraId: this.uniqueParaId(doc),
        props: {},
        items: [{ type: 'text', text: String(args.text ?? '') }]
      })
      doc.dirty = true
      return { ok: true, changes: { structure: true } }
    }
    return { ok: false, changes: {}, error: `unsupported action ${action}` }
  }
}
