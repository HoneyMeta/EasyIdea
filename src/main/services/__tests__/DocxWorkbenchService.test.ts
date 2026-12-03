import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { getPlainText, listRevisions, openDocx } from '@shared/docx-engine'
import { buildDocx, p, r, SECT } from '@shared/docx-engine/__tests__/helpers'
import type { DocxWorkbenchEvent, DocxWorkbenchNativeActionResult } from '@shared/docxWorkbench'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DocxWorkbenchService, replaceFileWithRetry } from '../DocxWorkbenchService'

// tests/main.setup.ts mocks node:fs / node:os globally; this suite works on real temp files
vi.mock('node:fs', async (importOriginal) => importOriginal())
vi.mock('node:os', async (importOriginal) => importOriginal())

const BODY = [
  p(r('第一章 绪论'), '00000001'),
  p(r('本文研究水声目标识别方法[12]，并提出一种新模型。'), '00000002'),
  p(r('实验结果表明该方法有效。'), '00000003'),
  p(`${r('重复句子。')}`, '00000004'),
  p(`${r('其他内容，')}${r('重复句子。')}`, '00000005'),
  SECT
].join('')

function data(result: DocxWorkbenchNativeActionResult): Record<string, any> {
  return (result.data || {}) as Record<string, any>
}

describe('DocxWorkbenchService', () => {
  let dir: string
  let backupDir: string
  let filePath: string
  let events: DocxWorkbenchEvent[]
  let service: DocxWorkbenchService

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docx-wb-'))
    backupDir = path.join(dir, 'userData', 'docx-backups')
    filePath = path.join(dir, 'doc', '论文.docx')
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, buildDocx({ body: BODY }))
    events = []
    service = new DocxWorkbenchService({
      backupDir: () => backupDir,
      emit: (event) => events.push(event),
      transactionTimeoutMs: 60_000
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const readText = () => getPlainText(openDocx(new Uint8Array(fs.readFileSync(filePath)))).text
  const docDirEntries = () => fs.readdirSync(path.dirname(filePath)).sort()

  it('guards paths and only opens absolute .docx files', async () => {
    await expect(service.open('relative.docx')).rejects.toThrow(/绝对路径/)
    await expect(service.open(path.join(dir, 'a.txt'))).rejects.toThrow(/\.docx/)
    await expect(service.open('')).rejects.toThrow(/filePath/)
    const opened = await service.open(filePath)
    expect(opened.bytes.byteLength).toBe(opened.size)
    expect(opened.hash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('saves atomically, keeps backups under the backup dir and never litters the document folder', async () => {
    const opened = await service.open(filePath)
    let hash = opened.hash
    for (let i = 0; i < 7; i++) {
      const result = await service.execute({
        action: 'word.findReplace',
        args: { filePath, find: i === 0 ? '有效' : `有效${i - 1}`, replace: `有效${i}` }
      })
      expect(result.status).toBe('success')
      const state = await service.stat(filePath)
      expect(state.hash).not.toBe(hash)
      hash = state.hash as string
    }
    expect(readText()).toContain('有效6')
    expect(docDirEntries()).toEqual(['论文.docx'])
    const backupFolders = fs.readdirSync(backupDir)
    expect(backupFolders).toHaveLength(1)
    const backups = fs.readdirSync(path.join(backupDir, backupFolders[0])).filter((name) => name.endsWith('.docx'))
    expect(backups.length).toBe(5)
  })

  it('refuses to overwrite the document with bytes that are not a DOCX', async () => {
    const before = fs.readFileSync(filePath)
    const result = await service.save({ filePath, bytes: new TextEncoder().encode('not a zip') })
    expect(result.success).toBe(false)
    expect(result.error).toMatch(/不是有效的 DOCX/)
    expect(fs.readFileSync(filePath).equals(before)).toBe(true)
  })

  it('detects an external change by hash and only overwrites when forced', async () => {
    const opened = await service.open(filePath)
    const other = buildDocx({ body: p(r('外部修改')) + SECT })
    fs.writeFileSync(filePath, other)
    const mine = buildDocx({ body: p(r('我的修改')) + SECT })
    const blocked = await service.save({ filePath, bytes: mine, baseHash: opened.hash })
    expect(blocked).toMatchObject({ success: false, externalChange: true })
    expect(readText()).toContain('外部修改')
    const forced = await service.save({ filePath, bytes: mine, baseHash: opened.hash, force: true })
    expect(forced.success).toBe(true)
    expect(readText()).toContain('我的修改')
  })

  it('retries a locked target (EPERM on rename) through copyFile and surfaces persistent locks', async () => {
    const temp = path.join(dir, 'tmp.bin')
    const target = path.join(dir, 'target.bin')
    fs.writeFileSync(temp, 'new')
    fs.writeFileSync(target, 'old')
    const rename = vi
      .spyOn(fs.promises, 'rename')
      .mockRejectedValueOnce(Object.assign(new Error('locked'), { code: 'EPERM' }))
    await replaceFileWithRetry(temp, target)
    expect(rename).toHaveBeenCalledTimes(1)
    expect(fs.readFileSync(target, 'utf8')).toBe('new')
    expect(fs.existsSync(temp)).toBe(false)

    fs.writeFileSync(temp, 'newer')
    vi.spyOn(fs.promises, 'rename').mockRejectedValue(Object.assign(new Error('locked'), { code: 'EBUSY' }))
    vi.spyOn(fs.promises, 'copyFile').mockRejectedValue(Object.assign(new Error('busy'), { code: 'EBUSY' }))
    await expect(replaceFileWithRetry(temp, target)).rejects.toMatchObject({ code: 'EBUSY', attempts: 6 })
    vi.restoreAllMocks()

    // lock errors with other codes (e.g. UNKNOWN from a sync client) are retried too
    vi.spyOn(fs.promises, 'rename').mockRejectedValue(Object.assign(new Error('locked'), { code: 'EPERM' }))
    const realCopy = fs.promises.copyFile
    vi.spyOn(fs.promises, 'copyFile')
      .mockRejectedValueOnce(Object.assign(new Error('unknown'), { code: 'UNKNOWN' }))
      .mockImplementation((from, to) => realCopy(from, to))
    await replaceFileWithRetry(temp, target)
    expect(fs.readFileSync(target, 'utf8')).toBe('newer')

    // permanent errors are not retried
    fs.writeFileSync(temp, 'again')
    vi.restoreAllMocks()
    const missingDir = path.join(dir, 'missing', 'x.bin')
    const started = Date.now()
    await expect(replaceFileWithRetry(temp, missingDir)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(Date.now() - started).toBeLessThan(500)
  }, 20_000)

  it('runs no-session actions on the file: header set/get, plain text, live-only actions unsupported', async () => {
    const set = await service.execute({
      action: 'word.header.set',
      args: { filePath, text: '学位论文页眉', sectionIndexes: [0] }
    })
    expect(set.status).toBe('success')
    expect(data(set)).toMatchObject({
      exactSectionTargetVerified: true,
      requestedSectionIndexes: [0],
      appliedSectionIndexes: [0]
    })
    expect(events).toContainEqual(expect.objectContaining({ type: 'file-changed', filePath }))
    const get = await service.execute({ action: 'word.header.get', args: { filePath, sectionIndex: 0 } })
    expect(get.status).toBe('success')
    expect(JSON.stringify(data(get))).toContain('学位论文页眉')

    const plain = await service.execute({ action: 'docx.text.getPlainText', args: { filePath } })
    expect(data(plain).text).toContain('水声目标识别')

    const badScope = await service.execute({
      action: 'word.header.set',
      args: { filePath, text: 'x', sectionScope: 'section:4' }
    })
    expect(badScope.status).toBe('failed')

    const live = await service.execute({ action: 'word.page.resolve', args: { filePath, pageNumber: 3 } })
    expect(live).toMatchObject({ status: 'unsupported', unsupportedReason: 'live-editor-required' })
  })

  it('does not save when a no-session action fails verification', async () => {
    const before = fs.readFileSync(filePath)
    const result = await service.execute({
      action: 'docx.offline.text.replaceByLocator',
      args: { filePath, sourceText: '不存在的句子', replacementText: 'x' }
    })
    expect(result.status).toBe('failed')
    expect(fs.readFileSync(filePath).equals(before)).toBe(true)
  })

  it('reports engine capabilities for the no-session route', () => {
    const capabilities = service.getCapabilities({ filePath })
    const byName = new Map(capabilities.actions.map((item) => [item.action, item]))
    expect(byName.get('docx.offline.text.replaceByLocator')).toMatchObject({ implemented: true, offline: true })
    expect(byName.get('word.page.resolve')).toMatchObject({
      implemented: false,
      unsupportedReason: 'live-editor-required'
    })
    expect(byName.get('docx.offline.beginTransaction')).toMatchObject({ implemented: true })
  })

  describe('transactions on closed files', () => {
    async function begin(owner = 'oc-session-1') {
      const result = await service.execute({
        action: 'docx.offline.beginTransaction',
        args: { filePath, workflowKind: 'direct_edit' },
        options: { ownerSessionId: owner }
      })
      expect(result.status).toBe('success')
      return data(result).transactionId as string
    }

    it('returns stable paragraph-relative locators with paging', async () => {
      const transactionId = await begin()
      const first = await service.execute({
        action: 'docx.offline.getStructure',
        args: { transactionId, paragraphLimit: 2 }
      })
      expect(first.status).toBe('success')
      expect(data(first)).toMatchObject({ paragraphCount: 5, hasMore: true, nextParagraphOffset: 2 })
      expect(data(first).paragraphs[1].locator).toMatchObject({
        paraId: '00000002',
        paragraphIndex: 1,
        range: { start: 0, end: '本文研究水声目标识别方法[12]，并提出一种新模型。'.length }
      })
      const second = await service.execute({
        action: 'docx.offline.getStructure',
        args: { transactionId, paragraphOffset: 2, paragraphLimit: 2 }
      })
      expect(data(second).paragraphs.map((para: any) => para.paragraphIndex)).toEqual([2, 3])
      // read-only structure without a transaction
      const readOnly = await service.execute({ action: 'docx.offline.getStructure', args: { filePath } })
      expect(data(readOnly)).toMatchObject({ transactionOpen: false, paragraphCount: 5 })
    })

    it('replaces by locator, commits with a backup and verification flags', async () => {
      const transactionId = await begin()
      const replaced = await service.execute({
        action: 'docx.offline.executeAction',
        args: {
          transactionId,
          action: 'docx.offline.text.replaceByLocator',
          args: {
            locator: { paraId: '00000003', range: { start: 0, end: 12 } },
            sourceText: '实验结果表明该方法有效。',
            replacementText: '实验结果证明了该方法的有效性。'
          }
        }
      })
      expect(replaced.status).toBe('success')
      expect(data(replaced)).toMatchObject({
        replacementVerified: true,
        originalTextRemoved: true,
        exactRangeVerified: true,
        locationVerified: true,
        candidateCreated: false,
        commentCreated: false,
        transactionOpen: true,
        closeRequired: true
      })
      expect(readText()).toContain('实验结果表明该方法有效。')
      const committed = await service.execute({ action: 'docx.offline.commitTransaction', args: { transactionId } })
      expect(committed.status).toBe('success')
      expect(data(committed)).toMatchObject({ committed: true, transactionOpen: false })
      expect(data(committed).backupPath).toContain(backupDir)
      expect(readText()).toContain('实验结果证明了该方法的有效性。')
      expect(docDirEntries()).toEqual(['论文.docx'])
      const after = await service.execute({ action: 'docx.offline.getActiveTransaction', args: { filePath } })
      expect(data(after).transactionOpen).toBe(false)
    })

    it('caps batch replacements at 20, refuses formatting on replace and ambiguous matches', async () => {
      const transactionId = await begin()
      const exec = (action: string, args: Record<string, unknown>) =>
        service.execute({ action: 'docx.offline.executeAction', args: { transactionId, action, args } })
      const tooMany = await exec('docx.offline.text.replaceManyByLocator', {
        replacements: Array.from({ length: 21 }, () => ({ sourceText: '实验', replacementText: '试验' }))
      })
      expect(tooMany.status).toBe('failed')
      expect(data(tooMany).code).toBe('batch-too-large')
      const formatted = await exec('docx.offline.text.replaceByLocator', {
        sourceText: '实验结果',
        replacementText: '试验结果',
        bold: true
      })
      expect(data(formatted).code).toBe('format-on-replace')
      const ambiguous = await exec('docx.offline.text.replaceByLocator', {
        sourceText: '重复句子。',
        replacementText: '唯一句子。'
      })
      expect(ambiguous.status).toBe('failed')
      // with the paragraph locator the duplicate resolves to the right paragraph
      const located = await exec('docx.offline.text.replaceByLocator', {
        locator: { paraId: '00000005' },
        sourceText: '重复句子。',
        replacementText: '唯一句子。'
      })
      expect(located.status).toBe('success')
      const batch = await exec('docx.offline.text.replaceManyByLocator', {
        replacements: [
          { locator: { paragraphIndex: 0 }, sourceText: '绪论', replacementText: '引言' },
          { locator: { paragraphIndex: 2 }, sourceText: '有效', replacementText: '可行' }
        ]
      })
      expect(batch.status).toBe('success')
      const committed = await service.execute({ action: 'docx.offline.commitTransaction', args: { transactionId } })
      expect(committed.status).toBe('success')
      const text = readText()
      expect(text).toContain('第一章 引言')
      expect(text).toContain('该方法可行')
      expect(text).toContain('其他内容，唯一句子。')
      expect(text.split('\n')[3]).toBe('重复句子。')
    })

    it('formats across runs without changing text', async () => {
      const transactionId = await begin()
      const result = await service.execute({
        action: 'docx.offline.executeAction',
        args: {
          transactionId,
          action: 'docx.offline.text.formatByLocator',
          args: { locator: { paraId: '00000005' }, sourceText: '其他内容，重复句子。', bold: true }
        }
      })
      expect(result.status).toBe('success')
      expect(data(result)).toMatchObject({
        formatVerified: true,
        selectionTextPreserved: true,
        allTargetRunsFormatted: true
      })
    })

    it('appends paragraphs with headings, display equations and Markdown tables', async () => {
      const transactionId = await begin()
      const result = await service.execute({
        action: 'docx.offline.executeAction',
        args: {
          transactionId,
          action: 'docx.offline.text.appendParagraphs',
          args: {
            text: [
              '## 结论',
              '本文完成了研究。',
              '$$E = mc^2$$ (3-1)',
              '| 指标 | 数值 |',
              '| --- | --- |',
              '| 准确率 | 95% |'
            ].join('\n')
          }
        }
      })
      expect(result.status).toBe('success')
      expect(data(result).paraIds).toHaveLength(2)
      expect(data(result).equations).toHaveLength(1)
      expect(data(result).tables).toHaveLength(1)
      await service.execute({ action: 'docx.offline.commitTransaction', args: { transactionId } })
      const structure = await service.execute({ action: 'docx.offline.getStructure', args: { filePath } })
      const texts = data(structure).paragraphs.map((para: any) => para.text)
      expect(texts).toContain('结论')
      expect(texts.join('\n')).toContain('准确率')
      expect(data(structure).equationCount).toBe(1)
      expect(data(structure).equations[0].equationNumberText).toBe('(3-1)')
    })

    it('aborts without touching the file, blocks a second transaction and mutating no-session actions', async () => {
      const before = fs.readFileSync(filePath)
      const transactionId = await begin()
      const second = await service.execute({ action: 'docx.offline.beginTransaction', args: { filePath } })
      expect(second.status).toBe('failed')
      const direct = await service.execute({
        action: 'word.findReplace',
        args: { filePath, find: '实验', replace: '试验' }
      })
      expect(data(direct).blockedByOfflineTransaction).toBe(true)
      await service.execute({
        action: 'docx.offline.executeAction',
        args: { transactionId, action: 'word.findReplace', args: { find: '实验', replace: '试验' } }
      })
      const aborted = await service.execute({ action: 'docx.offline.abortTransaction', args: { transactionId } })
      expect(data(aborted)).toMatchObject({ aborted: true, transactionOpen: false })
      expect(fs.readFileSync(filePath).equals(before)).toBe(true)
    })

    it('fails commit when the file changed on disk since begin', async () => {
      const transactionId = await begin()
      await service.execute({
        action: 'docx.offline.executeAction',
        args: { transactionId, action: 'word.findReplace', args: { find: '实验', replace: '试验' } }
      })
      fs.writeFileSync(filePath, buildDocx({ body: p(r('外部修改')) + SECT }))
      const committed = await service.execute({ action: 'docx.offline.commitTransaction', args: { transactionId } })
      expect(committed.status).toBe('failed')
      expect(data(committed)).toMatchObject({ externalChange: true, transactionOpen: true })
    })

    it('turn-end cleanup only rolls back the calling session transactions (live ones via an event)', async () => {
      const otherPath = path.join(dir, 'doc', 'other.docx')
      fs.writeFileSync(otherPath, buildDocx({ body: BODY }))
      const mine = await begin('oc-session-1')
      const theirs = await service.execute({
        action: 'docx.offline.beginTransaction',
        args: { filePath: otherPath },
        options: { ownerSessionId: 'oc-session-2' }
      })
      service.registerLiveTransaction({
        transactionId: 'docx-live-tx-1',
        filePath: path.join(dir, 'doc', 'live.docx'),
        ownerSessionId: 'oc-session-1'
      })
      const results = service.abortTransactionsForSession({ sessionId: 'oc-session-1', reason: 'turn-end' })
      expect(results.map((item) => item.transactionId).sort()).toEqual(['docx-live-tx-1', mine].sort())
      expect(events).toContainEqual(
        expect.objectContaining({ type: 'live-transaction-abort', transactionId: 'docx-live-tx-1', reason: 'turn-end' })
      )
      expect(service.listTransactions().map((tx) => tx.transactionId)).toEqual([data(theirs).transactionId])
      expect(service.abortTransactionsForSession({ sessionId: '', reason: 'x' })).toEqual([])
    })

    it('rolls back an abandoned transaction after the timeout', async () => {
      vi.useFakeTimers()
      try {
        const short = new DocxWorkbenchService({
          backupDir: () => backupDir,
          emit: (event) => events.push(event),
          transactionTimeoutMs: 1000
        })
        short.registerLiveTransaction({ transactionId: 'docx-live-tx-2', filePath })
        vi.advanceTimersByTime(1500)
        expect(short.listTransactions()).toEqual([])
        expect(events).toContainEqual(
          expect.objectContaining({ type: 'live-transaction-abort', reason: 'transaction-timeout' })
        )
      } finally {
        vi.useRealTimers()
      }
    })

    it('writes review proposals in a transaction as tracked changes by EasyIdea AI', async () => {
      const transactionId = await begin()
      const result = await service.execute({
        action: 'docx.offline.executeAction',
        args: {
          transactionId,
          action: 'docx.offline.text.proposeByLocator',
          args: {
            locator: { paraId: '00000003' },
            sourceText: '实验结果表明该方法有效。',
            replacementText: '实验结果证明了该方法的有效性。',
            kind: 'polish'
          }
        }
      })
      expect(result.status).toBe('success')
      await service.execute({ action: 'docx.offline.commitTransaction', args: { transactionId } })
      const revisions = listRevisions(openDocx(new Uint8Array(fs.readFileSync(filePath))))
      expect(revisions.length).toBeGreaterThan(0)
      expect(revisions.every((revision) => revision.author === 'EasyIdea AI')).toBe(true)
    })
  })
})
