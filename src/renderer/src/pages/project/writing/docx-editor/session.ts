/**
 * Public integration surface of <DocxEditor>: events and the imperative session API the workbench
 * and AI tools call. Shapes follow the existing ONLYOFFICE workbench contract (SPEC §4, §8.9) so the
 * integration step can swap the webview for this component.
 */
import type {
  WritingDocxContentKind,
  WritingDocxEquationContext,
  WritingDocxReviewKind,
  WritingDocxTableContext
} from '@shared/writingDocx'

import type { CommentModel, EngineChangeSet, HeaderFooterVariant, ReviewTargetMeta } from './engine/types'
import type { FindOptions } from './plugins'

export type ReviewDisplayMode = 'markup' | 'final' | 'original'

export interface DocxSelectionContext {
  text: string
  before: string
  after: string
  /** Offsets into getPlainText(). */
  range: { start: number; end: number }
  contentKind: WritingDocxContentKind
  /** Stable runtime anchor that survives edits until the session ends. */
  runtimeSelectionId: string
  anchor: {
    kind: 'runtime-selection'
    runtimeSelectionId: string
    paragraphIndex?: number
    paraId?: string
    range: { start: number; end: number }
    text: string
  }
  paraIds: string[]
  tableContext?: WritingDocxTableContext
  equationContext?: WritingDocxEquationContext
  structureWarnings?: string[]
  forbiddenActions?: string[]
  recommendedAction?: string
  /** Selected image (contentKind image). */
  image?: { handle: string | null; mediaPart?: string; width: number; height: number; runtimeImageSelectionId: string }
  source?: string
}

export interface DocxViewport {
  scrollTop: number
  scrollLeft: number
  zoom: number
  fitWidth: boolean
  pageIndex: number
  /** Paragraph at the top of the viewport and the offset (px) from its top. */
  paraId?: string
  offsetPx?: number
}

export interface DocxPageInfo {
  pageIndex: number
  pageNumber: number
  pageNumberText: string
  pageCount: number
  sectionIndex: number
  variant: HeaderFooterVariant
  headerStoryId?: string
  footerStoryId?: string
}

export type SpecialCommentAction = 'accept' | 'reject' | 'reduce' | 'polish' | 'ignore'

export interface DocxEditorEventMap {
  'document-ready': { pageCount: number; paragraphCount: number; loadMs: number }
  modified: { modified: boolean }
  saved: { size: number }
  'selection-changed': DocxSelectionContext
  'selection-cleared': Record<string, never>
  'add-selection-to-chat': DocxSelectionContext & { mediaType?: 'image'; imageDataUrl?: string }
  'create-selection-target': {
    kind: WritingDocxReviewKind
    selection: DocxSelectionContext
    source: 'context-menu' | 'toolbar'
  }
  'special-comment-action': { action: SpecialCommentAction; targetId: string; commentId?: string; kind: string }
  'target-selected': { target: ReviewTargetMeta }
  'target-updated': { target: ReviewTargetMeta }
  'targets-changed': { targets: ReviewTargetMeta[] }
  error: { message: string; detail?: unknown }
  status: { frozen?: boolean; saving?: boolean; trackChanges?: boolean; reviewDisplay?: ReviewDisplayMode }
}

export type DocxEditorEventType = keyof DocxEditorEventMap
export type DocxEditorEvent = {
  [K in DocxEditorEventType]: { type: K; data: DocxEditorEventMap[K] }
}[DocxEditorEventType]
export type DocxEditorListener = (event: DocxEditorEvent) => void

export interface ProposalRequest {
  /** Locate by target (its comment range), by runtime anchor, by text, or use the current selection. */
  targetId?: string
  runtimeSelectionId?: string
  sourceText?: string
  /** Disambiguation hint for text search (plain-text offsets). */
  range?: { start: number; end: number }
  replacementText: string
  summary?: string
  author?: string
}

export interface TargetCreateOptions {
  kind: Exclude<ReviewTargetMeta['kind'], 'proposal'>
  score?: number | null
  riskLevel?: string
  batchId?: string
  comment?: string
  metadata?: Record<string, unknown>
  /** Write a comment into the document as the persistent anchor (default true). */
  persist?: boolean
}

export interface ActionResult {
  ok: boolean
  changes?: EngineChangeSet
  data?: unknown
  error?: string
  /**
   * Protected atoms (citation fields, equations...) a replacement could not remove; the engine kept
   * them beside the new text. Hosts should warn (e.g. `[3]` rewritten as `[4]` became `[4][3]`).
   */
  preservedAtoms?: unknown[]
}

export interface DocxEditorSession {
  // lifecycle / state
  save(): Promise<boolean>
  isDirty(): boolean
  isReady(): boolean
  flush(): void
  getPlainText(): string
  getOutline(): Array<{ paraId: string; level: number; text: string; pos: number }>
  getParagraphs(options?: {
    offset?: number
    limit?: number
  }): Array<{ paraId: string; index: number; text: string; styleId?: string; inTable: boolean }>
  // selection / navigation
  getSelectionContext(): DocxSelectionContext | null
  selectRange(range: { start: number; end: number }): boolean
  focus(): void
  scrollToParaId(paraId: string): boolean
  captureViewport(): DocxViewport
  restoreViewport(viewport: DocxViewport): void
  resolvePage(pageNumberOrIndex: number, options?: { byIndex?: boolean }): DocxPageInfo | null
  getPageCount(): number
  // freeze
  freeze(reason?: string): void
  unfreeze(): void
  isFrozen(): boolean
  // engine actions
  runAction(action: string, args?: Record<string, unknown>): Promise<ActionResult>
  /** Run several editor-side changes as one undo step. */
  batch(run: () => void): void
  // review targets
  listTargets(filter?: {
    kind?: string
    status?: string
    batchId?: string
    offset?: number
    limit?: number
  }): ReviewTargetMeta[]
  createTargetFromSelection(
    options: TargetCreateOptions,
    selection?: DocxSelectionContext | null
  ): ReviewTargetMeta | null
  createTargetFromRange(range: { start: number; end: number }, options: TargetCreateOptions): ReviewTargetMeta | null
  updateTarget(targetId: string, patch: Partial<Omit<ReviewTargetMeta, 'id'>>): ReviewTargetMeta | null
  selectTarget(targetId: string): boolean
  proposeReplacement(request: ProposalRequest): ReviewTargetMeta
  acceptTarget(targetId: string): boolean
  rejectTarget(targetId: string): boolean
  clearTarget(targetId: string): boolean
  acceptAllTargets(): number
  rejectAllTargets(): number
  // comments & revisions
  listComments(): CommentModel[]
  addComment(text: string, options?: { author?: string }): string | null
  replyComment(commentId: string, text: string): string | null
  resolveComment(commentId: string, done?: boolean): void
  deleteComment(commentId: string): void
  setTrackChanges(on: boolean): void
  isTrackingChanges(): boolean
  acceptAllRevisions(): void
  rejectAllRevisions(): void
  setReviewDisplay(mode: ReviewDisplayMode): void
  showComments(show: boolean): void
  // content
  insertImage(request: {
    bytes?: Uint8Array
    dataUrl?: string
    contentType?: string
    widthPx?: number
    heightPx?: number
  }): Promise<boolean>
  replaceSelectedImage(request: { bytes?: Uint8Array; dataUrl?: string; contentType?: string }): Promise<boolean>
  insertEquation(latex: string, options?: { display?: boolean }): boolean
  /** Resize the selected image (px of the page) and/or set its alt text. */
  resizeSelectedImage(widthPx: number, altText?: string): boolean
  find(query: string, options?: FindOptions): number
  replaceAll(query: string, replacement: string, options?: FindOptions): number
  subscribe(listener: DocxEditorListener): () => void
}
