import { afterEach, describe, expect, it, vi } from 'vitest'

import { lookupJournalHomepageFromOpenAlex } from '../journalOfficialSiteSearch'

function mockFetch(routes: Record<string, unknown>) {
  const fetchMock = vi.fn(async (url: string) => {
    const hit = Object.entries(routes).find(([prefix]) => url.startsWith(prefix))
    if (!hit) return { ok: false, json: async () => null }
    return { ok: true, json: async () => hit[1] }
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('lookupJournalHomepageFromOpenAlex', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('uses the ISSN record when an ISSN is given', async () => {
    const fetchMock = mockFetch({
      'https://api.openalex.org/sources/issn:0963-8695': {
        display_name: 'NDT & E International',
        homepage_url: 'https://www.journals.elsevier.com/ndt-and-e-international'
      }
    })
    const result = await lookupJournalHomepageFromOpenAlex('NDT & E International', '09638695')
    expect(fetchMock.mock.calls[0][0]).toContain('/sources/issn:0963-8695')
    expect(result?.url).toBe('https://www.journals.elsevier.com/ndt-and-e-international')
    expect(result?.host).toBe('www.journals.elsevier.com')
    expect(result?.score).toBe(100)
  })

  it('falls back to a name search but only accepts an exact title match', async () => {
    mockFetch({
      'https://api.openalex.org/sources?search=': {
        results: [
          { display_name: 'ISIJ International Letters', homepage_url: 'https://example.org/wrong' },
          { display_name: 'ISIJ International', homepage_url: 'https://www.jstage.jst.go.jp/browse/isijinternational' }
        ]
      }
    })
    const result = await lookupJournalHomepageFromOpenAlex('ISIJ International')
    expect(result?.url).toBe('https://www.jstage.jst.go.jp/browse/isijinternational')
  })

  it('returns null when nothing reliable is found or the request fails', async () => {
    mockFetch({
      'https://api.openalex.org/sources?search=': {
        results: [{ display_name: 'Other Journal', homepage_url: 'https://x.org' }]
      }
    })
    expect(await lookupJournalHomepageFromOpenAlex('Some Journal')).toBeNull()

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline')
      })
    )
    expect(await lookupJournalHomepageFromOpenAlex('Some Journal', '1234-5678')).toBeNull()
  })
})
