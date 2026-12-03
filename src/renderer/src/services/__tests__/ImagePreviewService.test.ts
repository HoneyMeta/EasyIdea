import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ImagePreviewService } from '../ImagePreviewService'

const doubles = vi.hoisted(() => ({
  toPng: vi.fn(),
  toSvg: vi.fn(),
  shown: [] as Array<{ render: () => any; key: string }>,
  hide: vi.fn(),
  createUrl: vi.fn(() => 'blob:preview'),
  revokeUrl: vi.fn()
}))

vi.mock('@renderer/utils/image', () => ({ svgToPngBlob: doubles.toPng, svgToSvgBlob: doubles.toSvg }))
vi.mock('@renderer/components/TopView', () => ({
  TopView: { show: (render: () => any, key: string) => doubles.shown.push({ render, key }), hide: doubles.hide }
}))
vi.mock('@renderer/components/ImageViewer', () => ({ default: () => null }))

Object.assign(URL, { createObjectURL: doubles.createUrl, revokeObjectURL: doubles.revokeUrl })

const svg = () => document.createElementNS('http://www.w3.org/2000/svg', 'svg')
/** Props of the image viewer element the last preview rendered. */
const lastViewerProps = () => doubles.shown.at(-1)!.render().props

beforeEach(() => {
  vi.clearAllMocks()
  doubles.shown.length = 0
  doubles.toPng.mockResolvedValue(new Blob(['png']))
  doubles.toSvg.mockReturnValue(new Blob(['svg']))
})

describe('ImagePreviewService.show', () => {
  it('renders an SVG element to PNG at scale 3 by default and previews the blob', async () => {
    const element = svg()
    await ImagePreviewService.show(element)
    expect(doubles.toPng).toHaveBeenCalledWith(element, 3)
    expect(doubles.shown[0].key).toBe('image-preview')
    expect(lastViewerProps()).toMatchObject({
      src: 'blob:preview',
      style: { display: 'none' },
      preview: { visible: true }
    })
  })

  it('passes the scale and background colour on', async () => {
    const element = svg()
    await ImagePreviewService.show(element, { format: 'png', scale: 4, backgroundColor: 'rgb(15, 23, 42)' })
    expect(doubles.toPng).toHaveBeenCalledWith(element, 4, { backgroundColor: 'rgb(15, 23, 42)' })
  })

  it('keeps an SVG element as SVG when asked', async () => {
    const element = svg()
    await ImagePreviewService.show(element, { format: 'svg' })
    expect(doubles.toSvg).toHaveBeenCalledWith(element)
    expect(doubles.toPng).not.toHaveBeenCalled()
  })

  it.each([
    ['a URL', 'https://example.com/a.png', 'https://example.com/a.png'],
    [
      'an <img>',
      Object.assign(document.createElement('img'), { src: 'https://example.com/b.png' }),
      'https://example.com/b.png'
    ]
  ])('shows %s as it is', async (_label, source, src) => {
    await ImagePreviewService.show(source)
    expect(doubles.createUrl).not.toHaveBeenCalled()
    expect(lastViewerProps().src).toBe(src)
  })

  it('previews image data through a blob URL and revokes it on close', async () => {
    const data = new Blob(['x'], { type: 'image/png' })
    await ImagePreviewService.show(data)
    expect(doubles.createUrl).toHaveBeenCalledWith(data)

    lastViewerProps().preview.onVisibleChange(false)
    expect(doubles.revokeUrl).toHaveBeenCalledWith('blob:preview')
    expect(doubles.hide).toHaveBeenCalledWith('image-preview')
  })

  it('does not revoke a URL it did not create', async () => {
    await ImagePreviewService.show('https://example.com/a.png')
    lastViewerProps().preview.onVisibleChange(false)
    expect(doubles.revokeUrl).not.toHaveBeenCalled()
    expect(doubles.hide).toHaveBeenCalled()
  })

  it('rejects other input', async () => {
    await expect(ImagePreviewService.show({ nope: true } as never)).rejects.toThrow('Unsupported input type')
  })
})
