/**
 * The selection of the capture overlay, in CSS pixels of the overlay page (which covers one display):
 * drawing it, moving it, pulling its edges and corners, and where the toolbar goes next to it.
 * Everything stays inside the page; the main process gets the selection as fractions of it.
 */
import type { ScreenshotRect } from '@shared/screenshot'

export interface Point {
  x: number
  y: number
}

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

export interface Size {
  width: number
  height: number
}

export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

export const HANDLES: readonly Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

/** A drag shorter than this (in either direction) is a click, not a selection. */
export const MIN_SELECTION = 4
/** How far from an edge or corner the pointer still grabs it. */
export const GRAB_DISTANCE = 6

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** The box spanned by two points, in any drag direction, kept inside the page. */
export function boxFromPoints(a: Point, b: Point, page: Size): Box {
  const left = clamp(Math.min(a.x, b.x), 0, page.width)
  const top = clamp(Math.min(a.y, b.y), 0, page.height)
  const right = clamp(Math.max(a.x, b.x), 0, page.width)
  const bottom = clamp(Math.max(a.y, b.y), 0, page.height)
  return { x: left, y: top, width: right - left, height: bottom - top }
}

export const isSelection = (box: Box | null): box is Box =>
  !!box && box.width >= MIN_SELECTION && box.height >= MIN_SELECTION

/** The box moved by (dx, dy), stopped at the page's edges without changing its size. */
export function moveBox(origin: Box, dx: number, dy: number, page: Size): Box {
  return {
    ...origin,
    x: clamp(origin.x + dx, 0, Math.max(0, page.width - origin.width)),
    y: clamp(origin.y + dy, 0, Math.max(0, page.height - origin.height))
  }
}

/** The box with the edges of `handle` moved by (dx, dy); pulling an edge past the opposite one flips it. */
export function resizeBox(origin: Box, handle: Handle, dx: number, dy: number, page: Size): Box {
  let left = origin.x
  let top = origin.y
  let right = origin.x + origin.width
  let bottom = origin.y + origin.height
  if (handle.includes('w')) left += dx
  if (handle.includes('e')) right += dx
  if (handle.includes('n')) top += dy
  if (handle.includes('s')) bottom += dy
  return boxFromPoints({ x: left, y: top }, { x: right, y: bottom }, page)
}

/** What the pointer is over: an edge or corner of the box, its inside, or outside of it. */
export function hitTest(box: Box | null, point: Point, grab: number = GRAB_DISTANCE): Handle | 'inside' | 'outside' {
  if (!box) return 'outside'
  const left = box.x
  const right = box.x + box.width
  const top = box.y
  const bottom = box.y + box.height
  const withinX = point.x >= left - grab && point.x <= right + grab
  const withinY = point.y >= top - grab && point.y <= bottom + grab
  if (!withinX || !withinY) return 'outside'

  const nearLeft = Math.abs(point.x - left) <= grab
  const nearRight = Math.abs(point.x - right) <= grab
  const nearTop = Math.abs(point.y - top) <= grab
  const nearBottom = Math.abs(point.y - bottom) <= grab
  const vertical = nearTop ? 'n' : nearBottom ? 's' : ''
  const horizontal = nearLeft ? 'w' : nearRight ? 'e' : ''
  if (vertical || horizontal) return `${vertical}${horizontal}` as Handle
  const inside = point.x > left && point.x < right && point.y > top && point.y < bottom
  return inside ? 'inside' : 'outside'
}

export const CURSORS: Record<Handle | 'inside' | 'outside', string> = {
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize',
  inside: 'move',
  outside: 'crosshair'
}

export type ToolbarSide = 'below' | 'above' | 'inside'

/**
 * Where the toolbar (with the hint line under it) goes: under the selection, right-aligned to it; above
 * it when there is no room below; inside its bottom edge when there is room on neither side.
 */
export function placeToolbar(box: Box, toolbar: Size, page: Size, gap = 8): Point & { side: ToolbarSide } {
  const x = clamp(box.x + box.width - toolbar.width, gap, Math.max(gap, page.width - toolbar.width - gap))
  const below = box.y + box.height + gap
  if (below + toolbar.height <= page.height - gap) return { x, y: below, side: 'below' }
  const above = box.y - gap - toolbar.height
  if (above >= gap) return { x, y: above, side: 'above' }
  const inside = clamp(
    box.y + box.height - gap - toolbar.height,
    gap,
    Math.max(gap, page.height - toolbar.height - gap)
  )
  return { x, y: inside, side: 'inside' }
}

/** Where the size label goes: just above the selection's top-left corner, or inside it at the top. */
export function placeSizeLabel(box: Box, labelHeight: number, gap = 6): Point {
  const above = box.y - labelHeight - gap
  return { x: box.x, y: above >= 0 ? above : box.y + gap }
}

/** The selection as fractions of the page, for the main process. */
export function toFractions(box: Box, page: Size): ScreenshotRect {
  const width = Math.max(1, page.width)
  const height = Math.max(1, page.height)
  return { x: box.x / width, y: box.y / height, width: box.width / width, height: box.height / height }
}

/** The selection's size in pixels of the captured picture, e.g. "1024 × 768". */
export function pixelSizeLabel(box: Box, page: Size, picture: Size): string {
  const width = Math.max(1, Math.round((box.width * picture.width) / Math.max(1, page.width)))
  const height = Math.max(1, Math.round((box.height * picture.height) / Math.max(1, page.height)))
  return `${width} × ${height}`
}
