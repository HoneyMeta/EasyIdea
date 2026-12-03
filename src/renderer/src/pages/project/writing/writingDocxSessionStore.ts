import type {
  DocxWorkbenchNativeActionRequest,
  DocxWorkbenchNativeActionResult,
  DocxWorkbenchNativeCapabilitiesRequest,
  DocxWorkbenchNativeCapabilitiesResult
} from '@shared/docxWorkbench'
import type {
  WritingDocxContentKind,
  WritingDocxEquationContext,
  WritingDocxReviewKind,
  WritingDocxReviewStatus,
  WritingDocxReviewTarget,
  WritingDocxTableContext
} from '@shared/writingDocx'

export type WordDocxSelectionContext = {
  after: string
  anchor?: WritingDocxReviewTarget['anchor']
  before: string
  contentKind?: WritingDocxContentKind
  equationContext?: WritingDocxEquationContext
  forbiddenActions?: string[]
  range: {
    end: number
    start: number
  }
  recommendedAction?: string
  source?: string
  structureWarnings?: string[]
  tableContext?: WritingDocxTableContext
  text: string
}

export type WordDocxTargetFilter = {
  batchId?: string
  kind?: WritingDocxReviewKind
  limit?: number
  offset?: number
  status?: WritingDocxReviewStatus | string
}

export type WordDocxCommentMetadata = Record<string, unknown>

export type WordDocxSessionEvent =
  | { selection: WordDocxSelectionContext; type: 'selection-changed' }
  | { type: 'selection-cleared' }
  | { target: WritingDocxReviewTarget; type: 'target-created' | 'target-selected' | 'target-updated' }
  | { targets: WritingDocxReviewTarget[]; type: 'targets-changed' }

export type WordDocxSessionListener = (event: WordDocxSessionEvent) => void

export type WordDocxParagraphLocator = {
  paraId?: string | null
  paragraphIndex?: number
  /** Offsets inside the paragraph's visible text. */
  range?: { end: number; start: number }
}

export interface WordDocxEditorSessionApi {
  acceptAllRevisions(): Promise<boolean>
  acceptRevision(targetId: string): Promise<boolean>
  acceptTarget(targetId: string): Promise<boolean>
  /** Id of the checkpoint transaction open on this editor, if any. */
  activeTransactionId?(): string | null
  createTargetFromSelection(
    kind: WritingDocxReviewKind,
    metadata?: WordDocxCommentMetadata,
    selection?: WordDocxSelectionContext | null
  ): Promise<WritingDocxReviewTarget | null>
  createTargetFromRange(
    kind: WritingDocxReviewKind,
    range: { end: number; start: number },
    metadata?: WordDocxCommentMetadata
  ): Promise<WritingDocxReviewTarget | null>
  clearTargetAnnotation(targetId: string): Promise<boolean>
  createTargetsFromParagraphs(
    kind: WritingDocxReviewKind,
    options?: { batchId?: string; limit?: number; minLength?: number; skipExisting?: boolean }
  ): Promise<WritingDocxReviewTarget[]>
  /** Live route of a native action (engine actions run in the editor as one undo step). */
  executeNativeAction(request: DocxWorkbenchNativeActionRequest): Promise<DocxWorkbenchNativeActionResult>
  getCapabilities(request?: DocxWorkbenchNativeCapabilitiesRequest): Promise<DocxWorkbenchNativeCapabilitiesResult>
  getPlainText(): Promise<string>
  getSelectionContext(): Promise<WordDocxSelectionContext | null>
  /** Plain-text range (getPlainText offsets) of a paragraph-relative engine locator. */
  resolveLocatorRange(locator: WordDocxParagraphLocator): Promise<{ end: number; start: number } | null>
  refreshTargetAnchor(targetId: string): Promise<WritingDocxReviewTarget | null>
  /** Write a review proposal as tracked changes (author EasyIdea AI) plus a 候选预览 comment. */
  insertTrackedChange(
    range: { end: number; start: number } | null,
    replacementText: string,
    metadata?: WordDocxCommentMetadata
  ): Promise<WritingDocxReviewTarget | null>
  /** Last error of insertTrackedChange (null after a success). */
  getLastWriteError(): string | null
  insertImage(request: {
    allowCurrentCursor?: boolean
    dataUrl?: string
    height?: number
    imagePath?: string
    insertPlacement?: string
    replaceMode?: string
    runtimeSelectionId?: string
    selectionAnchorId?: string
    sourceExcerpt?: string
    targetId?: string
    text?: string
    width?: number
  }): Promise<boolean>
  listReviewTargets(filter?: WordDocxTargetFilter): Promise<WritingDocxReviewTarget[]>
  /** Every target (no paging ceiling). */
  listAllReviewTargets(): Promise<WritingDocxReviewTarget[]>
  markTargets(
    targets: WritingDocxReviewTarget[],
    options?: { activateFirst?: boolean; quiet?: boolean }
  ): Promise<{
    cancelled?: boolean
    failedCount: number
    successCount: number
    targetCount: number
    targets: WritingDocxReviewTarget[]
  }>
  rejectAllRevisions(): Promise<boolean>
  rejectRevision(targetId: string): Promise<boolean>
  rejectTarget(targetId: string): Promise<boolean>
  replaceSelectedImage(request: {
    dataUrl?: string
    height?: number
    imageSelectionAnchorId?: string
    imagePath?: string
    replaceMode?: string
    runtimeImageSelectionId?: string
    width?: number
  }): Promise<boolean>
  retryTarget(targetId: string, notes: string): Promise<WritingDocxReviewTarget | null>
  save(): Promise<boolean>
  /** Why the last save() failed (e.g. the file is locked by Word/WPS); null after a success. */
  getLastSaveError?(): string | null
  selectTarget(targetId: string): Promise<boolean>
  subscribe(listener: WordDocxSessionListener): () => void
  updateTarget(
    targetId: string,
    patch: Partial<Omit<WritingDocxReviewTarget, 'filePath' | 'id'>>
  ): Promise<WritingDocxReviewTarget | null>
}

type WordDocxEditorSessionEntry = {
  filePath: string
  key: string
  session: WordDocxEditorSessionApi
  updatedAt: number
}

export type WordDocxEditorSessionResolution = {
  filePath: string
  match: 'basename' | 'exact' | 'single-active'
  requestedPath: string
  session: WordDocxEditorSessionApi
}

const sessions = new Map<string, WordDocxEditorSessionEntry>()
let activeSessionKey: string | null = null

function normalizePath(filePath: string): string {
  return String(filePath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
}

function normalizePathKey(filePath: string): string {
  return normalizePath(filePath).toLowerCase()
}

function getBaseName(filePath: string): string {
  const normalized = normalizePath(filePath)
  const index = normalized.lastIndexOf('/')
  return (index >= 0 ? normalized.slice(index + 1) : normalized).toLowerCase()
}

function getLatestSessionEntry(): WordDocxEditorSessionEntry | null {
  if (activeSessionKey) {
    const active = sessions.get(activeSessionKey)
    if (active) return active
  }
  return Array.from(sessions.values()).sort((left, right) => right.updatedAt - left.updatedAt)[0] || null
}

export function registerDocxEditorSession(filePath: string, sessionApi: WordDocxEditorSessionApi): void {
  const normalizedPath = normalizePath(filePath)
  const key = normalizePathKey(normalizedPath)
  sessions.set(key, {
    filePath: normalizedPath,
    key,
    session: sessionApi,
    updatedAt: Date.now()
  })
  activeSessionKey = key
}

export function unregisterDocxEditorSession(filePath: string): void {
  const key = normalizePathKey(filePath)
  sessions.delete(key)
  if (activeSessionKey === key) {
    activeSessionKey = getLatestSessionEntry()?.key || null
  }
}

export function getDocxEditorSession(filePath: string): WordDocxEditorSessionApi | null {
  return sessions.get(normalizePathKey(filePath))?.session || null
}

export function listDocxEditorSessions(): Array<{ filePath: string; key: string }> {
  return Array.from(sessions.values())
    .sort((left, right) => right.updatedAt - left.updatedAt)
    .map((entry) => ({ filePath: entry.filePath, key: entry.key }))
}

export function resolveDocxEditorSession(filePath?: string | null): WordDocxEditorSessionResolution | null {
  const requestedPath = normalizePath(String(filePath || ''))
  if (requestedPath) {
    const exact = sessions.get(normalizePathKey(requestedPath))
    if (exact) {
      return {
        filePath: exact.filePath,
        match: 'exact',
        requestedPath,
        session: exact.session
      }
    }

    const requestedBaseName = getBaseName(requestedPath)
    if (requestedBaseName) {
      const basenameMatches = Array.from(sessions.values()).filter(
        (entry) => getBaseName(entry.filePath) === requestedBaseName
      )
      if (basenameMatches.length === 1) {
        const [match] = basenameMatches
        return {
          filePath: match.filePath,
          match: 'basename',
          requestedPath,
          session: match.session
        }
      }
    }
  }

  if (!requestedPath && sessions.size === 1) {
    const only = getLatestSessionEntry()
    if (only) {
      return {
        filePath: only.filePath,
        match: 'single-active',
        requestedPath,
        session: only.session
      }
    }
  }

  return null
}

export function getActiveDocxEditorSession(filePath?: string | null): WordDocxEditorSessionApi | null {
  if (filePath) {
    return resolveDocxEditorSession(filePath)?.session || null
  }
  return getLatestSessionEntry()?.session || null
}
