import { describe, expect, it } from 'vitest'

import {
  captureGroups,
  cropRect,
  type DisplayGeometry,
  matchSource,
  normalizeRect,
  physicalSize,
  rectOnScreen
} from '../geometry'

const display = (id: number, x: number, y: number, width: number, height: number, scaleFactor: number) =>
  ({ id, bounds: { x, y, width, height }, scaleFactor }) satisfies DisplayGeometry

// A Retina laptop, a 4K monitor at 150 % to its left (negative x) and a 1080p monitor above (negative y).
const retina = display(1, 0, 0, 1512, 982, 2)
const left4k = display(2, -2560, 0, 2560, 1440, 1.5)
const above = display(3, 0, -1080, 1920, 1080, 1)

describe('physicalSize', () => {
  it('multiplies the DIP size by the scale factor', () => {
    expect(physicalSize(retina)).toEqual({ width: 3024, height: 1964 })
    expect(physicalSize(left4k)).toEqual({ width: 3840, height: 2160 })
    expect(physicalSize(above)).toEqual({ width: 1920, height: 1080 })
  })

  it('rounds fractional scale factors and never gives zero', () => {
    expect(physicalSize(display(4, 0, 0, 1367, 769, 1.25))).toEqual({ width: 1709, height: 961 })
    expect(physicalSize(display(5, 0, 0, 0, 0, 2))).toEqual({ width: 1, height: 1 })
  })
})

describe('captureGroups', () => {
  it('captures displays of the same physical size in one call', () => {
    const twin = display(6, 1512, 0, 1512, 982, 2)
    const groups = captureGroups([retina, left4k, twin, above])
    expect(groups).toEqual([
      { size: { width: 3024, height: 1964 }, displays: [retina, twin] },
      { size: { width: 3840, height: 2160 }, displays: [left4k] },
      { size: { width: 1920, height: 1080 }, displays: [above] }
    ])
  })

  it('keeps mixed densities with the same DIP size apart', () => {
    const lowDpi = display(7, 1512, 0, 1512, 982, 1)
    expect(captureGroups([retina, lowDpi]).map((group) => group.size)).toEqual([
      { width: 3024, height: 1964 },
      { width: 1512, height: 982 }
    ])
  })
})

describe('matchSource', () => {
  const all = [retina, left4k, above]

  it('picks the source with the display id', () => {
    const sources = [
      { display_id: '3', name: 'c' },
      { display_id: '1', name: 'a' },
      { display_id: '2', name: 'b' }
    ]
    expect(matchSource(left4k, all, sources)?.name).toBe('b')
    expect(matchSource(above, all, sources)?.name).toBe('c')
  })

  it('falls back to the position when the platform reports no ids', () => {
    const sources = [
      { display_id: '', name: 'a' },
      { display_id: '', name: 'b' },
      { display_id: '', name: 'c' }
    ]
    expect(matchSource(left4k, all, sources)?.name).toBe('b')
  })

  it('finds nothing rather than guessing when ids exist but none matches, or the counts differ', () => {
    expect(matchSource(retina, all, [{ display_id: '9' }, { display_id: '8' }, { display_id: '7' }])).toBeUndefined()
    expect(matchSource(retina, all, [{ display_id: '' }])).toBeUndefined()
  })
})

describe('cropRect', () => {
  it('turns fractions into physical pixels of a Retina picture (2x)', () => {
    // 100,50 → 400×300 DIP on a 1512×982 display
    const rect = { x: 100 / 1512, y: 50 / 982, width: 400 / 1512, height: 300 / 982 }
    expect(cropRect(rect, { width: 3024, height: 1964 })).toEqual({ x: 200, y: 100, width: 800, height: 600 })
  })

  it('works at 150 % on a display left of the primary one (the picture has no offset of its own)', () => {
    const rect = { x: 0.25, y: 0.5, width: 0.5, height: 0.25 }
    expect(cropRect(rect, { width: 3840, height: 2160 })).toEqual({ x: 960, y: 1080, width: 1920, height: 540 })
  })

  it('rounds both edges so neighbouring selections share their border', () => {
    const picture = { width: 1709, height: 961 }
    const leftHalf = cropRect({ x: 0, y: 0, width: 0.5, height: 1 }, picture)
    const rightHalf = cropRect({ x: 0.5, y: 0, width: 0.5, height: 1 }, picture)
    expect(leftHalf.x + leftHalf.width).toBe(rightHalf.x)
    expect(leftHalf.width + rightHalf.width).toBe(1709)
  })

  it('stays inside the picture and is at least one pixel', () => {
    expect(cropRect({ x: -0.2, y: 0.9, width: 2, height: 0.5 }, { width: 100, height: 100 })).toEqual({
      x: 0,
      y: 90,
      width: 100,
      height: 10
    })
    expect(cropRect({ x: 1, y: 1, width: 0, height: 0 }, { width: 100, height: 50 })).toEqual({
      x: 99,
      y: 49,
      width: 1,
      height: 1
    })
  })

  it('treats NaN as zero and clips infinite sizes', () => {
    expect(
      cropRect({ x: Number.NaN, y: 0, width: 0.5, height: Number.POSITIVE_INFINITY }, { width: 10, height: 10 })
    ).toEqual({ x: 0, y: 0, width: 5, height: 10 })
  })
})

describe('normalizeRect', () => {
  it('clips a selection to its display', () => {
    expect(normalizeRect({ x: 0.8, y: -0.1, width: 0.5, height: 0.3 })).toEqual({
      x: 0.8,
      y: 0,
      width: expect.closeTo(0.2, 10),
      height: expect.closeTo(0.2, 10)
    })
  })
})

describe('rectOnScreen', () => {
  it('places the selection in screen coordinates, negative offsets included', () => {
    expect(rectOnScreen({ x: 0.5, y: 0.5, width: 0.25, height: 0.25 }, left4k)).toEqual({
      x: -1280,
      y: 720,
      width: 640,
      height: 360
    })
    expect(rectOnScreen({ x: 0, y: 0, width: 1, height: 0.5 }, above)).toEqual({
      x: 0,
      y: -1080,
      width: 1920,
      height: 540
    })
  })
})
