import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWebContent, noContent } from '../fetch'

vi.mock('turndown', () => ({ default: vi.fn(() => ({ turndown: () => '# Test content' })) }))
vi.mock('@mozilla/readability', () => ({
  Readability: vi.fn(() => ({
    parse: () => ({ title: 'Test Article', content: '<p>Test content</p>', textContent: 'Test content' })
  }))
}))
vi.mock('@reduxjs/toolkit', () => ({ nanoid: () => 'test-id' }))

const fetchMock = vi.fn()
const openUrlInSearchWindow = vi.fn()
const page = () => ({ ok: true, status: 200, text: async () => '<html><body>Test content</body></html>' })

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal(
    'DOMParser',
    class {
      parseFromString() {
        return {}
      }
    }
  )
  Object.defineProperty(window, 'api', {
    value: { searchService: { openUrlInSearchWindow } },
    writable: true,
    configurable: true
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  fetchMock.mockReset()
  openUrlInSearchWindow.mockReset()
})

describe('reading one page', () => {
  it.each([
    ['markdown', '# Test content'],
    ['html', '<p>Test content</p>'],
    ['text', 'Test content']
  ] as const)('returns the article as %s', async (format, content) => {
    fetchMock.mockResolvedValueOnce(page())
    expect(await fetchWebContent('https://news.test/a', format)).toEqual({
      title: 'Test Article',
      url: 'https://news.test/a',
      content
    })
    expect(fetchMock).toHaveBeenCalledWith(
      'https://news.test/a',
      expect.objectContaining({ headers: expect.any(Object) })
    )
  })

  it('can load the page in a browser window instead', async () => {
    openUrlInSearchWindow.mockResolvedValueOnce('<html>x</html>')
    const viaWindow = await fetchWebContent('https://news.test/a', 'markdown', true)
    expect(viaWindow.content).toBe('# Test content')
    expect(openUrlInSearchWindow).toHaveBeenCalledWith('search-window-test-id', 'https://news.test/a')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns a placeholder for invalid URLs, HTTP errors and network failures', async () => {
    expect(await fetchWebContent('not-a-valid-url')).toEqual({
      title: 'not-a-valid-url',
      url: 'not-a-valid-url',
      content: noContent
    })
    expect((await fetchWebContent('ftp://example.com')).content).toBe(noContent)
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500 })
    expect((await fetchWebContent('https://news.test/a')).content).toBe(noContent)
    fetchMock.mockRejectedValueOnce(new Error('Network error'))
    expect((await fetchWebContent('https://news.test/a')).content).toBe(noContent)
  })

  it('rethrows aborts', async () => {
    fetchMock.mockRejectedValueOnce(new DOMException('Aborted', 'AbortError'))
    await expect(fetchWebContent('https://news.test/a')).rejects.toThrow(DOMException)
  })

  it('applies a 30 s timeout, combined with the caller signal when given', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    const any = vi.spyOn(AbortSignal, 'any')
    fetchMock.mockResolvedValue(page())

    await fetchWebContent('https://news.test/a')
    expect(timeout).toHaveBeenCalledWith(30000)
    expect(any).not.toHaveBeenCalled()

    const caller = new AbortController()
    await fetchWebContent('https://news.test/a', 'markdown', false, { signal: caller.signal })
    expect(any).toHaveBeenCalledTimes(1)
    expect(any.mock.calls[0][0]).toContain(caller.signal)
  })
})
