export const PDF_PREVIEW_WHEEL_LINE_HEIGHT = 16
export const PDF_PREVIEW_WHEEL_PAGE_HEIGHT = 800
export const PDF_PREVIEW_MAX_WHEEL_DELTA = 120
export const PDF_PREVIEW_WHEEL_ZOOM_SENSITIVITY = 0.0009
export const PDF_PREVIEW_DOM_DELTA_PIXEL = 0
export const PDF_PREVIEW_DOM_DELTA_LINE = 1
export const PDF_PREVIEW_DOM_DELTA_PAGE = 2

export interface SmoothWheelZoomInput {
  currentZoom: number
  deltaY: number
  deltaMode?: number
  minZoom: number
  maxZoom: number
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max)
}

export function normalizeWheelDeltaY(deltaY: number, deltaMode = 0) {
  const modeMultiplier =
    deltaMode === PDF_PREVIEW_DOM_DELTA_LINE
      ? PDF_PREVIEW_WHEEL_LINE_HEIGHT
      : deltaMode === PDF_PREVIEW_DOM_DELTA_PAGE
        ? PDF_PREVIEW_WHEEL_PAGE_HEIGHT
        : 1

  return clamp(deltaY * modeMultiplier, -PDF_PREVIEW_MAX_WHEEL_DELTA, PDF_PREVIEW_MAX_WHEEL_DELTA)
}

export function computeSmoothWheelZoom({ currentZoom, deltaY, deltaMode = 0, minZoom, maxZoom }: SmoothWheelZoomInput) {
  const safeCurrentZoom = Number.isFinite(currentZoom) && currentZoom > 0 ? currentZoom : 1
  const normalizedDelta = normalizeWheelDeltaY(deltaY, deltaMode)
  const zoomFactor = Math.exp(-normalizedDelta * PDF_PREVIEW_WHEEL_ZOOM_SENSITIVITY)
  const nextZoom = safeCurrentZoom * zoomFactor

  return Number(clamp(nextZoom, minZoom, maxZoom).toFixed(3))
}
