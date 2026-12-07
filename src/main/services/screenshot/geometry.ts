/**
 * Pixel arithmetic of a capture: how big each display's picture is in physical pixels, which
 * desktopCapturer source shows which display, and which pixels a selection covers.
 *
 * Display bounds are in DIP and may start at negative coordinates (a monitor left of or above the
 * primary one); every display has its own scale factor. The overlay reports a selection as fractions
 * of its display, so neither the zoom of the overlay page nor the display's density enters here.
 */
import type { ScreenshotRect } from '@shared/screenshot'

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface PixelSize {
  width: number
  height: number
}

/** The fields of an Electron Display used here. */
export interface DisplayGeometry {
  id: number
  bounds: Rect
  scaleFactor: number
}

/** The fields of a desktopCapturer source used here. */
export interface ScreenSource {
  display_id: string
}

/** The display's size in physical pixels (DIP size times scale factor). */
export function physicalSize(display: DisplayGeometry): PixelSize {
  return {
    width: Math.max(1, Math.round(display.bounds.width * display.scaleFactor)),
    height: Math.max(1, Math.round(display.bounds.height * display.scaleFactor))
  }
}

/**
 * desktopCapturer scales every source to one thumbnail size per call, so displays are grouped by their
 * physical size: one call per group captures each display at full resolution, also with mixed densities.
 */
export function captureGroups<D extends DisplayGeometry>(displays: D[]): Array<{ size: PixelSize; displays: D[] }> {
  const groups: Array<{ size: PixelSize; displays: D[] }> = []
  for (const display of displays) {
    const size = physicalSize(display)
    const group = groups.find((known) => known.size.width === size.width && known.size.height === size.height)
    if (group) group.displays.push(display)
    else groups.push({ size, displays: [display] })
  }
  return groups
}

/**
 * The source showing `display`: the one with its display id; when the platform reports no ids (some
 * Linux setups) and there is one source per display, the one at the display's position in the list.
 */
export function matchSource<S extends ScreenSource>(
  display: DisplayGeometry,
  allDisplays: DisplayGeometry[],
  sources: S[]
): S | undefined {
  const byId = sources.find((source) => source.display_id === String(display.id))
  if (byId) return byId
  if (sources.some((source) => source.display_id) || sources.length !== allDisplays.length) return undefined
  const index = allDisplays.findIndex((candidate) => candidate.id === display.id)
  return index >= 0 ? sources[index] : undefined
}

/** Anything that is not a number (it comes over IPC) counts as zero; infinities are clipped later. */
const numberOrZero = (value: unknown) => (typeof value === 'number' && !Number.isNaN(value) ? value : 0)
const clamp01 = (value: number) => Math.min(1, Math.max(0, numberOrZero(value)))

/** A selection kept inside its display (fractions between 0 and 1, never negative in size). */
export function normalizeRect(rect: ScreenshotRect): ScreenshotRect {
  const x = numberOrZero(rect.x)
  const y = numberOrZero(rect.y)
  const left = clamp01(x)
  const top = clamp01(y)
  const right = clamp01(x + Math.max(0, numberOrZero(rect.width)))
  const bottom = clamp01(y + Math.max(0, numberOrZero(rect.height)))
  return { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) }
}

/**
 * The pixels of a picture of `image` size that the selection covers. Both edges are rounded on their own,
 * so adjacent selections share their border pixel instead of drifting apart; the result is at least 1×1
 * and inside the picture.
 */
export function cropRect(rect: ScreenshotRect, image: PixelSize): Rect {
  const inside = normalizeRect(rect)
  const left = Math.min(image.width - 1, Math.round(inside.x * image.width))
  const top = Math.min(image.height - 1, Math.round(inside.y * image.height))
  const right = Math.min(image.width, Math.max(left + 1, Math.round((inside.x + inside.width) * image.width)))
  const bottom = Math.min(image.height, Math.max(top + 1, Math.round((inside.y + inside.height) * image.height)))
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/** The selection in screen coordinates (DIP), for placing things next to it. */
export function rectOnScreen(rect: ScreenshotRect, display: DisplayGeometry): Rect {
  const inside = normalizeRect(rect)
  const { bounds } = display
  return {
    x: Math.round(bounds.x + inside.x * bounds.width),
    y: Math.round(bounds.y + inside.y * bounds.height),
    width: Math.round(inside.width * bounds.width),
    height: Math.round(inside.height * bounds.height)
  }
}
