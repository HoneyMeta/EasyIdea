/**
 * Hook for selecting elements on the canvas
 */
import { useCallback } from 'react'

import { useEditorStateStore } from '../editorStateStore'
import { useSlideDataStore } from '../slideDataStore'

export function useSelectElement() {
  const setActiveElementIdList = useEditorStateStore((s) => s.setActiveElementIdList)
  const setHandleElementId = useEditorStateStore((s) => s.setHandleElementId)
  const setActiveGroupElementId = useEditorStateStore((s) => s.setActiveGroupElementId)

  const selectElement = useCallback(
    (e: React.MouseEvent, elementId: string) => {
      const currentSlide = useSlideDataStore.getState().getCurrentSlide()
      if (!currentSlide) return

      const isMultiSelect = e.ctrlKey || e.metaKey
      const { activeElementIdList } = useEditorStateStore.getState()

      if (isMultiSelect) {
        if (activeElementIdList.includes(elementId)) {
          const newList = activeElementIdList.filter((id) => id !== elementId)
          setActiveElementIdList(newList)
        } else {
          setActiveElementIdList([...activeElementIdList, elementId])
        }
      } else {
        setActiveElementIdList([elementId])
      }
      setActiveGroupElementId('')
    },
    [setActiveElementIdList, setHandleElementId, setActiveGroupElementId]
  )

  const clearSelection = useCallback(() => {
    setActiveElementIdList([])
    setActiveGroupElementId('')
  }, [setActiveElementIdList, setActiveGroupElementId])

  return { selectElement, clearSelection }
}
