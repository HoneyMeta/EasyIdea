/**
 * Hook for keyboard shortcuts
 */
import { useEffect } from 'react'

import { useEditorStateStore } from '../editorStateStore'
import { useHistoryStore } from '../historyStore'
import { useSlideDataStore } from '../slideDataStore'

export function useHotkeys() {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const { disableHotkeys, activeElementIdList, editingElementId } = useEditorStateStore.getState()
      if (disableHotkeys) return

      // Skip hotkeys when typing in input fields, textareas, contentEditable, or annotation inputs
      const target = e.target as HTMLElement
      const isTyping = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable
      if (isTyping) return

      // Skip hotkeys when an element is in inline editing mode
      if (editingElementId) return

      const isCtrl = e.ctrlKey || e.metaKey

      // Delete
      if ((e.key === 'Delete' || e.key === 'Backspace') && activeElementIdList.length > 0) {
        e.preventDefault()
        useHistoryStore.getState().pushSnapshot()
        useSlideDataStore.getState().deleteElement(activeElementIdList)
        useEditorStateStore.getState().setActiveElementIdList([])
      }

      // Ctrl+Z undo
      if (isCtrl && e.key === 'z' && !e.shiftKey) {
        e.preventDefault()
        useHistoryStore.getState().undo()
      }

      // Ctrl+Shift+Z or Ctrl+Y redo
      if ((isCtrl && e.shiftKey && e.key === 'z') || (isCtrl && e.key === 'y')) {
        e.preventDefault()
        useHistoryStore.getState().redo()
      }

      // Ctrl+A select all
      if (isCtrl && e.key === 'a') {
        e.preventDefault()
        const slide = useSlideDataStore.getState().getCurrentSlide()
        if (slide) {
          useEditorStateStore.getState().setActiveElementIdList(slide.elements.map((el) => el.id))
        }
      }

      // Arrow keys move
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && activeElementIdList.length > 0) {
        e.preventDefault()
        const step = e.shiftKey ? 10 : 1
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0

        for (const id of activeElementIdList) {
          const slide = useSlideDataStore.getState().getCurrentSlide()
          const el = slide?.elements.find((e) => e.id === id)
          if (el) {
            useSlideDataStore.getState().updateElement({
              id,
              props: { left: el.left + dx, top: el.top + dy } as any
            })
          }
        }
      }

      // Escape clear selection
      if (e.key === 'Escape') {
        useEditorStateStore.getState().setActiveElementIdList([])
      }
    }

    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])
}
