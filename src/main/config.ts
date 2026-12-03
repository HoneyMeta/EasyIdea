/**
 * Process-wide settings applied at import time (imported right after bootstrap):
 * development builds use a separate "<userData>Dev" profile, and userData/Data is created.
 */
import { isDev, isWin } from '@main/constant'
import { app } from 'electron'

import { getDataPath } from './utils'

if (isDev) {
  app.setPath('userData', `${app.getPath('userData')}Dev`)
}

/** userData/Data (created on import). */
export const DATA_PATH = getDataPath()

/** Title bar overlay for frameless windows: transparent bar, symbols matching the theme. */
const OVERLAY_HEIGHT = 42

export const titleBarOverlayDark = {
  height: OVERLAY_HEIGHT,
  // Windows needs a barely visible fill for the overlay buttons to receive hover.
  color: isWin ? 'rgba(0,0,0,0.02)' : 'rgba(255,255,255,0)',
  symbolColor: '#fff'
}

export const titleBarOverlayLight = {
  height: OVERLAY_HEIGHT,
  color: 'rgba(255,255,255,0)',
  symbolColor: '#000'
}
