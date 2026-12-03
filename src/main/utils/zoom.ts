import type { BrowserWindow } from 'electron'

import { configManager } from '../services/ConfigManager'

const SMALLEST_ZOOM = 0.5
const LARGEST_ZOOM = 2

/**
 * Applies a zoom step to every given window and remembers it. `reset` goes back to 100%;
 * a step that would leave the 50%..200% range is ignored. Steps are rounded to one decimal.
 */
export function handleZoomFactor(wins: BrowserWindow[], delta: number, reset: boolean = false) {
  let next = 1
  if (!reset) {
    if (delta === 0) return
    next = Number((configManager.getZoomFactor() + delta).toFixed(1))
    if (next < SMALLEST_ZOOM || next > LARGEST_ZOOM) return
  }

  for (const win of wins) {
    win.webContents.setZoomFactor(next)
  }
  configManager.setZoomFactor(next)
}
