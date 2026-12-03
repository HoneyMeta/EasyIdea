/**
 * The references of the bundled sample project: the attached paper's extraction must be readable by the same
 * parser the app uses for PaddleOCR output, and no reference may ship text without the PDF it came from.
 */
import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it, vi } from 'vitest'

vi.mock('@renderer/services/LoggerService', () => ({
  loggerService: { withContext: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }
}))
vi.mock('@renderer/services/AuthService', () => ({ default: { authFetch: vi.fn() } }))
vi.mock('@renderer/services/CloudPdfParseConsent', () => ({ ensureCloudPdfParseConsent: vi.fn() }))

import { buildPaddlePreviewText, parsePaddleSemanticBlocks } from '../PaddleOcrOfficialService'
import type { ProjectBackupData } from '../ProjectExportService'
import { SAMPLE_PROJECT_BACKUP_FILE, SAMPLE_PROJECT_FILES_DIR, SAMPLE_PROJECT_ROOT_TOKEN } from '../sampleProjectBundle'

const bundleDir = path.resolve(__dirname, '../../../../../resources/sample-project')
const backup = JSON.parse(
  fs.readFileSync(path.join(bundleDir, SAMPLE_PROJECT_BACKUP_FILE), 'utf8')
) as ProjectBackupData
const onDisk = (stored: string) =>
  path.join(bundleDir, SAMPLE_PROJECT_FILES_DIR, stored.slice(SAMPLE_PROJECT_ROOT_TOKEN.length))

const withText = backup.references.filter((reference) => reference.parsedMarkdownPath || reference.parsedTextPath)

describe('sample project references', () => {
  it('ship extracted text only next to the PDF it was taken from', () => {
    expect(withText.length).toBeGreaterThan(0)
    for (const reference of withText) {
      expect(reference.pdfPath, reference.title).toBeTruthy()
      expect(fs.existsSync(onDisk(reference.pdfPath!))).toBe(true)
    }
  })

  it('name the source and the open licence of every attached PDF', () => {
    const readme = fs.readFileSync(path.join(bundleDir, SAMPLE_PROJECT_FILES_DIR, 'README.md'), 'utf8')
    const attached = backup.references.filter((reference) => reference.pdfPath)
    expect(attached.length).toBeGreaterThan(0)
    for (const reference of attached) {
      expect(readme).toContain(reference.sourceUrl!)
      expect(readme).toContain(reference.id)
      expect(reference.bibtex).toMatch(/CC BY 4\.0|CC0/)
    }
  })

  it.each(withText.map((reference) => [reference.title, reference] as const))(
    'the extraction of "%s" reads like PaddleOCR output',
    (_title, reference) => {
      const markdownFile = onDisk(reference.parsedMarkdownPath!)
      const markdown = fs.readFileSync(markdownFile, 'utf8')
      const blocks = parsePaddleSemanticBlocks(
        fs.readFileSync(path.join(path.dirname(markdownFile), 'result.jsonl'), 'utf8')
      )

      const labels = new Set(blocks.map((block) => block.label))
      for (const label of ['doc_title', 'paragraph_title', 'text', 'image', 'table']) expect(labels).toContain(label)
      expect(blocks.every((block) => block.rects.length > 0 && block.pageNumber > 0)).toBe(true)
      expect(blocks.filter((block) => block.label === 'doc_title')[0].text).toBe(reference.title)

      // every picture the markdown shows is in the bundle and listed on the reference
      const shown = [...markdown.matchAll(/<img src="([^"]+)"/g)].map((match) => match[1])
      const listed = JSON.parse(reference.imagePathsJson || '[]') as string[]
      expect(shown.length).toBe(reference.imageCount)
      expect(listed.map((stored) => path.basename(stored)).sort()).toEqual(
        shown.map((src) => path.basename(src)).sort()
      )
      for (const src of shown) expect(fs.existsSync(path.join(path.dirname(markdownFile), src))).toBe(true)

      // the stored preview is what the importer would have stored
      expect(reference.parsedText).toBe(buildPaddlePreviewText(markdown))
    }
  )
})
