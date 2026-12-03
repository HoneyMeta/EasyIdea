/** Placement arithmetic for the floating windows (pure; screen lookups stay with the caller). */

export interface Point {
  x: number
  y: number
}

export interface Size {
  width: number
  height: number
}

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high)

/**
 * Move a window of `size` so it lies inside `area`. On an axis where the window is larger than the
 * area it is pinned to the area's start instead.
 */
export function keepInside(origin: Point, size: Size, area: Electron.Rectangle): Point {
  return {
    x: size.width <= area.width ? clamp(origin.x, area.x, area.x + area.width - size.width) : area.x,
    y: size.height <= area.height ? clamp(origin.y, area.y, area.y + area.height - size.height) : area.y
  }
}

/** Like keepInside but leaving `inset` pixels free on every side (the bubble never touches edges). */
export function keepInsideWithInset(origin: Point, size: Size, area: Electron.Rectangle, inset: number): Point {
  return {
    x: clamp(origin.x, area.x + inset, area.x + area.width - size.width - inset),
    y: clamp(origin.y, area.y + inset, area.y + area.height - size.height - inset)
  }
}

export function centeredIn(size: Size, area: Electron.Rectangle): Point {
  return {
    x: Math.round(area.x + (area.width - size.width) / 2),
    y: Math.round(area.y + (area.height - size.height) / 2)
  }
}

/** Bottom-right corner position, `margin` from the edges and lifted by `lift` above the bottom margin. */
export function bottomRight(size: Size, area: Electron.Rectangle, margin: number, lift = 0): Point {
  return {
    x: Math.round(area.x + area.width - size.width - margin),
    y: Math.round(area.y + area.height - size.height - margin - lift)
  }
}
