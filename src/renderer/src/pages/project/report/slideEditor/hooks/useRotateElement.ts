/**
 * Hook for rotating elements
 */
import { useCallback, useRef } from 'react'

import { useEditorStateStore } from '../editorStateStore'
import { useHistoryStore } from '../historyStore'
import { useSlideDataStore } from '../slideDataStore'

export function useRotateElement() {
  const rotating = useRef(false)

  const startRotate = useCallback((e: React.MouseEvent, elementId: string) => {
    e.stopPropagation()
    const currentSlide = useSlideDataStore.getState().getCurrentSlide()
    const el = currentSlide?.elements.find((e) => e.id === elementId)
    if (!el || el.type === 'line') return

    useHistoryStore.getState().pushSnapshot()
    rotating.current = true

    const cx = el.left + el.width / 2
    const cy = el.top + el.height / 2
    const canvasScale = useEditorStateStore.getState().canvasScale

    const canvasEl = document.querySelector('[data-slide-canvas]')
    const canvasRect = canvasEl?.getBoundingClientRect()
    if (!canvasRect) return

    const onMove = (ev: MouseEvent) => {
      if (!rotating.current) return
      const mx = (ev.clientX - canvasRect.left) / canvasScale
      const my = (ev.clientY - canvasRect.top) / canvasScale
      const angle = Math.atan2(my - cy, mx - cx) * (180 / Math.PI) + 90
      const snapped = ev.shiftKey ? Math.round(angle / 15) * 15 : Math.round(angle)

      useSlideDataStore.getState().updateElement({
        id: elementId,
        props: { rotate: snapped } as any
      })
    }

    const onUp = () => {
      rotating.current = false
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }

    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }, [])

  return { startRotate }
}
