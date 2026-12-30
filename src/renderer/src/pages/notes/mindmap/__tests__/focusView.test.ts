import { describe, expect, it } from 'vitest'

import { type Box, focusView } from '../focusView'

const box = (x: number, width = 150): Box => ({ x, y: 100, width, height: 30 })
/** the horizontal range (in map units) the view shows */
const shown = (view: { x: number; zoom: number }, width: number) => [
  view.x - width / 2 / view.zoom,
  view.x + width / 2 / view.zoom
]

describe('focusView', () => {
  it('keeps the root in view when the way to the node fits', () => {
    const root = box(0)
    const node = box(420)
    const view = focusView(node, root, 700, 1)
    const [left, right] = shown(view, 700)
    expect(view.zoom).toBe(1)
    expect(view.y).toBe(115)
    expect(left).toBeLessThan(root.x)
    expect(right).toBeGreaterThan(node.x + node.width)
  })

  it('zooms out a little for a deeper node, as long as it stays readable', () => {
    const node = box(650)
    const view = focusView(node, box(0), 700, 1)
    const [left, right] = shown(view, 700)
    expect(view.zoom).toBeGreaterThanOrEqual(0.7)
    expect(view.zoom).toBeLessThan(1)
    expect(left).toBeLessThan(0)
    expect(right).toBeGreaterThan(800)
  })

  it('centres on the node when the way is too long, or when the node is the root', () => {
    expect(focusView(box(2000), box(0), 700, 0.5)).toEqual({ x: 2075, y: 115, zoom: 0.9 })
    expect(focusView(box(0), box(0), 700, 1.4)).toEqual({ x: 75, y: 115, zoom: 1.4 })
    expect(focusView(box(10), undefined, 700, 1)).toEqual({ x: 85, y: 115, zoom: 1 })
  })
})
