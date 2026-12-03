/**
 * Hook for mouse rectangle selection on canvas
 */
import { useCallback, useRef, useState } from 'react'

import { useEditorStateStore } from '../editorStateStore'
import { useSlideDataStore } from '../slideDataStore'

export interface SelectionRect {
  x: number
  y: number
  width: number
  height: number
}

export function useMouseSelection() {
  const [selectionRect, setSelectionRect] = useState<SelectionRect | null>(null)
  const selecting = useRef(false)
  const startPoint = useRef({ x: 0, y: 0 })

  const startSelection = useCallback((e: React.MouseEvent) => {
    const canvasScale = useEditorStateStore.getState().canvasScale
    const canvasEl = e.currentTarget as HTMLElement
    const rect = canvasEl.getBoundingClientRect()

    selecting.current = true
    const sx = (e.clientX - rect.left) / canvasScale
    const sy = (e.clientY - rect.top) / canvasScale
    startPoint.current = { x: sx, y: sy }

    const onMove = (ev: MouseEvent) => {
      if (!selecting.current) return
      const mx = (ev.clientX - rect.left) / canvasScale
      const my = (ev.clientY - rect.top) / canvasScale
      const x = Math.min(startPoint.current.x, mx)
      const y = Math.min(startPoint.current.y, my)
      const width = Math.abs(mx - startPoint.current.x)
      const height = Math.abs(my - startPoint.current.y)
      setSelectionRect({ x, y, width, height })
    }

    const onUp = (ev: MouseEvent) => {
      selecting.current = false
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)

      const mx = (ev.clientX - rect.left) / canvasScale
      const my = (ev.clientY - rect.top) / canvasScale
      const minX = Math.min(startPoint.current.x, mx)
      const minY = Math.min(startPoint.current.y, my)
      const maxX = Math.max(startPoint.current.x, mx)
      const maxY = Math.max(startPoint.current.y, my)

      // Find elements within selection rect
      const slide = useSlideDataStore.getState().getCurrentSlide()
      if (slide && maxX - minX > 5 && maxY - minY > 5) {
        const ids = slide.elements
          .filter((el) => {
            const elRight = el.left + el.width
            const elBottom = el.top + ('height' in el ? el.height : 0)
            return el.left < maxX && elRight > minX && el.top < maxY && elBottom > minY
          })
          .map((el) => el.id)
        if (ids.length) {
          useEditorStateStore.getState().setActiveElementIdList(ids)
        }
      }
      setSelectionRect(null)
    }

    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }, [])

  return { selectionRect, startSelection }
}
