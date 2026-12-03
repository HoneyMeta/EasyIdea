import { describe, expect, it } from 'vitest'

import {
  BROWSER_USER_AGENT,
  buildEuropePmcPdfUrls,
  buildOpenAlexWorkUrl,
  buildPdfCandidateList,
  buildPdfRequestHeaders,
  buildUnpaywallUrl,
  DEFAULT_PAPER_FETCH_CONTACT_EMAIL,
  deriveLandingPageUrl,
  deriveRefererForPdfUrl,
  extractOpenAlexCandidates,
  extractPmcId,
  extractUnpaywallCandidates,
  resolvePaperFetchContactEmail
} from '../paperFetchCandidates'

describe('paperFetchCandidates', () => {
  it('uses UNPAYWALL_EMAIL when valid and falls back to the product contact email', () => {
    expect(resolvePaperFetchContactEmail({ UNPAYWALL_EMAIL: 'lab@uni.edu' })).toBe('lab@uni.edu')
    expect(resolvePaperFetchContactEmail({ UNPAYWALL_EMAIL: 'not-an-email' })).toBe(DEFAULT_PAPER_FETCH_CONTACT_EMAIL)
    expect(resolvePaperFetchContactEmail({})).toBe(DEFAULT_PAPER_FETCH_CONTACT_EMAIL)
  })

  it('builds Unpaywall and OpenAlex lookup URLs with an encoded DOI', () => {
    expect(buildUnpaywallUrl('10.3390/s23010001', 'a@b.org')).toBe(
      'https://api.unpaywall.org/v2/10.3390%2Fs23010001?email=a%40b.org'
    )
    expect(buildOpenAlexWorkUrl('10.3390/s23010001', 'a@b.org')).toBe(
      'https://api.openalex.org/works/doi:10.3390%2Fs23010001?mailto=a%40b.org'
    )
  })

  it('extracts PMCIDs from NCBI/Europe PMC URLs and bare OpenAlex ids', () => {
    expect(extractPmcId('https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7105373/pdf/')).toBe('PMC7105373')
    expect(extractPmcId('https://pmc.ncbi.nlm.nih.gov/articles/PMC9912345/')).toBe('PMC9912345')
    expect(extractPmcId('https://www.ncbi.nlm.nih.gov/pmc/articles/7105373')).toBe('PMC7105373')
    expect(extractPmcId('https://www.mdpi.com/1424-8220/23/1/1/pdf')).toBe('')
    expect(buildEuropePmcPdfUrls('PMC7105373')).toEqual([
      'https://europepmc.org/backend/ptpmcrender.fcgi?accid=PMC7105373&blobtype=pdf',
      'https://europepmc.org/articles/PMC7105373?pdf=render'
    ])
  })

  it('puts Europe PMC first and keeps the NCBI link as a last resort', () => {
    expect(
      buildPdfCandidateList({
        urls: [
          'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7105373/pdf/',
          'https://www.mdpi.com/1424-8220/23/1/1/pdf',
          'https://www.mdpi.com/1424-8220/23/1/1/pdf',
          '',
          'ftp://example.org/x.pdf'
        ]
      })
    ).toEqual([
      'https://europepmc.org/backend/ptpmcrender.fcgi?accid=PMC7105373&blobtype=pdf',
      'https://europepmc.org/articles/PMC7105373?pdf=render',
      'https://www.mdpi.com/1424-8220/23/1/1/pdf',
      'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7105373/pdf/'
    ])
    expect(buildPdfCandidateList({ urls: ['https://arxiv.org/pdf/2401.00001.pdf'] })).toEqual([
      'https://arxiv.org/pdf/2401.00001.pdf'
    ])
  })

  it('collects every OA location from Unpaywall', () => {
    const result = extractUnpaywallCandidates({
      best_oa_location: {
        url_for_pdf: 'https://www.mdpi.com/1424-8220/23/1/1/pdf?version=1',
        url_for_landing_page: 'https://www.mdpi.com/1424-8220/23/1/1'
      },
      oa_locations: [
        { url_for_pdf: 'https://www.mdpi.com/1424-8220/23/1/1/pdf?version=1' },
        { url_for_pdf: null, url_for_landing_page: 'https://europepmc.org/articles/PMC9824512' }
      ]
    })
    expect(result.pdfUrls).toEqual(['https://www.mdpi.com/1424-8220/23/1/1/pdf?version=1'])
    expect(result.landingPageUrls).toEqual([
      'https://www.mdpi.com/1424-8220/23/1/1',
      'https://europepmc.org/articles/PMC9824512'
    ])
    expect(result.pmcId).toBe('PMC9824512')
    expect(extractUnpaywallCandidates(null).pdfUrls).toEqual([])
  })

  it('collects OA pdf urls and the PMCID from OpenAlex', () => {
    const result = extractOpenAlexCandidates({
      ids: { pmcid: 'https://www.ncbi.nlm.nih.gov/pmc/articles/7105373' },
      best_oa_location: { is_oa: true, pdf_url: 'https://journals.plos.org/plosone/article/file?id=x&type=printable' },
      primary_location: { is_oa: false, pdf_url: 'https://paywalled.example/x.pdf' },
      locations: [{ is_oa: true, pdf_url: null, landing_page_url: 'https://doi.org/10.1371/x' }],
      open_access: { oa_url: 'https://repo.example/x.pdf' }
    })
    expect(result.pdfUrls).toEqual([
      'https://journals.plos.org/plosone/article/file?id=x&type=printable',
      'https://repo.example/x.pdf'
    ])
    expect(result.landingPageUrls).toEqual(['https://doi.org/10.1371/x'])
    expect(result.pmcId).toBe('PMC7105373')
  })

  it('derives a publisher Referer for PDF links', () => {
    expect(deriveRefererForPdfUrl('https://www.mdpi.com/1424-8220/23/1/1/pdf')).toBe(
      'https://www.mdpi.com/1424-8220/23/1/1'
    )
    expect(deriveRefererForPdfUrl('https://arxiv.org/pdf/2401.00001.pdf')).toBe('https://arxiv.org/abs/2401.00001')
    expect(deriveRefererForPdfUrl('https://europepmc.org/backend/ptpmcrender.fcgi?accid=PMC7105373&blobtype=pdf')).toBe(
      'https://europepmc.org/article/PMC/PMC7105373'
    )
    expect(deriveRefererForPdfUrl('https://cdn.example.org/x.pdf', 'https://cdn.example.org/article/1')).toBe(
      'https://cdn.example.org/article/1'
    )
    expect(deriveRefererForPdfUrl('https://cdn.example.org/x.pdf', 'https://doi.org/10.1/x')).toBe(
      'https://cdn.example.org/'
    )
  })

  it('sends browser-like headers for direct PDF downloads', () => {
    const headers = buildPdfRequestHeaders('https://www.mdpi.com/1424-8220/23/1/1/pdf')
    expect(headers['User-Agent']).toBe(BROWSER_USER_AGENT)
    expect(headers.Accept).toContain('application/pdf')
    expect(headers.Referer).toBe('https://www.mdpi.com/1424-8220/23/1/1')
  })

  it('derives the landing page from the source URL or DOI', () => {
    expect(deriveLandingPageUrl({ sourceUrl: 'https://www.mdpi.com/1424-8220/23/1/1', doi: '10.3390/x' })).toBe(
      'https://www.mdpi.com/1424-8220/23/1/1'
    )
    expect(deriveLandingPageUrl({ sourceUrl: 'https://www.mdpi.com/1424-8220/23/1/1/a.pdf', doi: '10.3390/x' })).toBe(
      'https://doi.org/10.3390/x'
    )
    expect(deriveLandingPageUrl({ pdfUrl: 'https://www.mdpi.com/1424-8220/23/1/1/pdf' })).toBe(
      'https://www.mdpi.com/1424-8220/23/1/1'
    )
    expect(deriveLandingPageUrl({})).toBe('')
  })
})
