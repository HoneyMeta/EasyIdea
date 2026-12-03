/**
 * Hook for dragging elements on the canvas
 */
import { useCallback, useRef } from 'react'

import { useEditorStateStore } from '../editorStateStore'
import { useHistoryStore } from '../historyStore'
import { useSlideDataStore } from '../slideDataStore'

export function useDragElement() {
  const dragging = useRef(false)
  const startPos = useRef({ x: 0, y: 0 })
  const startElPos = useRef<{ id: string; left: number; top: number }[]>([])

  const startDrag = useCallback((e: React.MouseEvent) => {
    const canvasScale = useEditorStateStore.getState().canvasScale
    const activeIds = useEditorStateStore.getState().activeElementIdList
    const currentSlide = useSlideDataStore.getState().getCurrentSlide()
    if (!currentSlide || activeIds.length === 0) return

    useHistoryStore.getState().pushSnapshot()
    dragging.current = true
    startPos.current = { x: e.clientX, y: e.clientY }
    startElPos.current = activeIds.map((id) => {
      const el = currentSlide.elements.find((e) => e.id === id)
      return { id, left: el?.left || 0, top: el?.top || 0 }
    })

    const onMove = (ev: MouseEvent) => {
      if (!dragging.current) return
      const dx = (ev.clientX - startPos.current.x) / canvasScale
      const dy = (ev.clientY - startPos.current.y) / canvasScale

      for (const elPos of startElPos.current) {
        useSlideDataStore.getState().updateElement({
          id: elPos.id,
          props: { left: elPos.left + dx, top: elPos.top + dy } as any
        })
      }
    }

    const onUp = () => {
      dragging.current = false
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }

    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }, [])

  return { startDrag }
}
