import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  exportResearchDocument,
  getResearchDocumentDir,
  normalizeResearchDocumentFormats,
  sanitizeFileStem
} from '../ResearchDocumentExportService'

describe('ResearchDocumentExportService', () => {
  const written: Record<string, string> = {}
  const docxCreate = vi.fn(async (request: { outputPath: string }) => ({
    success: true,
    outputPath: request.outputPath
  }))
  const printHTMLToPDF = vi.fn(async (request: { outputPath: string }) => ({ filePath: request.outputPath, size: 1 }))

  beforeEach(() => {
    ;(window as any).api = {
      file: {
        mkdir: vi.fn(async () => undefined),
        write: vi.fn(async (path: string, content: string) => {
          written[path] = content
        })
      },
      fs: { readText: vi.fn(async () => '<html><body>report</body></html>') },
      office: { docxCreate },
      webview: { printHTMLToPDF }
    }
  })

  afterEach(() => {
    vi.clearAllMocks()
    for (const key of Object.keys(written)) delete written[key]
  })

  it('keeps output folders out of the writing item namespace', () => {
    expect(getResearchDocumentDir('C:\\proj', 'response_letter')).toBe('C:\\proj\\papers\\review-response')
    expect(getResearchDocumentDir('/p', 'mock_review')).toBe('/p/papers/mock-review')
  })

  it('normalizes formats and file stems', () => {
    expect(normalizeResearchDocumentFormats('md, .PDF tex', [])).toEqual(['md', 'pdf', 'tex'])
    expect(normalizeResearchDocumentFormats(['xls'], ['md'])).toEqual(['md'])
    expect(sanitizeFileStem('Reviewer: 1/2 "draft"')).toBe('Reviewer-1-2-draft')
  })

  it('writes md/tex/docx/pdf into the kind folder', async () => {
    const result = await exportResearchDocument({
      projectDataPath: '/p',
      kind: 'mock_review',
      title: 'Mock review',
      markdown: '## Summary\n\n> quoted\n\nText 50%',
      formats: ['md', 'tex', 'docx', 'pdf'],
      fileStem: 'review'
    })
    expect(result.success).toBe(true)
    expect(result.errors).toEqual([])
    expect(written['/p/papers/mock-review/review.md']).toContain('# Mock review')
    expect(written['/p/papers/mock-review/review.tex']).toContain('Text 50\\%')
    expect(docxCreate.mock.calls[0][0]).toMatchObject({
      outputPath: '/p/papers/mock-review/review.docx',
      blocks: [
        { type: 'heading', level: 2, text: 'Summary' },
        { type: 'paragraph', quote: true, text: 'quoted' },
        { type: 'paragraph', text: 'Text 50%' }
      ]
    })
    expect(printHTMLToPDF.mock.calls[0][0].outputPath).toBe('/p/papers/mock-review/review.pdf')
  })

  it('converts an existing html report to pdf only', async () => {
    const result = await exportResearchDocument({
      projectDataPath: '/p',
      kind: 'presubmission_check',
      htmlPath: '/p/papers/presubmission-check/x/report.html',
      fileStem: 'report'
    })
    expect(Object.keys(result.files)).toEqual(['pdf'])
    expect(printHTMLToPDF.mock.calls[0][0]).toMatchObject({ html: '<html><body>report</body></html>' })
  })
})
