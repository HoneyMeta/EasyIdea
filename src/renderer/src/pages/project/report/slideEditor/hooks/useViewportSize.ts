/**
 * Hook for viewport size calculation
 */
import { useCallback, useEffect, useState } from 'react'

import { useEditorStateStore } from '../editorStateStore'
import { useSlideDataStore } from '../slideDataStore'

export function useViewportSize(containerRef: React.RefObject<HTMLDivElement | null>) {
  const viewportSize = useSlideDataStore((s) => s.viewportSize)
  const viewportRatio = useSlideDataStore((s) => s.viewportRatio)
  const canvasPercentage = useEditorStateStore((s) => s.canvasPercentage)
  const setCanvasScale = useEditorStateStore((s) => s.setCanvasScale)

  const [canvasWidth, setCanvasWidth] = useState(viewportSize)
  const [canvasHeight, setCanvasHeight] = useState(viewportSize * viewportRatio)

  const updateSize = useCallback(() => {
    const container = containerRef.current
    if (!container) return

    const containerWidth = container.clientWidth
    const containerHeight = container.clientHeight

    const targetWidth = containerWidth * (canvasPercentage / 100)
    const targetHeight = containerHeight * (canvasPercentage / 100)

    const scaleByWidth = targetWidth / viewportSize
    const scaleByHeight = targetHeight / (viewportSize * viewportRatio)
    const scale = Math.min(scaleByWidth, scaleByHeight)

    setCanvasScale(scale)
    setCanvasWidth(viewportSize * scale)
    setCanvasHeight(viewportSize * viewportRatio * scale)
  }, [containerRef, canvasPercentage, viewportSize, viewportRatio, setCanvasScale])

  useEffect(() => {
    updateSize()
    const container = containerRef.current
    if (!container) return
    const ro = new ResizeObserver(updateSize)
    ro.observe(container)
    return () => ro.disconnect()
  }, [updateSize])

  return { canvasWidth, canvasHeight }
}
