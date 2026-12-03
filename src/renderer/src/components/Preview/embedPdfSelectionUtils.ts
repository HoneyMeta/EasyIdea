export interface ClearablePdfSelectionScope {
  clear(): void
}

export interface PdfSelectionVisualRect {
  origin: {
    x: number
    y: number
  }
  size: {
    width: number
    height: number
  }
}

export interface ContractSelectionVisualRectOptions {
  heightRatio?: number
  maxHeightPx?: number
  minHeightPx?: number
  verticalOffsetRatio?: number
}

const DEFAULT_SELECTION_VISUAL_HEIGHT_RATIO = 0.82
const DEFAULT_SELECTION_VISUAL_MIN_HEIGHT_PX = 12
const DEFAULT_SELECTION_VISUAL_MAX_HEIGHT_PX = 28
const DEFAULT_SELECTION_VISUAL_VERTICAL_OFFSET_RATIO = 0.02

export function clearBrowserSelection(getSelection: () => Selection | null = () => window.getSelection()) {
  const selection = getSelection()
  if (!selection || selection.isCollapsed) {
    return false
  }

  selection.removeAllRanges()
  return true
}

export function clearPdfViewerSelection(
  selectionScope: ClearablePdfSelectionScope | null | undefined,
  getSelection: () => Selection | null = () => window.getSelection()
) {
  selectionScope?.clear()
  return clearBrowserSelection(getSelection)
}

export function contractPdfSelectionVisualRect(
  rect: PdfSelectionVisualRect,
  scale: number,
  options: ContractSelectionVisualRectOptions = {}
): PdfSelectionVisualRect {
  const heightRatio = Math.min(Math.max(options.heightRatio ?? DEFAULT_SELECTION_VISUAL_HEIGHT_RATIO, 0.1), 1)
  const verticalOffsetRatio = Math.min(
    Math.max(options.verticalOffsetRatio ?? DEFAULT_SELECTION_VISUAL_VERTICAL_OFFSET_RATIO, -0.4),
    0.4
  )
  const safeScale = scale > 0 ? scale : 1
  const minHeight = Math.max(options.minHeightPx ?? DEFAULT_SELECTION_VISUAL_MIN_HEIGHT_PX, 1) / safeScale
  const maxHeight =
    options.maxHeightPx === undefined
      ? DEFAULT_SELECTION_VISUAL_MAX_HEIGHT_PX / safeScale
      : Math.max(options.maxHeightPx, options.minHeightPx ?? DEFAULT_SELECTION_VISUAL_MIN_HEIGHT_PX, 1) / safeScale
  const originalHeight = Math.max(rect.size.height, 0)
  const nextHeight = Math.min(originalHeight, Math.min(Math.max(originalHeight * heightRatio, minHeight), maxHeight))
  const centeredTop = rect.origin.y + Math.max((originalHeight - nextHeight) / 2, 0)
  const offsetTop = centeredTop + originalHeight * verticalOffsetRatio
  const maxTop = rect.origin.y + Math.max(originalHeight - nextHeight, 0)

  return {
    origin: {
      x: rect.origin.x,
      y: Math.min(Math.max(offsetTop, rect.origin.y), maxTop)
    },
    size: {
      width: Math.max(rect.size.width, 0),
      height: nextHeight
    }
  }
}
