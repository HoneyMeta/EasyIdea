import { beforeEach, describe, expect, it, vi } from 'vitest'

const captured = vi.hoisted(() => ({ calls: [] as Array<{ node: HTMLElement; options: Record<string, any> }> }))

vi.mock('html-to-image', () => ({
  toPng: vi.fn(async (node: HTMLElement, options: Record<string, any>) => {
    captured.calls.push({ node, options })
    return 'data:image/png;base64,AA=='
  })
}))

import { renderSlideToPngDataUrlForTest } from '../htmlDeckService'

beforeEach(() => {
  captured.calls.length = 0
})

describe('HTML deck PDF raster export', () => {
  it('draws the slide from an off-screen host without carrying the off-screen offset into the image', async () => {
    await renderSlideToPngDataUrlForTest('<div class="slide"><h1>PDF 页</h1></div>')

    const [{ node, options }] = captured.calls
    // the host itself stays out of sight while it is measured
    expect(node.style.position).toBe('fixed')
    expect(node.style.left).toBe('-10000px')
    // ...but the copy that becomes the PNG is put back at the origin, or the page comes out blank
    expect(options.style).toMatchObject({ position: 'static', left: '0px', top: '0px' })
    expect(node.isConnected).toBe(false)
  })
})
