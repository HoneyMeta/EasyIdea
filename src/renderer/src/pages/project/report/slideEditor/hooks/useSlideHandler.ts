/**
 * Hook for slide-level operations (add, delete, reorder)
 */
import { nanoid } from 'nanoid'
import { useCallback } from 'react'

import { getTemplateContentBackground } from '../ai/slideTemplateMapper'
import { useEditorStateStore } from '../editorStateStore'
import { useHistoryStore } from '../historyStore'
import { useSlideDataStore } from '../slideDataStore'
import type { Slide } from '../types'

export function useSlideHandler() {
  const addSlide = useSlideDataStore((s) => s.addSlide)
  const deleteSlide = useSlideDataStore((s) => s.deleteSlide)
  const updateSlideIndex = useSlideDataStore((s) => s.updateSlideIndex)
  const setActiveElementIdList = useEditorStateStore((s) => s.setActiveElementIdList)

  const createNewSlide = useCallback(() => {
    useHistoryStore.getState().pushSnapshot()
    const templateId = useEditorStateStore.getState().templateId
    const bg = getTemplateContentBackground(templateId)
    const slide: Slide = {
      id: nanoid(10),
      elements: [],
      background: bg || { type: 'solid', color: '#ffffff' }
    }
    addSlide(slide)
    setActiveElementIdList([])
  }, [addSlide, setActiveElementIdList])

  const duplicateSlide = useCallback(
    (slideId: string) => {
      useHistoryStore.getState().pushSnapshot()
      const slides = useSlideDataStore.getState().slides
      const source = slides.find((s) => s.id === slideId)
      if (!source) return
      const copy: Slide = JSON.parse(JSON.stringify(source))
      copy.id = nanoid(10)
      copy.elements = copy.elements.map((el) => ({ ...el, id: nanoid(10) }))
      addSlide(copy)
    },
    [addSlide]
  )

  const removeSlide = useCallback(
    (slideId: string) => {
      const slides = useSlideDataStore.getState().slides
      if (slides.length <= 1) return
      useHistoryStore.getState().pushSnapshot()
      deleteSlide(slideId)
      setActiveElementIdList([])
    },
    [deleteSlide, setActiveElementIdList]
  )

  const goToSlide = useCallback(
    (index: number) => {
      updateSlideIndex(index)
      setActiveElementIdList([])
    },
    [updateSlideIndex, setActiveElementIdList]
  )

  return { createNewSlide, duplicateSlide, removeSlide, goToSlide }
}
