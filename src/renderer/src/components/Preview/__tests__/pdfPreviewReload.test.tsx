/**
 * Switching the UI language with a paper open used to read the PDF again and build a second viewer, which stayed at
 * "Loading PDF..."; the next switch threw inside the annotation plugin and left the whole window white.
 */
import type { PdfAnnotationObject, PdfDocumentObject, PdfErrorReason } from '@embedpdf/models'
import { PdfErrorCode, Task } from '@embedpdf/models'
import { AnnotationPlugin } from '@embedpdf/plugin-annotation'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const probe = vi.hoisted(() => ({ language: 'zh', mounts: 0, read: vi.fn<(path: string) => Promise<Uint8Array>>() }))

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  // like the real hook: a new `t` after a change of the language
  useTranslation: () => ({ t: translators[probe.language] })
}))
vi.mock('@embedpdf/engines/react', () => ({
  usePdfiumEngine: () => ({ engine: {}, isLoading: false, error: null })
}))
vi.mock('@embedpdf/core/react', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  EmbedPDF: function Viewer() {
    useEffect(() => void (probe.mounts += 1), [])
    return <div data-testid="viewer" />
  }
}))
vi.mock('../pdfFontFallback', () => ({
  arePdfFallbackFontsPreloaded: () => true,
  preloadPdfFallbackFonts: async () => undefined,
  PDF_FONT_FALLBACK: {}
}))

const translators: Record<string, (key: string) => string> = {
  zh: (key) => `zh:${key}`,
  en: (key) => `en:${key}`
}

import PdfPreview from '../EmbedPdfPreview'

// `memo` keeps the component from rendering for the same props; a new callback stands for the language change's render
const paper = (path: string) => <PdfPreview fileUrl={path} onPageClick={() => undefined} />

beforeEach(() => {
  probe.language = 'zh'
  probe.mounts = 0
  probe.read.mockReset()
  vi.stubGlobal('api', { fs: { read: probe.read } })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the PDF preview after a change of the UI language', () => {
  it('keeps the document and its viewer', async () => {
    probe.read.mockResolvedValue(new Uint8Array([37, 80, 68, 70]))
    const { rerender } = render(paper('C:/papers/a.pdf'))
    await screen.findByTestId('viewer')

    for (const language of ['en', 'zh']) {
      probe.language = language
      await act(async () => rerender(paper('C:/papers/a.pdf')))
    }
    expect(probe.read).toHaveBeenCalledTimes(1)
    expect(probe.mounts).toBe(1)

    await act(async () => rerender(paper('C:/papers/b.pdf')))
    await waitFor(() => expect(probe.read).toHaveBeenCalledTimes(2))
  })

  it('words a load failure in the new language without trying again', async () => {
    probe.read.mockRejectedValue(new Error('ENOENT: no such file'))
    const { rerender } = render(paper('C:/papers/gone.pdf'))
    await screen.findByText('zh:writing.pdf.openError.notFound (ENOENT: no such file)')

    probe.language = 'en'
    await act(async () => rerender(paper('C:/papers/gone.pdf')))
    expect(screen.getByText('en:writing.pdf.openError.notFound (ENOENT: no such file)')).toBeTruthy()
    expect(probe.read).toHaveBeenCalledTimes(1)
  })
})

describe('the annotation plugin (patches/@embedpdf__plugin-annotation)', () => {
  it('survives an engine that refuses to remove an annotation', async () => {
    const refused = new Task<boolean, PdfErrorReason>()
    refused.reject({ code: PdfErrorCode.DocNotOpen, message: 'document does not open' })
    const annotation = { id: 'h1', pageIndex: 0 } as PdfAnnotationObject
    const plugin = Object.assign(Object.create(AnnotationPlugin.prototype), {
      pendingContexts: new Map(),
      engine: { removePageAnnotation: () => refused },
      emitCommitEvents: vi.fn(),
      invalidateAnnotationAppearance: vi.fn(),
      dispatch: vi.fn()
    })
    const batch = {
      creations: [],
      updates: [],
      deletions: [{ uid: 'h1', ta: { object: annotation } }],
      committedUids: []
    }

    const commit = plugin.executeCommitBatch('paper', { pages: [{ index: 0 }] } as unknown as PdfDocumentObject, batch)
    await expect(commit.toPromise()).resolves.toBe(true)
  })
})
