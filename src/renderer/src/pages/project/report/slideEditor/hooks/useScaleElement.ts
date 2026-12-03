/**
 * Hook for scaling (resizing) elements
 */
import { useCallback, useRef } from 'react'

import { useEditorStateStore } from '../editorStateStore'
import type { OperateResizeHandlers } from '../editorTypes'
import { useHistoryStore } from '../historyStore'
import { useSlideDataStore } from '../slideDataStore'

export function useScaleElement() {
  const scaling = useRef(false)

  const startScale = useCallback((e: React.MouseEvent, elementId: string, handler: OperateResizeHandlers) => {
    e.stopPropagation()
    const canvasScale = useEditorStateStore.getState().canvasScale
    const currentSlide = useSlideDataStore.getState().getCurrentSlide()
    const el = currentSlide?.elements.find((e) => e.id === elementId)
    if (!el || el.type === 'line') return

    useHistoryStore.getState().pushSnapshot()
    useEditorStateStore.getState().setScalingState(true)
    scaling.current = true

    const startX = e.clientX
    const startY = e.clientY
    const { left, top, width, height } = el

    const onMove = (ev: MouseEvent) => {
      if (!scaling.current) return
      const dx = (ev.clientX - startX) / canvasScale
      const dy = (ev.clientY - startY) / canvasScale

      let newLeft = left,
        newTop = top,
        newWidth = width,
        newHeight = height

      if (handler.includes('right')) {
        newWidth = Math.max(20, width + dx)
      }
      if (handler.includes('left')) {
        newLeft = left + dx
        newWidth = Math.max(20, width - dx)
      }
      if (handler.includes('bottom')) {
        newHeight = Math.max(20, height + dy)
      }
      if (handler.includes('top')) {
        newTop = top + dy
        newHeight = Math.max(20, height - dy)
      }

      useSlideDataStore.getState().updateElement({
        id: elementId,
        props: { left: newLeft, top: newTop, width: newWidth, height: newHeight } as any
      })
    }

    const onUp = () => {
      scaling.current = false
      useEditorStateStore.getState().setScalingState(false)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }

    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }, [])

  return { startScale }
}
