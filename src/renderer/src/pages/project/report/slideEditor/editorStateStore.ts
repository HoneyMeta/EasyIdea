/**
 * Zustand store for editor UI state
 */
import { create } from 'zustand'

import type { CreatingElement, ShapeFormatPainter, TextFormatPainter, ToolbarStates } from './editorTypes'
import { useSlideDataStore } from './slideDataStore'
import type { SlideElement } from './types'

export interface TextAttrs {
  bold: boolean
  em: boolean
  underline: boolean
  strikethrough: boolean
  color: string
  backcolor: string
  fontsize: string
  fontname: string
  align: 'left' | 'right' | 'center' | 'justify'
}

export const defaultRichTextAttrs: TextAttrs = {
  bold: false,
  em: false,
  underline: false,
  strikethrough: false,
  color: '#333',
  backcolor: '',
  fontsize: '14px',
  fontname: '',
  align: 'left'
}

export interface EditorState {
  activeElementIdList: string[]
  handleElementId: string
  activeGroupElementId: string
  hiddenElementIdList: string[]
  canvasPercentage: number
  canvasScale: number
  canvasDragged: boolean
  thumbnailsFocus: boolean
  editorAreaFocus: boolean
  disableHotkeys: boolean
  gridLineSize: number
  showRuler: boolean
  creatingElement: CreatingElement | null
  creatingCustomShape: boolean
  toolbarState: ToolbarStates
  clipingImageElementId: string
  isScaling: boolean
  richTextAttrs: TextAttrs
  selectedTableCells: string[]
  selectedSlidesIndex: number[]
  textFormatPainter: TextFormatPainter | null
  shapeFormatPainter: ShapeFormatPainter | null
  editingElementId: string
  templateId: string
}
export interface EditorActions {
  setActiveElementIdList: (ids: string[]) => void
  setHandleElementId: (id: string) => void
  setActiveGroupElementId: (id: string) => void
  setHiddenElementIdList: (ids: string[]) => void
  setCanvasPercentage: (percentage: number) => void
  setCanvasScale: (scale: number) => void
  setCanvasDragged: (dragged: boolean) => void
  setThumbnailsFocus: (focus: boolean) => void
  setEditorAreaFocus: (focus: boolean) => void
  setDisableHotkeys: (disable: boolean) => void
  setGridLineSize: (size: number) => void
  setShowRuler: (show: boolean) => void
  setCreatingElement: (element: CreatingElement | null) => void
  setCreatingCustomShape: (state: boolean) => void
  setToolbarState: (state: ToolbarStates) => void
  setClipingImageElementId: (id: string) => void
  setScalingState: (scaling: boolean) => void
  setRichTextAttrs: (attrs: TextAttrs) => void
  setSelectedTableCells: (cells: string[]) => void
  updateSelectedSlidesIndex: (indices: number[]) => void
  setTextFormatPainter: (painter: TextFormatPainter | null) => void
  setShapeFormatPainter: (painter: ShapeFormatPainter | null) => void
  setEditingElementId: (id: string) => void
  setTemplateId: (id: string) => void
  // Computed
  getActiveElementList: () => SlideElement[]
  getHandleElement: () => SlideElement | null
}

export const useEditorStateStore = create<EditorState & EditorActions>((set, get) => ({
  activeElementIdList: [],
  handleElementId: '',
  activeGroupElementId: '',
  hiddenElementIdList: [],
  canvasPercentage: 95,
  canvasScale: 1,
  canvasDragged: false,
  thumbnailsFocus: false,
  editorAreaFocus: false,
  disableHotkeys: false,
  gridLineSize: 0,
  showRuler: false,
  creatingElement: null,
  creatingCustomShape: false,
  toolbarState: 'slideDesign' as ToolbarStates,
  clipingImageElementId: '',
  isScaling: false,
  richTextAttrs: defaultRichTextAttrs,
  selectedTableCells: [],
  selectedSlidesIndex: [],
  textFormatPainter: null,
  shapeFormatPainter: null,
  editingElementId: '',
  templateId: 'default',

  setActiveElementIdList: (ids) =>
    set((state) => {
      // Don't clear editingElementId if re-selecting the same single element (allows double-click to work)
      const sameElement =
        ids.length === 1 && state.activeElementIdList.length === 1 && ids[0] === state.activeElementIdList[0]
      return {
        activeElementIdList: ids,
        handleElementId: ids.length === 1 ? ids[0] : '',
        editingElementId: sameElement ? state.editingElementId : ''
      }
    }),

  setHandleElementId: (id) => set({ handleElementId: id }),
  setActiveGroupElementId: (id) => set({ activeGroupElementId: id }),
  setHiddenElementIdList: (ids) => set({ hiddenElementIdList: ids }),
  setCanvasPercentage: (percentage) => set({ canvasPercentage: percentage }),
  setCanvasScale: (scale) => set({ canvasScale: scale }),
  setCanvasDragged: (dragged) => set({ canvasDragged: dragged }),
  setThumbnailsFocus: (focus) => set({ thumbnailsFocus: focus }),
  setEditorAreaFocus: (focus) => set({ editorAreaFocus: focus }),
  setDisableHotkeys: (disable) => set({ disableHotkeys: disable }),
  setGridLineSize: (size) => set({ gridLineSize: size }),
  setShowRuler: (show) => set({ showRuler: show }),
  setCreatingElement: (element) => set({ creatingElement: element }),
  setCreatingCustomShape: (state) => set({ creatingCustomShape: state }),
  setToolbarState: (state) => set({ toolbarState: state }),
  setClipingImageElementId: (id) => set({ clipingImageElementId: id }),
  setScalingState: (scaling) => set({ isScaling: scaling }),
  setRichTextAttrs: (attrs) => set({ richTextAttrs: attrs }),
  setSelectedTableCells: (cells) => set({ selectedTableCells: cells }),
  updateSelectedSlidesIndex: (indices) => set({ selectedSlidesIndex: indices }),
  setTextFormatPainter: (painter) => set({ textFormatPainter: painter }),
  setShapeFormatPainter: (painter) => set({ shapeFormatPainter: painter }),
  setEditingElementId: (id) => set({ editingElementId: id }),
  setTemplateId: (id) => set({ templateId: id }),

  getActiveElementList: () => {
    const { activeElementIdList } = get()
    const currentSlide = useSlideDataStore.getState().getCurrentSlide()
    if (!currentSlide?.elements) return []
    return currentSlide.elements.filter((el) => activeElementIdList.includes(el.id))
  },

  getHandleElement: () => {
    const { handleElementId } = get()
    const currentSlide = useSlideDataStore.getState().getCurrentSlide()
    if (!currentSlide?.elements) return null
    return currentSlide.elements.find((el) => el.id === handleElementId) || null
  }
}))
