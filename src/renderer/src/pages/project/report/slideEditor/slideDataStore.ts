/**
 * Zustand store for slide data
 */
import { create } from 'zustand'

import type { Slide, SlideAnimation, SlideElement, SlideTheme } from './types'

interface UpdateElementData {
  id: string | string[]
  props: Partial<SlideElement>
  slideId?: string
}

interface RemovePropData {
  id: string
  propName: string | string[]
}

export interface SlideDataState {
  title: string
  theme: SlideTheme
  slides: Slide[]
  slideIndex: number
  viewportSize: number
  viewportRatio: number
}

export interface SlideDataActions {
  setTitle: (title: string) => void
  setTheme: (themeProps: Partial<SlideTheme>) => void
  setViewportSize: (size: number) => void
  setViewportRatio: (ratio: number) => void
  setSlides: (slides: Slide[], themeProps?: Partial<SlideTheme>) => void
  addSlide: (slide: Slide | Slide[]) => void
  updateSlide: (props: Partial<Slide>, slideId?: string) => void
  deleteSlide: (slideId: string | string[]) => void
  updateSlideIndex: (index: number) => void
  addElement: (element: SlideElement | SlideElement[]) => void
  updateElement: (data: UpdateElementData) => void
  deleteElement: (elementId: string | string[]) => void
  removeElementProps: (data: RemovePropData) => void
  removeSlideProps: (data: RemovePropData) => void
  // Getters
  getCurrentSlide: () => Slide | undefined
  getCurrentSlideAnimations: () => SlideAnimation[]
}

const defaultTheme: SlideTheme = {
  themeColors: ['#5b9bd5', '#ed7d31', '#a5a5a5', '#ffc000', '#4472c4', '#70ad47'],
  fontColor: '#333',
  fontName: '',
  backgroundColor: '#fff',
  shadow: { h: 3, v: 3, blur: 2, color: '#808080' },
  outline: { width: 2, color: '#525252', style: 'solid' }
}

export const useSlideDataStore = create<SlideDataState & SlideDataActions>((set, get) => ({
  title: '未命名演示文稿',
  theme: defaultTheme,
  slides: [],
  slideIndex: 0,
  viewportSize: 1000,
  viewportRatio: 0.5625,

  setTitle: (title) => set({ title: title || '未命名演示文稿' }),

  setTheme: (themeProps) => set((s) => ({ theme: { ...s.theme, ...themeProps } })),

  setViewportSize: (size) => set({ viewportSize: size }),

  setViewportRatio: (ratio) => set({ viewportRatio: ratio }),

  setSlides: (slides, themeProps) =>
    set((s) => ({
      slides,
      ...(themeProps ? { theme: { ...s.theme, ...themeProps } } : {})
    })),

  addSlide: (slide) =>
    set((s) => {
      const slides = Array.isArray(slide) ? slide : [slide]
      const cleaned = slides.map((sl) => {
        const { sectionTag: _, ...rest } = sl
        return rest as Slide
      })
      const addIndex = s.slideIndex + 1
      const newSlides = [...s.slides]
      newSlides.splice(addIndex, 0, ...cleaned)
      return { slides: newSlides, slideIndex: addIndex }
    }),

  updateSlide: (props, slideId) =>
    set((s) => {
      const idx = slideId ? s.slides.findIndex((sl) => sl.id === slideId) : s.slideIndex
      if (idx < 0) return s
      const newSlides = [...s.slides]
      newSlides[idx] = { ...newSlides[idx], ...props }
      return { slides: newSlides }
    }),

  deleteSlide: (slideId) =>
    set((s) => {
      const ids = Array.isArray(slideId) ? slideId : [slideId]
      const slides: Slide[] = JSON.parse(JSON.stringify(s.slides))
      const deletedIndices: number[] = []

      for (const delId of ids) {
        const index = slides.findIndex((sl) => sl.id === delId)
        if (index === -1) continue
        deletedIndices.push(index)
        const deletedSection = slides[index].sectionTag
        if (deletedSection) {
          const next = slides[index + 1]
          if (next && !next.sectionTag) {
            slides[index + 1].sectionTag = deletedSection
          }
        }
        slides.splice(index, 1)
      }

      let newIndex = Math.min(...deletedIndices)
      if (newIndex > slides.length - 1) newIndex = slides.length - 1
      if (newIndex < 0) newIndex = 0
      return { slides, slideIndex: newIndex }
    }),

  updateSlideIndex: (index) => set({ slideIndex: index }),

  addElement: (element) =>
    set((s) => {
      const elements = Array.isArray(element) ? element : [element]
      const newSlides = [...s.slides]
      const slide = newSlides[s.slideIndex]
      newSlides[s.slideIndex] = {
        ...slide,
        elements: [...slide.elements, ...elements]
      }
      return { slides: newSlides }
    }),

  updateElement: ({ id, props, slideId }) =>
    set((s) => {
      const elIds = typeof id === 'string' ? [id] : id
      const idx = slideId ? s.slides.findIndex((sl) => sl.id === slideId) : s.slideIndex
      if (idx < 0) return s
      const newSlides = [...s.slides]
      const slide = newSlides[idx]
      newSlides[idx] = {
        ...slide,
        elements: slide.elements.map((el) => (elIds.includes(el.id) ? ({ ...el, ...props } as SlideElement) : el))
      }
      return { slides: newSlides }
    }),

  deleteElement: (elementId) =>
    set((s) => {
      const ids = Array.isArray(elementId) ? elementId : [elementId]
      const newSlides = [...s.slides]
      const slide = newSlides[s.slideIndex]
      newSlides[s.slideIndex] = {
        ...slide,
        elements: slide.elements.filter((el) => !ids.includes(el.id))
      }
      return { slides: newSlides }
    }),

  removeElementProps: ({ id, propName }) =>
    set((s) => {
      const props = typeof propName === 'string' ? [propName] : propName
      const newSlides = [...s.slides]
      const slide = newSlides[s.slideIndex]
      newSlides[s.slideIndex] = {
        ...slide,
        elements: slide.elements.map((el) => {
          if (el.id !== id) return el
          const copy = { ...el } as Record<string, unknown>
          for (const p of props) delete copy[p]
          return copy as unknown as SlideElement
        })
      }
      return { slides: newSlides }
    }),

  removeSlideProps: ({ id, propName }) =>
    set((s) => {
      const props = typeof propName === 'string' ? [propName] : propName
      return {
        slides: s.slides.map((slide) => {
          if (slide.id !== id) return slide
          const copy = { ...slide } as Record<string, unknown>
          for (const p of props) delete copy[p]
          return copy as unknown as Slide
        })
      }
    }),

  getCurrentSlide: () => {
    const { slides, slideIndex } = get()
    return slides[slideIndex]
  },

  getCurrentSlideAnimations: () => {
    const { slides, slideIndex } = get()
    const slide = slides[slideIndex]
    if (!slide?.animations) return []
    const elIds = slide.elements.map((el) => el.id)
    return slide.animations.filter((anim) => elIds.includes(anim.elId))
  }
}))
