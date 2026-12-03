import { loggerService } from '@logger'
import { wordDate } from '@shared/docx-engine/inline'
/**
 * DocxEditorController: the non-React core of the editor.
 *
 * Owns the engine document, the ProseMirror view, write-back (DocSync), pagination, review state
 * (comments, EasyIdea targets, track changes) and implements the session API. React components
 * render from its snapshot (`subscribeUi` / `version`).
 */
import { baseKeymap, chainCommands, exitCode } from '@tiptap/pm/commands'
import { dropCursor } from '@tiptap/pm/dropcursor'
import { gapCursor } from '@tiptap/pm/gapcursor'
import { closeHistory, history, redo, redoDepth, undo, undoDepth } from '@tiptap/pm/history'
import { keymap } from '@tiptap/pm/keymap'
import type { Fragment, Node as PMNode, Schema, Slice } from '@tiptap/pm/model'
import { EditorState, NodeSelection, Plugin, TextSelection, type Transaction } from '@tiptap/pm/state'
import { CellSelection, goToNextCell, tableEditing } from '@tiptap/pm/tables'
import { EditorView } from '@tiptap/pm/view'

import * as cmd from './commands'
import { blockToPm, modelToDoc, paragraphPlainText } from './convert'
import type {
  AtomData,
  CommentAnchorAt,
  CommentModel,
  DocxEngineAdapter,
  EditorBlock,
  EditorModel,
  EngineChangeSet,
  InsertPoint,
  ReviewTargetMeta,
  SectionModel
} from './engine/types'
import { type EngineOp, EngineOpStep } from './engineStep'
import { latexToMathml, renderMathInto } from './math'
import {
  pageAtPos,
  type PageBox,
  paginate,
  paginationPlugin,
  type PaginationResult,
  sectionGeometry
} from './pagination'
import {
  anchorsKey,
  anchorsPlugin,
  autospaceKey,
  autospacePlugin,
  collectCommentRanges,
  contextualSpacingKey,
  contextualSpacingPlugin,
  findKey,
  type FindOptions,
  findPlugin,
  newAnchorId,
  numberingKey,
  numberingPlugin,
  reviewKey,
  reviewPlugin
} from './plugins'
import { createDocxSchema } from './schema'
import type {
  ActionResult,
  DocxEditorEvent,
  DocxEditorEventMap,
  DocxEditorEventType,
  DocxEditorListener,
  DocxEditorSession,
  DocxPageInfo,
  DocxSelectionContext,
  DocxViewport,
  ProposalRequest,
  ReviewDisplayMode,
  TargetCreateOptions
} from './session'
import { StyleContext } from './styleContext'
import { DocSync, findParagraphPos, ParaIdAllocator, SYNC_META } from './sync'
import { autofitPlugin, fitAutofitTables } from './tableAutofit'
import { blockAtPos, getTextIndex, locateText, offsetToPos, pickMatch, posToOffset } from './textIndex'
import { NO_TRACK_META, resolveRevisions, trackTransaction } from './trackChanges'
import { EMU_PER_PX, pxToEmu, twipsToPx } from './units'

const logger = loggerService.withContext('DocxEditor')

export const AI_AUTHOR = 'EasyIdea AI'
export const TARGET_AUTHOR = 'EasyIdea'

export interface DocxEditorControllerOptions<Doc = unknown> {
  engine: DocxEngineAdapter<Doc>
  bytes: Uint8Array
  author: string
  onSave?: (bytes: Uint8Array) => Promise<void> | void
  /** Translate a key (zh-CN / en-US); defaults to the key. */
  t?: (key: string, options?: Record<string, unknown>) => string
}

const AUTHOR_COLORS = ['#2563eb', '#c2410c', '#7c3aed', '#0f766e', '#be185d', '#4d7c0f', '#b45309', '#0369a1']

export function targetIsOpen(target: ReviewTargetMeta): boolean {
  return !['accepted', 'reverted', 'resolved'].includes(target.status)
}

/**
 * A selection that ends at offset 0 of the next block (native triple click) or starts at the very end
 * of a block (Shift+Down) only touches that boundary: shrink it to the blocks whose text it covers,
 * so a triple-clicked paragraph stays one paragraph for targets, comments and chat anchors.
 */
export function clampToTextBlocks(doc: PMNode, from: number, to: number): { from: number; to: number } {
  if (to <= from) return { from, to }
  const $from = doc.resolve(from)
  const $end = doc.resolve(to)
  if ($end.parent.isTextblock && $end.parentOffset === 0 && !$from.sameParent($end)) {
    const before = TextSelection.findFrom(doc.resolve($end.before()), -1, true)
    if (before && before.from >= from) to = before.from
  }
  const $to = doc.resolve(to)
  if ($from.parent.isTextblock && $from.parentOffset === $from.parent.content.size && !$from.sameParent($to)) {
    const after = TextSelection.findFrom(doc.resolve($from.after()), 1, true)
    if (after && after.from <= to) from = after.from
  }
  return { from, to }
}

/** ISO timestamp for EasyIdea metadata (targets); w:date values use wordDate() (Word's local time). */
function nowIso(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
}

function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; contentType: string } | null {
  const match = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(dataUrl)
  if (!match) return null
  const contentType = match[1]
  const payload = match[3]
  if (match[2]) {
    const binary = atob(payload)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return { bytes, contentType }
  }
  return { bytes: new TextEncoder().encode(decodeURIComponent(payload)), contentType }
}

async function imageSize(bytes: Uint8Array, contentType: string): Promise<{ width: number; height: number }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: contentType }))
      const size = { width: bitmap.width, height: bitmap.height }
      bitmap.close()
      return size
    } catch {
      // fall through
    }
  }
  return { width: 400, height: 300 }
}

export class DocxEditorController<Doc = unknown> implements DocxEditorSession {
  readonly engine: DocxEngineAdapter<Doc>
  readonly doc: Doc
  readonly styles: StyleContext
  readonly schema: Schema
  readonly ids = new ParaIdAllocator()
  model: EditorModel
  view: EditorView | null = null
  sync: DocSync<Doc>
  author: string
  readonly loadMs: number
  private readonly t: (key: string, options?: Record<string, unknown>) => string
  private readonly onSave?: (bytes: Uint8Array) => Promise<void> | void
  private initialDoc: PMNode
  private savedDoc: PMNode
  private engineDirty = false
  private wasDirty = false
  private mediaUrls = new Map<string, string>()
  private listeners = new Set<DocxEditorListener>()
  private uiListeners = new Set<() => void>()
  private flushTimer: ReturnType<typeof setTimeout> | null = null
  private layoutTimer: ReturnType<typeof setTimeout> | null = null
  private selectionTimer: ReturnType<typeof setTimeout> | null = null
  private uiFrame = 0
  private compositionRange: { from: number; to: number } | null = null
  private lastSelectionKey = ''
  private lastAnchor: { id: string; from: number; to: number } | null = null
  private ready = false
  private destroyed = false
  private savePromise: Promise<boolean> | null = null
  scroller: HTMLElement | null = null

  // ---- UI-visible state
  version = 0
  /** Bumped after write-back / pagination: drives panels that need not follow every keystroke. */
  contentVersion = 0
  /** Bumped on comment / target / review display changes. */
  reviewVersion = 0
  targets: ReviewTargetMeta[] = []
  comments: CommentModel[] = []
  activeTargetId: string | null = null
  activeCommentId: string | null = null
  trackChanges = false
  reviewDisplay: ReviewDisplayMode = 'markup'
  commentsVisible = true
  frozen: string | null = null
  saving = false
  zoom = 1
  fitWidth = true
  pagination: PaginationResult | null = null
  formatPainter: cmd.FormatSnapshot | null = null
  lastError: string | null = null

  constructor(options: DocxEditorControllerOptions<Doc>) {
    const started = performance.now()
    this.engine = options.engine
    this.author = options.author
    this.t = options.t ?? ((key) => key)
    this.onSave = options.onSave
    this.doc = this.engine.open(options.bytes)
    this.model = this.engine.getEditorModel(this.doc)
    this.styles = new StyleContext(this.model)
    this.schema = createDocxSchema({
      styles: this.styles,
      mediaUrl: (part) => this.mediaUrl(part),
      renderMath: renderMathInto,
      authorColor: (author) => this.authorColor(author)
    })
    this.reserveModelIds(this.model)
    this.initialDoc = modelToDoc(this.schema, this.model.blocks)
    this.savedDoc = this.initialDoc
    this.sync = new DocSync(this.engine, this.doc, 'body', this.ids)
    this.sync.setBaseline(this.initialDoc)
    this.targets = (this.model.targets ?? []).map((target) => ({ ...target }))
    this.comments = this.model.comments.map((comment) => ({ ...comment }))
    this.trackChanges = Boolean(this.model.settings?.trackRevisions)
    this.loadMs = performance.now() - started
  }

  private reserveModelIds(model: EditorModel): void {
    const visit = (blocks: EditorBlock[]): void => {
      for (const block of blocks) {
        if (block.type === 'paragraph') this.ids.reserve(block.paraId)
        else if (block.type === 'table') for (const row of block.rows) for (const cell of row.cells) visit(cell.blocks)
      }
    }
    visit(model.blocks)
    for (const story of Object.values(model.stories)) visit(story.blocks)
    for (const note of Object.values(model.notes)) visit(note.blocks)
  }

  // ------------------------------------------------------------------ media / colours

  mediaUrl(part: string): string | null {
    const cached = this.mediaUrls.get(part)
    if (cached) return cached
    const media = this.engine.getMedia(this.doc, part)
    if (!media || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return null
    const url = URL.createObjectURL(new Blob([media.bytes as BlobPart], { type: media.contentType }))
    this.mediaUrls.set(part, url)
    return url
  }

  authorColor(author: string | null | undefined): string {
    if (author === AI_AUTHOR) return '#15803d'
    if (!author) return AUTHOR_COLORS[0]
    let hash = 0
    for (let i = 0; i < author.length; i++) hash = (hash * 31 + author.charCodeAt(i)) | 0
    return AUTHOR_COLORS[Math.abs(hash) % AUTHOR_COLORS.length]
  }

  // ------------------------------------------------------------------ events / UI store

  subscribe(listener: DocxEditorListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  emit<K extends DocxEditorEventType>(type: K, data: DocxEditorEventMap[K]): void {
    const event = { type, data } as DocxEditorEvent
    for (const listener of [...this.listeners]) {
      try {
        listener(event)
      } catch (error) {
        logger.error('listener failed', error as Error)
      }
    }
  }

  subscribeUi = (listener: () => void): (() => void) => {
    this.uiListeners.add(listener)
    return () => this.uiListeners.delete(listener)
  }

  getVersion = (): number => this.version

  notify(): void {
    if (this.uiFrame || this.destroyed) return
    const run = (): void => {
      this.uiFrame = 0
      this.version++
      for (const listener of [...this.uiListeners]) listener()
    }
    if (typeof requestAnimationFrame === 'function') this.uiFrame = requestAnimationFrame(run) as unknown as number
    else run()
  }

  private error(message: string, detail?: unknown): void {
    this.lastError = message
    this.emit('error', { message, detail })
    this.notify()
  }

  // ------------------------------------------------------------------ view lifecycle

  get state(): EditorState {
    if (this.view) return this.view.state
    return this.createState(this.initialDoc)
  }

  private createState(doc: PMNode): EditorState {
    return EditorState.create({ doc, schema: this.schema, plugins: this.plugins() })
  }

  private plugins(): Plugin[] {
    const s = this.styles
    const mod = (fn: cmd.RunFlag) => cmd.toggleFlag(s, fn)
    return [
      history({ depth: 200, newGroupDelay: 600 }),
      keymap({
        'Mod-z': () => this.undoCommand(),
        'Mod-y': () => this.redoCommand(),
        'Mod-Shift-z': () => this.redoCommand(),
        'Mod-b': mod('bold'),
        'Mod-i': mod('italic'),
        'Mod-u': cmd.toggleUnderline(s),
        'Mod-=': cmd.toggleVertAlign(s, 'subscript'),
        'Mod-Shift-=': cmd.toggleVertAlign(s, 'superscript'),
        'Mod-]': cmd.stepFont(s, 1),
        'Mod-[': cmd.stepFont(s, -1),
        'Mod-e': cmd.setAlign('center'),
        'Mod-l': cmd.setAlign('left'),
        'Mod-r': cmd.setAlign('right'),
        'Mod-j': cmd.setAlign('both'),
        'Mod-Enter': cmd.insertPageBreak(),
        'Shift-Enter': chainCommands(exitCode, cmd.insertLineBreak()),
        'Mod-Space': cmd.clearFormatting(),
        Tab: chainCommands(goToNextCell(1), cmd.changeListLevel(s, 1), cmd.insertTab()),
        'Shift-Tab': chainCommands(goToNextCell(-1), cmd.changeListLevel(s, -1))
      }),
      keymap(baseKeymap),
      tableEditing(),
      cmd.tableCellBordersPlugin(),
      dropCursor({ color: '#2563eb' }),
      gapCursor(),
      autofitPlugin(),
      paginationPlugin(),
      numberingPlugin(s),
      contextualSpacingPlugin(s),
      autospacePlugin(s),
      anchorsPlugin(),
      reviewPlugin(),
      findPlugin(),
      this.behaviourPlugin()
    ]
  }

  /** Paste/drop/composition/context-menu behaviour. */
  private behaviourPlugin(): Plugin {
    return new Plugin({
      props: {
        transformPasted: (slice: Slice) => stripPastedMarkers(slice),
        handlePaste: (_view, event) => this.insertImageFiles(event.clipboardData?.files),
        handleDrop: (_view, event) => this.insertImageFiles((event as DragEvent).dataTransfer?.files),
        handleDOMEvents: {
          compositionend: () => {
            setTimeout(() => this.finishComposition(), 0)
            return false
          }
        },
        handleDoubleClickOn: (_view, _pos, node) => {
          if (node.type.name === 'docx_atom' && node.attrs.kind === 'math') {
            this.notifyRequest('edit-equation')
            return true
          }
          return false
        },
        handleClick: (_view, _pos, event) => {
          if (this.formatPainter) {
            setTimeout(() => this.applyFormatPainter(), 0)
          }
          const target = event.target as HTMLElement | null
          const commentEl = target?.closest?.('[data-comment-id]') as HTMLElement | null
          const commentId = commentEl?.dataset.commentId ?? null
          if (commentId !== this.activeCommentId) this.setActiveComment(commentId)
          return false
        }
      }
    })
  }

  /** Paste/drop of image files: returns true when handled. */
  private insertImageFiles(files: FileList | null | undefined): boolean {
    const images = files ? Array.from(files).filter((file) => file.type.startsWith('image/')) : []
    if (!images.length || this.frozen) return false
    void (async () => {
      for (const file of images) {
        await this.insertImage({ bytes: new Uint8Array(await file.arrayBuffer()), contentType: file.type })
      }
    })()
    return true
  }

  /** UI requests raised from inside the editor (handled by the React layer). */
  pendingRequest: string | null = null
  notifyRequest(request: string): void {
    this.pendingRequest = request
    this.notify()
  }

  mount(host: HTMLElement): EditorView {
    if (this.view) return this.view
    const started = performance.now()
    this.view = new EditorView(host, {
      state: this.createState(this.initialDoc),
      dispatchTransaction: (tr) => this.dispatch(tr),
      editable: () => !this.frozen && this.reviewDisplay !== 'original',
      attributes: { class: 'docx-editor-content', spellcheck: 'false' },
      handleScrollToSelection: () => false
    })
    this.pushReviewState()
    this.ready = true
    const mountMs = performance.now() - started
    this.scheduleLayout(0)
    setTimeout(() => {
      if (this.destroyed) return
      this.emit('document-ready', {
        pageCount: this.pagination?.pages.length ?? 1,
        paragraphCount: getTextIndex(this.state.doc).blocks.length,
        loadMs: Math.round(this.loadMs + mountMs)
      })
    }, 0)
    return this.view
  }

  destroy(): void {
    this.destroyed = true
    if (this.flushTimer) clearTimeout(this.flushTimer)
    if (this.layoutTimer) clearTimeout(this.layoutTimer)
    if (this.selectionTimer) clearTimeout(this.selectionTimer)
    if (this.uiFrame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.uiFrame)
    this.view?.destroy()
    this.view = null
    for (const url of this.mediaUrls.values()) URL.revokeObjectURL?.(url)
    this.mediaUrls.clear()
    this.listeners.clear()
    this.uiListeners.clear()
  }

  // ------------------------------------------------------------------ dispatch

  dispatch(tr: Transaction): void {
    const view = this.view
    if (!view) return
    const internal = tr.getMeta(SYNC_META) || tr.getMeta(NO_TRACK_META)
    if (this.frozen && tr.docChanged && !internal) return
    let applied = tr
    if (this.trackChanges && tr.docChanged && !internal) {
      if (view.composing) this.extendComposition(tr)
      else applied = trackTransaction(tr, view.state, { author: this.author }) ?? tr
    }
    const newState = view.state.apply(applied)
    view.updateState(newState)
    // undo/redo of an engine operation (accept/reject): restore the engine snapshot
    const replays = applied.steps.filter(
      (step): step is EngineOpStep => step instanceof EngineOpStep && step.direction !== 'do'
    )
    if (replays.length) this.replayEngineOps(replays)
    if (applied.docChanged) {
      this.scheduleFlush()
      this.scheduleLayout()
      this.updateDirty()
    }
    if (applied.docChanged || applied.selectionSet) this.scheduleSelectionEvent()
    this.notify()
  }

  private extendComposition(tr: Transaction): void {
    let range = this.compositionRange
    if (range) range = { from: tr.mapping.map(range.from, -1), to: tr.mapping.map(range.to, 1) }
    tr.mapping.maps.forEach((map) => {
      map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
        range = range
          ? { from: Math.min(range.from, newStart), to: Math.max(range.to, newEnd) }
          : { from: newStart, to: newEnd }
      })
    })
    this.compositionRange = range
  }

  private finishComposition(): void {
    const view = this.view
    const range = this.compositionRange
    this.compositionRange = null
    if (!view || !range || !this.trackChanges) return
    const to = Math.min(range.to, view.state.doc.content.size)
    if (to <= range.from) return
    const tr = view.state.tr
    tr.addMark(range.from, to, this.schema.marks.insertion.create({ author: this.author, date: wordDate() }))
    tr.setMeta(NO_TRACK_META, true)
    view.dispatch(tr)
  }

  private updateDirty(): void {
    const dirty = this.isDirty()
    if (dirty !== this.wasDirty) {
      this.wasDirty = dirty
      this.emit('modified', { modified: dirty })
    }
  }

  isDirty(): boolean {
    if (this.engineDirty) return true
    const doc = this.view?.state.doc ?? this.initialDoc
    return doc !== this.savedDoc && !doc.eq(this.savedDoc)
  }

  isReady(): boolean {
    return this.ready
  }

  private markEngineDirty(): void {
    this.engineDirty = true
    this.updateDirty()
  }

  // ------------------------------------------------------------------ write-back

  private scheduleFlush(delay = 400): void {
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null
      this.flush()
    }, delay)
  }

  flush(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer)
      this.flushTimer = null
    }
    const view = this.view
    if (!view || this.flushing) return
    this.flushing = true
    let stats: ReturnType<DocSync<Doc>['flush']>
    try {
      stats = this.sync.flush(view)
    } catch (error) {
      // never leave editor and engine diverged (that duplicated blocks on every later flush): the
      // engine is the truth for what gets saved, so show exactly that and tell the user
      this.flushing = false
      this.resyncFromEngine()
      this.error(this.t('writing.docxEditor.errors.writeBack'), error)
      return
    }
    this.flushing = false
    this.contentVersion++
    if (stats.refresh.length) {
      // the engine created atoms (images, notes, comment anchors...) or re-segmented revisions
      const tr = view.state.tr
      this.replaceBlocksMinimal(tr, stats.refresh)
      if (tr.docChanged) {
        tr.setMeta(SYNC_META, 'refresh').setMeta('addToHistory', false)
        view.dispatch(tr)
      }
      // only paragraphs: tracked edits and new links do not change comments, notes or sections
      this.sync.setBaseline(view.state.doc)
    }
    if (stats.errors.length) {
      // what failed is not in the package: show the engine's state so the editor never claims more
      this.resyncFromEngine()
      this.error(this.t('writing.docxEditor.errors.writeBack'), stats.errors)
    }
  }

  private flushing = false

  /** Reload the body from the engine (outside the undo history) and adopt it as written. */
  private resyncFromEngine(): void {
    try {
      this.refresh({ structure: true }, { addToHistory: false })
    } catch (error) {
      logger.error('resync failed', error as Error)
    }
    this.markEngineDirty()
  }

  /**
   * Reload the non-body parts named by a change set. Uses the engine's cheap getters; only style or
   * numbering changes (or engines without getters) rebuild the whole model.
   */
  private loadSideParts(changes: EngineChangeSet): void {
    const engine = this.engine
    if (changes.styles || changes.numbering || !engine.getSections || !engine.getComments) {
      const model = engine.getEditorModel(this.doc)
      if (changes.styles || changes.numbering) this.styles.load(model)
      this.model = { ...model, blocks: changes.structure ? model.blocks : this.model.blocks }
      if (changes.comments) this.comments = model.comments.map((comment) => ({ ...comment }))
      if (changes.targets) this.targets = model.targets.map((target) => ({ ...target }))
      this.reserveModelIds(model)
      return
    }
    const model = { ...this.model }
    if (changes.sections || changes.stories?.length || changes.structure) {
      model.sections = engine.getSections(this.doc)
      if (engine.getStories) model.stories = engine.getStories(this.doc, model.sections)
    }
    if ((changes.notes || changes.structure) && engine.getNotes) model.notes = engine.getNotes(this.doc)
    if (changes.comments) {
      model.comments = engine.getComments(this.doc)
      this.comments = model.comments.map((comment) => ({ ...comment }))
    }
    if (changes.targets && engine.getTargets) {
      model.targets = engine.getTargets(this.doc)
      this.targets = model.targets.map((target) => ({ ...target }))
    }
    this.model = model
  }

  /**
   * Replace paragraphs/tables by id with fresh engine state, touching only the differing content
   * range so positions (selection, history) map cleanly.
   */
  private replaceBlocksMinimal(tr: Transaction, ids: string[]): void {
    for (const id of ids) {
      const block = this.engine.getBlock(this.doc, id)
      if (!block) continue
      const fresh = blockToPm(this.schema, block)
      let found: { pos: number; node: PMNode } | null = null
      tr.doc.descendants((child, pos) => {
        if (found) return false
        const matches =
          (child.type.name === 'paragraph' && child.attrs.paraId === id) ||
          (child.type.name === 'table' && child.attrs.tableId === id)
        if (matches) {
          found = { pos, node: child }
          return false
        }
        return child.type.name !== 'paragraph'
      })
      if (!found) continue
      const { pos, node } = found as { pos: number; node: PMNode }
      if (node.type !== fresh.type) {
        tr.replaceWith(pos, pos + node.nodeSize, fresh)
        continue
      }
      const start = node.content.findDiffStart(fresh.content)
      if (start !== null) {
        const end = node.content.findDiffEnd(fresh.content)
        let a = end?.a ?? node.content.size
        let b = end?.b ?? fresh.content.size
        const overlap = start - Math.min(a, b)
        if (overlap > 0) {
          a += overlap
          b += overlap
        }
        tr.replace(pos + 1 + start, pos + 1 + a, fresh.slice(start, b))
      }
      if (JSON.stringify(node.attrs) !== JSON.stringify(fresh.attrs)) {
        tr.setNodeMarkup(pos, undefined, { ...fresh.attrs, paraId: node.attrs.paraId ?? fresh.attrs.paraId })
      }
    }
  }

  async save(): Promise<boolean> {
    if (this.savePromise) return this.savePromise
    this.savePromise = (async () => {
      try {
        this.saving = true
        this.emit('status', { saving: true })
        this.notify()
        this.flush()
        this.engine.setTargets(this.doc, this.targets)
        const bytes = this.engine.save(this.doc)
        if (this.onSave) await this.onSave(bytes)
        this.savedDoc = this.view?.state.doc ?? this.initialDoc
        this.engineDirty = false
        this.updateDirty()
        this.emit('saved', { size: bytes.byteLength })
        return true
      } catch (error) {
        this.error(this.t('writing.docxEditor.errors.saveFailed'), error)
        return false
      } finally {
        this.saving = false
        this.savePromise = null
        this.emit('status', { saving: false })
        this.notify()
      }
    })()
    return this.savePromise
  }

  // ------------------------------------------------------------------ layout

  scheduleLayout(delay = 500): void {
    if (this.layoutTimer) clearTimeout(this.layoutTimer)
    this.layoutTimer = setTimeout(() => {
      this.layoutTimer = null
      this.layout()
    }, delay)
  }

  sectionGeometries() {
    const sections = this.model.sections.length
      ? this.model.sections
      : [
          {
            index: 0,
            pageWidth: 11906,
            pageHeight: 16838,
            orientation: 'portrait',
            margins: { top: 1440, right: 1800, bottom: 1440, left: 1800, header: 851, footer: 992, gutter: 0 },
            headers: {},
            footers: {}
          } satisfies SectionModel
        ]
    return sections.map(sectionGeometry)
  }

  layout(): void {
    const view = this.view
    if (!view || this.destroyed || !view.dom.isConnected) return
    if (view.composing) {
      this.scheduleLayout(300)
      return
    }
    const scroller = this.scroller
    const scrollTop = scroller?.scrollTop ?? 0
    try {
      fitAutofitTables(view)
    } catch (error) {
      logger.warn('table autofit failed', error as Error)
    }
    try {
      this.pagination = paginate({
        view,
        sections: this.sectionGeometries(),
        evenAndOddHeaders: Boolean(this.model.settings?.evenAndOddHeaders),
        keepNext: (node) =>
          node.type.name === 'paragraph' &&
          Boolean(this.styles.resolveParagraph(node.attrs.props ?? {}).props.keepNext),
        pageBreakBefore: (node) =>
          node.type.name === 'paragraph' &&
          Boolean(this.styles.resolveParagraph(node.attrs.props ?? {}).props.pageBreakBefore),
        footnoteHeight: (ids) => ids.reduce((sum, id) => sum + this.estimateNoteHeight(id), 12)
      })
    } catch (error) {
      logger.warn('pagination failed', error as Error)
    }
    try {
      this.placeAnchoredDrawings()
    } catch (error) {
      logger.warn('placing floating drawings failed', error as Error)
    }
    if (scroller && Math.abs(scroller.scrollTop - scrollTop) > 1) scroller.scrollTop = scrollTop
    this.contentVersion++
    this.notify()
  }

  /**
   * Put out-of-flow drawings (cover banners, logos in front of text) approximately where Word draws
   * them, once the pages are known: horizontal against the column, margin or page; vertical against
   * the page or margin of the page their anchor paragraph is on, or that paragraph itself.
   */
  private placeAnchoredDrawings(): void {
    const view = this.view
    const pages = this.pagination?.pages
    if (!view || !pages?.length) return
    const drawings = view.dom.querySelectorAll<HTMLElement>('.docx-drawing-anchored')
    if (!drawings.length) return
    const hostTop = this.sectionGeometries()[0]?.marginTop ?? 96
    /** Offset of an element in the editor's coordinates (null when it is not laid out under it). */
    const hostOffset = (node: HTMLElement | null): { x: number; y: number } | null => {
      let x = 0
      let y = 0
      let current = node
      while (current && current !== view.dom) {
        x += current.offsetLeft
        y += current.offsetTop
        current = current.offsetParent as HTMLElement | null
      }
      return current === view.dom ? { x, y } : null
    }
    for (const el of Array.from(drawings)) {
      el.style.top = ''
      el.style.left = ''
      // the containing block: the editor, or a table cell (offsets are converted below)
      const parent = el.offsetParent as HTMLElement | null
      const parentPos = parent === view.dom ? { x: 0, y: 0 } : hostOffset(parent)
      if (!parent || !parentPos) continue
      // Word lays a shape out in its table cell (by default): the cell replaces page, margin and column
      const cellLayout = parent.tagName === 'TD' && el.dataset.inCell !== '0'
      const paragraph = el.closest('p')
      const anchorY = (paragraph ? hostOffset(paragraph)?.y : undefined) ?? parentPos.y + el.offsetTop
      const stageY = hostTop + anchorY
      const page = pages.find((item) => stageY < item.top + item.height) ?? pages[pages.length - 1]
      const { dataset } = el
      const width = el.offsetWidth
      const height = el.offsetHeight
      // horizontal, in column coordinates (the column starts at the page's left margin)
      const textWidth = page.width - page.marginLeft - page.marginRight
      let base = 0
      let span = textWidth
      const hRel = dataset.hRel ?? 'column'
      if (cellLayout) {
        base = parentPos.x
        span = parent.clientWidth
      } else if (hRel === 'page') {
        base = -page.marginLeft
        span = page.width
      } else if (hRel === 'leftMargin' || hRel === 'insideMargin') {
        base = -page.marginLeft
        span = page.marginLeft
      } else if (hRel === 'rightMargin' || hRel === 'outsideMargin') {
        base = textWidth
        span = page.marginRight
      }
      const hAlign = dataset.hAlign
      const x =
        hAlign === 'center'
          ? base + (span - width) / 2
          : hAlign === 'right'
            ? base + span - width
            : hAlign === 'left'
              ? base
              : base + Number(dataset.hOff ?? 0)
      // vertical, in stage coordinates
      let top = stageY
      let vSpan = 0
      const vRel = dataset.vRel ?? 'paragraph'
      if (cellLayout && vRel !== 'paragraph' && vRel !== 'line') {
        top = hostTop + parentPos.y
        vSpan = parent.clientHeight
      } else if (vRel === 'page') {
        top = page.top
        vSpan = page.height
      } else if (vRel === 'margin' || vRel === 'insideMargin' || vRel === 'outsideMargin') {
        top = page.top + page.marginTop
        vSpan = page.height - page.marginTop - page.marginBottom
      } else if (vRel === 'topMargin') {
        top = page.top
        vSpan = page.marginTop
      } else if (vRel === 'bottomMargin') {
        top = page.top + page.height - page.marginBottom
        vSpan = page.marginBottom
      }
      const vAlign = dataset.vAlign
      const y =
        vSpan && vAlign === 'center'
          ? top + (vSpan - height) / 2
          : vSpan && vAlign === 'bottom'
            ? top + vSpan - height
            : vSpan && vAlign === 'top'
              ? top
              : top + Number(dataset.vOff ?? 0)
      el.style.left = `${(x - parentPos.x).toFixed(1)}px`
      el.style.top = `${(y - hostTop - parentPos.y).toFixed(1)}px`
    }
  }
  private estimateNoteHeight(noteId: string): number {
    const note = this.model.notes[`footnote:${noteId}`]
    const paragraphs = note
      ? note.blocks.map((block) =>
          block.type === 'paragraph' ? block.items.map((i) => (i.type === 'text' ? i.text : '')).join('') : ''
        )
      : ['']
    const width = this.sectionGeometries()[0].textWidth
    // footnote text is ~9 pt (12 px): CJK characters are a full em wide, Latin about half
    const fontPx = 12
    let lines = 0
    for (const text of paragraphs) {
      let advance = 0
      for (const ch of text) advance += /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(ch) ? fontPx : fontPx * 0.5
      lines += Math.max(1, Math.ceil(advance / width))
    }
    return Math.max(1, lines) * Math.round(fontPx * 1.25) + 6
  }

  pageCount(): number {
    return this.pagination?.pages.length ?? 1
  }

  getPageCount(): number {
    return this.pageCount()
  }

  /** Index of the page at a stage y coordinate (unscaled px). */
  pageIndexAtY(y: number): number {
    const pages = this.pagination?.pages ?? []
    let lo = 0
    let hi = pages.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (pages[mid].top <= y) lo = mid
      else hi = mid - 1
    }
    return Math.max(0, lo)
  }

  currentPageIndex(): number {
    if (!this.pagination || !this.view) return 0
    return pageAtPos(this.pagination.pages, this.view.state.selection.head)
  }

  setZoom(zoom: number | 'fit'): void {
    if (zoom === 'fit') this.fitWidth = true
    else {
      this.fitWidth = false
      this.zoom = Math.max(0.5, Math.min(2, zoom))
    }
    this.notify()
  }

  // ------------------------------------------------------------------ commands

  run(command: (state: EditorState, dispatch?: (tr: Transaction) => void, view?: EditorView) => boolean): boolean {
    const view = this.view
    if (!view) return false
    const result = command(view.state, (tr) => view.dispatch(tr), view)
    view.focus()
    return result
  }

  /** Everything the ribbon shows; the ribbon re-renders only when this changes. */
  ribbonKey(): string {
    const state = this.view?.state ?? this.state
    const paragraph = cmd.currentParagraph(state)
    return JSON.stringify([
      cmd.currentRun(state, this.styles),
      paragraph?.attrs.props ?? null,
      Boolean(cmd.findTable(state)),
      this.canUndo(),
      this.canRedo(),
      this.trackChanges,
      this.reviewDisplay,
      this.commentsVisible,
      Boolean(this.formatPainter),
      this.zoom,
      this.fitWidth,
      this.frozen,
      this.styles.version
    ])
  }

  canUndo(): boolean {
    return this.view ? undoDepth(this.view.state) > 0 : false
  }

  canRedo(): boolean {
    return this.view ? redoDepth(this.view.state) > 0 : false
  }

  undo(): void {
    this.undoCommand()
    this.view?.focus()
  }

  redo(): void {
    this.redoCommand()
    this.view?.focus()
  }

  /** Write pending edits first: an engine snapshot is only valid on the state it was taken from. */
  undoCommand(): boolean {
    const view = this.view
    if (!view || this.frozen) return false
    this.flush()
    return undo(view.state, (tr) => view.dispatch(tr))
  }

  redoCommand(): boolean {
    const view = this.view
    if (!view || this.frozen) return false
    this.flush()
    return redo(view.state, (tr) => view.dispatch(tr))
  }

  private engineOps = new Map<number, EngineOp>()
  private opCounter = 0

  /**
   * Undo/redo replayed engine operations: restore their snapshots (history already restored the
   * editor content), then reload the restored paragraphs from the engine (new atom handles and
   * revision keys) without writing anything back.
   */
  private replayEngineOps(steps: EngineOpStep[]): void {
    const view = this.view
    if (!view) return
    const paraIds = new Set<string>()
    const seen = new Set<number>()
    let failed = false
    for (const step of steps) {
      if (seen.has(step.opId)) continue
      seen.add(step.opId)
      const op = this.engineOps.get(step.opId)
      if (!op || !this.engine.restoreSnapshot) {
        failed = true
        continue
      }
      try {
        if (step.direction === 'undo') {
          const result = this.engine.restoreSnapshot(this.doc, op.undoToken)
          op.redoToken = result.inverse
          for (const id of result.paraIds) paraIds.add(id)
          for (const id of op.afterUndo?.() ?? []) paraIds.add(id)
        } else {
          for (const id of op.beforeRedo?.() ?? []) paraIds.add(id)
          const result = this.engine.restoreSnapshot(this.doc, op.redoToken)
          op.undoToken = result.inverse
          for (const id of result.paraIds) paraIds.add(id)
          for (const id of op.afterRedo?.() ?? []) paraIds.add(id)
        }
      } catch (error) {
        failed = true
        this.error(error instanceof Error ? error.message : String(error), error)
      }
    }
    const known = new Set<string>()
    view.state.doc.descendants((node) => {
      if (node.type.name === 'paragraph') {
        if (node.attrs.paraId) known.add(node.attrs.paraId)
        return false
      }
      return true
    })
    if (failed || [...paraIds].some((id) => !known.has(id))) {
      // editor and engine disagree on structure: reload the body from the engine
      this.refresh({ structure: true, comments: true }, { addToHistory: false })
      return
    }
    const tr = view.state.tr
    this.replaceBlocksMinimal(tr, [...paraIds])
    tr.setMeta(SYNC_META, 'refresh').setMeta('addToHistory', false)
    view.dispatch(tr)
    this.sync.setBaseline(view.state.doc)
    this.loadSideParts({ comments: true })
    this.markEngineDirty()
    this.pushReviewState()
    this.scheduleLayout(100)
  }

  private batching = 0

  /** Start a new undo step (no-op inside `batch`, which groups everything into one step). */
  closeGroup(): void {
    if (this.batching || !this.view) return
    this.view.dispatch(closeHistory(this.view.state.tr))
  }

  batch(run: () => void): void {
    const view = this.view
    if (!view) return
    this.closeGroup()
    const original = this.dispatch.bind(this)
    let previous: Transaction | null = null
    // merge every history transaction dispatched inside `run` into one undo step
    this.dispatch = (tr: Transaction) => {
      const historic = tr.docChanged && tr.getMeta('addToHistory') !== false
      if (previous && historic) tr.setMeta('appendedTransaction', previous)
      original(tr)
      if (historic) previous = tr
    }
    this.batching++
    try {
      run()
    } finally {
      this.batching--
      this.dispatch = original
      this.closeGroup()
    }
  }

  /** Ensure a paragraph style exists (engine) and apply it. */
  applyStyle(styleId: string): void {
    if (!this.styles.getStyle(styleId)) {
      const style = this.engine.ensureStyle(this.doc, styleId)
      if (style) {
        this.styles.addStyle(style)
        this.model.styles.push(style)
        this.markEngineDirty()
      }
    }
    this.run(cmd.applyParagraphStyle(styleId))
  }

  applyList(kind: 'bullet' | 'decimal' | 'multilevel' | 'chinese' | 'none'): void {
    if (kind === 'none') {
      this.run(cmd.setNumbering(null, this.styles))
      return
    }
    const existing = Object.values(this.styles.numbering).find((instance) => {
      const level = instance.levels[0]
      if (!level) return false
      if (kind === 'bullet') return level.format === 'bullet'
      if (kind === 'chinese') return level.format === 'chineseCounting'
      if (kind === 'multilevel') return level.format === 'decimal' && (instance.levels[1]?.text ?? '').includes('%1.%2')
      return level.format === 'decimal' && level.text === '%1.'
    })
    const instance = existing ?? this.engine.ensureNumbering(this.doc, kind)
    if (!existing) {
      this.styles.addNumbering(instance)
      this.model.numbering[instance.numId] = instance
      this.markEngineDirty()
    }
    this.run(cmd.setNumbering({ numId: instance.numId, ilvl: 0 }, this.styles))
    this.refreshNumbering()
  }

  refreshNumbering(): void {
    const view = this.view
    if (view) view.dispatch(view.state.tr.setMeta(numberingKey, true))
  }

  insertTable(rows: number, cols: number): void {
    const width = this.sectionGeometries()[0].model.pageWidth
    const section = this.model.sections[0]
    const textWidth = section ? width - section.margins.left - section.margins.right : 8306
    this.run(cmd.insertTable(cmd.createTableNode(this.schema, rows, cols, textWidth, () => this.ids.next())))
  }

  startFormatPainter(): void {
    if (!this.view) return
    this.formatPainter = this.formatPainter ? null : cmd.captureFormat(this.view.state)
    this.notify()
  }

  private applyFormatPainter(): void {
    if (!this.formatPainter || !this.view) return
    if (this.view.state.selection.empty) return
    const snapshot = this.formatPainter
    this.formatPainter = null
    this.run(cmd.applyFormat(snapshot))
    this.notify()
  }

  /** Applies the painter once the user finishes a drag selection. */
  onMouseUp(): void {
    if (this.formatPainter && this.view && !this.view.state.selection.empty) this.applyFormatPainter()
  }

  // ------------------------------------------------------------------ selection context

  private scheduleSelectionEvent(): void {
    if (this.selectionTimer) clearTimeout(this.selectionTimer)
    this.selectionTimer = setTimeout(() => {
      this.selectionTimer = null
      const view = this.view
      if (!view) return
      const { from, to } = view.state.selection
      const key = `${from}:${to}`
      if (key === this.lastSelectionKey) return
      this.lastSelectionKey = key
      if (from === to) {
        this.emit('selection-cleared', {})
        return
      }
      const context = this.getSelectionContext()
      if (context && (context.text.trim() || context.contentKind !== 'plainText'))
        this.emit('selection-changed', context)
      else this.emit('selection-cleared', {})
    }, 160)
  }

  private anchorFor(from: number, to: number): string {
    const view = this.view
    if (this.lastAnchor && this.lastAnchor.from === from && this.lastAnchor.to === to && view) {
      const existing = anchorsKey.getState(view.state)?.anchors.get(this.lastAnchor.id)
      if (existing && existing.from === from && existing.to === to) return this.lastAnchor.id
    }
    const id = newAnchorId()
    if (view) {
      view.dispatch(view.state.tr.setMeta(anchorsKey, { type: 'add', id, from, to }).setMeta('addToHistory', false))
    }
    this.lastAnchor = { id, from, to }
    return id
  }

  anchorRange(id: string): { from: number; to: number } | null {
    if (!this.view) return null
    return anchorsKey.getState(this.view.state)?.anchors.get(id) ?? null
  }

  getSelectionContext(source = 'editor'): DocxSelectionContext | null {
    const view = this.view
    if (!view) return null
    return this.contextForRange(view.state.selection.from, view.state.selection.to, source)
  }

  contextForRange(from: number, to: number, source = 'editor'): DocxSelectionContext | null {
    const view = this.view
    if (!view) return null
    const state = view.state
    const doc = state.doc
    ;({ from, to } = clampToTextBlocks(doc, from, to))
    const index = getTextIndex(doc)
    const start = posToOffset(index, from)
    const end = Math.max(start, posToOffset(index, to))
    const text = index.text.slice(start, end)
    const runtimeSelectionId = this.anchorFor(from, to)
    const firstBlock = blockAtPos(index, from)
    const paraIds: string[] = []
    doc.nodesBetween(from, Math.max(from + 1, to), (node) => {
      if (node.type.name === 'paragraph') {
        if (node.attrs.paraId) paraIds.push(node.attrs.paraId)
        return false
      }
      return true
    })
    const context: DocxSelectionContext = {
      text,
      before: index.text.slice(Math.max(0, start - 500), start),
      after: index.text.slice(end, end + 500),
      range: { start, end },
      contentKind: 'plainText',
      runtimeSelectionId,
      anchor: {
        kind: 'runtime-selection',
        runtimeSelectionId,
        paragraphIndex: firstBlock?.index,
        paraId: firstBlock?.paraId,
        range: { start, end },
        text
      },
      paraIds,
      source
    }
    this.classify(context, from, to)
    return context
  }

  private classify(context: DocxSelectionContext, from: number, to: number): void {
    const state = this.view?.state
    if (!state) return
    const selection = state.selection
    let math: PMNode | null = null
    let image: PMNode | null = null
    let field: PMNode | null = null
    state.doc.nodesBetween(from, Math.max(to, from + 1), (node) => {
      if (node.type.name === 'docx_atom') {
        if (node.attrs.kind === 'math') math ??= node
        else if (node.attrs.kind === 'drawing') image ??= node
        else if (node.attrs.kind === 'field') field ??= node
      }
      return true
    })
    if (selection instanceof NodeSelection && selection.node.type.name === 'docx_atom') {
      const kind = selection.node.attrs.kind
      if (kind === 'math') math = selection.node
      if (kind === 'drawing') image = selection.node
      if (kind === 'field') field = selection.node
    }
    // table context
    const $from = state.doc.resolve(from)
    let tableDepth = -1
    for (let depth = $from.depth; depth > 0; depth--) {
      if ($from.node(depth).type.name === 'table') {
        tableDepth = depth
        break
      }
    }
    if (tableDepth > 0) {
      const tablePos = $from.before(tableDepth)
      let tableIndex = 0
      state.doc.descendants((node, pos) => {
        if (pos >= tablePos) return false
        if (node.type.name === 'table') tableIndex++
        return true
      })
      const rowIndex = $from.index(tableDepth)
      const columnIndex = $from.index(tableDepth + 1)
      const cellNode = $from.node(tableDepth + 2)
      const selectedCellCount = selection instanceof CellSelection ? countCells(selection) : 1
      context.tableContext = {
        inTable: true,
        tableIndex,
        rowIndex,
        columnIndex,
        cellText: cellNode ? cellNode.textContent : '',
        selectedCellCount
      }
      context.contentKind = selectedCellCount > 1 ? 'tableRange' : 'tableCell'
    }
    if (math) {
      const data = (math as PMNode).attrs.data as AtomData
      const paragraph = $from.parent
      const numberMatch = /[（(]\s*\d+(?:[.\-–]\d+)*\s*[)）]\s*$/.exec(paragraphPlainText(paragraph))
      context.equationContext = {
        hasEquation: true,
        mathObjectDetected: true,
        equationFormatHint: data.mathml ? 'mathml' : 'unicode',
        equationLayoutKind:
          tableDepth > 0 ? 'table-numbered' : numberMatch ? 'numbered' : data.display ? 'display' : 'inline',
        equationNumberText: numberMatch?.[0].trim(),
        equationTextPreview: (data.linear ?? data.text ?? '').slice(0, 200)
      }
      context.contentKind = tableDepth > 0 ? 'equationInTable' : 'equation'
    } else if (image) {
      const data = (image as PMNode).attrs.data as AtomData
      context.contentKind = 'image'
      context.image = {
        handle: (image as PMNode).attrs.handle,
        mediaPart: data.mediaPart,
        width: Math.round((data.widthEmu ?? 0) / EMU_PER_PX),
        height: Math.round((data.heightEmu ?? 0) / EMU_PER_PX),
        runtimeImageSelectionId: newAnchorId('rimg')
      }
    } else if (field) {
      const type = ((field as PMNode).attrs.data?.fieldType ?? '') as string
      if (type === 'TOC') context.contentKind = 'toc'
      else if (
        context.contentKind === 'plainText' &&
        !context.text.replace((field as PMNode).attrs.data?.text ?? '', '').trim()
      ) {
        context.contentKind = 'field'
      }
    }
    const styleName = this.styles.getStyle($from.parent.attrs.props?.styleId)?.name?.toLowerCase() ?? ''
    if (/^toc\s*\d|^目录/.test(styleName)) context.contentKind = 'toc'
    if (context.contentKind !== 'plainText') {
      context.forbiddenActions = ['writing_docx_save_revision']
      context.recommendedAction = 'writing_docx_begin_offline_transaction'
      context.structureWarnings = [`selection contains ${context.contentKind}`]
    }
  }

  selectRange(range: { start: number; end: number }): boolean {
    const view = this.view
    if (!view) return false
    const index = getTextIndex(view.state.doc)
    const from = offsetToPos(index, range.start)
    const to = offsetToPos(index, range.end)
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, Math.max(from, to))))
    this.scrollToPos(from)
    return true
  }

  // ------------------------------------------------------------------ navigation / viewport

  focus(): void {
    this.view?.focus()
  }

  scrollToPos(pos: number, select = false): void {
    const view = this.view
    const scroller = this.scroller
    if (!view) return
    if (select) {
      view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(pos))))
    }
    if (!scroller) return
    try {
      const coords = view.coordsAtPos(Math.min(pos, view.state.doc.content.size))
      const rect = scroller.getBoundingClientRect()
      const target = scroller.scrollTop + (coords.top - rect.top) - rect.height / 3
      scroller.scrollTo({ top: Math.max(0, target), behavior: 'auto' })
    } catch {
      // position not rendered
    }
  }

  scrollToParaId(paraId: string): boolean {
    const view = this.view
    if (!view) return false
    const pos = findParagraphPos(view.state.doc, paraId)
    if (pos === null) return false
    this.scrollToPos(pos + 1, true)
    view.focus()
    return true
  }

  captureViewport(): DocxViewport {
    const scroller = this.scroller
    const view = this.view
    const viewport: DocxViewport = {
      scrollTop: scroller?.scrollTop ?? 0,
      scrollLeft: scroller?.scrollLeft ?? 0,
      zoom: this.zoom,
      fitWidth: this.fitWidth,
      pageIndex: 0
    }
    if (view && scroller) {
      const rect = scroller.getBoundingClientRect()
      const hit = view.posAtCoords({ left: rect.left + rect.width / 2, top: rect.top + 40 })
      if (hit) {
        const block = blockAtPos(getTextIndex(view.state.doc), hit.pos)
        if (block) {
          viewport.paraId = block.paraId
          const dom = view.nodeDOM(block.pos) as HTMLElement | null
          if (dom?.getBoundingClientRect) viewport.offsetPx = rect.top + 40 - dom.getBoundingClientRect().top
        }
        if (this.pagination) viewport.pageIndex = pageAtPos(this.pagination.pages, hit.pos)
      }
    }
    return viewport
  }

  restoreViewport(viewport: DocxViewport): void {
    this.fitWidth = viewport.fitWidth
    this.zoom = viewport.zoom
    this.notify()
    const apply = (): void => {
      const scroller = this.scroller
      const view = this.view
      if (!scroller) return
      if (viewport.paraId && view) {
        const pos = findParagraphPos(view.state.doc, viewport.paraId)
        const dom = pos !== null ? (view.nodeDOM(pos) as HTMLElement | null) : null
        if (dom?.getBoundingClientRect) {
          const rect = scroller.getBoundingClientRect()
          scroller.scrollTop += dom.getBoundingClientRect().top - rect.top - 40 + (viewport.offsetPx ?? 0)
          return
        }
      }
      scroller.scrollTop = viewport.scrollTop
      scroller.scrollLeft = viewport.scrollLeft
    }
    setTimeout(apply, 60)
  }

  resolvePage(pageNumberOrIndex: number, options: { byIndex?: boolean } = {}): DocxPageInfo | null {
    const pages = this.pagination?.pages
    if (!pages?.length) return null
    const page: PageBox | undefined = options.byIndex
      ? pages[pageNumberOrIndex]
      : (pages.find((item) => item.index + 1 === pageNumberOrIndex) ?? pages[pageNumberOrIndex - 1])
    if (!page) return null
    return {
      pageIndex: page.index,
      pageNumber: page.pageNumber,
      pageNumberText: page.pageNumberText,
      pageCount: pages.length,
      sectionIndex: page.sectionIndex,
      variant: page.variant,
      headerStoryId: page.headerStory,
      footerStoryId: page.footerStory
    }
  }

  // ------------------------------------------------------------------ freeze

  freeze(reason = 'frozen'): void {
    this.flush()
    this.frozen = reason
    this.view?.setProps({})
    this.emit('status', { frozen: true })
    this.notify()
  }

  unfreeze(): void {
    this.frozen = null
    this.view?.setProps({})
    this.emit('status', { frozen: false })
    this.notify()
  }

  isFrozen(): boolean {
    return Boolean(this.frozen)
  }

  // ------------------------------------------------------------------ engine actions

  /** Replace PM blocks with fresh engine state after an engine-side change (one undo step). */
  refresh(changes: EngineChangeSet, options: { addToHistory?: boolean; op?: EngineOp } = {}): void {
    const view = this.view
    if (!view) return
    const needsModel =
      changes.structure ||
      changes.comments ||
      changes.targets ||
      changes.sections ||
      changes.styles ||
      changes.numbering ||
      changes.notes ||
      changes.stories?.length
    if (needsModel) this.loadSideParts(changes)
    const tr = view.state.tr
    if (changes.structure) {
      // body blocks changed in ways the change set does not list: reload them
      if (this.engine.getSections && this.engine.getComments && !(changes.styles || changes.numbering)) {
        const model = this.engine.getEditorModel(this.doc)
        this.model = { ...this.model, blocks: model.blocks }
        this.reserveModelIds(model)
      }
      const fresh = modelToDoc(this.schema, this.model.blocks)
      replaceChangedBlocks(tr, view.state.doc, fresh)
    } else {
      this.replaceBlocksMinimal(tr, [...(changes.paraIds ?? []), ...(changes.tableIds ?? [])])
    }
    if (changes.styles || changes.numbering) tr.setMeta(numberingKey, true)
    if (changes.styles) tr.setMeta(contextualSpacingKey, true).setMeta(autospaceKey, true)
    tr.setMeta(SYNC_META, 'refresh')
    if (options.op) {
      // one undo step: the reload plus a marker that restores the engine snapshot on undo/redo
      const opId = ++this.opCounter
      this.engineOps.set(opId, options.op)
      tr.step(new EngineOpStep(opId, 'do'))
    } else if (options.addToHistory === false) tr.setMeta('addToHistory', false)
    view.dispatch(tr)
    this.sync.setBaseline(view.state.doc)
    this.markEngineDirty()
    this.pushReviewState()
    this.scheduleLayout(100)
  }

  async runAction(action: string, args: Record<string, unknown> = {}): Promise<ActionResult> {
    if (!this.view) return { ok: false, error: 'editor not mounted' }
    this.flush()
    try {
      this.closeGroup()
      const result = this.engine.runAction(this.doc, action, args, { author: AI_AUTHOR, date: wordDate() })
      // refresh whenever the engine changed something (a failed verification can still have mutated
      // the document); read-only actions report no changes and must not mark the document dirty
      if (result.changes && Object.keys(result.changes).length) this.refresh(result.changes)
      return {
        ok: result.ok,
        changes: result.changes,
        data: result.data,
        error: result.error,
        preservedAtoms: result.preservedAtoms
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.error(message, error)
      return { ok: false, error: message }
    }
  }

  // ------------------------------------------------------------------ plain text / structure

  getPlainText(): string {
    return getTextIndex(this.state.doc).text
  }

  getOutline(): Array<{ paraId: string; level: number; text: string; pos: number }> {
    const out: Array<{ paraId: string; level: number; text: string; pos: number }> = []
    this.state.doc.forEach((node, pos) => {
      if (node.type.name !== 'paragraph') return
      const level = this.styles.headingLevelOf(node.attrs.props ?? {})
      if (!level || level > 6) return
      const text = paragraphPlainText(node).trim()
      if (text) out.push({ paraId: node.attrs.paraId, level, text, pos })
    })
    return out
  }

  getParagraphs(options: { offset?: number; limit?: number } = {}) {
    const blocks = getTextIndex(this.state.doc).blocks
    const offset = options.offset ?? 0
    const limit = options.limit ?? blocks.length
    return blocks.slice(offset, offset + limit).map((block) => ({
      paraId: block.paraId,
      index: block.index,
      text: block.text,
      styleId: block.styleId,
      inTable: block.inTable
    }))
  }

  counts(): { characters: number; charactersNoSpaces: number; words: number } {
    const text = this.getPlainText()
    const cjk = (text.match(/[㐀-鿿豈-﫿　-〿＀-￯]/g) ?? []).length
    const latinWords = (text.replace(/[㐀-鿿豈-﫿　-〿＀-￯]/g, ' ').match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length
    return {
      characters: text.replace(/\n/g, '').length,
      charactersNoSpaces: text.replace(/\s/g, '').length,
      words: cjk + latinWords
    }
  }

  // ------------------------------------------------------------------ review state

  pushReviewState(): void {
    this.reviewVersion++
    const view = this.view
    if (!view) return
    view.dispatch(
      view.state.tr
        .setMeta(reviewKey, {
          targets: this.targets.map((target) => ({
            id: target.id,
            kind:
              target.kind === 'proposal' ? 'proposal' : target.revisionState === 'pending' ? 'proposal' : target.kind,
            commentId: target.commentId,
            anchorId: target.runtimeSelectionId,
            status: target.status,
            open: targetIsOpen(target)
          })),
          activeCommentId: this.activeCommentId,
          activeTargetId: this.activeTargetId,
          showComments: this.commentsVisible
        })
        .setMeta('addToHistory', false)
    )
  }

  setActiveComment(commentId: string | null): void {
    this.activeCommentId = commentId
    const target = commentId ? this.targets.find((item) => item.commentId === commentId) : null
    this.activeTargetId = target?.id ?? null
    this.pushReviewState()
    if (target) this.emit('target-selected', { target })
    this.notify()
  }

  commentRanges(): Map<string, { from: number; to: number }> {
    if (!this.view) return collectCommentRanges(this.state.doc)
    return reviewKey.getState(this.view.state)?.ranges ?? new Map()
  }

  private targetsChanged(changed?: ReviewTargetMeta): void {
    this.engine.setTargets(this.doc, this.targets)
    this.markEngineDirty()
    this.pushReviewState()
    if (changed) this.emit('target-updated', { target: changed })
    this.emit('targets-changed', { targets: this.targets })
    this.notify()
  }

  listTargets(filter: { kind?: string; status?: string; batchId?: string; offset?: number; limit?: number } = {}) {
    const list = this.targets.filter(
      (target) =>
        (!filter.kind || target.kind === filter.kind || target.sourceKind === filter.kind) &&
        (!filter.status || target.status === filter.status) &&
        (!filter.batchId || target.batchId === filter.batchId)
    )
    const offset = filter.offset ?? 0
    return list.slice(offset, offset + (filter.limit ?? list.length)).map((target) => ({ ...target }))
  }

  targetCommentText(kind: string, score?: number | null, riskLevel?: string): string {
    const pct = score !== undefined && score !== null ? `${Math.round(score)}%` : ''
    if (kind === 'ai_rate') return pct ? `AI率：${pct}` : 'AI率标注'
    if (kind === 'plagiarism') return `重复率标注${pct ? ` ${pct}` : ''}${riskLevel ? ` ${riskLevel}` : ''}`
    return 'EasyIdea 标注'
  }

  /** Engine insert point (paragraph + visible-text offset) of a document position. */
  pointAt(pos: number): InsertPoint | null {
    const index = getTextIndex(this.state.doc)
    const block = blockAtPos(index, pos)
    if (!block?.paraId) return null
    return { paraId: block.paraId, offset: posToOffset(index, pos) - block.offset }
  }

  /** Run an engine insert at the cursor (after a flush) and reload what it touched: one undo step. */
  private insertViaEngine(op: (at: InsertPoint) => EngineChangeSet): boolean {
    const view = this.view
    if (!view || this.frozen) return false
    this.flush()
    const at = this.pointAt(view.state.selection.from)
    if (!at) return false
    try {
      this.closeGroup()
      const changes = op(at)
      this.refresh(changes)
      this.closeGroup()
      view.focus()
      return true
    } catch (error) {
      this.error(error instanceof Error ? error.message : String(error), error)
      return false
    }
  }

  /** Create a comment anchored on [from, to) through the engine. One undo step. */
  private insertCommentMarkers(
    from: number,
    to: number,
    body: { text: string; author: string; initials?: string }
  ): string | null {
    const view = this.view
    if (!view) return null
    this.flush()
    const start = this.pointAt(from)
    const end = this.pointAt(to)
    if (!start || !end) return null
    const date = wordDate()
    try {
      this.closeGroup()
      const { commentId, changes } = this.engine.addCommentAt(
        this.doc,
        { startParaId: start.paraId, startOffset: start.offset, endParaId: end.paraId, endOffset: end.offset },
        { ...body, date }
      )
      this.comments = [
        ...this.comments,
        { id: commentId, author: body.author, initials: body.initials, text: body.text, date }
      ]
      this.refresh({ paraIds: changes.paraIds })
      this.closeGroup()
      return commentId
    } catch (error) {
      this.error(error instanceof Error ? error.message : String(error), error)
      return null
    }
  }

  private removeCommentMarkers(commentId: string, tr: Transaction): void {
    const positions: number[] = []
    tr.doc.descendants((node, pos) => {
      if (node.type.name === 'docx_marker' && node.attrs.data?.commentId === commentId) positions.push(pos)
      return !node.isInline
    })
    for (const pos of positions.reverse()) tr.delete(pos, pos + 1)
  }

  createTargetFromSelection(
    options: TargetCreateOptions,
    selection?: DocxSelectionContext | null
  ): ReviewTargetMeta | null {
    const view = this.view
    if (!view) return null
    let from = view.state.selection.from
    let to = view.state.selection.to
    if (selection?.runtimeSelectionId) {
      const range = this.anchorRange(selection.runtimeSelectionId)
      if (range) {
        from = range.from
        to = range.to
      }
    }
    ;({ from, to } = clampToTextBlocks(view.state.doc, from, to))
    if (to <= from) return null
    return this.createTargetAt(from, to, options)
  }

  createTargetFromRange(range: { start: number; end: number }, options: TargetCreateOptions): ReviewTargetMeta | null {
    const view = this.view
    if (!view) return null
    const index = getTextIndex(view.state.doc)
    const { from, to } = clampToTextBlocks(
      view.state.doc,
      offsetToPos(index, range.start),
      offsetToPos(index, range.end)
    )
    if (to <= from) return null
    return this.createTargetAt(from, to, options)
  }

  private createTargetAt(from: number, to: number, options: TargetCreateOptions): ReviewTargetMeta {
    const view = this.view as EditorView
    const index = getTextIndex(view.state.doc)
    const text = index.text.slice(posToOffset(index, from), posToOffset(index, to))
    const id = `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
    const target: ReviewTargetMeta = {
      id,
      kind: options.kind,
      status: 'pending',
      revisionState: 'none',
      previewState: 'none',
      score: options.score ?? null,
      riskLevel: options.riskLevel,
      text,
      sourceExcerpt: text.slice(0, 4000),
      batchId: options.batchId,
      createdAt: nowIso(),
      updatedAt: nowIso(),
      metadata: options.metadata
    }
    if (options.persist === false) {
      target.runtimeSelectionId = this.anchorFor(from, to)
    } else {
      const commentId = this.insertCommentMarkers(from, to, {
        text: options.comment ?? this.targetCommentText(options.kind, options.score, options.riskLevel),
        author: TARGET_AUTHOR,
        initials: 'EI'
      })
      if (commentId) target.commentId = commentId
    }
    this.targets = [...this.targets, target]
    this.activeTargetId = id
    this.activeCommentId = target.commentId ?? null
    this.targetsChanged(target)
    return { ...target }
  }

  updateTarget(targetId: string, patch: Partial<Omit<ReviewTargetMeta, 'id'>>): ReviewTargetMeta | null {
    const index = this.targets.findIndex((target) => target.id === targetId)
    if (index < 0) return null
    const next = { ...this.targets[index], ...patch, updatedAt: nowIso() }
    this.targets = this.targets.map((target, i) => (i === index ? next : target))
    this.targetsChanged(next)
    return { ...next }
  }

  /** Document range of a target: its comment range, else its runtime anchor. */
  targetRange(target: ReviewTargetMeta): { from: number; to: number } | null {
    if (target.commentId) {
      const range = this.commentRanges().get(target.commentId)
      if (range) return { from: range.from + 1, to: Math.max(range.from + 1, range.to - 1) }
    }
    if (target.runtimeSelectionId) return this.anchorRange(target.runtimeSelectionId)
    return null
  }

  selectTarget(targetId: string): boolean {
    const target = this.targets.find((item) => item.id === targetId)
    const view = this.view
    if (!target || !view) return false
    const range = this.targetRange(target)
    this.activeTargetId = target.id
    this.activeCommentId = target.commentId ?? null
    this.pushReviewState()
    if (range) {
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, range.from, range.to)))
      this.scrollToPos(range.from)
    }
    this.emit('target-selected', { target: { ...target } })
    this.notify()
    return Boolean(range)
  }

  /**
   * Write an AI proposal as real tracked changes (author EasyIdea AI) plus a 候选预览 comment, as one
   * undo step. Unchanged leading/trailing characters are left untouched.
   */
  proposeReplacement(request: ProposalRequest): ReviewTargetMeta {
    const view = this.view
    if (!view) throw new Error('editor not mounted')
    this.flush()
    const author = request.author ?? AI_AUTHOR
    let target = request.targetId ? this.targets.find((item) => item.id === request.targetId) : undefined
    let range: { from: number; to: number } | null = target ? this.targetRange(target) : null
    if (!range && request.runtimeSelectionId) range = this.anchorRange(request.runtimeSelectionId)
    const index = getTextIndex(view.state.doc)
    if (request.sourceText) {
      const current = range ? index.text.slice(posToOffset(index, range.from), posToOffset(index, range.to)) : null
      if (!range || current !== request.sourceText) {
        const located = pickMatch(locateText(index, request.sourceText), request.range)
        if (!located) {
          const matches = locateText(index, request.sourceText).matches
          throw new Error(
            matches.length > 1 ? 'docx_save_revision_locator_ambiguous' : 'docx_save_revision_source_not_found'
          )
        }
        range = { from: offsetToPos(index, located.start), to: offsetToPos(index, located.end) }
      }
    }
    if (!range) {
      const { from, to } = view.state.selection
      if (to > from) range = { from, to }
    }
    if (!range) throw new Error('docx_save_revision_source_not_found')
    range = clampToTextBlocks(view.state.doc, range.from, range.to)
    const $from = view.state.doc.resolve(range.from)
    const $to = view.state.doc.resolve(range.to)
    if (!$from.sameParent($to) || !$from.parent.isTextblock) throw new Error('docx_save_revision_multi_paragraph')
    const original = index.text.slice(posToOffset(index, range.from), posToOffset(index, range.to))
    const replacement = request.replacementText
    // trim common prefix/suffix (char level)
    let prefix = 0
    while (prefix < original.length && prefix < replacement.length && original[prefix] === replacement[prefix]) prefix++
    let suffix = 0
    while (
      suffix < original.length - prefix &&
      suffix < replacement.length - prefix &&
      original[original.length - 1 - suffix] === replacement[replacement.length - 1 - suffix]
    ) {
      suffix++
    }
    const delFrom = offsetToPos(index, posToOffset(index, range.from) + prefix)
    const delTo = offsetToPos(index, posToOffset(index, range.to) - suffix)
    const insertText = replacement.slice(prefix, replacement.length - suffix)
    const date = wordDate()
    this.closeGroup()
    const tr = view.state.tr
    if (delTo > delFrom) tr.addMark(delFrom, delTo, this.schema.marks.deletion.create({ author, date }))
    if (insertText) {
      const marks = view.state.doc
        .resolve(delTo > delFrom ? delFrom + 1 : delFrom)
        .marks()
        .filter((mark) => mark.type.name !== 'deletion' && mark.type.name !== 'insertion' && mark.type.name !== 'link')
      const textNode = this.schema.text(insertText, [...marks, this.schema.marks.insertion.create({ author, date })])
      tr.insert(delTo, textNode)
    }
    // anchor of the proposal in visible-text offsets (deleted text is invisible)
    const anchorPoint = this.pointAt(delFrom)
    tr.setMeta(NO_TRACK_META, true)
    view.dispatch(tr)
    this.flush()
    // comment: reuse the target's comment if any, else create one around the new text
    let commentId = target?.commentId
    if (!commentId && anchorPoint) {
      const { commentId: created, changes } = this.engine.addCommentAt(
        this.doc,
        {
          startParaId: anchorPoint.paraId,
          startOffset: anchorPoint.offset,
          endParaId: anchorPoint.paraId,
          endOffset: anchorPoint.offset + insertText.length
        },
        { author: AI_AUTHOR, initials: 'AI', date, text: '候选预览' }
      )
      commentId = created
      this.comments = [...this.comments, { id: commentId, author: AI_AUTHOR, initials: 'AI', text: '候选预览', date }]
      this.refresh({ paraIds: changes.paraIds })
    }
    this.closeGroup()
    const patch: Partial<ReviewTargetMeta> = {
      status: 'proposal',
      revisionState: 'pending',
      previewState: 'pending',
      proposalText: replacement,
      proposalSummary: request.summary,
      commentId,
      text: original,
      sourceExcerpt: original.slice(0, 4000)
    }
    if (target) target = this.updateTarget(target.id, patch) ?? target
    else {
      const created: ReviewTargetMeta = {
        id: `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        kind: 'polish',
        createdAt: date,
        updatedAt: date,
        ...patch
      } as ReviewTargetMeta
      this.targets = [...this.targets, created]
      this.targetsChanged(created)
      target = created
    }
    this.flush()
    return { ...target }
  }

  private resolveTarget(targetId: string, accept: boolean): boolean {
    const view = this.view
    const target = this.targets.find((item) => item.id === targetId)
    if (!view || !target) return false
    this.closeGroup()
    this.flush()
    // The proposal's comment spans the inserted text only; its deletion sits just before it. Identify
    // the proposal's own revisions by author + date inside the comment and collect them across the
    // paragraph (other proposals in the same paragraph have other dates).
    const dates = new Set<string>()
    const keys = new Set<string>()
    const range = this.targetRange(target)
    if (range) {
      const doc = view.state.doc
      doc.nodesBetween(range.from, range.to, (node) => {
        for (const mark of node.marks) {
          if ((mark.type.name === 'insertion' || mark.type.name === 'deletion') && mark.attrs.author === AI_AUTHOR) {
            dates.add(String(mark.attrs.date ?? ''))
          }
        }
      })
      const scope = dates.size ? { from: doc.resolve(range.from).start(), to: doc.resolve(range.to).end() } : range
      doc.nodesBetween(scope.from, scope.to, (node) => {
        for (const mark of node.marks) {
          if (mark.type.name !== 'insertion' && mark.type.name !== 'deletion') continue
          if (mark.attrs.author !== AI_AUTHOR || (dates.size && !dates.has(String(mark.attrs.date ?? '')))) continue
          if (mark.attrs.id) keys.add(String(mark.attrs.id))
        }
      })
    }
    // the proposal's comment goes first (so the undo snapshot does not hold its anchors); undo
    // re-creates it at the same place, redo deletes it again
    const before = { ...target }
    const comment = target.commentId ? this.comments.find((item) => item.id === target.commentId) : undefined
    let anchor: CommentAnchorAt | null = null
    let liveCommentId: string | undefined
    if (target.commentId) {
      const commentRange = this.commentRanges().get(target.commentId)
      const start = commentRange ? this.pointAt(commentRange.from) : null
      const end = commentRange ? this.pointAt(commentRange.to) : null
      if (start && end)
        anchor = { startParaId: start.paraId, startOffset: start.offset, endParaId: end.paraId, endOffset: end.offset }
      this.removeCommentQuietly(target.commentId)
    }
    const resolved: Partial<ReviewTargetMeta> = {
      status: accept ? 'accepted' : 'reverted',
      revisionState: accept ? 'accepted' : 'rejected',
      previewState: accept ? 'applied' : 'cleared',
      commentId: undefined
    }
    this.resolveRevisionSet(
      accept,
      (_kind, attrs) =>
        attrs.id
          ? keys.has(String(attrs.id))
          : (attrs.author ?? '') === AI_AUTHOR && dates.has(String(attrs.date ?? '')),
      () => undefined,
      [],
      {
        afterUndo: () => {
          const paraIds: string[] = []
          if (anchor && comment) {
            const result = this.engine.addCommentAt(this.doc, anchor, {
              author: comment.author,
              initials: comment.initials,
              date: comment.date,
              text: comment.text
            })
            liveCommentId = result.commentId
            this.comments = [...this.comments, { ...comment, id: result.commentId }]
            paraIds.push(...(result.changes.paraIds ?? []))
          }
          this.updateTarget(target.id, { ...before, commentId: liveCommentId ?? undefined })
          return paraIds
        },
        beforeRedo: () => {
          if (liveCommentId) {
            this.engine.deleteComment(this.doc, liveCommentId)
            const id = liveCommentId
            this.comments = this.comments.filter((item) => item.id !== id && item.parentId !== id)
            liveCommentId = undefined
          }
          return []
        },
        afterRedo: () => {
          this.updateTarget(target.id, resolved)
          return []
        }
      }
    )
    this.closeGroup()
    this.updateTarget(target.id, resolved)
    this.flush()
    return true
  }

  /** Delete a comment in the engine and reload its paragraphs, outside the undo history. */
  private removeCommentQuietly(commentId: string): void {
    const range = this.commentRanges().get(commentId)
    const paraIds = new Set<string>()
    for (const pos of range ? [range.from, Math.max(range.from, range.to - 1)] : []) {
      const point = this.pointAt(pos)
      if (point) paraIds.add(point.paraId)
    }
    this.engine.deleteComment(this.doc, commentId)
    this.comments = this.comments.filter((item) => item.id !== commentId && item.parentId !== commentId)
    if (this.activeCommentId === commentId) this.activeCommentId = null
    this.refresh({ paraIds: [...paraIds], comments: true }, { addToHistory: false })
  }
  /**
   * Accept/reject revisions selected by `select` (and `extraIds`). Revisions the engine knows (they
   * carry an id) are resolved by the engine and the affected paragraphs reloaded; marks without an id
   * (memory engine, edits not written yet) are resolved in the editor and written back. Write-back
   * alone cannot do it: unchanged runs keep their w:ins / w:del wrappers.
   */
  private resolveRevisionSet(
    accept: boolean,
    select: (
      kind: 'insertion' | 'deletion',
      attrs: { id?: string | null; author?: string | null; date?: string | null }
    ) => boolean,
    rangeOf: () => { from: number; to: number } | undefined,
    extraIds: string[] = [],
    hooks: Omit<EngineOp, 'undoToken'> = {}
  ): boolean {
    const view = this.view
    if (!view) return false
    this.flush() // tracked edits get their engine ids here
    const range = rangeOf()
    const ids = new Set(extraIds)
    let idless = false
    const doc = view.state.doc
    doc.nodesBetween(range?.from ?? 0, range?.to ?? doc.content.size, (node) => {
      if (node.type.name === 'paragraph') {
        for (const [attr, kind] of [
          ['markInsertion', 'insertion'],
          ['markDeletion', 'deletion']
        ] as const) {
          const info = node.attrs[attr]
          if (info && select(kind, info)) {
            if (info.id) ids.add(String(info.id))
            else idless = true
          }
        }
      }
      if (!node.isInline) return true
      for (const mark of node.marks) {
        if (mark.type.name !== 'insertion' && mark.type.name !== 'deletion') continue
        if (!select(mark.type.name, mark.attrs)) continue
        if (mark.attrs.id) ids.add(String(mark.attrs.id))
        else idless = true
      }
      return false
    })
    let done = false
    if (idless) {
      done = resolveRevisions(
        view.state,
        (tr) => view.dispatch(tr),
        accept,
        (kind, attrs) => !attrs.id && select(kind, attrs),
        range
      )
      this.flush()
    }
    if (ids.size) {
      try {
        const changes = this.engine.resolveRevisions(this.doc, [...ids], accept)
        this.commitEngineChange(changes, hooks)
        done = true
      } catch (error) {
        this.error(error instanceof Error ? error.message : String(error), error)
      }
    }
    return done
  }

  /** Reload after an engine change; with an undo token it becomes one undoable step. */
  private commitEngineChange(changes: EngineChangeSet, hooks: Omit<EngineOp, 'undoToken'> = {}): void {
    if (changes.undo === undefined || !this.engine.restoreSnapshot) {
      if (Object.keys(changes).length) this.refresh(changes, { addToHistory: false })
      return
    }
    this.closeGroup()
    this.refresh(changes, { op: { ...hooks, undoToken: changes.undo } })
    this.closeGroup()
  }
  acceptTarget(targetId: string): boolean {
    return this.resolveTarget(targetId, true)
  }

  rejectTarget(targetId: string): boolean {
    return this.resolveTarget(targetId, false)
  }

  clearTarget(targetId: string): boolean {
    const target = this.targets.find((item) => item.id === targetId)
    if (!target) return false
    if (target.commentId) this.deleteComment(target.commentId, { keepTarget: true })
    this.updateTarget(target.id, { status: 'reverted', previewState: 'cleared', commentId: undefined })
    return true
  }

  acceptAllTargets(): number {
    const pending = this.targets.filter((target) => target.revisionState === 'pending' && targetIsOpen(target))
    let count = 0
    this.batch(() => {
      for (const target of pending) if (this.acceptTarget(target.id)) count++
    })
    return count
  }

  rejectAllTargets(): number {
    const pending = this.targets.filter((target) => target.revisionState === 'pending' && targetIsOpen(target))
    let count = 0
    this.batch(() => {
      for (const target of pending) if (this.rejectTarget(target.id)) count++
    })
    return count
  }

  // ------------------------------------------------------------------ comments

  listComments(): CommentModel[] {
    return this.comments.map((comment) => ({ ...comment }))
  }

  addComment(text: string, options: { author?: string } = {}): string | null {
    const view = this.view
    if (!view) return null
    let { from, to } = view.state.selection
    if (from === to) {
      // comment the word / paragraph around the cursor
      const $pos = view.state.selection.$from
      from = $pos.start()
      to = $pos.end()
      if (from === to) return null
    } else {
      ;({ from, to } = clampToTextBlocks(view.state.doc, from, to))
      if (from === to) return null
    }
    const author = options.author ?? this.author
    const commentId = this.insertCommentMarkers(from, to, { text, author, initials: author.slice(0, 2) })
    this.setActiveComment(commentId)
    return commentId
  }

  replyComment(commentId: string, text: string): string | null {
    const { commentId: id } = this.engine.upsertComment(this.doc, {
      author: this.author,
      initials: this.author.slice(0, 2),
      date: wordDate(),
      text,
      parentId: commentId
    })
    this.comments = [...this.comments, { id, author: this.author, text, parentId: commentId, date: wordDate() }]
    this.markEngineDirty()
    // the comments rail re-renders on the review version
    this.pushReviewState()
    this.notify()
    return id
  }

  editComment(commentId: string, text: string): void {
    const comment = this.comments.find((item) => item.id === commentId)
    if (!comment) return
    this.engine.upsertComment(this.doc, { ...comment, text })
    this.comments = this.comments.map((item) => (item.id === commentId ? { ...item, text } : item))
    this.markEngineDirty()
    // the comments rail re-renders on the review version
    this.pushReviewState()
    this.notify()
  }

  resolveComment(commentId: string, done = true): void {
    const comment = this.comments.find((item) => item.id === commentId)
    if (!comment) return
    this.engine.upsertComment(this.doc, { ...comment, done })
    this.comments = this.comments.map((item) => (item.id === commentId ? { ...item, done } : item))
    this.markEngineDirty()
    // the comments rail re-renders on the review version
    this.pushReviewState()
    this.notify()
  }

  deleteComment(commentId: string, options: { keepTarget?: boolean } = {}): void {
    const view = this.view
    if (!view) return
    this.flush()
    const tr = view.state.tr
    this.removeCommentMarkers(commentId, tr)
    tr.setMeta(NO_TRACK_META, true)
    if (tr.docChanged) view.dispatch(tr)
    this.flush()
    this.engine.deleteComment(this.doc, commentId)
    this.comments = this.comments.filter((comment) => comment.id !== commentId && comment.parentId !== commentId)
    if (this.activeCommentId === commentId) this.activeCommentId = null
    if (!options.keepTarget) {
      const target = this.targets.find((item) => item.commentId === commentId)
      if (target) this.updateTarget(target.id, { status: 'resolved', commentId: undefined })
    }
    this.markEngineDirty()
    this.pushReviewState()
    this.notify()
  }

  // ------------------------------------------------------------------ revisions

  setTrackChanges(on: boolean): void {
    this.trackChanges = on
    this.engine.setTrackRevisions?.(this.doc, on)
    this.emit('status', { trackChanges: on })
    this.notify()
  }

  isTrackingChanges(): boolean {
    return this.trackChanges
  }

  /**
   * Accept/reject the revision under the cursor, or every revision in the selection (incl. formatting,
   * paragraph-mark and table revisions of the selected paragraphs). Goes through the engine.
   */
  resolveRevisionAtSelection(accept: boolean): boolean {
    const view = this.view
    if (!view || this.frozen) return false
    this.flush()
    const { from, to, empty } = view.state.selection
    const paraIds: string[] = []
    view.state.doc.nodesBetween(from, Math.max(to, from + 1), (node) => {
      if (node.type.name === 'paragraph') {
        if (node.attrs.paraId) paraIds.push(node.attrs.paraId)
        return false
      }
      return true
    })
    const nonInline = (paraIdsOf: string[]) =>
      paraIdsOf.length
        ? this.engine
            .listRevisions(this.doc, paraIdsOf)
            .filter((info) => info.type !== 'insertion' && info.type !== 'deletion')
            .map((info) => info.id)
        : []
    if (!empty)
      return this.resolveRevisionSet(
        accept,
        () => true,
        () => view.state.selection,
        nonInline(paraIds)
      )
    // the run the cursor is in, else the one right after it, else the one before it
    const $pos = view.state.doc.resolve(from)
    const candidates = $pos.textOffset > 0 ? [$pos.parent.child($pos.index())] : [$pos.nodeAfter, $pos.nodeBefore]
    const mark = candidates
      .flatMap((node) => node?.marks ?? [])
      .find((item) => item.type.name === 'insertion' || item.type.name === 'deletion')
    if (!mark) {
      // no run revision at the cursor: the paragraph's own revisions (mark, formatting)
      const paragraph = cmd.currentParagraph(view.state)
      const ids = paragraph?.attrs.paraId ? nonInline([paragraph.attrs.paraId]) : []
      return ids.length
        ? this.resolveRevisionSet(
            accept,
            () => false,
            () => undefined,
            ids
          )
        : false
    }
    const key = mark.attrs.id ?? `${mark.attrs.author}|${mark.attrs.date}`
    return this.resolveRevisionSet(
      accept,
      (_kind, attrs) => (attrs.id ?? `${attrs.author}|${attrs.date}`) === key,
      () => undefined
    )
  }
  /** Next/previous revision position from the cursor. */
  nextRevision(direction: 1 | -1): boolean {
    const view = this.view
    if (!view) return false
    const positions: number[] = []
    view.state.doc.descendants((node, pos) => {
      if (node.isInline && node.marks.some((mark) => mark.type.name === 'insertion' || mark.type.name === 'deletion')) {
        if (!positions.length || positions[positions.length - 1] !== pos) positions.push(pos)
      }
      return true
    })
    const head = view.state.selection.head
    const next =
      direction > 0 ? positions.find((pos) => pos > head) : [...positions].reverse().find((pos) => pos < head - 1)
    if (next === undefined) return false
    this.scrollToPos(next, true)
    return true
  }

  /** Accept every revision of the document (all kinds) through the engine. */
  acceptAllRevisions(): void {
    this.resolveAll(true)
  }

  rejectAllRevisions(): void {
    this.resolveAll(false)
  }

  private resolveAll(accept: boolean): void {
    if (!this.view || this.frozen) return
    this.flush()
    try {
      const changes = accept ? this.engine.acceptAllRevisions(this.doc) : this.engine.rejectAllRevisions(this.doc)
      this.commitEngineChange(changes)
    } catch (error) {
      this.error(error instanceof Error ? error.message : String(error), error)
    }
  }
  setReviewDisplay(mode: ReviewDisplayMode): void {
    this.reviewDisplay = mode
    this.view?.setProps({})
    this.emit('status', { reviewDisplay: mode })
    this.scheduleLayout(50)
    this.notify()
  }

  showComments(show: boolean): void {
    this.commentsVisible = show
    this.pushReviewState()
    this.notify()
  }

  // ------------------------------------------------------------------ content inserts

  async insertImage(request: {
    bytes?: Uint8Array
    dataUrl?: string
    contentType?: string
    widthPx?: number
    heightPx?: number
  }): Promise<boolean> {
    const data = request.bytes
      ? { bytes: request.bytes, contentType: request.contentType ?? 'image/png' }
      : request.dataUrl
        ? dataUrlToBytes(request.dataUrl)
        : null
    if (!data || !this.view) return false
    const { mediaPart } = this.engine.addMedia(this.doc, data.bytes, data.contentType)
    const natural =
      request.widthPx && request.heightPx
        ? { width: request.widthPx, height: request.heightPx }
        : await imageSize(data.bytes, data.contentType)
    const maxWidth = this.sectionGeometries()[0].textWidth
    const scale = natural.width > maxWidth ? maxWidth / natural.width : 1
    return this.insertViaEngine((at) =>
      this.engine.insertImageAt(this.doc, at, {
        mediaPart,
        widthEmu: pxToEmu(natural.width * scale),
        heightEmu: pxToEmu(natural.height * scale)
      })
    )
  }

  async replaceSelectedImage(request: {
    bytes?: Uint8Array
    dataUrl?: string
    contentType?: string
  }): Promise<boolean> {
    const view = this.view
    if (!view) return false
    const selection = view.state.selection
    if (!(selection instanceof NodeSelection) || selection.node.attrs.kind !== 'drawing') return false
    const data = request.bytes
      ? { bytes: request.bytes, contentType: request.contentType ?? 'image/png' }
      : request.dataUrl
        ? dataUrlToBytes(request.dataUrl)
        : null
    if (!data) return false
    const { mediaPart } = this.engine.addMedia(this.doc, data.bytes, data.contentType)
    const node = selection.node
    const natural = await imageSize(data.bytes, data.contentType)
    const width = node.attrs.data.widthEmu ?? pxToEmu(natural.width)
    const height = natural.width ? Math.round((width * natural.height) / natural.width) : node.attrs.data.heightEmu
    // the old drawing goes, the engine writes a new one at the same place (one undo step)
    this.batch(() => {
      view.dispatch(view.state.tr.deleteSelection())
      this.insertViaEngine((at) =>
        this.engine.insertImageAt(this.doc, at, { mediaPart, widthEmu: width, heightEmu: height })
      )
    })
    return true
  }

  /** Resize the selected image through the engine (and optionally set its alt text). One undo step. */
  resizeSelectedImage(widthPx: number, altText?: string): boolean {
    const view = this.view
    if (!view || this.frozen) return false
    const selection = view.state.selection
    if (!(selection instanceof NodeSelection) || selection.node.attrs.kind !== 'drawing') return false
    const handle = selection.node.attrs.handle as string | null
    const data = selection.node.attrs.data as AtomData
    const ratio = data.widthEmu && data.heightEmu ? data.heightEmu / data.widthEmu : 0.75
    const widthEmu = pxToEmu(widthPx)
    const heightEmu = Math.round(widthEmu * ratio)
    if (!handle) {
      view.dispatch(
        view.state.tr.setNodeMarkup(selection.from, undefined, {
          ...selection.node.attrs,
          data: { ...data, widthEmu, heightEmu }
        })
      )
      return true
    }
    this.flush()
    try {
      this.closeGroup()
      const changes = this.engine.resizeDrawing(this.doc, handle, { widthEmu, heightEmu, altText })
      this.refresh(changes)
      this.closeGroup()
      return true
    } catch (error) {
      this.error(error instanceof Error ? error.message : String(error), error)
      return false
    }
  }

  /** Caption paragraph "图 N 文字" after the current block, N being a SEQ field (one undo step). */
  insertCaption(label: string, text: string, styleId: string): boolean {
    const view = this.view
    if (!view || this.frozen) return false
    const { $from } = view.state.selection
    let depth = $from.depth
    while (depth > 1 && $from.node(depth).type.name !== 'paragraph') depth--
    const pos = depth >= 1 ? $from.after(depth) : $from.pos
    let count = 0
    view.state.doc.descendants((node) => {
      if (node.type.name === 'docx_atom' && node.attrs.kind === 'field') {
        if (/^\s*SEQ\s+(\S+)/i.exec(node.attrs.data?.instr ?? '')?.[1] === label) count++
      }
      return true
    })
    const paragraph = this.schema.nodes.paragraph.create(
      { paraId: this.ids.next(), props: { styleId, align: 'center' } },
      [this.schema.text(text ? `${label}  ${text}` : `${label} `)]
    )
    let ok = false
    this.batch(() => {
      view.dispatch(view.state.tr.insert(pos, paragraph))
      // cursor right after "label ", then the engine writes the SEQ field there
      const caret = Math.min(pos + 1 + label.length + 1, view.state.doc.content.size)
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, caret)))
      ok = this.insertField('SEQ', `SEQ ${label} \\* ARABIC`, String(count + 1))
    })
    return ok
  }

  insertEquation(latex: string, options: { display?: boolean } = {}): boolean {
    const mathml = latexToMathml(latex, options.display)
    return this.insertViaEngine((at) =>
      this.engine.insertEquationAt(this.doc, at, { mathml, display: options.display })
    )
  }

  replaceSelectedEquation(latex: string): boolean {
    const view = this.view
    if (!view) return false
    const selection = view.state.selection
    if (!(selection instanceof NodeSelection) || selection.node.attrs.kind !== 'math') return false
    const display = Boolean(selection.node.attrs.data?.display)
    const mathml = latexToMathml(latex, display)
    // remove the old equation, then let the engine write fresh OMML at the same place (one undo step)
    let ok = false
    this.batch(() => {
      view.dispatch(view.state.tr.deleteSelection())
      ok = this.insertViaEngine((at) => this.engine.insertEquationAt(this.doc, at, { mathml, display }))
    })
    return ok
  }

  insertFootnote(text = ''): boolean {
    return this.insertViaEngine((at) => {
      const { changes } = this.engine.insertNoteAt(this.doc, at, 'footnote', text)
      return changes
    })
  }

  insertField(_fieldType: string, instr: string, text: string): boolean {
    return this.insertViaEngine((at) => this.engine.insertFieldAt(this.doc, at, instr, text))
  }

  insertSectionBreak(breakType: 'nextPage' | 'continuous' = 'nextPage'): void {
    const view = this.view
    if (!view) return
    const paragraph = cmd.currentParagraph(view.state)
    this.flush()
    void this.runAction('word.section.insertBreak', { paraId: paragraph?.attrs.paraId, breakType })
  }

  async insertOrUpdateToc(): Promise<ActionResult> {
    const view = this.view
    const paragraph = view ? cmd.currentParagraph(view.state) : null
    return this.runAction('word.toc.insertOrUpdate', { paraId: paragraph?.attrs.paraId })
  }

  // ------------------------------------------------------------------ sections / headers

  updateSection(sectionIndex: number | 'all', patch: Partial<Omit<SectionModel, 'index'>>): void {
    const indexes = sectionIndex === 'all' ? this.model.sections.map((section) => section.index) : [sectionIndex]
    for (const index of indexes) {
      this.engine.setSection(this.doc, index, patch)
      const section = this.model.sections[index]
      if (section) Object.assign(section, patch)
    }
    this.markEngineDirty()
    this.scheduleLayout(0)
    this.notify()
  }

  reloadModelParts(): void {
    const model = this.engine.getEditorModel(this.doc)
    this.model = { ...model, blocks: this.model.blocks }
    this.reserveModelIds(model)
    this.scheduleLayout(0)
    this.notify()
  }

  // ------------------------------------------------------------------ find / replace

  find(query: string, options: FindOptions = {}): number {
    const view = this.view
    if (!view) return 0
    view.dispatch(view.state.tr.setMeta(findKey, { query, options, current: 0 }))
    const state = findKey.getState(view.state)
    if (state?.matches.length) this.scrollToPos(state.matches[0].from)
    this.notify()
    return state?.matches.length ?? 0
  }

  findStep(direction: 1 | -1 | 0): void {
    const view = this.view
    if (!view) return
    const state = findKey.getState(view.state)
    if (!state?.matches.length) return
    const current = (state.current + direction + state.matches.length) % state.matches.length
    view.dispatch(view.state.tr.setMeta(findKey, { current }))
    const match = state.matches[current]
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, match.from, match.to)))
    this.scrollToPos(match.from)
    this.notify()
  }

  replaceCurrent(replacement: string): void {
    const view = this.view
    if (!view) return
    const state = findKey.getState(view.state)
    const match = state?.matches[state.current]
    if (!match) return
    view.dispatch(view.state.tr.insertText(replacement, match.from, match.to))
    const next = findKey.getState(view.state)
    if (next?.matches.length) this.findStep(0)
  }

  replaceAll(query: string, replacement: string, options: FindOptions = {}): number {
    const view = this.view
    if (!view) return 0
    this.find(query, options)
    const matches = findKey.getState(view.state)?.matches ?? []
    if (!matches.length) return 0
    this.closeGroup()
    const tr = view.state.tr
    for (const match of [...matches].reverse()) tr.insertText(replacement, match.from, match.to)
    view.dispatch(tr)
    this.closeGroup()
    return matches.length
  }

  clearFind(): void {
    const view = this.view
    if (view) view.dispatch(view.state.tr.setMeta(findKey, { query: '' }))
  }
}

function countCells(selection: CellSelection): number {
  let count = 0
  selection.forEachCell(() => {
    count++
  })
  return count
}

/** Strip comment/bookmark markers from pasted content (they belong to the source location). */
function stripPastedMarkers(slice: Slice): Slice {
  let found = false
  slice.content.descendants((node) => {
    if (node.type.name === 'docx_marker') found = true
    return !found
  })
  if (!found) return slice
  const strip = (fragment: Fragment): Fragment => {
    const nodes: PMNode[] = []
    fragment.forEach((node) => {
      if (node.type.name === 'docx_marker') return
      nodes.push(node.isLeaf ? node : node.copy(strip(node.content)))
    })
    return (fragment.constructor as typeof Fragment).from(nodes)
  }
  return new (slice.constructor as typeof Slice)(strip(slice.content), slice.openStart, slice.openEnd)
}

/** Replace the top-level blocks of `tr.doc` that differ from `fresh` (by id and content). */
function replaceChangedBlocks(tr: Transaction, current: PMNode, fresh: PMNode): void {
  const start = current.content.findDiffStart(fresh.content)
  if (start === null) return
  const end = current.content.findDiffEnd(fresh.content)
  if (!end) return
  let { a, b } = end
  const overlap = start - Math.min(a, b)
  if (overlap > 0) {
    a += overlap
    b += overlap
  }
  // widen to whole top-level blocks
  const $start = current.resolve(start)
  const from = $start.depth ? $start.before(1) : start
  const $a = current.resolve(a)
  const toOld = $a.depth ? $a.after(1) : a
  const $b = fresh.resolve(b)
  const toNew = $b.depth ? $b.after(1) : b
  tr.replaceWith(from, toOld, fresh.slice(from, toNew).content)
}

export { twipsToPx }
