import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const reply = (body: unknown, init: { status?: number; statusText?: string; badJson?: boolean } = {}) => ({
  ok: (init.status ?? 200) < 400,
  status: init.status ?? 200,
  statusText: init.statusText ?? '',
  json: async () => {
    if (init.badJson) throw new SyntaxError('not json')
    return body
  }
})

const fetchMock = vi.fn()

async function load() {
  vi.resetModules()
  return import('../MarketplaceService')
}

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('fetchMarketplaceSkillsPage', () => {
  it('asks claude-plugins.dev for one page and reports whether more follow', async () => {
    const { fetchMarketplaceSkillsPage } = await load()
    fetchMock.mockResolvedValue(reply({ skills: [{ name: 'a', extra: 1 }, { name: 'b' }], total: 5 }))

    const page = await fetchMarketplaceSkillsPage({ query: 'pdf', limit: 2, offset: 2 })

    const url = new URL(fetchMock.mock.calls[0][0])
    expect(url.origin + url.pathname).toBe('https://claude-plugins.dev/api/skills')
    expect(Object.fromEntries(url.searchParams)).toEqual({ limit: '2', offset: '2', q: 'pdf' })
    expect(page).toEqual({ items: [{ name: 'a' }, { name: 'b' }], total: 5, limit: 2, offset: 2, hasMore: true })
  })

  it.each([
    [undefined, '100'],
    [0, '100'],
    [500, '100'],
    [-3, '1']
  ])('turns page size %s into %s and sends no query when there is none', async (limit, sent) => {
    const { fetchMarketplaceSkillsPage } = await load()
    fetchMock.mockResolvedValue(reply({ skills: [] }))
    await fetchMarketplaceSkillsPage({ limit })
    const url = new URL(fetchMock.mock.calls[0][0])
    expect(url.searchParams.get('limit')).toBe(sent)
    expect(url.searchParams.get('offset')).toBe('0')
    expect(url.searchParams.has('q')).toBe(false)
  })

  it('shares a running request and serves repeats from the cache until it expires', async () => {
    vi.useFakeTimers()
    const { fetchMarketplaceSkillsPage } = await load()
    fetchMock.mockResolvedValue(reply({ skills: [{ name: 'a' }], total: 1 }))

    const [first, second] = await Promise.all([
      fetchMarketplaceSkillsPage({ query: 'x' }),
      fetchMarketplaceSkillsPage({ query: 'x' })
    ])
    expect(second).toBe(first)
    await fetchMarketplaceSkillsPage({ query: 'x' })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // searches are kept for two minutes
    vi.advanceTimersByTime(2 * 60 * 1000 + 1)
    await fetchMarketplaceSkillsPage({ query: 'x' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('treats a reply of the wrong shape as an empty page', async () => {
    const { fetchMarketplaceSkillsPage } = await load()
    fetchMock.mockResolvedValue(reply({ plugins: [] }))
    expect(await fetchMarketplaceSkillsPage({})).toMatchObject({ items: [], total: 0, hasMore: false })
  })

  it.each([
    [reply({ message: 'rate limited' }, { status: 429 }), 'rate limited'],
    [reply({}, { status: 500, statusText: 'Server Error' }), 'HTTP 500: Server Error'],
    [reply(null, { status: 502, badJson: true }), 'Request failed']
  ])('throws the server message for a failed status (%#)', async (response, message) => {
    const { fetchMarketplaceSkillsPage } = await load()
    fetchMock.mockResolvedValue(response)
    await expect(fetchMarketplaceSkillsPage({})).rejects.toThrow(message)
  })

  it('gives up after a minute', async () => {
    vi.useFakeTimers()
    const { fetchMarketplaceSkillsPage } = await load()
    fetchMock.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))))
    )
    const pending = expect(fetchMarketplaceSkillsPage({})).rejects.toThrow('Request timeout')
    await vi.advanceTimersByTimeAsync(60 * 1000)
    await pending
  })
})
