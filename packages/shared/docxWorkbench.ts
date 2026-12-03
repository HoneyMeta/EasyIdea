/**
 * Contract between the Word (.docx) workbench (renderer, in-house <DocxEditor>), the AI tools and
 * the main-process DocxWorkbenchService (file I/O, no-session native actions, offline transactions).
 */
import { SUPPORTED_ACTIONS } from './docx-engine/actions'
import { IpcChannel } from './IpcChannel'

export const DOCX_WORKBENCH_IPC_CHANNELS = {
  open: IpcChannel.DocxWorkbench_Open,
  save: IpcChannel.DocxWorkbench_Save,
  stat: IpcChannel.DocxWorkbench_Stat,
  execute: IpcChannel.DocxWorkbench_Execute,
  capabilities: IpcChannel.DocxWorkbench_Capabilities,
  registerLiveTransaction: IpcChannel.DocxWorkbench_RegisterLiveTransaction,
  releaseLiveTransaction: IpcChannel.DocxWorkbench_ReleaseLiveTransaction,
  event: IpcChannel.DocxWorkbench_Event
} as const

export type DocxWorkbenchNativeActionStatus = 'cancelled' | 'failed' | 'success' | 'unsupported'

export type DocxWorkbenchNativeActionRoute = 'live' | 'main' | 'offline'

export type DocxWorkbenchNativeActionName =
  | 'docx.capabilities.inspect'
  | 'docx.offline.abortTransaction'
  | 'docx.offline.beginTransaction'
  | 'docx.offline.commitTransaction'
  | 'docx.offline.executeAction'
  | 'docx.offline.forceUnlock'
  | 'docx.offline.getActiveTransaction'
  | 'docx.offline.getStructure'
  | 'docx.text.getPlainText'
  | 'docx.text.getSelectionContext'
  | 'docx.text.rewritePreview'
  | 'word.comment.add'
  | 'word.comment.clearTargetAnnotation'
  | 'word.comment.createTarget'
  | 'word.comment.hydrate'
  | 'word.comment.listTargets'
  | 'word.comment.markTarget'
  | 'word.comment.selectTarget'
  | 'word.comment.sync'
  | 'word.findReplace'
  | 'word.footer.get'
  | 'word.footer.set'
  | 'word.footnote.add'
  | 'word.header.get'
  | 'word.header.set'
  | 'word.heading.normalize'
  | 'word.hyperlink.add'
  | 'word.equation.getSelection'
  | 'word.equation.insert'
  | 'word.equation.list'
  | 'word.equation.replaceByLocator'
  | 'word.equation.replaceSelection'
  | 'word.image.insert'
  | 'word.image.replace'
  | 'word.mode.set'
  | 'word.page.resolve'
  | 'word.pageNumber.insert'
  | 'word.pageSetup.set'
  | 'word.review.display.set'
  | 'word.review.showComments'
  | 'word.review.showRevisions'
  | 'word.revision.accept'
  | 'word.revision.acceptAll'
  | 'word.revision.reject'
  | 'word.revision.rejectAll'
  | 'word.style.apply'
  | 'word.table.cell.get'
  | 'word.table.cell.set'
  | 'word.table.insert'
  | 'word.table.range.replace'
  | 'word.table.selection.get'
  | 'word.table.styleApply'
  | 'word.toc.insertOrUpdate'
  | 'word.viewport.get'
  | 'word.viewport.restore'

export type DocxWorkbenchNativeActionScope = {
  allowOffline?: boolean
  filePath?: string
  liveOnly?: boolean
  requireLive?: boolean
  sessionId?: string
}

export interface DocxWorkbenchNativeActionRequest {
  action: DocxWorkbenchNativeActionName | string
  args?: Record<string, unknown>
  options?: Record<string, unknown>
  requestId?: string
  scope?: DocxWorkbenchNativeActionScope
  sessionId?: string
}

export interface DocxWorkbenchNativeActionResult {
  changed: boolean
  data?: unknown
  diagnostics?: Array<Record<string, unknown> | string>
  requestId: string
  route?: DocxWorkbenchNativeActionRoute
  sessionId?: string
  status: DocxWorkbenchNativeActionStatus
  summary: string
  unsupportedReason?: string
}

export interface DocxWorkbenchNativeCapability {
  action: DocxWorkbenchNativeActionName | string
  changesDocument: boolean
  declared?: boolean
  description?: string
  implemented?: boolean
  live?: boolean
  offline?: boolean
  runtimeReady?: boolean
  supportsCancel?: boolean
  unsupportedReason?: string
  verifiedSupport?: boolean
}

export interface DocxWorkbenchNativeCapabilitiesRequest {
  filePath?: string
  includeRuntimeProbe?: boolean
  sessionId?: string
}

export interface DocxWorkbenchNativeCapabilitiesResult {
  actions: DocxWorkbenchNativeCapability[]
  filePath?: string
  runtimeReady?: boolean
  sessionId?: string
}

// ---------------------------------------------------------------------------- file I/O

export interface DocxWorkbenchFileState {
  filePath: string
  size: number
  mtimeMs: number
  /** sha256 of the file bytes (hex). */
  hash: string
}

export interface DocxWorkbenchOpenResult extends DocxWorkbenchFileState {
  bytes: Uint8Array
  /** OS account name: author of the user's comments / tracked changes when no display name is set. */
  osUserName?: string
}

export interface DocxWorkbenchSaveRequest {
  filePath: string
  bytes: Uint8Array
  /** Hash the renderer last read or saved; a mismatch with the disk means an external change. */
  baseHash?: string
  /** Save even when the file changed on disk since baseHash. */
  force?: boolean
}

export interface DocxWorkbenchSaveResult {
  success: boolean
  filePath: string
  size?: number
  mtimeMs?: number
  hash?: string
  /** The file on disk no longer matched baseHash and force was not set: nothing was written. */
  externalChange?: boolean
  backupPath?: string
  error?: string
}

export interface DocxWorkbenchStatResult {
  filePath: string
  exists: boolean
  size?: number
  mtimeMs?: number
  hash?: string
}

/** Live transactions keep their checkpoint in the renderer; main only tracks ownership and timeouts. */
export interface DocxWorkbenchLiveTransactionRecord {
  transactionId: string
  filePath: string
  ownerSessionId?: string
  reason?: string
  workflowKind?: string
}

export type DocxWorkbenchEvent =
  | {
      type: 'live-transaction-abort'
      filePath: string
      transactionId: string
      reason: string
    }
  | {
      /** A document open in the editor changed on disk through a main-side write. */
      type: 'file-changed'
      filePath: string
      reason: string
    }

// ---------------------------------------------------------------------------- capabilities

/** Actions that only exist in the live editor (selection, viewport, page layout...). */
export const DOCX_WORKBENCH_LIVE_ONLY_ACTIONS = [
  'docx.text.getSelectionContext',
  'word.comment.selectTarget',
  'word.equation.getSelection',
  'word.equation.replaceSelection',
  'word.mode.set',
  'word.page.resolve',
  'word.review.display.set',
  'word.review.showComments',
  'word.review.showRevisions',
  'word.table.selection.get',
  'word.viewport.get',
  'word.viewport.restore'
] as const

export const DOCX_WORKBENCH_TRANSACTION_ACTIONS = [
  'docx.offline.beginTransaction',
  'docx.offline.getStructure',
  'docx.offline.executeAction',
  'docx.offline.commitTransaction',
  'docx.offline.abortTransaction',
  'docx.offline.forceUnlock',
  'docx.offline.getActiveTransaction'
] as const

/** Default lifetime of an uncommitted transaction before it is rolled back automatically. */
export const DOCX_WORKBENCH_TRANSACTION_TIMEOUT_MS = 30 * 60 * 1000

const DESCRIPTIONS: Record<string, string> = {
  'docx.offline.beginTransaction':
    'Open a checkpoint transaction: on the live editor (locked for typing; AI writes show immediately) or on an in-memory copy of a closed file.',
  'docx.offline.getStructure':
    'Read paragraphs (paraId, paragraphIndex, paragraph-relative range locator, hash), tables and equations; page with paragraphOffset/paragraphLimit.',
  'docx.offline.executeAction': 'Run an engine action inside a transaction (one undo step on the live editor).',
  'docx.offline.commitTransaction':
    'Save the transaction: through the editor save (keeps unsaved user edits) or atomically to disk.',
  'docx.offline.abortTransaction': 'Roll back to the transaction checkpoint.',
  'docx.offline.forceUnlock': 'Roll back to the transaction checkpoint and unlock the editor.',
  'docx.offline.getActiveTransaction': 'Report the open transaction of a file.',
  'docx.text.rewritePreview':
    'Write a review proposal as tracked changes (author EasyIdea AI) with a 候选预览 comment.',
  'word.page.resolve': 'Map a page number to its section and header/footer variant (live editor layout only).'
}

const READ_ONLY_ACTIONS = new Set([
  'docx.capabilities.inspect',
  'docx.text.getPlainText',
  'docx.text.getSelectionContext',
  'docx.offline.getStructure',
  'docx.offline.getActiveTransaction',
  'docx.offline.beginTransaction',
  'docx.offline.abortTransaction',
  'docx.offline.forceUnlock',
  'docx.offline.validate',
  'word.comment.listTargets',
  'word.comment.hydrate',
  'word.comment.selectTarget',
  'word.equation.getSelection',
  'word.equation.list',
  'word.footer.get',
  'word.header.get',
  'word.page.resolve',
  'word.table.cell.get',
  'word.table.selection.get',
  'word.viewport.get',
  'word.viewport.restore',
  'word.review.display.set',
  'word.review.showComments',
  'word.review.showRevisions',
  'word.mode.set'
])

/** Capability catalog: engine actions (offline + live), live-only editor actions and transactions. */
export function buildDocxWorkbenchCapabilities(options: { live: boolean }): DocxWorkbenchNativeCapability[] {
  const liveOnly = new Set<string>(DOCX_WORKBENCH_LIVE_ONLY_ACTIONS)
  const transactions = new Set<string>(DOCX_WORKBENCH_TRANSACTION_ACTIONS)
  const engine = new Set<string>(SUPPORTED_ACTIONS)
  const names = new Set<string>([...engine, ...liveOnly, ...transactions])
  return [...names].sort().map((action) => {
    const offline = (engine.has(action) || transactions.has(action)) && !liveOnly.has(action)
    const live = transactions.has(action) || !action.startsWith('docx.offline.')
    const implemented = options.live ? live : offline
    return {
      action,
      changesDocument: !READ_ONLY_ACTIONS.has(action),
      declared: true,
      description: DESCRIPTIONS[action],
      implemented,
      live,
      offline,
      runtimeReady: true,
      supportsCancel: false,
      unsupportedReason: implemented ? undefined : liveOnly.has(action) ? 'live-editor-required' : 'not-implemented',
      verifiedSupport: implemented
    }
  })
}
