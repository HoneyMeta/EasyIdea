import { describe, expect, it } from 'vitest'

import {
  boxFromPoints,
  hitTest,
  isSelection,
  moveBox,
  pixelSizeLabel,
  placeSizeLabel,
  placeToolbar,
  resizeBox,
  toFractions
} from '../selection'

const page = { width: 1512, height: 982 }

describe('boxFromPoints', () => {
  it('spans the two points in any drag direction', () => {
    const expected = { x: 100, y: 50, width: 300, height: 200 }
    expect(boxFromPoints({ x: 100, y: 50 }, { x: 400, y: 250 }, page)).toEqual(expected)
    expect(boxFromPoints({ x: 400, y: 250 }, { x: 100, y: 50 }, page)).toEqual(expected)
    expect(boxFromPoints({ x: 400, y: 50 }, { x: 100, y: 250 }, page)).toEqual(expected)
  })

  it('stops at the edges of the display', () => {
    expect(boxFromPoints({ x: 1400, y: 900 }, { x: 1700, y: 1200 }, page)).toEqual({
      x: 1400,
      y: 900,
      width: 112,
      height: 82
    })
    expect(boxFromPoints({ x: -20, y: -5 }, { x: 10, y: 10 }, page)).toEqual({ x: 0, y: 0, width: 10, height: 10 })
  })
})

describe('isSelection', () => {
  it('treats a tiny drag as a click', () => {
    expect(isSelection(null)).toBe(false)
    expect(isSelection({ x: 0, y: 0, width: 3, height: 100 })).toBe(false)
    expect(isSelection({ x: 0, y: 0, width: 4, height: 4 })).toBe(true)
  })
})

describe('moveBox', () => {
  it('moves without changing the size and stops at the edges', () => {
    const box = { x: 100, y: 100, width: 200, height: 100 }
    expect(moveBox(box, 50, -20, page)).toEqual({ x: 150, y: 80, width: 200, height: 100 })
    expect(moveBox(box, 5000, 5000, page)).toEqual({ x: 1312, y: 882, width: 200, height: 100 })
    expect(moveBox(box, -500, -500, page)).toEqual({ x: 0, y: 0, width: 200, height: 100 })
  })
})

describe('resizeBox', () => {
  const box = { x: 100, y: 100, width: 200, height: 100 }

  it('moves only the edges of the grabbed side or corner', () => {
    expect(resizeBox(box, 'e', 50, 999, page)).toEqual({ x: 100, y: 100, width: 250, height: 100 })
    expect(resizeBox(box, 'n', 999, -30, page)).toEqual({ x: 100, y: 70, width: 200, height: 130 })
    expect(resizeBox(box, 'sw', -20, 40, page)).toEqual({ x: 80, y: 100, width: 220, height: 140 })
  })

  it('flips when an edge is pulled past the opposite one', () => {
    expect(resizeBox(box, 'w', 260, 0, page)).toEqual({ x: 300, y: 100, width: 60, height: 100 })
  })

  it('stays on the display', () => {
    expect(resizeBox(box, 'se', 5000, 5000, page)).toEqual({ x: 100, y: 100, width: 1412, height: 882 })
  })
})

describe('hitTest', () => {
  const box = { x: 100, y: 100, width: 200, height: 100 }

  it('finds corners, edges, the inside and the outside', () => {
    expect(hitTest(box, { x: 101, y: 98 })).toBe('nw')
    expect(hitTest(box, { x: 304, y: 203 })).toBe('se')
    expect(hitTest(box, { x: 200, y: 100 })).toBe('n')
    expect(hitTest(box, { x: 297, y: 150 })).toBe('e')
    expect(hitTest(box, { x: 200, y: 150 })).toBe('inside')
    expect(hitTest(box, { x: 50, y: 150 })).toBe('outside')
    expect(hitTest(null, { x: 200, y: 150 })).toBe('outside')
  })
})

describe('placeToolbar', () => {
  const toolbar = { width: 320, height: 64 }

  it('goes under the selection, right-aligned to it', () => {
    expect(placeToolbar({ x: 400, y: 100, width: 400, height: 200 }, toolbar, page)).toEqual({
      x: 480,
      y: 308,
      side: 'below'
    })
  })

  it('flips above when there is no room below', () => {
    expect(placeToolbar({ x: 400, y: 600, width: 400, height: 350 }, toolbar, page)).toEqual({
      x: 480,
      y: 528,
      side: 'above'
    })
  })

  it('goes inside the bottom edge when there is room on neither side', () => {
    expect(placeToolbar({ x: 0, y: 0, width: 1512, height: 982 }, toolbar, page)).toEqual({
      x: 1184,
      y: 910,
      side: 'inside'
    })
  })

  it('stays on screen when the selection is at the left edge', () => {
    expect(placeToolbar({ x: 0, y: 100, width: 100, height: 100 }, toolbar, page).x).toBe(8)
  })
})

describe('placeSizeLabel', () => {
  it('sits above the top-left corner, or inside when the selection touches the top', () => {
    expect(placeSizeLabel({ x: 10, y: 100, width: 50, height: 50 }, 22)).toEqual({ x: 10, y: 72 })
    expect(placeSizeLabel({ x: 10, y: 5, width: 50, height: 50 }, 22)).toEqual({ x: 10, y: 11 })
  })
})

describe('fractions and pixel sizes', () => {
  it('reports the selection as fractions of the page, whatever the zoom', () => {
    expect(toFractions({ x: 378, y: 245.5, width: 756, height: 491 }, page)).toEqual({
      x: 0.25,
      y: 0.25,
      width: 0.5,
      height: 0.5
    })
  })

  it('labels the size in pixels of the captured picture (Retina: twice the page size)', () => {
    expect(pixelSizeLabel({ x: 0, y: 0, width: 400, height: 300 }, page, { width: 3024, height: 1964 })).toBe(
      '800 × 600'
    )
  })
})
