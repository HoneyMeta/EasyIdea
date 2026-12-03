/**
 * End-to-end no-session tool flow on private real-world documents:
 * begin → offline_get_structure → replaceByLocator → commit → reopen.
 *
 * Skipped unless DOCX_CORPUS_DIR points at a folder of .docx files. Never prints document text.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { getPlainText, openDocx, validateDocx } from '@shared/docx-engine'
import { afterAll, describe, expect, it, vi } from 'vitest'

import { DocxWorkbenchService } from '../DocxWorkbenchService'

vi.mock('node:fs', async (importOriginal) => importOriginal())
vi.mock('node:os', async (importOriginal) => importOriginal())

const corpusDir = process.env.DOCX_CORPUS_DIR
const files =
  corpusDir && fs.existsSync(corpusDir) ? fs.readdirSync(corpusDir).filter((name) => /\.docx$/i.test(name)) : []

describe.skipIf(!files.length)('DocxWorkbenchService corpus flow', () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'docx-wb-corpus-'))
  const service = new DocxWorkbenchService({ backupDir: () => path.join(workDir, 'backups'), emit: () => undefined })

  afterAll(() => fs.rmSync(workDir, { recursive: true, force: true }))

  it.each(files)(
    '%s: structure → replaceByLocator → commit → reopen',
    async (name) => {
      const filePath = path.join(workDir, name)
      fs.copyFileSync(path.join(corpusDir as string, name), filePath)
      const begin = await service.execute({ action: 'docx.offline.beginTransaction', args: { filePath } })
      expect(begin.status).toBe('success')
      const transactionId = (begin.data as { transactionId: string }).transactionId

      // find a plain body paragraph (no fields/objects/math) with enough text, paging through the document
      let target: { paraId: string | null; paragraphIndex: number; text: string } | null = null
      let offset = 0
      for (let page = 0; page < 50 && !target; page++) {
        const structure = await service.execute({
          action: 'docx.offline.getStructure',
          args: { transactionId, paragraphOffset: offset, paragraphLimit: 200 }
        })
        expect(structure.status).toBe('success')
        const data = structure.data as {
          paragraphs: Array<{
            paraId: string | null
            paragraphIndex: number
            text: string
            fields?: unknown
            hasMath?: boolean
            hasObjects?: boolean
            cell?: unknown
          }>
          hasMore: boolean
          nextParagraphOffset: number | null
        }
        target =
          data.paragraphs.find(
            (para) => !para.cell && !para.fields && !para.hasMath && !para.hasObjects && para.text.trim().length >= 12
          ) ?? null
        if (!data.hasMore || data.nextParagraphOffset === null) break
        offset = data.nextParagraphOffset
      }
      if (!target) {
        await service.execute({ action: 'docx.offline.abortTransaction', args: { transactionId } })
        return
      }
      const sourceText = target.text.slice(0, 8)
      const replacementText = 'EASYIDEA-CORPUS-EDIT'
      const replaced = await service.execute({
        action: 'docx.offline.executeAction',
        args: {
          transactionId,
          action: 'docx.offline.text.replaceByLocator',
          args: {
            locator: {
              paraId: target.paraId ?? undefined,
              paragraphIndex: target.paragraphIndex,
              range: { start: 0, end: 8 }
            },
            sourceText,
            replacementText
          }
        }
      })
      expect(replaced.status, replaced.summary).toBe('success')
      const committed = await service.execute({ action: 'docx.offline.commitTransaction', args: { transactionId } })
      expect(committed.status, committed.summary).toBe('success')

      const reopened = openDocx(new Uint8Array(fs.readFileSync(filePath)))
      const original = openDocx(new Uint8Array(fs.readFileSync(path.join(corpusDir as string, name))))
      const text = getPlainText(reopened).text
      expect(text.includes(replacementText)).toBe(true)
      expect(getPlainText(reopened).paragraphs.length).toBe(getPlainText(original).paragraphs.length)
      const before = validateDocx(original).filter((issue) => issue.level === 'error').length
      const after = validateDocx(reopened).filter((issue) => issue.level === 'error').length
      expect(after).toBeLessThanOrEqual(before)
    },
    120_000
  )
})
