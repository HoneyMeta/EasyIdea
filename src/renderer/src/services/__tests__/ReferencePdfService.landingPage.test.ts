import { describe, expect, it, vi } from 'vitest'

vi.mock('@renderer/databases', () => ({ db: {} }))
vi.mock('@renderer/services/ReferenceImportService', () => ({
  attachPdfToReference: vi.fn(),
  parsePdfAndUpdateReference: vi.fn()
}))

import { buildReferenceLandingPageUrl, buildReferencePdfVerificationUrls } from '../ReferencePdfService'

describe('buildReferenceLandingPageUrl', () => {
  it('prefers the landing page found during fetch, then the source page, then the DOI', () => {
    expect(
      buildReferenceLandingPageUrl(
        { doi: '10.3390/x', sourceUrl: 'https://example.org/a' },
        { landingPageUrl: 'https://www.mdpi.com/1424-8220/23/1/1' }
      )
    ).toBe('https://www.mdpi.com/1424-8220/23/1/1')
    expect(buildReferenceLandingPageUrl({ doi: '10.3390/x', sourceUrl: 'https://example.org/a' })).toBe(
      'https://example.org/a'
    )
    expect(buildReferenceLandingPageUrl({ doi: 'https://doi.org/10.3390/X', sourceUrl: 'https://e.org/a.pdf' })).toBe(
      'https://doi.org/10.3390/x'
    )
    expect(buildReferenceLandingPageUrl({ doi: '', sourceUrl: '' })).toBe('')
    expect(buildReferenceLandingPageUrl(null)).toBe('')
  })

  it('lists the fetch landing page first among verification URLs', () => {
    const urls = buildReferencePdfVerificationUrls({
      reference: { title: 'Paper', doi: '10.3390/x', sourceUrl: '' },
      result: {
        fetchResult: { success: false, landingPageUrl: 'https://www.mdpi.com/1424-8220/23/1/1' }
      }
    })
    expect(urls[0]).toEqual({
      kind: 'landing_page',
      label: '文章页（可手动下载 PDF）',
      url: 'https://www.mdpi.com/1424-8220/23/1/1'
    })
    expect(urls[1]?.kind).toBe('doi')
  })
})
