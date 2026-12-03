/**
 * Zustand store for undo/redo history
 * In-memory array implementation for slide snapshots
 */
import { create } from 'zustand'

import { useSlideDataStore } from './slideDataStore'
import type { Slide } from './types'

const MAX_HISTORY = 50

interface HistorySnapshot {
  slides: Slide[]
  slideIndex: number
}

export interface HistoryState {
  undoStack: HistorySnapshot[]
  redoStack: HistorySnapshot[]
  canUndo: boolean
  canRedo: boolean
}

export interface HistoryActions {
  pushSnapshot: () => void
  undo: () => void
  redo: () => void
  clear: () => void
}

export const useHistoryStore = create<HistoryState & HistoryActions>((set, get) => ({
  undoStack: [],
  redoStack: [],
  canUndo: false,
  canRedo: false,

  pushSnapshot: () => {
    const { slides, slideIndex } = useSlideDataStore.getState()
    const snapshot: HistorySnapshot = {
      slides: JSON.parse(JSON.stringify(slides)),
      slideIndex
    }
    set((s) => {
      const newUndo = [...s.undoStack, snapshot]
      if (newUndo.length > MAX_HISTORY) newUndo.shift()
      return {
        undoStack: newUndo,
        redoStack: [],
        canUndo: true,
        canRedo: false
      }
    })
  },

  undo: () => {
    const { undoStack } = get()
    if (undoStack.length === 0) return

    // Save current state to redo stack
    const slideStore = useSlideDataStore.getState()
    const currentSnapshot: HistorySnapshot = {
      slides: JSON.parse(JSON.stringify(slideStore.slides)),
      slideIndex: slideStore.slideIndex
    }

    const newUndo = [...undoStack]
    const snapshot = newUndo.pop()!

    // Restore snapshot
    slideStore.setSlides(snapshot.slides)
    slideStore.updateSlideIndex(snapshot.slideIndex)

    set((s) => ({
      undoStack: newUndo,
      redoStack: [...s.redoStack, currentSnapshot],
      canUndo: newUndo.length > 0,
      canRedo: true
    }))
  },

  redo: () => {
    const { redoStack } = get()
    if (redoStack.length === 0) return

    // Save current state to undo stack
    const slideStore = useSlideDataStore.getState()
    const currentSnapshot: HistorySnapshot = {
      slides: JSON.parse(JSON.stringify(slideStore.slides)),
      slideIndex: slideStore.slideIndex
    }

    const newRedo = [...redoStack]
    const snapshot = newRedo.pop()!

    // Restore snapshot
    slideStore.setSlides(snapshot.slides)
    slideStore.updateSlideIndex(snapshot.slideIndex)

    set((s) => ({
      undoStack: [...s.undoStack, currentSnapshot],
      redoStack: newRedo,
      canUndo: true,
      canRedo: newRedo.length > 0
    }))
  },

  clear: () =>
    set({
      undoStack: [],
      redoStack: [],
      canUndo: false,
      canRedo: false
    })
}))
