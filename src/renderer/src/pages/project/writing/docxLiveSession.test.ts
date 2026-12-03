import fs from 'node:fs'
import path from 'node:path'

import { getPlainText, listRevisions, openDocx } from '@shared/docx-engine'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DocxEditorController } from './docx-editor/controller'
import type { DocxEditorHandle } from './docx-editor/DocxEditor'
import { docxEngineAdapter } from './docx-editor/engine/docxEngineAdapter'
import { createDocxLiveSession, type DocxLiveCheckpoint } from './docxLiveSession'

vi.mock('@logger', () => ({
  loggerService: { withContext: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) }
}))

// fflate's zip writer does not recognise jsdom-realm Uint8Arrays, so the fixture is a prebuilt file:
// 第一章 绪论 / 本文研究水声目标识别方法[12]，并提出一种新模型。 / 实验结果表明该方法有效。 (paraIds 00000001-3)
const FIXTURE = new Uint8Array(fs.readFileSync(path.join(__dirname, 'docxLiveSession.fixture.docx')))

/** A mounted controller behind the DocxEditorHandle shape the workbench passes to the live session. */
function mountEditor(bytes: Uint8Array) {
  const controller = new DocxEditorController({ engine: docxEngineAdapter, bytes, author: '我' })
  const host = document.createElement('div')
  document.body.appendChild(host)
  controller.mount(host)
  const handle = new Proxy(controller, {
    get(target, key) {
      if (key === 'controller') return target
      const value = (target as unknown as Record<string | symbol, unknown>)[key]
      return typeof value === 'function' ? value.bind(target) : value
    }
  }) as unknown as DocxEditorHandle
  return { controller, handle }
}

describe('docxLiveSession on the in-house editor', () => {
  let saved: Uint8Array[]
  let editor: ReturnType<typeof mountEditor>
  let restored: DocxLiveCheckpoint[]
  const api = {
    registerLiveTransaction: vi.fn(async () => ({ success: true })),
    releaseLiveTransaction: vi.fn(async () => undefined)
  }

  function createSession() {
    return createDocxLiveSession({
      filePath: 'C:/docs/论文.docx',
      getHandle: () => editor.handle,
      save: async () => {
        saved.push(editor.controller.engine.save(editor.controller.doc))
        return true
      },
      restoreCheckpoint: async (checkpoint) => {
        restored.push(checkpoint)
        editor.controller.destroy()
        editor = mountEditor(checkpoint.bytes)
        return true
      },
      setTransactionLock: vi.fn(),
      readImage: async () => null
    })
  }

  beforeEach(() => {
    saved = []
    restored = []
    ;(window as unknown as { api: unknown }).api = { writingDocx: { docxWorkbench: api } }
    editor = mountEditor(FIXTURE)
  })

  afterEach(() => {
    editor.controller.destroy()
    document.body.innerHTML = ''
  })

  it('maps paragraph-relative locators to live plain-text ranges', async () => {
    const session = createSession()
    const plainText = await session.getPlainText()
    const range = await session.resolveLocatorRange({ paraId: '00000003', range: { start: 0, end: 4 } })
    expect(range).not.toBeNull()
    expect(plainText.slice(range!.start, range!.end)).toBe('实验结果')
    const byIndex = await session.resolveLocatorRange({ paragraphIndex: 1 })
    expect(plainText.slice(byIndex!.start, byIndex!.end)).toBe('本文研究水声目标识别方法[12]，并提出一种新模型。')
  })

  it('writes save_revision proposals as tracked changes by EasyIdea AI and accepts only that proposal', async () => {
    const session = createSession()
    const plainText = await session.getPlainText()
    const source = '实验结果表明该方法有效。'
    const start = plainText.indexOf(source)
    const target = await session.insertTrackedChange(
      { start, end: start + source.length },
      '实验结果证明了该方法的有效性。',
      {
        kind: 'polish',
        summary: '更学术'
      }
    )
    expect(target).toMatchObject({ kind: 'polish', status: 'proposal', revisionState: 'pending' })
    expect(session.getLastWriteError()).toBeNull()
    editor.controller.flush()
    const proposalDoc = openDocx(editor.controller.engine.save(editor.controller.doc))
    expect(listRevisions(proposalDoc).every((revision) => revision.author === 'EasyIdea AI')).toBe(true)
    expect(listRevisions(proposalDoc).length).toBeGreaterThan(0)

    expect(await session.acceptTarget(target!.id)).toBe(true)
    editor.controller.flush()
    const accepted = openDocx(editor.controller.engine.save(editor.controller.doc))
    expect(listRevisions(accepted)).toHaveLength(0)
    expect(getPlainText(accepted).text).toContain('实验结果证明了该方法的有效性。')
    expect(getPlainText(accepted).text).toContain('第一章 绪论')
  })

  it('rejecting a proposal restores the original text and removes only its revisions', async () => {
    const session = createSession()
    const plainText = await session.getPlainText()
    const source = '实验结果表明该方法有效。'
    const start = plainText.indexOf(source)
    const target = await session.insertTrackedChange(
      { start, end: start + source.length },
      '实验结果证明了该方法的有效性。',
      {
        kind: 'plagiarism'
      }
    )
    expect(target?.kind).toBe('plagiarism')
    expect(await session.rejectTarget(target!.id)).toBe(true)
    editor.controller.flush()
    const rejected = openDocx(editor.controller.engine.save(editor.controller.doc))
    expect(listRevisions(rejected)).toHaveLength(0)
    expect(getPlainText(rejected).text).toContain(source)
    expect(getPlainText(rejected).text).not.toContain('有效性')
    const after = (await session.listAllReviewTargets()).find((item) => item.id === target!.id)
    expect(after).toMatchObject({ status: 'reverted', revisionState: 'rejected' })
  })

  it('creates add-to-chat / paragraph targets as runtime anchors without writing comments', async () => {
    const session = createSession()
    const created = await session.createTargetsFromParagraphs('polish', { batchId: 'b1', minLength: 6 })
    expect(created.length).toBe(2)
    expect(created.every((target) => target.status === 'rewriting' && !target.commentId)).toBe(true)
    const listed = await session.listReviewTargets({ kind: 'polish', status: 'rewriting', limit: 5, offset: 0 })
    expect(listed.map((target) => target.id)).toEqual(created.map((target) => target.id))
    expect(editor.controller.listComments()).toHaveLength(0)
    // runtime work items are not part of the document: creating them does not make it dirty
    expect(editor.controller.isDirty()).toBe(false)
    // a proposal for a pre-created target moves it out of the rewriting page
    const first = created[0]
    const saved = await session.insertTrackedChange(
      first.range!,
      '本文研究了水声目标识别方法[12]，并提出一种新模型。',
      {
        targetId: first.id,
        kind: 'polish'
      }
    )
    expect(saved?.id).toBe(first.id)
    const remaining = await session.listReviewTargets({ kind: 'polish', status: 'rewriting', limit: 5, offset: 0 })
    expect(remaining.map((target) => target.id)).toEqual([created[1].id])
  })

  it('keeps the target kind through candidate creation and a later reload of the targets', async () => {
    const session = createSession()
    const plainText = await session.getPlainText()
    const source = '实验结果表明该方法有效。'
    const start = plainText.indexOf(source)
    const target = await session.createTargetFromRange('ai_rate', { start, end: start + source.length })
    const saved = await session.insertTrackedChange(
      { start, end: start + source.length },
      '实验结果显示该方法确实可行。',
      { targetId: target!.id }
    )
    expect(saved).toMatchObject({ id: target!.id, kind: 'ai_rate', revisionState: 'pending' })
    // an engine action reloads the targets from the package
    await session.executeNativeAction({ action: 'word.findReplace', args: { find: '第一章', replace: '第1章' } })
    const listed = await session.listReviewTargets({ status: 'proposal', limit: 5, offset: 0 })
    expect(listed.map((item) => [item.id, item.kind, item.revisionState])).toEqual([[target!.id, 'ai_rate', 'pending']])
  })

  it('discards runtime work items left without a candidate without touching the document', async () => {
    const session = createSession()
    const created = await session.createTargetsFromParagraphs('polish', { minLength: 6 })
    expect(created.length).toBe(2)
    expect(session.discardRuntimeTargets(created.map((target) => target.id))).toBe(2)
    expect(await session.listAllReviewTargets()).toHaveLength(0)
    expect(editor.controller.isDirty()).toBe(false)
  })

  it('commits a live transaction through the editor save, keeping unsaved user edits', async () => {
    const session = createSession()
    // an unsaved user edit before the transaction
    editor.controller.view!.dispatch(editor.controller.view!.state.tr.insertText('【用户】', 1))
    const begin = await session.executeNativeAction({
      action: 'docx.offline.beginTransaction',
      args: { workflowKind: 'direct_edit' },
      options: { ownerSessionId: 'oc-1' }
    })
    expect(begin.status).toBe('success')
    const transactionId = (begin.data as { transactionId: string }).transactionId
    expect(api.registerLiveTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ transactionId, ownerSessionId: 'oc-1' })
    )
    expect(editor.controller.isFrozen()).toBe(true)
    const structure = await session.executeNativeAction({
      action: 'docx.offline.getStructure',
      args: { transactionId }
    })
    expect(structure.status).toBe('success')
    const replaced = await session.executeNativeAction({
      action: 'docx.offline.executeAction',
      args: {
        transactionId,
        action: 'docx.offline.text.replaceByLocator',
        args: { locator: { paraId: '00000003' }, sourceText: '有效', replacementText: '可行' }
      }
    })
    expect(replaced.status).toBe('success')
    expect(await session.getPlainText()).toContain('该方法可行')
    const committed = await session.executeNativeAction({
      action: 'docx.offline.commitTransaction',
      args: { transactionId }
    })
    expect(committed.status).toBe('success')
    expect(saved).toHaveLength(1)
    const text = getPlainText(openDocx(saved[0])).text
    expect(text).toContain('【用户】')
    expect(text).toContain('该方法可行')
    expect(editor.controller.isFrozen()).toBe(false)
    expect(api.releaseLiveTransaction).toHaveBeenCalledWith(transactionId)
  })

  it('aborts a live transaction by reopening the checkpoint (unsaved user edits before begin survive)', async () => {
    const session = createSession()
    editor.controller.view!.dispatch(editor.controller.view!.state.tr.insertText('【用户】', 1))
    const begin = await session.executeNativeAction({ action: 'docx.offline.beginTransaction', args: {} })
    const transactionId = (begin.data as { transactionId: string }).transactionId
    await session.executeNativeAction({
      action: 'docx.offline.executeAction',
      args: { transactionId, action: 'word.findReplace', args: { find: '实验', replace: '试验' } }
    })
    expect(await session.getPlainText()).toContain('试验结果')
    const aborted = await session.executeNativeAction({
      action: 'docx.offline.abortTransaction',
      args: { transactionId, reason: 'test' }
    })
    expect(aborted.status).toBe('success')
    expect(restored).toHaveLength(1)
    expect(restored[0].dirty).toBe(true)
    const text = await session.getPlainText()
    expect(text).toContain('【用户】')
    expect(text).toContain('实验结果')
    expect(text).not.toContain('试验结果')
    expect(saved).toHaveLength(0)
  })

  it('reads live-only actions and refuses a second transaction', async () => {
    const session = createSession()
    const viewport = await session.executeNativeAction({ action: 'word.viewport.get', args: {} })
    expect(viewport.status).toBe('success')
    const begin = await session.executeNativeAction({ action: 'docx.offline.beginTransaction', args: {} })
    expect(begin.status).toBe('success')
    const second = await session.executeNativeAction({ action: 'docx.offline.beginTransaction', args: {} })
    expect(second.status).toBe('failed')
    const active = await session.executeNativeAction({ action: 'docx.offline.getActiveTransaction', args: {} })
    expect((active.data as { transactionOpen: boolean }).transactionOpen).toBe(true)
  })
})
