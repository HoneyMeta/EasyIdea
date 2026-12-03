/**
 * Live session of the Word workbench: implements the session API the AI tools use
 * (writingDocxSessionStore) on top of the in-house <DocxEditor>, including checkpoint
 * transactions on the open document.
 *
 * - Engine actions run in the editor (`session.runAction`) as one undo step and show immediately.
 * - Reads (structure, header/footer, equations...) run on the editor's engine document after a
 *   flush, without touching the undo history or the dirty state.
 * - Transactions: begin = checkpoint (engine bytes incl. unsaved user edits + targets + viewport)
 *   and lock the editor for typing; commit = the editor's own save (unsaved user edits are kept);
 *   abort = reopen the editor from the checkpoint. Main tracks ownership/timeouts.
 */
import { loggerService } from '@logger'
import { newIssues, openDocx, validateDocx } from '@shared/docx-engine'
import {
  buildDocxWorkbenchCapabilities,
  type DocxWorkbenchNativeActionRequest,
  type DocxWorkbenchNativeActionResult
} from '@shared/docxWorkbench'
import {
  docxToolActionTouchesReview,
  isReadOnlyDocxToolAction,
  latexToMathmlString,
  normalizeDocxToolAction,
  runDocxToolAction
} from '@shared/docxWorkbenchTools'
import type { WritingDocxReviewKind, WritingDocxReviewTarget } from '@shared/writingDocx'

import type {
  DocxEditorHandle,
  DocxSelectionContext,
  DocxViewport,
  ReviewDisplayMode,
  ReviewTargetMeta
} from './docx-editor'
import { clampToTextBlocks } from './docx-editor/controller'
import type { EngineDoc } from './docx-editor/engine/docxEngineAdapter'
import { anchorsKey, newAnchorId } from './docx-editor/plugins'
import { getTextIndex, locateText, offsetToPos, pickMatch, posToOffset } from './docx-editor/textIndex'
import type {
  WordDocxEditorSessionApi,
  WordDocxParagraphLocator,
  WordDocxSelectionContext,
  WordDocxSessionEvent,
  WordDocxSessionListener,
  WordDocxTargetFilter
} from './writingDocxSessionStore'

const logger = loggerService.withContext('DocxLiveSession')

/** Extra renderer-side fields of a WritingDocxReviewTarget kept in the editor target's metadata. */
const EXTRAS_KEY = 'writingExtras'

const CLOSE_REQUIREMENT = {
  closeRequired: true,
  mustCloseBeforeFinalAnswer: true,
  nextRequiredAction:
    '必须在最终回复用户前调用 writing_docx_commit_offline_transaction 提交；如果没有实际修改或决定放弃，必须调用 writing_docx_abort_offline_transaction 或 writing_docx_unlock_offline_edit。'
}

export interface DocxLiveCheckpoint {
  bytes: Uint8Array
  dirty: boolean
  targets: ReviewTargetMeta[]
  viewport: DocxViewport | null
}

export interface DocxLiveSessionHost {
  filePath: string
  getHandle(): DocxEditorHandle | null
  /** Workbench save (Ctrl+S path): writes the editor bytes to disk. */
  /** `quiet`: the caller reports a failure itself (via getLastSaveError), the workbench shows no toast. */
  save(options?: { quiet?: boolean }): Promise<boolean>
  /** Message of the last failed save (null after a success). */
  lastSaveError?(): string | null
  /** Reopen the editor from checkpoint bytes; resolves once the document is ready again. */
  restoreCheckpoint(checkpoint: DocxLiveCheckpoint): Promise<boolean>
  /** Lock overlay state for the transaction (null = unlocked). */
  setTransactionLock(transactionId: string | null): void
  /** Image bytes for a path (imagePath tool argument). */
  readImage(imagePath: string): Promise<{ bytes: Uint8Array; contentType: string } | null>
}

type LiveTransaction = {
  transactionId: string
  checkpoint: DocxLiveCheckpoint
  ownerSessionId?: string
  workflowKind?: string
  reason?: string
  createdAt: number
  operations: Array<{ action: string; status: string; changed: boolean }>
}

function nowIso(): string {
  return new Date().toISOString()
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value)
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function compactText(value: unknown, maxLength = 500): string {
  const text = str(value).replace(/\s+/g, ' ').trim()
  return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text
}

function nativeResult(
  status: DocxWorkbenchNativeActionResult['status'],
  changed: boolean,
  summary: string,
  data?: unknown,
  extra: Partial<DocxWorkbenchNativeActionResult> = {}
): DocxWorkbenchNativeActionResult {
  return {
    status,
    changed,
    summary,
    data,
    route: 'live',
    requestId: extra.requestId || `docx-live-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    ...extra
  }
}

const REVIEW_DISPLAY_BY_NUMBER: Record<number, ReviewDisplayMode> = { 0: 'markup', 1: 'final', 2: 'original' }

export function createDocxLiveSession(host: DocxLiveSessionHost): WordDocxEditorSessionApi & {
  /** Roll back an open transaction (main-side timeout / turn-end cleanup / overlay button). */
  abortTransaction(transactionId: string | null, reason: string): Promise<DocxWorkbenchNativeActionResult>
  activeTransactionId(): string | null
  discardRuntimeTargets(targetIds: string[]): number
  notify(event: WordDocxSessionEvent): void
  dispose(): void
} {
  const listeners = new Set<WordDocxSessionListener>()
  let transaction: LiveTransaction | null = null
  let lastWriteError: string | null = null

  const handleOrThrow = (): DocxEditorHandle => {
    const handle = host.getHandle()
    if (!handle?.controller || !handle.isReady()) throw new Error('DOCX 编辑器尚未就绪')
    return handle
  }

  const engineDocOf = (handle: DocxEditorHandle): EngineDoc => handle.controller?.doc as EngineDoc

  const notify = (event: WordDocxSessionEvent): void => {
    for (const listener of [...listeners]) {
      try {
        listener(event)
      } catch (error) {
        logger.warn('DOCX session listener failed', error as Error)
      }
    }
  }

  // ---------------------------------------------------------------------------- targets

  const liveRange = (handle: DocxEditorHandle, meta: ReviewTargetMeta): { start: number; end: number } | null => {
    const controller = handle.controller
    if (!controller) return null
    const range = controller.targetRange(meta)
    if (!range) return null
    const index = getTextIndex(controller.state.doc)
    const start = posToOffset(index, range.from)
    const end = posToOffset(index, range.to)
    return end > start ? { start, end } : null
  }

  const toWritingTarget = (
    handle: DocxEditorHandle,
    meta: ReviewTargetMeta,
    plainText?: string
  ): WritingDocxReviewTarget => {
    const metadata = { ...meta.metadata }
    const extras = record(metadata[EXTRAS_KEY]) as Partial<WritingDocxReviewTarget>
    delete metadata[EXTRAS_KEY]
    const range = liveRange(handle, meta) || extras.range
    const text = plainText !== undefined && range ? plainText.slice(range.start, range.end) : undefined
    const kind = (
      meta.kind === 'proposal' ? meta.sourceKind || 'polish' : meta.kind || meta.sourceKind || extras.kind || 'polish'
    ) as WritingDocxReviewKind
    return {
      ...extras,
      id: meta.id,
      filePath: host.filePath,
      kind,
      status: (meta.status || 'pending') as WritingDocxReviewTarget['status'],
      range: range || undefined,
      text: meta.text || text || extras.text || '',
      sourceExcerpt: meta.sourceExcerpt || extras.sourceExcerpt || meta.text,
      score: meta.score ?? extras.score ?? null,
      riskLevel: (meta.riskLevel as WritingDocxReviewTarget['riskLevel']) || extras.riskLevel,
      commentId: meta.commentId,
      batchId: meta.batchId || extras.batchId,
      revisionState: meta.revisionState || 'none',
      previewState: meta.previewState || 'none',
      proposalText: meta.proposalText,
      proposalSummary: meta.proposalSummary,
      createdAt: meta.createdAt,
      updatedAt: meta.updatedAt,
      anchor: {
        ...extras.anchor,
        kind: meta.commentId ? 'comment' : 'runtime-selection',
        commentId: meta.commentId,
        runtimeSelectionId: meta.runtimeSelectionId,
        range: range || undefined,
        text: compactText(meta.text || extras.text || text || '')
      },
      metadata: {
        ...metadata,
        commentId: meta.commentId,
        runtimeSelectionId: meta.runtimeSelectionId,
        selectionAnchorId: meta.runtimeSelectionId
      }
    }
  }

  const findMeta = (handle: DocxEditorHandle, targetId: string): ReviewTargetMeta | undefined =>
    handle.listTargets({}).find((target) => target.id === targetId)

  /**
   * Runtime-anchor targets (selection / per-paragraph work items) live only in memory: they are not
   * saved into the package, so creating or updating them must not mark the document modified. They
   * are therefore kept directly in the controller's target list instead of going through the
   * editor's persisted-target path.
   */
  const isRuntimeTarget = (target: ReviewTargetMeta): boolean =>
    !target.commentId && !target.revisionIds?.length && target.revisionState !== 'pending'

  const publishRuntimeTargets = (handle: DocxEditorHandle): void => {
    handle.controller?.pushReviewState()
    handle.controller?.notify()
  }

  const createRuntimeTarget = (
    handle: DocxEditorHandle,
    anchor: { runtimeSelectionId?: string; range?: { start: number; end: number } },
    fields: { kind: string; batchId?: string; score?: number | null; riskLevel?: string }
  ): ReviewTargetMeta | null => {
    const controller = handle.controller
    const view = controller?.view
    if (!controller || !view) return null
    const index = getTextIndex(view.state.doc)
    let runtimeSelectionId = anchor.runtimeSelectionId
    let from: number
    let to: number
    const existing = runtimeSelectionId ? controller.anchorRange(runtimeSelectionId) : null
    if (existing) {
      from = existing.from
      to = existing.to
    } else if (anchor.range) {
      // a range ending at the next paragraph's start (triple click) is the one paragraph
      ;({ from, to } = clampToTextBlocks(
        view.state.doc,
        offsetToPos(index, anchor.range.start),
        offsetToPos(index, anchor.range.end)
      ))
      runtimeSelectionId = newAnchorId()
      view.dispatch(
        view.state.tr
          .setMeta(anchorsKey, { type: 'add', id: runtimeSelectionId, from, to })
          .setMeta('addToHistory', false)
      )
    } else return null
    if (to <= from) return null
    const text = index.text.slice(posToOffset(index, from), posToOffset(index, to))
    const now = nowIso()
    const target: ReviewTargetMeta = {
      id: `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      kind: fields.kind as ReviewTargetMeta['kind'],
      status: 'rewriting',
      revisionState: 'none',
      previewState: 'none',
      score: fields.score ?? null,
      riskLevel: fields.riskLevel,
      text,
      sourceExcerpt: text.slice(0, 4000),
      batchId: fields.batchId,
      runtimeSelectionId,
      createdAt: now,
      updatedAt: now
    }
    controller.targets = [...controller.targets, target]
    return target
  }

  /** Split a WritingDocxReviewTarget patch into editor target fields and stored extras. */
  const patchMeta = (
    handle: DocxEditorHandle,
    targetId: string,
    patch: Partial<WritingDocxReviewTarget>
  ): ReviewTargetMeta | null => {
    const meta = findMeta(handle, targetId)
    if (!meta) return null
    const metadata = { ...meta.metadata }
    const extras = { ...record(metadata[EXTRAS_KEY]) }
    const next: Partial<ReviewTargetMeta> = {}
    for (const [key, value] of Object.entries(patch)) {
      switch (key) {
        case 'status':
        case 'revisionState':
        case 'previewState':
        case 'proposalText':
        case 'proposalSummary':
        case 'score':
        case 'riskLevel':
        case 'text':
        case 'sourceExcerpt':
        case 'batchId':
          ;(next as Record<string, unknown>)[key] = value
          break
        case 'kind':
          // never clear the kind (a pending candidate must keep polish / plagiarism / ai_rate)
          if (value) next.kind = value as ReviewTargetMeta['kind']
          break
        case 'metadata':
          Object.assign(metadata, record(value))
          break
        case 'commentId':
        case 'id':
        case 'filePath':
          break
        default:
          extras[key] = value
      }
    }
    metadata[EXTRAS_KEY] = extras
    next.metadata = metadata
    const controller = handle.controller
    if (controller && isRuntimeTarget(meta) && next.revisionState !== 'pending') {
      const updated = { ...meta, ...next, updatedAt: nowIso() } as ReviewTargetMeta
      controller.targets = controller.targets.map((target) => (target.id === targetId ? updated : target))
      publishRuntimeTargets(handle)
      return { ...updated }
    }
    return handle.updateTarget(targetId, next)
  }

  const emitTargets = (handle: DocxEditorHandle): void => {
    const plainText = handle.getPlainText()
    notify({
      type: 'targets-changed',
      targets: handle.listTargets({}).map((meta) => toWritingTarget(handle, meta, plainText))
    })
  }

  /** Engine refreshes reload targets from the package and lose renderer-only metadata: put it back. */
  const restoreTargetMetadata = (handle: DocxEditorHandle, before: ReviewTargetMeta[]): void => {
    const controller = handle.controller
    if (!controller) return
    const byId = new Map(before.map((target) => [target.id, target]))
    let touched = false
    controller.targets = controller.targets.map((target) => {
      const previous = byId.get(target.id)
      if (!previous) return target
      touched = true
      return {
        ...target,
        metadata: { ...previous.metadata, ...target.metadata },
        batchId: target.batchId ?? previous.batchId,
        runtimeSelectionId: target.runtimeSelectionId ?? previous.runtimeSelectionId
      }
    })
    for (const previous of before) {
      if (!previous.commentId && !controller.targets.some((target) => target.id === previous.id)) {
        controller.targets = [...controller.targets, previous]
        touched = true
      }
    }
    if (touched) controller.pushReviewState()
  }

  // ---------------------------------------------------------------------------- actions

  const readAction = (handle: DocxEditorHandle, action: string, args: Record<string, unknown>) => {
    handle.flush()
    return runDocxToolAction(engineDocOf(handle).doc, action, args)
  }

  const mutateAction = async (
    handle: DocxEditorHandle,
    action: string,
    args: Record<string, unknown>
  ): Promise<DocxWorkbenchNativeActionResult> => {
    const controller = handle.controller
    if (!controller) return nativeResult('failed', false, 'DOCX 编辑器尚未就绪')
    const before = controller.targets.map((target) => ({ ...target }))
    if (action === 'docx.offline.text.appendParagraphs' || action === 'docx.offline.text.insertParagraphs') {
      // markup expansion (headings, equations, tables) is done by the shared tool layer on the engine
      handle.flush()
      controller.closeGroup()
      const out = runDocxToolAction(engineDocOf(handle).doc, action, args)
      if (out.changed) controller.refresh({ structure: true, sections: true })
      controller.closeGroup()
      return nativeResult(out.status, out.changed, out.summary, out.data, { requestId: out.requestId })
    }
    const finalArgs = { ...args }
    if (typeof finalArgs.latex === 'string' && !finalArgs.mathml && !finalArgs.omml) {
      try {
        finalArgs.mathml = latexToMathmlString(finalArgs.latex, true)
      } catch (error) {
        return nativeResult('failed', false, `LaTeX 无法解析：${(error as Error).message}`, { code: 'invalid-latex' })
      }
    }
    const result = await handle.runAction(action, finalArgs)
    restoreTargetMetadata(handle, before)
    if (docxToolActionTouchesReview(action)) emitTargets(handle)
    const changed = Boolean(result.changes && Object.keys(result.changes).length)
    const data = { ...record(result.data) }
    if (result.preservedAtoms?.length) {
      data.preservedAtoms = result.preservedAtoms
      data.preservedAtomsNote =
        '替换范围内的域/公式/图片/脚注引用等受保护内容已原位保留（见 preservedAtoms）。若 replacementText 里又写了这些内容（例如引用域文字 [12]），正文会出现重复；请读取段落确认，必要时只改纯文本部分重新替换。'
    }
    return nativeResult(
      result.ok ? 'success' : 'failed',
      changed,
      result.ok ? `${action} applied in the live editor` : result.error || `${action} failed`,
      data
    )
  }

  const liveOnlyAction = async (
    handle: DocxEditorHandle,
    action: string,
    args: Record<string, unknown>
  ): Promise<DocxWorkbenchNativeActionResult | null> => {
    switch (action) {
      case 'docx.text.getSelectionContext': {
        const selection = handle.getSelectionContext()
        return selection
          ? nativeResult('success', false, 'selection', selection)
          : nativeResult('failed', false, '当前 DOCX 没有选区')
      }
      case 'word.equation.getSelection': {
        const selection = handle.getSelectionContext()
        return selection?.equationContext
          ? nativeResult('success', false, 'equation selection', { ...selection.equationContext, selection })
          : nativeResult('failed', false, '当前选区不是公式')
      }
      case 'word.table.selection.get': {
        const selection = handle.getSelectionContext()
        return selection?.tableContext
          ? nativeResult('success', false, 'table selection', { ...selection.tableContext, selection })
          : nativeResult('failed', false, '当前选区不在表格中')
      }
      case 'word.equation.replaceSelection': {
        const latex = str(args.latex)
        if (!latex) return nativeResult('failed', false, 'latex 不能为空')
        const ok = handle.controller?.replaceSelectedEquation(latex) ?? false
        return nativeResult(ok ? 'success' : 'failed', ok, ok ? 'equation replaced' : '当前选区不是可替换的公式', {
          mathObjectVerified: ok
        })
      }
      case 'word.viewport.get':
        return nativeResult('success', false, 'viewport', { viewport: handle.captureViewport() })
      case 'word.viewport.restore': {
        const viewport = record(args.viewport) as unknown as DocxViewport
        handle.restoreViewport(viewport)
        return nativeResult('success', false, 'viewport restored')
      }
      case 'word.page.resolve': {
        const numbers = Array.isArray(args.pageNumbers)
          ? (args.pageNumbers as unknown[]).map(Number)
          : [Number(args.pageNumber ?? args.page)]
        const pages = numbers
          .filter((value) => Number.isFinite(value))
          .map((pageNumber) => ({ pageNumber, page: handle.resolvePage(pageNumber) }))
        const resolved = pages.filter((item) => item.page)
        return nativeResult(
          resolved.length === pages.length && pages.length ? 'success' : 'failed',
          false,
          `${resolved.length}/${pages.length} pages resolved`,
          {
            pageCount: handle.getPageCount(),
            pages: pages.map((item) => ({
              requestedPageNumber: item.pageNumber,
              ...(item.page || { resolved: false })
            })),
            sectionIndexes: [...new Set(resolved.map((item) => item.page?.sectionIndex))]
          }
        )
      }
      case 'word.review.display.set': {
        const raw = args.mode
        const mode =
          typeof raw === 'number'
            ? REVIEW_DISPLAY_BY_NUMBER[raw] || 'markup'
            : ((['markup', 'final', 'original'].includes(str(raw)) ? str(raw) : 'markup') as ReviewDisplayMode)
        handle.setReviewDisplay(mode)
        return nativeResult('success', false, `review display ${mode}`, { mode })
      }
      case 'word.review.showRevisions':
        handle.setReviewDisplay(args.show === false ? 'final' : 'markup')
        return nativeResult('success', false, 'review display updated')
      case 'word.review.showComments':
        handle.showComments(args.show !== false)
        return nativeResult('success', false, 'comments display updated')
      case 'word.mode.set':
        return nativeResult('success', false, 'the workbench is always in edit mode')
      case 'word.comment.selectTarget': {
        const ok = handle.selectTarget(str(args.targetId))
        return nativeResult(ok ? 'success' : 'failed', false, ok ? 'target selected' : 'target not found')
      }
      case 'docx.text.getPlainText':
        return nativeResult('success', false, 'plain text', { text: handle.getPlainText() })
      default:
        return null
    }
  }

  // ---------------------------------------------------------------------------- transactions

  const transactionData = (extra: Record<string, unknown> = {}) => ({
    transactionId: transaction?.transactionId,
    transactionOpen: Boolean(transaction),
    route: 'live',
    filePath: host.filePath,
    ...(transaction ? CLOSE_REQUIREMENT : {}),
    ...extra
  })

  const beginTransaction = async (args: Record<string, unknown>, options: Record<string, unknown>) => {
    const handle = handleOrThrow()
    if (transaction) {
      return nativeResult(
        'failed',
        false,
        `该 DOCX 已有未关闭的事务 ${transaction.transactionId}；请先提交或取消它。`,
        {
          ...transactionData()
        }
      )
    }
    const controller = handle.controller
    if (!controller) return nativeResult('failed', false, 'DOCX 编辑器尚未就绪')
    handle.flush()
    controller.engine.setTargets(controller.doc, controller.targets)
    const checkpoint: DocxLiveCheckpoint = {
      bytes: controller.engine.save(controller.doc),
      dirty: handle.isDirty(),
      targets: controller.targets.map((target) => ({ ...target })),
      viewport: handle.captureViewport()
    }
    const transactionId = `docx-live-tx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    const ownerSessionId = str(options.ownerSessionId) || undefined
    const registered = await window.api.writingDocx.docxWorkbench.registerLiveTransaction({
      transactionId,
      filePath: host.filePath,
      ownerSessionId,
      reason: str(args.reason) || undefined,
      workflowKind: str(args.workflowKind) || undefined
    })
    if (!registered.success) return nativeResult('failed', false, registered.error || '无法登记事务')
    transaction = {
      transactionId,
      checkpoint,
      ownerSessionId,
      workflowKind: str(args.workflowKind) || undefined,
      reason: str(args.reason) || undefined,
      createdAt: Date.now(),
      operations: []
    }
    handle.freeze('ai-transaction')
    host.setTransactionLock(transactionId)
    // resolve the runtime selection anchor (加入聊天) into an engine locator for the AI
    let recommendedLocator: Record<string, unknown> | undefined
    const runtimeSelectionId = str(args.runtimeSelectionId || args.selectionAnchorId)
    const anchor = runtimeSelectionId ? controller.anchorRange(runtimeSelectionId) : null
    if (anchor) {
      const context = controller.contextForRange(anchor.from, anchor.to, 'transaction')
      if (context?.anchor) {
        recommendedLocator = {
          paraId: context.anchor.paraId,
          paragraphIndex: context.anchor.paragraphIndex,
          sourceText: context.text,
          contentKind: context.contentKind,
          tableContext: context.tableContext,
          equationContext: context.equationContext
        }
      }
    }
    return nativeResult('success', false, `transaction ${transactionId} opened on the live editor`, {
      ...transactionData({
        workflowKind: transaction.workflowKind,
        selectionResolved: Boolean(recommendedLocator),
        recommendedLocator,
        timeoutMs: 30 * 60 * 1000
      })
    })
  }

  const requireTransaction = (transactionId: unknown): LiveTransaction | null => {
    const id = str(transactionId)
    if (!transaction) return null
    if (id && id !== transaction.transactionId) return null
    return transaction
  }

  const commitTransaction = async (args: Record<string, unknown>) => {
    const tx = requireTransaction(args.transactionId)
    if (!tx)
      return nativeResult('failed', false, `事务 ${str(args.transactionId)} 不存在或已关闭`, { transactionOpen: false })
    const handle = handleOrThrow()
    const changedOps = tx.operations.filter((op) => op.changed && op.status === 'success').length
    if (changedOps === 0) {
      await finishTransaction(tx, false)
      return nativeResult('success', false, 'nothing to commit', {
        committed: false,
        transactionOpen: false,
        transactionId: tx.transactionId
      })
    }
    handle.flush()
    const controller = handle.controller
    if (controller) {
      const introduced = newIssues(
        validateDocx(openDocx(tx.checkpoint.bytes)),
        validateDocx(engineDocOf(handle).doc)
      ).filter((issue) => issue.level === 'error')
      if (introduced.length) {
        return nativeResult('failed', false, `提交前校验失败：${introduced.length} 个新问题，文档未保存。`, {
          issues: introduced.slice(0, 20),
          ...transactionData()
        })
      }
    }
    handle.unfreeze()
    const saved = await host.save()
    if (!saved) {
      handle.freeze('ai-transaction')
      return nativeResult('failed', false, '保存失败，事务仍然打开；请重试提交或取消。', { ...transactionData() })
    }
    await finishTransaction(tx, false)
    return nativeResult('success', true, `transaction ${tx.transactionId} committed through the editor save`, {
      committed: true,
      transactionOpen: false,
      transactionId: tx.transactionId,
      savedThroughEditor: true,
      operations: tx.operations.length,
      reloadRequired: false
    })
  }

  const finishTransaction = async (tx: LiveTransaction, rollback: boolean): Promise<boolean> => {
    if (transaction?.transactionId === tx.transactionId) transaction = null
    void window.api.writingDocx.docxWorkbench.releaseLiveTransaction(tx.transactionId).catch(() => undefined)
    let restored = true
    const changed = tx.operations.some((op) => op.changed)
    if (rollback && changed) {
      restored = await host.restoreCheckpoint(tx.checkpoint)
    } else {
      host.getHandle()?.unfreeze()
    }
    host.setTransactionLock(null)
    return restored
  }

  const abortTransaction = async (transactionId: string | null, reason: string) => {
    const tx = requireTransaction(transactionId)
    if (!tx) return nativeResult('success', false, 'no open transaction', { transactionOpen: false, aborted: false })
    logger.info('Rolling back live DOCX transaction', { transactionId: tx.transactionId, reason })
    const restored = await finishTransaction(tx, true)
    return nativeResult(
      restored ? 'success' : 'failed',
      false,
      restored ? `transaction ${tx.transactionId} rolled back` : '回滚失败，请手动检查文档',
      { transactionOpen: false, aborted: true, unlocked: true, transactionId: tx.transactionId, reason }
    )
  }

  const executeInTransaction = async (args: Record<string, unknown>) => {
    const tx = requireTransaction(args.transactionId)
    if (!tx)
      return nativeResult('failed', false, `事务 ${str(args.transactionId)} 不存在或已关闭`, { transactionOpen: false })
    const handle = handleOrThrow()
    const action = normalizeDocxToolAction(str(args.action))
    if (!action) return nativeResult('failed', false, 'action 不能为空')
    const inner = record(args.args)
    const out = isReadOnlyDocxToolAction(action)
      ? (() => {
          const read = readAction(handle, action, inner)
          return nativeResult(read.status, false, read.summary, read.data, { requestId: read.requestId })
        })()
      : await mutateAction(handle, action, inner)
    tx.operations.push({ action, status: out.status, changed: out.changed })
    return { ...out, data: { ...record(out.data), ...transactionData() } }
  }

  // ---------------------------------------------------------------------------- session API

  const api: WordDocxEditorSessionApi = {
    acceptAllRevisions: async () => {
      const handle = handleOrThrow()
      const pending = handle.listTargets({}).filter((target) => target.revisionState === 'pending')
      if (pending.length) handle.acceptAllTargets()
      else handle.acceptAllRevisions()
      emitTargets(handle)
      return true
    },
    rejectAllRevisions: async () => {
      const handle = handleOrThrow()
      const pending = handle.listTargets({}).filter((target) => target.revisionState === 'pending')
      if (pending.length) handle.rejectAllTargets()
      else handle.rejectAllRevisions()
      emitTargets(handle)
      return true
    },
    acceptRevision: async (targetId) => api.acceptTarget(targetId),
    rejectRevision: async (targetId) => api.rejectTarget(targetId),
    acceptTarget: async (targetId) => {
      const handle = handleOrThrow()
      const ok = handle.acceptTarget(targetId)
      emitTargets(handle)
      return ok
    },
    rejectTarget: async (targetId) => {
      const handle = handleOrThrow()
      const ok = handle.rejectTarget(targetId)
      emitTargets(handle)
      return ok
    },
    clearTargetAnnotation: async (targetId) => {
      const handle = handleOrThrow()
      const ok = handle.clearTarget(targetId)
      emitTargets(handle)
      return ok
    },
    createTargetFromSelection: async (kind, metadata, selectionOverride) => {
      const handle = handleOrThrow()
      const selection = (selectionOverride as DocxSelectionContext | null | undefined) || handle.getSelectionContext()
      if (!selection?.text?.trim()) return null
      // a runtime anchor only: selecting text for chat/AI never writes a comment into the document
      const meta = createRuntimeTarget(
        handle,
        {
          runtimeSelectionId: selection.runtimeSelectionId,
          range: selection.range && selection.range.end > selection.range.start ? selection.range : undefined
        },
        { kind, batchId: str(metadata?.batchId) || undefined }
      )
      if (!meta) return null
      const snapshot = toSelectionSnapshot(selection, str(metadata?.source) || 'selection')
      patchMeta(handle, meta.id, {
        status: 'rewriting',
        before: snapshot.before,
        after: snapshot.after,
        comment: str(metadata?.comment) || undefined,
        selectionSnapshot: snapshot,
        metadata: { ...metadata, source: str(metadata?.source) || 'selection', selectionSnapshot: snapshot }
      })
      const target = toWritingTarget(handle, findMeta(handle, meta.id) || meta, handle.getPlainText())
      notify({ type: 'target-created', target })
      return target
    },
    createTargetFromRange: async (kind, range, metadata) => {
      const handle = handleOrThrow()
      const meta = createRuntimeTarget(handle, { range }, { kind, batchId: str(metadata?.batchId) || undefined })
      if (!meta) return null
      const plainText = handle.getPlainText()
      patchMeta(handle, meta.id, {
        status: (str(metadata?.status) || 'rewriting') as WritingDocxReviewTarget['status'],
        before: plainText.slice(Math.max(0, range.start - 700), range.start),
        after: plainText.slice(range.end, range.end + 700),
        comment: str(metadata?.comment) || undefined,
        metadata: { ...metadata }
      })
      const target = toWritingTarget(handle, findMeta(handle, meta.id) || meta, plainText)
      notify({ type: 'target-created', target })
      return target
    },
    createTargetsFromParagraphs: async (kind, options) => {
      const handle = handleOrThrow()
      const minLength = Math.max(1, options?.minLength || 24)
      const limit = Math.max(1, Math.min(2000, options?.limit || 120))
      const plainText = handle.getPlainText()
      const existing = handle
        .listTargets({})
        .filter((target) => target.kind === kind && !['accepted', 'reverted', 'resolved'].includes(target.status))
        .map((target) => liveRange(handle, target))
        .filter(Boolean) as Array<{ start: number; end: number }>
      const created: WritingDocxReviewTarget[] = []
      let offset = 0
      const paragraphs = handle.getParagraphs()
      for (const paragraph of paragraphs) {
        const paragraphStart = offset
        offset += paragraph.text.length + 1
        if (created.length >= limit) continue
        const text = paragraph.text.trim()
        if (text.length < minLength) continue
        if (/heading|title|标题|toc/i.test(paragraph.styleId || '')) continue
        if (/^(#{1,6}\s+|第[一二三四五六七八九十\d]+[章节]|[一二三四五六七八九十\d]+[、.]\s*)/.test(text)) continue
        const start = paragraphStart + paragraph.text.indexOf(text)
        const end = start + text.length
        if (options?.skipExisting !== false && existing.some((range) => range.start < end && range.end > start))
          continue
        const meta = createRuntimeTarget(handle, { range: { start, end } }, { kind, batchId: options?.batchId })
        if (!meta) continue
        patchMeta(handle, meta.id, {
          status: 'rewriting',
          before: plainText.slice(Math.max(0, start - 500), start),
          after: plainText.slice(end, end + 500),
          metadata: { source: 'paragraph', batchId: options?.batchId, paraId: paragraph.paraId }
        })
        created.push(toWritingTarget(handle, findMeta(handle, meta.id) || meta, plainText))
      }
      if (created.length) emitTargets(handle)
      return created
    },
    executeNativeAction: async (request: DocxWorkbenchNativeActionRequest) => {
      const handle = handleOrThrow()
      const action = normalizeDocxToolAction(str(request.action))
      const args = { ...record(request.args) }
      delete args.filePath
      try {
        switch (action) {
          case 'docx.capabilities.inspect':
            return nativeResult('success', false, 'capabilities', {
              actions: buildDocxWorkbenchCapabilities({ live: true })
            })
          case 'docx.offline.beginTransaction':
            return await beginTransaction(args, record(request.options))
          case 'docx.offline.getActiveTransaction':
            return nativeResult(
              'success',
              false,
              transaction ? `transaction ${transaction.transactionId} is open` : 'no open transaction',
              transactionData({ workflowKind: transaction?.workflowKind, ownerSessionId: transaction?.ownerSessionId })
            )
          case 'docx.offline.getStructure': {
            if (args.transactionId && !requireTransaction(args.transactionId))
              return nativeResult('failed', false, `事务 ${str(args.transactionId)} 不存在或已关闭`, {
                transactionOpen: false
              })
            const read = readAction(handle, action, args)
            return nativeResult(read.status, false, read.summary, { ...record(read.data), ...transactionData() })
          }
          case 'docx.offline.executeAction':
            return await executeInTransaction(args)
          case 'docx.offline.commitTransaction':
            return await commitTransaction(args)
          case 'docx.offline.abortTransaction':
          case 'docx.offline.forceUnlock':
            return await abortTransaction(str(args.transactionId) || null, str(args.reason) || action)
          default:
            break
        }
        const liveOnly = await liveOnlyAction(handle, action, args)
        if (liveOnly) return liveOnly
        if (isReadOnlyDocxToolAction(action)) {
          const read = readAction(handle, action, args)
          return nativeResult(read.status, false, read.summary, read.data, { requestId: read.requestId })
        }
        return await mutateAction(handle, action, args)
      } catch (error) {
        logger.warn('Live DOCX action failed', { action, error: (error as Error).message })
        return nativeResult('failed', false, error instanceof Error ? error.message : String(error))
      }
    },
    getCapabilities: async () => ({
      actions: buildDocxWorkbenchCapabilities({ live: true }),
      filePath: host.filePath,
      runtimeReady: true
    }),
    getPlainText: async () => handleOrThrow().getPlainText(),
    getSelectionContext: async () => {
      const selection = handleOrThrow().getSelectionContext()
      return selection?.text ? toSelectionSnapshot(selection, selection.source || 'editor') : null
    },
    resolveLocatorRange: async (locator: WordDocxParagraphLocator) => {
      const handle = handleOrThrow()
      const paragraphs = handle.getParagraphs()
      let offset = 0
      for (const paragraph of paragraphs) {
        const matches =
          (locator.paraId && paragraph.paraId === locator.paraId) ||
          (!locator.paraId &&
            locator.paragraphIndex !== undefined &&
            paragraph.index === Number(locator.paragraphIndex))
        if (matches) {
          const start = Math.max(0, Math.min(paragraph.text.length, Number(locator.range?.start ?? 0)))
          const end = Math.max(
            start,
            Math.min(paragraph.text.length, Number(locator.range?.end ?? paragraph.text.length))
          )
          return { start: offset + start, end: offset + end }
        }
        offset += paragraph.text.length + 1
      }
      return null
    },
    refreshTargetAnchor: async (targetId) => {
      const handle = handleOrThrow()
      const meta = findMeta(handle, targetId)
      if (!meta) return null
      const plainText = handle.getPlainText()
      const current = toWritingTarget(handle, meta, plainText)
      const range = liveRange(handle, meta)
      if (!range) return current
      const preserveRewriteScope = Boolean(current.metadata?.rewriteScopeReady || current.metadata?.rewriteText)
      const context: WordDocxSelectionContext = {
        text: plainText.slice(range.start, range.end),
        before: plainText.slice(Math.max(0, range.start - 900), range.start),
        after: plainText.slice(range.end, range.end + 900),
        range,
        anchor: current.anchor,
        source: 'target-anchor'
      }
      const updated = patchMeta(handle, targetId, {
        ...(preserveRewriteScope
          ? {}
          : { before: context.before, after: context.after, range, selectionSnapshot: context }),
        metadata: { commentAnchorRefreshedAt: nowIso(), anchorSelectionSnapshot: context }
      })
      const target = toWritingTarget(handle, updated || meta, plainText)
      if (!preserveRewriteScope) target.text = context.text
      notify({ type: 'target-updated', target })
      return target
    },
    insertTrackedChange: async (range, replacementText, metadata) => {
      const handle = handleOrThrow()
      lastWriteError = null
      const targetId = str(metadata?.targetId || metadata?.id)
      const existing = targetId ? findMeta(handle, targetId) : undefined
      const plainText = handle.getPlainText()
      const sourceText =
        range && range.end > range.start
          ? plainText.slice(range.start, range.end)
          : str(metadata?.rewriteText || metadata?.originalText || metadata?.sourceText || existing?.text)
      try {
        const meta = handle.proposeReplacement({
          targetId: existing?.id,
          runtimeSelectionId: str(metadata?.runtimeSelectionId || metadata?.selectionAnchorId) || undefined,
          sourceText: sourceText || undefined,
          range: range || undefined,
          replacementText,
          summary: str(metadata?.summary) || undefined
        })
        const kind = (str(metadata?.kind) || existing?.kind || 'polish') as WritingDocxReviewKind
        const stored: Record<string, unknown> = {}
        for (const key of [
          'locatorSource',
          'contentKind',
          'rewriteUnit',
          'rewriteRange',
          'origin',
          'sourcePath',
          'reason',
          'signals',
          'batchId'
        ]) {
          if (metadata?.[key] !== undefined) stored[key] = metadata[key]
        }
        patchMeta(handle, meta.id, {
          kind: existing ? undefined : kind,
          ...(existing ? {} : { batchId: str(metadata?.batchId) || undefined }),
          metadata: { ...stored, replacementText, summary: metadata?.summary }
        } as Partial<WritingDocxReviewTarget>)
        const target = toWritingTarget(handle, findMeta(handle, meta.id) || meta, handle.getPlainText())
        notify({ type: 'target-updated', target })
        return target
      } catch (error) {
        lastWriteError = error instanceof Error ? error.message : String(error)
        if (existing) {
          patchMeta(handle, existing.id, { metadata: { liveError: lastWriteError, liveSuccess: false } })
        }
        logger.warn('DOCX proposal write failed', { targetId, error: lastWriteError })
        return null
      }
    },
    getLastWriteError: () => lastWriteError,
    insertImage: async (request) => {
      const handle = handleOrThrow()
      const image = await loadImage(request)
      if (!image) return false
      // place the cursor at the end of the target / anchor paragraph text
      const controller = handle.controller
      let positioned = false
      if (request.targetId) {
        const meta = findMeta(handle, request.targetId)
        const range = meta ? liveRange(handle, meta) : null
        if (range) positioned = handle.selectRange({ start: range.end, end: range.end })
      }
      const anchorId = request.runtimeSelectionId || request.selectionAnchorId
      if (!positioned && anchorId && controller) {
        const anchor = controller.anchorRange(anchorId)
        if (anchor) {
          const index = getTextIndex(controller.state.doc)
          const end = posToOffset(index, anchor.to)
          positioned = handle.selectRange({ start: end, end })
        }
      }
      if (!positioned && !request.allowCurrentCursor) return false
      return await handle.insertImage({
        bytes: image.bytes,
        contentType: image.contentType,
        widthPx: request.width,
        heightPx: request.height
      })
    },
    replaceSelectedImage: async (request) => {
      const handle = handleOrThrow()
      const image = await loadImage(request)
      if (!image) return false
      return await handle.replaceSelectedImage({ bytes: image.bytes, contentType: image.contentType })
    },
    listReviewTargets: async (filter?: WordDocxTargetFilter) => {
      const all = await api.listAllReviewTargets()
      const status = filter?.status === 'rejected' ? 'reverted' : filter?.status
      const filtered = all
        .filter((target) => !filter?.kind || target.kind === filter.kind)
        .filter((target) => !status || target.status === status)
        .filter((target) => !filter?.batchId || target.batchId === filter.batchId)
      const offset = Math.max(0, filter?.offset || 0)
      return filtered.slice(offset, offset + Math.max(1, filter?.limit || 5))
    },
    listAllReviewTargets: async () => {
      const handle = handleOrThrow()
      const plainText = handle.getPlainText()
      return handle
        .listTargets({})
        .map((meta) => toWritingTarget(handle, meta, plainText))
        .sort((a, b) => (a.range?.start ?? Number.MAX_SAFE_INTEGER) - (b.range?.start ?? Number.MAX_SAFE_INTEGER))
    },
    markTargets: async (targets, options) => {
      const handle = handleOrThrow()
      let successCount = 0
      let failedCount = 0
      const marked: WritingDocxReviewTarget[] = []
      const plainText = handle.getPlainText()
      const index = handle.controller ? getTextIndex(handle.controller.state.doc) : null
      handle.batch(() => {
        for (const target of targets) {
          let range = target.range && target.range.end > target.range.start ? target.range : null
          const wanted = str(target.text || target.sourceExcerpt).trim()
          if (index && wanted && (!range || plainText.slice(range.start, range.end).trim() !== wanted)) {
            const located = pickMatch(locateText(index, wanted), range || undefined)
            if (located) range = located
          }
          const meta = range
            ? handle.createTargetFromRange(range, {
                kind: target.kind as never,
                score: target.score ?? null,
                riskLevel: target.riskLevel,
                batchId: target.batchId,
                persist: true
              })
            : null
          if (!meta) {
            failedCount++
            marked.push({
              ...target,
              metadata: { ...target.metadata, liveSuccess: false, liveError: '未在正文中定位到该片段' }
            })
            continue
          }
          successCount++
          patchMeta(handle, meta.id, {
            status: target.status || 'pending',
            before: target.before,
            after: target.after,
            comment: target.comment,
            sourcePath: target.sourcePath,
            sourceExcerpt: target.sourceExcerpt,
            metadata: { ...target.metadata, originalTargetId: target.id, liveSuccess: true }
          })
          marked.push(toWritingTarget(handle, findMeta(handle, meta.id) || meta, handle.getPlainText()))
        }
      })
      if (options?.activateFirst && marked[0]?.commentId) handle.selectTarget(marked[0].id)
      if (!options?.quiet) handle.showComments(true)
      emitTargets(handle)
      return { failedCount, successCount, targetCount: targets.length, targets: marked }
    },
    retryTarget: async (targetId, notes) => {
      const handle = handleOrThrow()
      const meta = findMeta(handle, targetId)
      if (!meta) return null
      // a pending proposal is rejected first: its tracked changes go away and the original text is back
      if (meta.revisionState === 'pending') handle.rejectTarget(targetId)
      const updated = patchMeta(handle, targetId, {
        status: 'rewriting',
        revisionState: 'none',
        previewState: 'none',
        proposalText: undefined,
        proposalSummary: undefined,
        metadata: { retryNotes: notes, retryRequestedAt: nowIso() }
      })
      const target = toWritingTarget(handle, updated || meta, handle.getPlainText())
      notify({ type: 'target-updated', target })
      return target
    },
    // hosts (WritingPage close / Ctrl+S) report a failure themselves through getLastSaveError
    save: async () => host.save({ quiet: true }),
    getLastSaveError: () => host.lastSaveError?.() ?? null,
    selectTarget: async (targetId) => {
      const handle = handleOrThrow()
      const ok = handle.selectTarget(targetId)
      const meta = findMeta(handle, targetId)
      if (meta) notify({ type: 'target-selected', target: toWritingTarget(handle, meta, handle.getPlainText()) })
      return ok
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    updateTarget: async (targetId, patch) => {
      const handle = handleOrThrow()
      const updated = patchMeta(handle, targetId, patch)
      if (!updated) return null
      const target = toWritingTarget(handle, updated, handle.getPlainText())
      notify({ type: 'target-updated', target })
      return target
    }
  }

  async function loadImage(request: {
    dataUrl?: string
    imagePath?: string
  }): Promise<{ bytes: Uint8Array; contentType: string } | null> {
    const dataUrl = str(request.dataUrl).trim()
    if (dataUrl) {
      const match = /^data:([^;,]+);base64,(.*)$/s.exec(dataUrl)
      if (!match) return null
      const binary = atob(match[2])
      return { bytes: Uint8Array.from(binary, (c) => c.charCodeAt(0)), contentType: match[1] }
    }
    if (request.imagePath) return host.readImage(request.imagePath)
    return null
  }

  /** Drop runtime work items that never got a candidate (no document change, nothing to undo). */
  const discardRuntimeTargets = (targetIds: string[]): number => {
    const handle = host.getHandle()
    const controller = handle?.controller
    if (!handle || !controller) return 0
    const ids = new Set(targetIds)
    const before = controller.targets.length
    controller.targets = controller.targets.filter((target) => !(ids.has(target.id) && isRuntimeTarget(target)))
    const removed = before - controller.targets.length
    if (removed) {
      publishRuntimeTargets(handle)
      emitTargets(handle)
    }
    return removed
  }

  return {
    ...api,
    discardRuntimeTargets,
    abortTransaction,
    activeTransactionId: () => transaction?.transactionId ?? null,
    notify,
    dispose: () => {
      if (transaction) void window.api.writingDocx.docxWorkbench.releaseLiveTransaction(transaction.transactionId)
      transaction = null
      listeners.clear()
    }
  }
}

export function toSelectionSnapshot(
  selection: DocxSelectionContext | WordDocxSelectionContext,
  source: string
): WordDocxSelectionContext {
  const anchor = (selection as DocxSelectionContext).anchor
  return {
    text: str(selection.text).trim(),
    before: selection.before || '',
    after: selection.after || '',
    range: { start: Math.max(0, Math.floor(selection.range.start)), end: Math.max(0, Math.floor(selection.range.end)) },
    contentKind: selection.contentKind,
    equationContext: selection.equationContext,
    tableContext: selection.tableContext,
    structureWarnings: selection.structureWarnings,
    forbiddenActions: selection.forbiddenActions,
    recommendedAction: selection.recommendedAction,
    source,
    anchor: anchor
      ? {
          kind: 'runtime-selection',
          runtimeSelectionId: (anchor as { runtimeSelectionId?: string }).runtimeSelectionId,
          paragraphIndex: (anchor as { paragraphIndex?: number }).paragraphIndex,
          range: anchor.range,
          text: compactText(anchor.text)
        }
      : undefined
  }
}
