import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { download } from '../download'

vi.mock('@renderer/i18n', () => ({
  default: { t: (key: string) => (key === 'message.download.failed' ? '下载失败' : key) }
}))

const NOW = 1_700_000_000_000
const links: { href: string; download: string; click: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn> }[] =
  []
const toast = { error: vi.fn() }
const fetchMock = vi.fn()

/** Lets the fetch chain of a network download finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 10))
const lastLink = () => links[links.length - 1]
const okResponse = (headers: Record<string, string> = {}) => ({
  ok: true,
  headers: new Headers(headers),
  blob: async () => new Blob(['x'])
})

beforeEach(() => {
  links.length = 0
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  vi.spyOn(document, 'createElement').mockImplementation((() => {
    const link = { href: '', download: '', click: vi.fn(), remove: vi.fn() }
    links.push(link)
    return link
  }) as unknown as typeof document.createElement)
  vi.spyOn(document.body, 'appendChild').mockImplementation((node) => node)
  Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:object-url'), revokeObjectURL: vi.fn() })
  Object.defineProperty(window, 'toast', { value: toast, writable: true, configurable: true })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  fetchMock.mockReset()
  toast.error.mockReset()
})

describe('direct downloads', () => {
  it('clicks a link for local files with the given or derived name', () => {
    download('file:///tmp/docs/document.pdf', 'test.pdf')
    expect(lastLink()).toMatchObject({ href: 'file:///tmp/docs/document.pdf', download: 'test.pdf' })
    expect(lastLink().click).toHaveBeenCalled()

    download('file:///home/me/report.pdf')
    expect(lastLink().download).toBe('report.pdf')
    download('file:///path/to/%E6%96%87%E6%A1%A3.pdf')
    expect(lastLink().download).toBe('文档.pdf')
  })

  it('names object URLs and image data URLs with a timestamp', () => {
    download('blob:app://local/abc')
    expect(lastLink()).toMatchObject({ href: 'blob:app://local/abc', download: `${NOW}_diagram.svg` })
    download('data:image/png;base64,iVBORw0KGgo')
    expect(lastLink().download).toBe(`${NOW}_download.png`)
    download('data:image/jpeg;base64,abc')
    expect(lastLink().download).toBe(`${NOW}_download.jpg`)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('fetches other data URLs instead of linking them', async () => {
    fetchMock.mockResolvedValueOnce(okResponse({ 'Content-Type': 'application/pdf' }))
    download('data:application/pdf;base64,QUJD')
    await settle()
    expect(fetchMock).toHaveBeenCalled()
  })
})

describe('network downloads', () => {
  it('downloads through an object URL', async () => {
    fetchMock.mockResolvedValue(okResponse())
    download('https://cdn.test/file.pdf', 'custom.pdf')
    await settle()
    expect(fetchMock).toHaveBeenCalledWith('https://cdn.test/file.pdf')
    expect(URL.createObjectURL).toHaveBeenCalledWith(expect.any(Blob))
    expect(lastLink()).toMatchObject({ href: 'blob:object-url', download: 'custom.pdf' })
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:object-url')
  })

  it('prefers the URL file name, then Content-Disposition, then adds a Content-Type extension', async () => {
    fetchMock.mockResolvedValue(okResponse({ 'Content-Disposition': 'attachment; filename="server-file.pdf"' }))
    download('https://cdn.test/files/document.docx')
    await settle()
    expect(lastLink().download).toBe(`${NOW}_document.docx`)

    fetchMock.mockResolvedValue(okResponse({ 'Content-Type': 'application/pdf' }))
    download('https://cdn.test/download')
    await settle()
    expect(lastLink().download).toBe(`${NOW}_download.pdf`)

    fetchMock.mockResolvedValue(okResponse())
    download('https://cdn.test/file.pdf')
    await settle()
    expect(lastLink().download).toBe(`${NOW}_file.pdf`)
  })

  it('reports failures as a toast instead of throwing', async () => {
    fetchMock.mockRejectedValueOnce(new Error('Network error'))
    expect(() => download('https://cdn.test/file.pdf')).not.toThrow()
    await settle()
    expect(toast.error).toHaveBeenCalledWith('下载失败：Network error')

    fetchMock.mockRejectedValueOnce(new Error(''))
    download('https://cdn.test/file.pdf')
    await settle()
    expect(toast.error).toHaveBeenLastCalledWith('下载失败')

    fetchMock.mockResolvedValueOnce({ ok: false, status: 404 })
    expect(() => download('https://cdn.test/file.pdf')).not.toThrow()
    await settle()
    expect(toast.error).toHaveBeenCalledTimes(3)
  })
})
