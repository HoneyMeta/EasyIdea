import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ get: vi.fn(), isCancel: vi.fn((error: any) => !!error?.__cancel) }))
vi.mock('axios', () => ({ default: http }))

import { useMetaDataParser } from '../useMetaDataParser'

const PROPS = ['og:title', 'og:image', 'description'] as const
const page = `<html><head>
  <meta property="og:title" content="Title">
  <meta name="description" content="About">
  <meta property="og:site_name" content="Ignored">
  <meta charset="utf-8">
</head></html>`

beforeEach(() => {
  http.get.mockReset()
})

describe('useMetaDataParser', () => {
  it('waits for parseMetadata, then reads the requested meta tags of the page', async () => {
    http.get.mockResolvedValue({ data: page })
    const { result } = renderHook(() => useMetaDataParser('https://site', PROPS))
    expect(result.current).toMatchObject({ metadata: {}, isLoading: true, error: null })
    expect(http.get).not.toHaveBeenCalled()

    await act(() => result.current.parseMetadata())
    const [url, options] = http.get.mock.calls[0]
    expect(url).toBe('https://site')
    expect(options.timeout).toBe(5000)
    expect(options.signal).toBeInstanceOf(AbortSignal)
    expect(result.current).toMatchObject({
      metadata: { 'og:title': 'Title', description: 'About' },
      isLoading: false,
      error: null
    })

    await act(() => result.current.parseMetadata())
    expect(http.get).toHaveBeenCalledTimes(1)
  })

  it('uses the given timeout and does nothing without a link', async () => {
    http.get.mockResolvedValue({ data: '' })
    const { result } = renderHook(() => useMetaDataParser('https://site', PROPS, { timeout: 900 }))
    await act(() => result.current.parseMetadata())
    expect(http.get.mock.calls[0][1].timeout).toBe(900)

    const empty = renderHook(() => useMetaDataParser('', PROPS))
    await act(() => empty.result.current.parseMetadata())
    expect(http.get).toHaveBeenCalledTimes(1)
    expect(empty.result.current.isLoading).toBe(true)
  })

  it('reports failures but not cancellations', async () => {
    http.get.mockRejectedValueOnce(new Error('offline'))
    const failing = renderHook(() => useMetaDataParser('https://a', PROPS))
    await act(() => failing.result.current.parseMetadata())
    expect(failing.result.current.error?.message).toBe('offline')
    expect(failing.result.current.isLoading).toBe(false)

    http.get.mockRejectedValueOnce('weird')
    const odd = renderHook(() => useMetaDataParser('https://b', PROPS))
    await act(() => odd.result.current.parseMetadata())
    expect(odd.result.current.error?.message).toBe('Failed to fetch HTML')

    http.get.mockRejectedValueOnce({ __cancel: true })
    const cancelled = renderHook(() => useMetaDataParser('https://c', PROPS))
    await act(() => cancelled.result.current.parseMetadata())
    expect(cancelled.result.current.error).toBeNull()
    expect(cancelled.result.current.isLoading).toBe(false)

    http.get.mockRejectedValueOnce(Object.assign(new Error('stop'), { name: 'AbortError' }))
    const aborted = renderHook(() => useMetaDataParser('https://d', PROPS))
    await act(() => aborted.result.current.parseMetadata())
    expect(aborted.result.current.error).toBeNull()
  })

  it('aborts a request still running when unmounted', async () => {
    let signal: AbortSignal | undefined
    http.get.mockImplementation((_url: string, options: { signal: AbortSignal }) => {
      signal = options.signal
      return new Promise(() => {})
    })
    const { result, unmount } = renderHook(() => useMetaDataParser('https://slow', PROPS))
    act(() => {
      void result.current.parseMetadata()
    })
    expect(signal?.aborted).toBe(false)
    unmount()
    expect(signal?.aborted).toBe(true)
  })
})
