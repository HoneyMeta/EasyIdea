import type { DocxWorkbenchNativeActionRequest, DocxWorkbenchNativeActionResult } from '@shared/docxWorkbench'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  registerDocxEditorSession,
  unregisterDocxEditorSession,
  type WordDocxEditorSessionApi
} from '../../writing/writingDocxSessionStore'
import {
  buildDocxSaveRevisionBlockedByOfflineTransactionResponse,
  executeDocxWorkbenchRequest,
  findMissingDocxCitations,
  getActiveDocxOfflineTransactionForTool
} from '../docxToolGuards'

function nativeResult(data: Record<string, unknown>, status: DocxWorkbenchNativeActionResult['status'] = 'success') {
  return { status, changed: false, summary: '', requestId: 'r', data } as DocxWorkbenchNativeActionResult
}

function fakeSession(transactionId: string | null) {
  const executeNativeAction = vi.fn(async (request: DocxWorkbenchNativeActionRequest) =>
    request.action === 'docx.offline.getActiveTransaction'
      ? nativeResult(
          transactionId ? { transactionOpen: true, transactionId, route: 'live' } : { transactionOpen: false }
        )
      : nativeResult({ route: 'live', action: request.action })
  )
  return {
    session: { executeNativeAction, activeTransactionId: () => transactionId } as unknown as WordDocxEditorSessionApi,
    executeNativeAction
  }
}

describe('DOCX tool guards', () => {
  const mainExecute = vi.fn()

  beforeEach(() => {
    mainExecute.mockReset()
    mainExecute.mockImplementation(async (request: DocxWorkbenchNativeActionRequest) =>
      request.action === 'docx.offline.getActiveTransaction'
        ? nativeResult({ transactionOpen: false })
        : nativeResult({ route: 'main', action: request.action })
    )
    ;(window as unknown as { api: unknown }).api = {
      writingDocx: { docxWorkbench: { nativeAction: { execute: mainExecute } } }
    }
  })

  afterEach(() => {
    unregisterDocxEditorSession('C:/docs/a.docx')
    unregisterDocxEditorSession('C:/docs/b.docx')
  })

  describe('citation guard', () => {
    it('reports dropped bracketed citations as a multiset with loose dash/bracket matching', () => {
      expect(findMissingDocxCitations('方法[12]优于[15-17]与[3]。', '方法[12]更好[15–17]。')).toEqual(['[3]'])
      expect(findMissingDocxCitations('见[1]和[1]。', '见[1]。')).toEqual(['[1]'])
      expect(findMissingDocxCitations('见［2］。', '参见[2]。')).toEqual([])
      expect(findMissingDocxCitations('没有引用。', '仍然没有。')).toEqual([])
    })
  })

  describe('transaction routing', () => {
    it('routes a live transaction id to the editor that owns it and everything else to main', async () => {
      const a = fakeSession('docx-live-tx-a')
      const b = fakeSession(null)
      registerDocxEditorSession('C:/docs/a.docx', a.session)
      registerDocxEditorSession('C:/docs/b.docx', b.session)

      const live = await executeDocxWorkbenchRequest(
        { action: 'docx.offline.commitTransaction', args: { transactionId: 'docx-live-tx-a' } },
        { transactionId: 'docx-live-tx-a' }
      )
      expect(live.data).toMatchObject({ route: 'live' })
      expect(a.executeNativeAction).toHaveBeenCalledTimes(1)
      expect(mainExecute).not.toHaveBeenCalled()

      const main = await executeDocxWorkbenchRequest(
        { action: 'docx.offline.commitTransaction', args: { transactionId: 'docx-tx-123' } },
        { transactionId: 'docx-tx-123' }
      )
      expect(main.data).toMatchObject({ route: 'main' })

      const byFile = await executeDocxWorkbenchRequest(
        { action: 'docx.offline.getStructure', args: { filePath: 'C:/docs/b.docx' } },
        { filePath: 'C:/docs/b.docx' }
      )
      expect(byFile.data).toMatchObject({ route: 'live' })
      expect(b.executeNativeAction).toHaveBeenCalledTimes(1)

      const closed = await executeDocxWorkbenchRequest(
        { action: 'docx.offline.getStructure', args: { filePath: 'C:/docs/closed.docx' } },
        { filePath: 'C:/docs/closed.docx' }
      )
      expect(closed.data).toMatchObject({ route: 'main' })
    })

    it('reports a live transaction whose editor was closed instead of sending it to main', async () => {
      const result = await executeDocxWorkbenchRequest(
        { action: 'docx.offline.abortTransaction', args: { transactionId: 'docx-live-tx-gone' } },
        { transactionId: 'docx-live-tx-gone' }
      )
      expect(result.status).toBe('failed')
      expect(result.data).toMatchObject({ transactionOpen: false })
      expect(mainExecute).not.toHaveBeenCalled()
    })
  })

  describe('save_revision offline-transaction lock', () => {
    it('finds an open transaction on the live editor or in main and blocks save_revision', async () => {
      const a = fakeSession('docx-live-tx-a')
      expect(
        await getActiveDocxOfflineTransactionForTool({ filePath: 'C:/docs/a.docx', session: a.session })
      ).toMatchObject({
        transactionId: 'docx-live-tx-a'
      })

      const idle = fakeSession(null)
      expect(
        await getActiveDocxOfflineTransactionForTool({ filePath: 'C:/docs/a.docx', session: idle.session })
      ).toBeNull()

      mainExecute.mockImplementation(async () => nativeResult({ transactionOpen: true, transactionId: 'docx-tx-main' }))
      const fromMain = await getActiveDocxOfflineTransactionForTool({
        filePath: 'C:/docs/a.docx',
        session: idle.session
      })
      expect(fromMain).toMatchObject({ transactionId: 'docx-tx-main' })

      const blocked = buildDocxSaveRevisionBlockedByOfflineTransactionResponse('C:/docs/a.docx', fromMain!)
      expect(blocked).toMatchObject({
        success: false,
        candidateCreated: false,
        blockedByOfflineTransaction: true,
        closeRequired: true,
        transactionId: 'docx-tx-main',
        transactionOpen: true
      })
    })
  })
})
