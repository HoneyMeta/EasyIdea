/**
 * Element utility functions for PPTX export
 */
import tinycolor from 'tinycolor2'

import type { SlideLineElement } from '../types'

/**
 * Get the bounding range of a line element
 */
export function getElementRange(el: SlideLineElement) {
  const minX = Math.min(el.start[0], el.end[0])
  const maxX = Math.max(el.start[0], el.end[0])
  const minY = Math.min(el.start[1], el.end[1])
  const maxY = Math.max(el.start[1], el.end[1])
  return { minX, maxX: maxX || 1, minY, maxY: maxY || 1 }
}

/**
 * Build SVG path string for a line element
 */
export function getLineElementPath(el: SlideLineElement): string {
  const [sx, sy] = el.start
  const [ex, ey] = el.end

  if (el.cubic) {
    const [[cx1, cy1], [cx2, cy2]] = el.cubic
    return `M ${sx} ${sy} C ${cx1} ${cy1} ${cx2} ${cy2} ${ex} ${ey}`
  }
  if (el.curve) {
    const [cx, cy] = el.curve
    return `M ${sx} ${sy} Q ${cx} ${cy} ${ex} ${ey}`
  }
  if (el.broken) {
    const [bx, by] = el.broken
    return `M ${sx} ${sy} L ${bx} ${by} L ${ex} ${ey}`
  }
  return `M ${sx} ${sy} L ${ex} ${ey}`
}

/**
 * Get sub-theme colors for table styling
 */
export function getTableSubThemeColor(themeColor: string): string[] {
  const c = tinycolor(themeColor)
  return [c.clone().lighten(35).toHexString(), c.clone().lighten(45).toHexString()]
}

/**
 * Get rotated bounding rect of an element
 */
export function getRectRotatedRange(left: number, top: number, width: number, height: number, rotate: number) {
  if (!rotate) return { xRange: [left, left + width], yRange: [top, top + height] }

  const rad = (rotate * Math.PI) / 180
  const cx = left + width / 2
  const cy = top + height / 2

  const corners = [
    [left, top],
    [left + width, top],
    [left + width, top + height],
    [left, top + height]
  ]

  const rotated = corners.map(([x, y]) => {
    const dx = x - cx
    const dy = y - cy
    return [cx + dx * Math.cos(rad) - dy * Math.sin(rad), cy + dx * Math.sin(rad) + dy * Math.cos(rad)]
  })

  const xs = rotated.map((p) => p[0])
  const ys = rotated.map((p) => p[1])
  return {
    xRange: [Math.min(...xs), Math.max(...xs)],
    yRange: [Math.min(...ys), Math.max(...ys)]
  }
}
