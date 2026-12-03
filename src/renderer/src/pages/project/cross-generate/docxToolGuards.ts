/**
 * Routing and guards of the AI DOCX tools that do not depend on the rest of crossGenerateTools
 * (kept separate so they can be tested without loading the whole tool registry).
 */
import type { DocxWorkbenchNativeActionRequest, DocxWorkbenchNativeActionResult } from '@shared/docxWorkbench'

import {
  getDocxEditorSession,
  listDocxEditorSessions,
  resolveDocxEditorSession,
  type WordDocxEditorSessionApi
} from '../writing/writingDocxSessionStore'
import { normalizeDocxSaveRevisionComparableText } from './docxSaveRevisionLocator'

const DOCX_CITATION_PATTERN = /\[\s*\d+(?:\s*[-–~,，、]\s*\d+)*\s*\]/gu

/**
 * Bracketed numeric citations of `source` ([29], [15-17]...) that `replacement` no longer contains,
 * compared as a multiset after loose normalisation (dash variants, full-width brackets, spaces).
 */
export function findMissingDocxCitations(source: string, replacement: string): string[] {
  const sourceCitations = source.match(DOCX_CITATION_PATTERN) || []
  if (!sourceCitations.length) return []
  const remaining = new Map<string, number>()
  for (const citation of sourceCitations) {
    const key = normalizeDocxSaveRevisionComparableText(citation)
    remaining.set(key, (remaining.get(key) || 0) + 1)
  }
  for (const citation of replacement.match(DOCX_CITATION_PATTERN) || []) {
    const key = normalizeDocxSaveRevisionComparableText(citation)
    if (remaining.get(key)) remaining.set(key, (remaining.get(key) as number) - 1)
  }
  const missingKeys = new Set([...remaining.entries()].filter(([, count]) => count > 0).map(([key]) => key))
  return sourceCitations
    .filter((citation) => missingKeys.has(normalizeDocxSaveRevisionComparableText(citation)))
    .filter((citation, index, all) => all.indexOf(citation) === index)
}

/** Live session that owns a transaction id (or the session of a file). */
export function findDocxSessionForTransaction(hint: {
  filePath?: unknown
  transactionId?: unknown
}): WordDocxEditorSessionApi | null {
  const transactionId = String(hint.transactionId || '').trim()
  if (transactionId) {
    for (const entry of listDocxEditorSessions()) {
      const session = getDocxEditorSession(entry.filePath)
      if (session?.activeTransactionId?.() === transactionId) return session
    }
    if (transactionId.startsWith('docx-live-tx-')) return null
  }
  const filePath = String(hint.filePath || '').trim()
  return filePath ? resolveDocxEditorSession(filePath)?.session || null : null
}

/** Run a workbench request on the live editor when the file / transaction is live, else in main. */
export async function executeDocxWorkbenchRequest(
  request: DocxWorkbenchNativeActionRequest,
  hint: { filePath?: unknown; transactionId?: unknown }
): Promise<DocxWorkbenchNativeActionResult> {
  const session = findDocxSessionForTransaction(hint)
  if (session) return session.executeNativeAction(request)
  const transactionId = String(hint.transactionId || '').trim()
  if (transactionId.startsWith('docx-live-tx-')) {
    return {
      status: 'failed',
      changed: false,
      requestId: `docx-${Date.now().toString(36)}`,
      summary: `事务 ${transactionId} 所在的 DOCX 编辑器已关闭，事务已失效。`,
      data: { transactionOpen: false, transactionId }
    }
  }
  return window.api.writingDocx.docxWorkbench.nativeAction.execute(request)
}

export async function getActiveDocxOfflineTransactionForTool(input: {
  filePath?: string
  session?: WordDocxEditorSessionApi | null
}): Promise<Record<string, unknown> | null> {
  const filePath = String(input.filePath || '').trim()
  const request: DocxWorkbenchNativeActionRequest = {
    action: 'docx.offline.getActiveTransaction',
    args: {
      filePath: filePath || undefined
    },
    options: { toolName: 'writing_docx_save_revision:offline-lock-check' },
    scope: {
      allowOffline: true,
      filePath: filePath || undefined
    }
  }
  // the live editor and main track different transactions (open file vs closed file): check both
  const results = await Promise.all([
    input.session ? input.session.executeNativeAction(request) : null,
    window.api.writingDocx.docxWorkbench.nativeAction.execute(request)
  ])
  for (const result of results) {
    const data = result?.data && typeof result.data === 'object' ? (result.data as Record<string, unknown>) : {}
    if (result?.status === 'success' && data.transactionOpen === true) return data
  }
  return null
}

export function buildDocxSaveRevisionBlockedByOfflineTransactionResponse(
  filePath: string,
  transaction: Record<string, unknown>
): Record<string, unknown> {
  return {
    success: false,
    candidateCreated: false,
    blockedByOfflineTransaction: true,
    closeRequired: true,
    filePath,
    recommendedAction: 'writing_docx_commit_offline_transaction or writing_docx_abort_offline_transaction',
    transactionId: transaction.transactionId || null,
    transactionOpen: true,
    error: '当前 DOCX 存在活动离线事务锁，不能同时写入 live 候选批注；否则离线 commit 会覆盖刚生成的候选。',
    nextStep:
      '请先提交或取消当前离线事务（确认 transactionOpen:false），再重新调用 writing_docx_save_revision 生成候选预览。'
  }
}
