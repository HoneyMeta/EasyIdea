import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { convertImageToPng, convertToBase64, makeSvgSizeAdaptive, svgToSvgBlob } from '../image'

vi.mock('html-to-image', () => ({ toCanvas: vi.fn() }))

const svgFrom = (markup: string): SVGElement => {
  const host = document.createElement('div')
  host.innerHTML = markup
  return host.querySelector('svg') as SVGElement
}

describe('file to data URL', () => {
  it('reads a file as a data: URL', async () => {
    const encoded = await convertToBase64(new File(['hello'], 'hello.txt', { type: 'text/plain' }))
    expect(typeof encoded).toBe('string')
    expect(encoded).toMatch(/^data:/)
  })
})

describe('adaptive inline SVG', () => {
  beforeEach(() => {
    // jsdom cannot lay out the off-screen measuring container; the size comes from the spy below.
    vi.spyOn(document.body, 'appendChild').mockImplementation(() => ({}) as Node)
    vi.spyOn(document.body, 'removeChild').mockImplementation(() => ({}) as Node)
  })
  afterEach(() => vi.restoreAllMocks())

  const measuring = (width: number, height: number) =>
    vi.spyOn(SVGElement.prototype, 'getBoundingClientRect').mockReturnValue({ width, height } as DOMRect)

  it('derives a viewBox and width cap from the measured size', () => {
    const measure = measuring(133, 106)
    const svg = makeSvgSizeAdaptive(svgFrom('<svg width="100pt" height="80pt"></svg>')) as SVGElement
    expect(measure).toHaveBeenCalled()
    expect(svg.getAttribute('viewBox')).toBe('0 0 133 106')
    expect(svg.style.maxWidth).toBe('133px')
    expect(svg.getAttribute('width')).toBe('100%')
    expect(svg.hasAttribute('height')).toBe(false)
  })

  it('keeps an existing viewBox and caps at the declared width', () => {
    const measure = measuring(1, 1)
    const svg = makeSvgSizeAdaptive(
      svgFrom('<svg viewBox="0 0 50 50" width="100pt" height="80pt" preserveAspectRatio="none"></svg>')
    ) as SVGElement
    expect(measure).not.toHaveBeenCalled()
    expect(svg.getAttribute('viewBox')).toBe('0 0 50 50')
    expect(svg.style.maxWidth).toBe('100pt')
    expect(svg.hasAttribute('preserveAspectRatio')).toBe(false)
  })

  it('falls back to the declared width when measuring yields nothing', () => {
    measuring(0, 0)
    const svg = makeSvgSizeAdaptive(svgFrom('<svg width="100pt" height="80pt"></svg>')) as SVGElement
    expect(svg.hasAttribute('viewBox')).toBe(false)
    expect(svg.style.maxWidth).toBe('100pt')
    expect(svg.getAttribute('width')).toBe('100%')
  })

  it('does not override an explicit max-width and ignores non-SVG elements', () => {
    const svg = makeSvgSizeAdaptive(
      svgFrom('<svg viewBox="0 0 5 5" width="9" style="max-width: 3px"></svg>')
    ) as SVGElement
    expect(svg.style.maxWidth).toBe('3px')
    const div = document.createElement('div')
    const before = div.outerHTML
    expect(makeSvgSizeAdaptive(div).outerHTML).toBe(before)
  })
})

describe('SVG and PNG blobs', () => {
  it('serialises an SVG element', async () => {
    const blob = svgToSvgBlob(svgFrom('<svg viewBox="0 0 1 1"><rect width="1" height="1"/></svg>'))
    expect(blob.type).toBe('image/svg+xml')
    expect(blob.size).toBeGreaterThan(0)
  })

  it('returns PNG blobs unchanged', async () => {
    const png = new Blob(['x'], { type: 'image/png' })
    expect(await convertImageToPng(png)).toBe(png)
  })
})
